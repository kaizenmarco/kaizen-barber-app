import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

// Confirmação de telefone por SMS no app público.
//
// Dois passos, chamados pelo site (ClientePublico.jsx):
//   { acao: "enviar",    telefone, idioma, captcha_token }        -> manda o código por SMS
//   { acao: "confirmar", telefone, codigo, nome, email, data_nascimento }
//        -> confere o código, acha/cria o cliente e devolve um "token" que o
//           trigger exigir_telefone_verificado() exige pra aceitar o agendamento.
//
// Provedores do SMS (dez/2026): Telnyx Verify (mesma conta do WhatsApp) e
// Twilio Verify. O 1º código vai pela Telnyx; o "Reenviar código" vai pelo
// outro provedor (ver enviarCodigo). Sem os secrets do Twilio, tudo segue só
// pela Telnyx.
//
// Secrets (Supabase > Edge Functions > Secrets):
//   TELNYX_API_KEY (já usado pelo WhatsApp)
//   TELNYX_VERIFY_PROFILE_ID (opcional — o padrão está logo abaixo)
//   TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_VERIFY_SERVICE_SID (reserva, opcionais)
//   RECAPTCHA_SECRET_KEY (opcional — modo monitor, nunca bloqueia; ver abaixo)

const TELNYX_API_KEY = Deno.env.get("TELNYX_API_KEY");
// Perfil "Kaizen" do Telnyx Verify (Mission Control > Verify > Profiles).
// Não é segredo: sozinho não dá acesso a nada.
const TELNYX_VERIFY_PROFILE_ID = Deno.env.get("TELNYX_VERIFY_PROFILE_ID") ?? "4901a234-fdb5-4e22-927c-ce6f560886f8";
const USA_TELNYX = !!(TELNYX_API_KEY && TELNYX_VERIFY_PROFILE_ID);

const ACCOUNT_SID = Deno.env.get("TWILIO_ACCOUNT_SID");
const AUTH_TOKEN = Deno.env.get("TWILIO_AUTH_TOKEN");
const VERIFY_SID = Deno.env.get("TWILIO_VERIFY_SERVICE_SID");
const USA_TWILIO = !!(ACCOUNT_SID && AUTH_TOKEN && VERIFY_SID);

const RECAPTCHA_SECRET_KEY = Deno.env.get("RECAPTCHA_SECRET_KEY");

// MODO MONITOR (desde 06/10/2026): depois de confirmar 2 clientes reais
// barrados em 4 dias (04/10 e 06/10), e de constatar que o limite de
// agendamentos por cliente no banco (abaixo + trigger
// limitar_agendamentos_sequenciais_anonimo) já fecha sozinho o tipo de
// ataque que aconteceu em 02/10, o captcha PAROU DE BLOQUEAR qualquer
// pessoa. Ele continua calculando e registrando a nota de cada tentativa
// (log "reCAPTCHA"), só que BLOQUEAR_DE_VERDADE fica em false sempre.
const BLOQUEAR_DE_VERDADE = false;
const RECAPTCHA_NOTA_MINIMA = 0.3;

// Mesma lista de países do seletor no site (config/paisesTelefone.js).
// Restringir evita que alguém use a função pra disparar SMS caro pra
// qualquer lugar do mundo à nossa custa.
const PREFIXOS_PERMITIDOS = [
  "81", "55", "51", "63", "84", "1", "351", "591", "595", "54", "86", "82", "977", "62", "66", "34", "44",
];

// Limites de envio de SMS (cada SMS custa dinheiro).
const MAX_POR_TELEFONE_10MIN = 3;
const MAX_POR_TELEFONE_24H = 8;
const MAX_POR_IP_1H = 10;

// Por quanto tempo o telefone confirmado vale neste aparelho, sem pedir
// código de novo (baixado de 365 pra 45 dias depois do ataque de 02/10/2026).
const VALIDADE_TOKEN_DIAS = 45;

const LOCALE_TWILIO: Record<string, string> = { "pt-BR": "pt-BR", en: "en", ja: "ja", es: "es" };

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

// Sempre 200 com { ok, erro } — assim o site lê o motivo direto.
const responder = (corpo: Record<string, unknown>) =>
  new Response(JSON.stringify(corpo), { headers: { ...CORS, "Content-Type": "application/json" } });

const telefoneValido = (tel: string) =>
  /^\+[1-9]\d{7,14}$/.test(tel) && PREFIXOS_PERMITIDOS.some((p) => tel.startsWith(`+${p}`));

const ultimos9 = (tel: string | null) => (tel || "").replace(/\D/g, "").slice(-9);

async function captchaResultado(token: unknown): Promise<{ bloquear: boolean; motivo: string }> {
  if (!RECAPTCHA_SECRET_KEY) return { bloquear: false, motivo: "captcha_nao_configurado" };
  if (typeof token !== "string" || !token) {
    console.log("reCAPTCHA (modo monitor): sem token, deixa passar");
    return { bloquear: false, motivo: "sem_token" };
  }
  try {
    const resp = await fetch("https://www.google.com/recaptcha/api/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret: RECAPTCHA_SECRET_KEY, response: token }),
    });
    const json = await resp.json().catch(() => ({}));
    const resumo = `nota=${json?.score} acao=${json?.action} dominio=${json?.hostname} success=${json?.success} erros=${JSON.stringify(json?.["error-codes"] ?? [])}`;
    const seriaBloqueado = json?.success === true && typeof json?.score === "number" && json.score < RECAPTCHA_NOTA_MINIMA;
    console.log(`reCAPTCHA (modo monitor${seriaBloqueado ? ", BLOQUEARIA se ativo" : ""}):`, resumo);
    return { bloquear: BLOQUEAR_DE_VERDADE && seriaBloqueado, motivo: seriaBloqueado ? "nota_baixa" : "ok" };
  } catch (e) {
    console.error("Erro ao validar reCAPTCHA, deixa passar:", e);
    return { bloquear: false, motivo: "erro_de_rede" };
  }
}

// ---------------------------------------------------------------- Telnyx ---
async function telnyx(caminho: string, corpo: Record<string, unknown>) {
  const resp = await fetch(`https://api.telnyx.com/v2/${caminho}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TELNYX_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ ...corpo, verify_profile_id: TELNYX_VERIFY_PROFILE_ID }),
  });
  const json = await resp.json().catch(() => ({}));
  return { ok: resp.ok, status: resp.status, json };
}

// ---------------------------------------------------------------- Twilio ---
async function twilio(caminho: string, params: Record<string, string>) {
  const resp = await fetch(`https://verify.twilio.com/v2/Services/${VERIFY_SID}/${caminho}`, {
    method: "POST",
    headers: {
      Authorization: "Basic " + btoa(`${ACCOUNT_SID}:${AUTH_TOKEN}`),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(params),
  });
  const json = await resp.json().catch(() => ({}));
  return { ok: resp.ok, status: resp.status, json };
}

type Resultado = "ok" | "telefone_invalido" | "muitas_tentativas" | "falha_envio";
type Provedor = "telnyx" | "twilio";

async function enviarPorTelnyx(telefone: string): Promise<Resultado> {
  const r = await telnyx("verifications/sms", { phone_number: telefone, timeout_secs: 600 });
  if (r.ok) return "ok";
  console.error("Telnyx Verify (enviar):", r.status, JSON.stringify(r.json));
  if (r.status === 429) return "muitas_tentativas";
  return r.status === 422 ? "telefone_invalido" : "falha_envio";
}

async function enviarPorTwilio(telefone: string, idioma: string): Promise<Resultado> {
  const r = await twilio("Verifications", { To: telefone, Channel: "sms", Locale: LOCALE_TWILIO[idioma] || "en" });
  if (r.ok) return "ok";
  console.error("Twilio (enviar):", r.status, r.json);
  // 60200 = número inválido; 60203 = muitas tentativas pro mesmo número
  if (r.json?.code === 60200 || r.json?.code === 21211) return "telefone_invalido";
  if (r.json?.code === 60203) return "muitas_tentativas";
  return "falha_envio";
}

// 1º pedido: Telnyx. "Reenviar código" (outro pedido nos últimos 15 min):
// vai pelo OUTRO provedor, porque quando um SMS não chega quase sempre é a
// rota/operadora daquele provedor que barrou (caso de 03/12/2026: 3 SMS da
// Telnyx recusados pela operadora da cliente). Se o escolhido falhar na
// hora, tenta o outro.
async function enviarCodigo(telefone: string, idioma: string, tentativaAnterior: number): Promise<Resultado> {
  const disponiveis: Provedor[] = [];
  if (USA_TELNYX) disponiveis.push("telnyx");
  if (USA_TWILIO) disponiveis.push("twilio");
  if (disponiveis.length === 0) return "falha_envio";
  const ordem = tentativaAnterior % 2 === 1 && disponiveis.length > 1 ? [...disponiveis].reverse() : disponiveis;

  let resultado: Resultado = "falha_envio";
  for (const provedor of ordem) {
    resultado = provedor === "telnyx" ? await enviarPorTelnyx(telefone) : await enviarPorTwilio(telefone, idioma);
    console.log(`SMS de verificação: tentativa ${tentativaAnterior + 1} por ${provedor} -> ${resultado}`);
    if (resultado === "ok" || resultado === "telefone_invalido") return resultado;
  }
  return resultado;
}

type Conferencia = "aprovado" | "codigo_incorreto" | "codigo_expirado" | "falha_confirmacao";

async function conferirNaTelnyx(telefone: string, codigo: string): Promise<Conferencia> {
  const r = await telnyx(`verifications/by_phone_number/${encodeURIComponent(telefone)}/actions/verify`, { code: codigo });
  if (r.ok) return r.json?.data?.response_code === "accepted" ? "aprovado" : "codigo_incorreto";
  if (r.status === 404) return "codigo_expirado"; // nenhum código pendente na Telnyx
  console.error("Telnyx Verify (confirmar):", r.status, JSON.stringify(r.json));
  return r.status === 422 || r.status === 400 ? "codigo_incorreto" : "falha_confirmacao";
}

async function conferirNoTwilio(telefone: string, codigo: string): Promise<Conferencia> {
  const r = await twilio("VerificationCheck", { To: telefone, Code: codigo });
  if (r.status === 404) return "codigo_expirado";
  if (!r.ok) {
    console.error("Twilio (confirmar):", r.status, r.json);
    return "falha_confirmacao";
  }
  return r.json?.status === "approved" ? "aprovado" : "codigo_incorreto";
}

// O cliente pode ter recebido o código de qualquer um dos dois (1º envio e
// reenvio vão por provedores diferentes): vale se um deles aprovar.
async function conferirCodigo(telefone: string, codigo: string): Promise<Conferencia> {
  const resultados: Conferencia[] = [];
  if (USA_TELNYX) {
    const r = await conferirNaTelnyx(telefone, codigo);
    if (r === "aprovado") return r;
    resultados.push(r);
  }
  if (USA_TWILIO) {
    const r = await conferirNoTwilio(telefone, codigo);
    if (r === "aprovado") return r;
    resultados.push(r);
  }
  if (resultados.includes("codigo_incorreto")) return "codigo_incorreto";
  if (resultados.includes("falha_confirmacao")) return "falha_confirmacao";
  return "codigo_expirado";
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });

  try {
    if (!USA_TELNYX && !USA_TWILIO) {
      console.error("Nenhum provedor de SMS configurado (Telnyx Verify ou Twilio).");
      return responder({ ok: false, erro: "nao_configurado" });
    }

    const corpo = await req.json();
    const acao = corpo?.acao;
    const telefone = String(corpo?.telefone || "").trim();

    if (!telefoneValido(telefone)) {
      return responder({ ok: false, erro: "telefone_invalido" });
    }

    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    if (acao === "enviar") {
      const captcha = await captchaResultado(corpo?.captcha_token);
      if (captcha.bloquear) {
        return responder({ ok: false, erro: "captcha_invalido" });
      }

      const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || null;
      const agora = Date.now();
      const desde = (ms: number) => new Date(agora - ms).toISOString();

      const [{ count: ultimos10min }, { count: ultimas24h }, { count: doIp }, { count: ultimos15min }] = await Promise.all([
        supabase.from("verificacao_telefone_envios").select("id", { count: "exact", head: true })
          .eq("telefone", telefone).gte("criado_em", desde(10 * 60_000)),
        supabase.from("verificacao_telefone_envios").select("id", { count: "exact", head: true })
          .eq("telefone", telefone).gte("criado_em", desde(24 * 3600_000)),
        ip
          ? supabase.from("verificacao_telefone_envios").select("id", { count: "exact", head: true })
              .eq("ip", ip).gte("criado_em", desde(3600_000))
          : Promise.resolve({ count: 0 }),
        supabase.from("verificacao_telefone_envios").select("id", { count: "exact", head: true })
          .eq("telefone", telefone).gte("criado_em", desde(15 * 60_000)),
      ]);

      if ((ultimos10min ?? 0) >= MAX_POR_TELEFONE_10MIN || (ultimas24h ?? 0) >= MAX_POR_TELEFONE_24H || (doIp ?? 0) >= MAX_POR_IP_1H) {
        return responder({ ok: false, erro: "muitas_tentativas" });
      }

      await supabase.from("verificacao_telefone_envios").insert({ telefone, ip });

      const resultado = await enviarCodigo(telefone, corpo?.idioma, ultimos15min ?? 0);
      return resultado === "ok" ? responder({ ok: true }) : responder({ ok: false, erro: resultado });
    }

    if (acao === "confirmar") {
      const codigo = String(corpo?.codigo || "").replace(/\D/g, "");
      const nome = String(corpo?.nome || "").trim();
      const email = String(corpo?.email || "").trim();
      const dataNascimento = corpo?.data_nascimento || null;

      if (!codigo || !nome || !email.includes("@")) {
        return responder({ ok: false, erro: "dados_incompletos" });
      }

      const conferencia = await conferirCodigo(telefone, codigo);
      if (conferencia !== "aprovado") return responder({ ok: false, erro: conferencia });

      // Telefone comprovado. Acha o cliente primeiro pelo telefone (é o dado
      // confirmado agora), depois pelo e-mail; se não existir, cria.
      const alvo = ultimos9(telefone);
      const { data: comTelefone, error: erroBusca } = await supabase
        .from("clientes")
        .select("id, telefone, bloqueado, data_nascimento")
        // Filtra pelos 4 últimos dígitos no banco (a API devolve no máximo
        // 1.000 linhas; hoje há ~700 clientes) e compara os 9 últimos abaixo.
        .ilike("telefone", `%${alvo.slice(-4)}`);
      if (erroBusca) throw erroBusca;

      // Pode haver mais de um cadastro com o mesmo telefone: os duplicados
      // mesclados ficam com bloqueado = true ("[DUPLICADO - mesclado]"). Usa
      // sempre o cadastro ATIVO; só barra se todos estiverem bloqueados (caso
      // de 19/12/2026: cliente digitava o código certo e recebia erro porque o
      // duplicado bloqueado vinha primeiro na lista).
      const preferirAtivo = <T extends { bloqueado: boolean | null }>(lista: T[]) =>
        lista.find((c) => !c.bloqueado) || lista[0] || null;

      let cliente = preferirAtivo((comTelefone || []).filter((c) => ultimos9(c.telefone) === alvo));

      if (!cliente) {
        const { data: porEmail } = await supabase
          .from("clientes")
          .select("id, telefone, bloqueado, data_nascimento")
          .ilike("email", email);
        cliente = preferirAtivo(porEmail || []);
      }

      if (cliente) {
        if (cliente.bloqueado) return responder({ ok: false, erro: "cliente_bloqueado" });
        // Grava o telefone no formato internacional (+país) — é ele que o
        // Admin usa pra abrir o WhatsApp do cliente no país certo.
        await supabase
          .from("clientes")
          .update({
            telefone,
            ...(cliente.data_nascimento || !dataNascimento ? {} : { data_nascimento: dataNascimento }),
          })
          .eq("id", cliente.id);
      } else {
        const { data: novo, error: erroInsert } = await supabase
          .from("clientes")
          .insert({ nome, email, telefone, data_nascimento: dataNascimento })
          .select("id, telefone, bloqueado, data_nascimento")
          .single();
        if (erroInsert) throw erroInsert;
        cliente = novo;
      }

      const expiraEm = new Date(Date.now() + VALIDADE_TOKEN_DIAS * 24 * 3600_000).toISOString();
      const { data: token, error: erroToken } = await supabase
        .from("telefones_verificados")
        .insert({ cliente_id: cliente!.id, telefone, expira_em: expiraEm })
        .select("token")
        .single();
      if (erroToken) throw erroToken;

      return responder({ ok: true, token: token.token, cliente_id: cliente!.id, expira_em: expiraEm });
    }

    return responder({ ok: false, erro: "acao_invalida" });
  } catch (e) {
    console.error("Erro inesperado:", e);
    return responder({ ok: false, erro: "erro_interno" });
  }
});
