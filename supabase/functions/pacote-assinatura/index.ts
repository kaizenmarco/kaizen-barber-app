// ============================================================================
// pacote-assinatura
//
// Assinatura mensal dos pacotes da Kaizen no cartão (Stripe Checkout, modo
// "subscription", em ienes). Regras de uso das sessões ficam no banco:
// supabase/migrations/20261217_pacotes_assinatura.sql
//
// O cliente se identifica pelo comprovante do SMS (telefones_verificados),
// o mesmo usado para agendar. A função nunca vê número de cartão.
//
// Ações (POST JSON, campo "acao"):
//   checkout    { token, pacote_id, email?, idioma, origem } -> { checkout_url }
//   confirmar   { session_id }        -> ativa a assinatura depois do pagamento
//   cancelar    { token, assinatura_id } -> cancela no fim do período pago
//   sincronizar (pg_cron, header x-cron-secret) -> atualiza períodos renovados
//
// Não depende de webhook: o retorno do Checkout ativa a assinatura e o
// pg_cron confere de hora em hora as renovações no Stripe.
//
// Secrets: STRIPE_SECRET_KEY (já existe)
// ============================================================================

import Stripe from "npm:stripe@17";
import { createClient } from "npm:@supabase/supabase-js@2";

const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY")!, { apiVersion: "2024-06-20" });
const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

const CRON_SECRET = "kzn_pac_c4e1f09a7b3d4e8f9a215c6d7e8f3b21";
const ORIGEM_PADRAO = "https://app.kaizenbarbershop.com";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const limpar = (v: unknown, max = 120) => {
  const s = typeof v === "string" ? v.trim() : "";
  return s ? s.slice(0, max) : null;
};

function origemSegura(origem?: string) {
  if (!origem) return ORIGEM_PADRAO;
  try {
    const u = new URL(origem);
    if (u.hostname.endsWith("kaizenbarbershop.com") || u.hostname === "localhost") return u.origin;
  } catch (_) { /* ignora */ }
  return ORIGEM_PADRAO;
}

// Data (AAAA-MM-DD) no fuso do Japão de um timestamp Unix do Stripe
const dataJapao = (unix: number) => new Date(unix * 1000 + 9 * 3600 * 1000).toISOString().slice(0, 10);

const intervaloMeses = (validadeDias: number | null) =>
  Math.min(12, Math.max(1, Math.round((validadeDias || 30) / 30)));

const STATUS_STRIPE: Record<string, string> = {
  active: "ativa",
  trialing: "ativa",
  past_due: "inadimplente",
  unpaid: "inadimplente",
  canceled: "cancelada",
  incomplete_expired: "cancelada",
};

async function clienteDoToken(token: unknown) {
  if (typeof token !== "string" || !/^[0-9a-f-]{36}$/i.test(token)) return null;
  const { data } = await supabase
    .from("telefones_verificados")
    .select("cliente_id, expira_em")
    .eq("token", token)
    .maybeSingle();
  if (!data || new Date(data.expira_em).getTime() < Date.now()) return null;
  const { data: cliente } = await supabase
    .from("clientes")
    .select("id, nome, email, telefone, bloqueado")
    .eq("id", data.cliente_id)
    .maybeSingle();
  return cliente;
}

// Copia o estado da assinatura do Stripe para assinaturas_pacotes
async function gravarDoStripe(assinaturaId: string, sub: Stripe.Subscription) {
  const s = sub as any;
  const status = STATUS_STRIPE[sub.status] ?? null;
  const dados: Record<string, unknown> = {
    stripe_subscription_id: sub.id,
    stripe_customer_id: typeof sub.customer === "string" ? sub.customer : sub.customer?.id,
    cancela_no_fim: !!sub.cancel_at_period_end,
    atualizado_em: new Date().toISOString(),
  };
  if (s.current_period_start) dados.periodo_inicio = dataJapao(s.current_period_start);
  if (s.current_period_end) dados.periodo_fim = dataJapao(s.current_period_end);
  if (status) dados.status = status;
  if (status === "cancelada") dados.cancelada_em = new Date().toISOString();
  await supabase.from("assinaturas_pacotes").update(dados).eq("id", assinaturaId);
}

async function acaoCheckout(body: any) {
  const cliente = await clienteDoToken(body.token);
  if (!cliente) return json({ erro: "token_invalido" }, 401);
  if (cliente.bloqueado) return json({ erro: "cliente_bloqueado" }, 403);

  const pacoteId = limpar(body.pacote_id, 60);
  const { data: pacote } = await supabase
    .from("servicos")
    .select("id, nome, descricao, preco, preco_minimo, validade_dias, ativo, eh_pacote")
    .eq("id", pacoteId)
    .maybeSingle();
  if (!pacote || !pacote.ativo || !pacote.eh_pacote) return json({ erro: "pacote_invalido" }, 404);
  const preco = Math.round(Number(pacote.preco ?? pacote.preco_minimo));
  if (!preco || preco < 100) return json({ erro: "pacote_sem_preco" }, 400);

  const { count: itens } = await supabase
    .from("pacote_itens").select("id", { count: "exact", head: true }).eq("pacote_id", pacote.id);
  if (!itens) return json({ erro: "pacote_sem_itens" }, 400);

  const { data: jaTem } = await supabase
    .from("assinaturas_pacotes")
    .select("id")
    .eq("cliente_id", cliente.id)
    .eq("pacote_id", pacote.id)
    .in("status", ["ativa", "inadimplente"])
    .limit(1);
  if (jaTem?.length) return json({ erro: "ja_assinante" }, 409);

  const { data: anterior } = await supabase
    .from("assinaturas_pacotes")
    .select("stripe_customer_id")
    .eq("cliente_id", cliente.id)
    .not("stripe_customer_id", "is", null)
    .order("criado_em", { ascending: false })
    .limit(1)
    .maybeSingle();

  const email = limpar(body.email, 120) || cliente.email || null;
  const emailValido = email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? email : null;
  const meses = intervaloMeses(pacote.validade_dias);
  const idioma = ["ja", "en", "es"].includes(body.idioma) ? body.idioma : "pt-BR";
  const origem = origemSegura(body.origem);

  const { data: linha, error: erroInsert } = await supabase
    .from("assinaturas_pacotes")
    .insert({ cliente_id: cliente.id, pacote_id: pacote.id, status: "pendente", valor: preco, intervalo_meses: meses, idioma })
    .select("id")
    .single();
  if (erroInsert) throw erroInsert;

  const metadata = { tipo: "pacote_assinatura", assinatura_pacote_id: linha.id, cliente_id: cliente.id, pacote_id: pacote.id };
  const session = await stripe.checkout.sessions.create({
    mode: "subscription",
    ...(anterior?.stripe_customer_id
      ? { customer: anterior.stripe_customer_id }
      : emailValido ? { customer_email: emailValido } : {}),
    locale: idioma === "pt-BR" ? "pt-BR" : idioma,
    line_items: [{
      quantity: 1,
      price_data: {
        currency: "jpy",
        unit_amount: preco,
        recurring: { interval: "month", interval_count: meses },
        product_data: { name: `Kaizen Barber Shop – ${pacote.nome}` },
      },
    }],
    metadata,
    subscription_data: { metadata },
    success_url: `${origem}/?aba=pacotes&pacote_sessao={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origem}/?aba=pacotes&pacote_cancelado=1`,
  });

  await supabase.from("assinaturas_pacotes").update({ stripe_session_id: session.id }).eq("id", linha.id);
  return json({ checkout_url: session.url });
}

async function acaoConfirmar(body: any) {
  const sessionId = limpar(body.session_id, 200);
  if (!sessionId || !sessionId.startsWith("cs_")) return json({ erro: "parametros" }, 400);

  const session = await stripe.checkout.sessions.retrieve(sessionId, { expand: ["subscription"] });
  const assinaturaId = session.metadata?.assinatura_pacote_id;
  if (session.metadata?.tipo !== "pacote_assinatura" || !assinaturaId) return json({ erro: "sessao_invalida" }, 403);
  if (session.status !== "complete" || !session.subscription) return json({ ok: false, pago: false });

  const sub = typeof session.subscription === "string"
    ? await stripe.subscriptions.retrieve(session.subscription)
    : session.subscription;
  await gravarDoStripe(assinaturaId, sub);

  const { data } = await supabase
    .from("assinaturas_pacotes")
    .select("status, periodo_fim, servicos:pacote_id(nome)")
    .eq("id", assinaturaId)
    .single();
  return json({ ok: true, pago: data?.status === "ativa", pacote_nome: (data as any)?.servicos?.nome, periodo_fim: data?.periodo_fim });
}

async function acaoCancelar(body: any) {
  const cliente = await clienteDoToken(body.token);
  if (!cliente) return json({ erro: "token_invalido" }, 401);
  const { data: ass } = await supabase
    .from("assinaturas_pacotes")
    .select("id, stripe_subscription_id, status")
    .eq("id", limpar(body.assinatura_id, 60))
    .eq("cliente_id", cliente.id)
    .maybeSingle();
  if (!ass || !ass.stripe_subscription_id) return json({ erro: "nao_encontrada" }, 404);

  const sub = await stripe.subscriptions.update(ass.stripe_subscription_id, { cancel_at_period_end: true });
  await gravarDoStripe(ass.id, sub);
  return json({ ok: true });
}

async function acaoSincronizar() {
  const amanha = new Date(Date.now() + 9 * 3600 * 1000 + 24 * 3600 * 1000).toISOString().slice(0, 10);
  const { data } = await supabase
    .from("assinaturas_pacotes")
    .select("id, stripe_subscription_id, status, periodo_fim")
    .not("stripe_subscription_id", "is", null)
    .in("status", ["ativa", "inadimplente"]);
  let n = 0;
  for (const a of data ?? []) {
    if (a.status === "ativa" && a.periodo_fim && a.periodo_fim > amanha) continue;
    try {
      const sub = await stripe.subscriptions.retrieve(a.stripe_subscription_id!);
      await gravarDoStripe(a.id, sub);
      n++;
    } catch (e) {
      console.error(`Sincronizar ${a.id}:`, e);
    }
  }
  // Checkouts abandonados há mais de 2 dias
  const doisDias = new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString();
  await supabase.from("assinaturas_pacotes").delete().eq("status", "pendente").lt("criado_em", doisDias);
  return json({ ok: true, sincronizadas: n });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  try {
    if (!Deno.env.get("STRIPE_SECRET_KEY")) return json({ erro: "pagamento_nao_configurado" }, 500);
    const body = await req.json();
    if (body?.acao === "sincronizar") {
      if (req.headers.get("x-cron-secret") !== CRON_SECRET) return json({ erro: "proibido" }, 403);
      return await acaoSincronizar();
    }
    if (body?.acao === "checkout") return await acaoCheckout(body);
    if (body?.acao === "confirmar") return await acaoConfirmar(body);
    if (body?.acao === "cancelar") return await acaoCancelar(body);
    return json({ erro: "acao_invalida" }, 400);
  } catch (erro) {
    console.error(erro);
    return json({ erro: erro instanceof Error ? erro.message : "erro_inesperado" }, 500);
  }
});
