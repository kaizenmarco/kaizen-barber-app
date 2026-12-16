import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

// ============================================================================
// confirmar-agendamento-cliente
//
// Manda para o CLIENTE a confirmação do horário que ele acabou de marcar
// (data, hora, serviço e profissional), para ele não depender do app/aba
// do navegador para lembrar. Chamada pelo trigger
// trg_confirmar_agendamento_cliente (AFTER INSERT em agendamentos).
//
// Canais (manda em TODOS os que o cliente tiver, não só no primeiro):
//   - WhatsApp via Telnyx, do número da barbearia, template utilitário
//     "confirmacao_agendamento" (precisa estar aprovado pela Meta em cada
//     idioma; se o idioma do cliente não existir, cai para pt_BR)
//   - LINE, se o cliente vinculou (grátis)
//   - E-mail via Resend, se o cliente tem e-mail (grátis)
//
// Grava em agendamentos.confirmacao_enviada_em / confirmacao_canais o que
// deu certo, para a equipe conseguir conferir.
// ============================================================================

const WEBHOOK_SECRET = "kzn_wh_conf_120deb8a70d791ebe2d040fcce151918";

const TELNYX_API_KEY = Deno.env.get("TELNYX_API_KEY");
const TELNYX_WHATSAPP_FROM = Deno.env.get("TELNYX_WHATSAPP_FROM") ?? "+818097242512";
const TELNYX_MESSAGING_PROFILE_ID =
  Deno.env.get("TELNYX_MESSAGING_PROFILE_ID") ?? "4001a1f6-73b5-4ab7-947d-2716c508611c";
const TEMPLATE_CONFIRMACAO = "confirmacao_agendamento";

const LINE_CHANNEL_ACCESS_TOKEN = Deno.env.get("LINE_CHANNEL_ACCESS_TOKEN");

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY");
const FROM_EMAIL = "Kaizen Barber Shop <agendamentos@notificacoes.kaizenbarbershop.com>";

const LINK_APP = "https://app.kaizenbarbershop.com";

type Idioma = "pt-BR" | "en" | "ja" | "es";

const CODIGO_WHATSAPP: Record<Idioma, string> = { "pt-BR": "pt_BR", en: "en", ja: "ja", es: "es" };
const LOCALE: Record<Idioma, string> = { "pt-BR": "pt-BR", en: "en-US", ja: "ja-JP", es: "es-ES" };

const TEXTOS: Record<Idioma, {
  assunto: (d: string, h: string) => string;
  titulo: string;
  ola: (n: string) => string;
  confirmado: string;
  servico: string;
  data: string;
  horario: string;
  profissional: string;
  rodape: string;
  botao: string;
}> = {
  "pt-BR": {
    assunto: (d, h) => `Agendamento confirmado: ${d} às ${h}`,
    titulo: "Seu horário está confirmado ✅",
    ola: (n) => `Olá ${n}!`,
    confirmado: "Seu agendamento na Kaizen Barber Shop está confirmado:",
    servico: "Serviço",
    data: "Data",
    horario: "Horário",
    profissional: "Profissional",
    rodape: "Se precisar remarcar ou cancelar, é só abrir o app. Até lá!",
    botao: "Ver meu agendamento",
  },
  en: {
    assunto: (d, h) => `Booking confirmed: ${d} at ${h}`,
    titulo: "Your appointment is confirmed ✅",
    ola: (n) => `Hi ${n}!`,
    confirmado: "Your booking at Kaizen Barber Shop is confirmed:",
    servico: "Service",
    data: "Date",
    horario: "Time",
    profissional: "Barber",
    rodape: "If you need to reschedule or cancel, just open the app. See you soon!",
    botao: "View my booking",
  },
  ja: {
    assunto: (d, h) => `ご予約確定：${d} ${h}`,
    titulo: "ご予約が確定しました ✅",
    ola: (n) => `${n} 様`,
    confirmado: "Kaizen Barber Shop のご予約が確定しました。",
    servico: "メニュー",
    data: "日付",
    horario: "時間",
    profissional: "担当",
    rodape: "変更・キャンセルはアプリからお願いします。ご来店をお待ちしております！",
    botao: "予約を確認する",
  },
  es: {
    assunto: (d, h) => `Cita confirmada: ${d} a las ${h}`,
    titulo: "Tu cita está confirmada ✅",
    ola: (n) => `¡Hola ${n}!`,
    confirmado: "Tu cita en Kaizen Barber Shop está confirmada:",
    servico: "Servicio",
    data: "Fecha",
    horario: "Hora",
    profissional: "Profesional",
    rodape: "Si necesitas cambiar o cancelar, solo abre la app. ¡Hasta pronto!",
    botao: "Ver mi cita",
  },
};

function idiomaValido(v: unknown): Idioma {
  return v === "en" || v === "ja" || v === "es" ? v : "pt-BR";
}

function normalizarTelefone(bruto: string | null | undefined): string | null {
  if (!bruto) return null;
  const t = bruto.trim();
  const digitos = t.replace(/\D/g, "");
  if (!digitos) return null;
  if (t.startsWith("+")) return "+" + digitos;
  if (/^0[789]0\d{8}$/.test(digitos)) return "+81" + digitos.slice(1);
  if (/^[789]0\d{8}$/.test(digitos)) return "+81" + digitos;
  return null;
}

function escaparHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}

// data_hora é horário local do Japão gravado sem fuso: lê os números como UTC
// e formata em UTC para não deslocar.
function formatar(dataHora: string, idioma: Idioma) {
  const d = new Date(dataHora.replace(" ", "T").slice(0, 19) + "Z");
  const locale = LOCALE[idioma];
  const data = d.toLocaleDateString(locale, {
    timeZone: "UTC", weekday: idioma === "ja" ? "short" : "long", day: "2-digit", month: "2-digit", year: "numeric",
  });
  const hora = d.toLocaleTimeString("pt-BR", { timeZone: "UTC", hour: "2-digit", minute: "2-digit" });
  return { data, hora };
}

async function enviarWhatsApp(telefone: string, idioma: Idioma, params: string[]): Promise<boolean> {
  if (!TELNYX_API_KEY) {
    console.warn("TELNYX_API_KEY não configurada.");
    return false;
  }
  const tentar = async (codigo: string) => {
    const resp = await fetch("https://api.telnyx.com/v2/messages/whatsapp", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${TELNYX_API_KEY}` },
      body: JSON.stringify({
        from: TELNYX_WHATSAPP_FROM,
        to: telefone,
        messaging_profile_id: TELNYX_MESSAGING_PROFILE_ID,
        whatsapp_message: {
          type: "template",
          template: {
            name: TEMPLATE_CONFIRMACAO,
            language: { policy: "deterministic", code: codigo },
            components: [{ type: "body", parameters: params.map((text) => ({ type: "text", text })) }],
          },
        },
      }),
    });
    if (!resp.ok) console.error(`WhatsApp (${codigo}) falhou:`, resp.status, await resp.text());
    return resp.ok;
  };
  const codigo = CODIGO_WHATSAPP[idioma];
  if (await tentar(codigo)) return true;
  // Template ainda não aprovado nesse idioma -> manda em português.
  return codigo !== "pt_BR" ? await tentar("pt_BR") : false;
}

async function enviarLine(lineUserId: string, texto: string): Promise<boolean> {
  if (!LINE_CHANNEL_ACCESS_TOKEN) return false;
  const resp = await fetch("https://api.line.me/v2/bot/message/push", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${LINE_CHANNEL_ACCESS_TOKEN}` },
    body: JSON.stringify({ to: lineUserId, messages: [{ type: "text", text: texto }] }),
  });
  if (!resp.ok) console.error("LINE falhou:", await resp.text());
  return resp.ok;
}

async function enviarEmail(para: string, assunto: string, html: string): Promise<boolean> {
  if (!RESEND_API_KEY) return false;
  const resp = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: FROM_EMAIL, to: [para], subject: assunto, html }),
  });
  if (!resp.ok) console.error("E-mail falhou:", resp.status, await resp.text());
  return resp.ok;
}

function json(corpo: unknown, status = 200) {
  return new Response(JSON.stringify(corpo), { status, headers: { "Content-Type": "application/json" } });
}

Deno.serve(async (req: Request) => {
  try {
    if (req.headers.get("x-webhook-secret") !== WEBHOOK_SECRET) return json({ error: "não autorizado" }, 401);

    const { agendamento_id, apenas_canais } = await req.json();
    if (!agendamento_id) return json({ error: "agendamento_id ausente" }, 400);
    // apenas_canais: usado só em teste manual (ex: ["email"]) para não disparar tudo.
    const usar = (canal: string) => !Array.isArray(apenas_canais) || apenas_canais.includes(canal);

    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: ag, error } = await supabase
      .from("agendamentos")
      .select(`id, data_hora, status, idioma, confirmacao_enviada_em,
               clientes ( nome, telefone, email, line_user_id ),
               servicos ( nome ),
               profissionais ( nome )`)
      .eq("id", agendamento_id)
      .single();

    if (error || !ag) {
      console.error("Agendamento não encontrado:", error);
      return json({ error: "agendamento não encontrado" }, 404);
    }
    if (ag.status === "CANCELADO" && !apenas_canais) return json({ ok: false, motivo: "cancelado" });
    if (ag.confirmacao_enviada_em && !apenas_canais) return json({ ok: false, motivo: "ja_enviado" });

    const cliente = (ag as any).clientes ?? {};
    const servico = (ag as any).servicos?.nome ?? "-";
    const profissional = ((ag as any).profissionais?.nome ?? "Kaizen").trim();
    const idioma = idiomaValido(ag.idioma);
    const tx = TEXTOS[idioma];
    const primeiroNome = String(cliente.nome ?? "").trim().split(/\s+/)[0] || "cliente";
    const { data, hora } = formatar(String(ag.data_hora), idioma);

    const canais: string[] = [];

    const telefone = normalizarTelefone(cliente.telefone);
    if (telefone && usar("whatsapp")) {
      if (await enviarWhatsApp(telefone, idioma, [primeiroNome, servico, data, hora, profissional])) canais.push("whatsapp");
    }

    if (cliente.line_user_id && usar("line")) {
      const texto =
        `${tx.ola(primeiroNome)}\n${tx.confirmado}\n\n` +
        `✂️ ${tx.servico}: ${servico}\n📅 ${tx.data}: ${data}\n🕐 ${tx.horario}: ${hora}\n💈 ${tx.profissional}: ${profissional}\n\n` +
        `${tx.rodape}\n${LINK_APP}`;
      if (await enviarLine(cliente.line_user_id, texto)) canais.push("line");
    }

    const email = String(cliente.email ?? "").trim();
    if (email.includes("@") && usar("email")) {
      const linha = (rotulo: string, valor: string) =>
        `<tr><td style="padding:6px 0;color:#666;">${rotulo}</td><td style="padding:6px 0;font-weight:bold;">${escaparHtml(valor)}</td></tr>`;
      const html = `
        <div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;color:#1a1a1a;">
          <h2 style="color:#d4af37;">${tx.titulo}</h2>
          <p style="font-size:16px;">${escaparHtml(tx.ola(primeiroNome))}<br>${tx.confirmado}</p>
          <table style="width:100%;border-collapse:collapse;margin:16px 0;">
            ${linha(tx.servico, servico)}${linha(tx.data, data)}${linha(tx.horario, hora)}${linha(tx.profissional, profissional)}
          </table>
          <p><a href="${LINK_APP}" style="display:inline-block;background:#d4af37;color:#1a1a1a;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:bold;">${tx.botao}</a></p>
          <p style="font-size:13px;color:#666;">${tx.rodape}</p>
        </div>`;
      if (await enviarEmail(email, tx.assunto(data, hora), html)) canais.push("email");
    }

    if (canais.length && !apenas_canais) {
      await supabase
        .from("agendamentos")
        .update({ confirmacao_enviada_em: new Date().toISOString(), confirmacao_canais: canais })
        .eq("id", agendamento_id);
    }

    console.log(`Confirmação ${agendamento_id}: ${canais.join(", ") || "nenhum canal"}`);
    return json({ ok: canais.length > 0, canais });
  } catch (e) {
    console.error("Erro inesperado:", e);
    return json({ error: String(e) }, 500);
  }
});
