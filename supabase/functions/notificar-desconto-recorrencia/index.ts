import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

// Segredo compartilhado só entre o trigger do Postgres e esta função.
const WEBHOOK_SECRET = "kzn_wh_desc15_01ab7fadfd1cd3ce507840650a2c9645";

// ---------------------------------------------------------------------------
// Canais, em ordem de prioridade:
//   1. LINE (se o cliente vinculou)
//   2. WhatsApp via Telnyx, saindo do número da barbearia +81 80 9724 2512
//      (coexistência com o app WhatsApp Business), template
//      "desconto_15_pos_visita" (pt_BR)
// (A reserva pelo WhatsApp do Twilio foi tirada em dez/2026: a Telnyx já
// provou que funciona e a conta Twilio vai ser desligada.)
// ---------------------------------------------------------------------------

const TELNYX_API_KEY = Deno.env.get("TELNYX_API_KEY");
const TELNYX_WHATSAPP_FROM = Deno.env.get("TELNYX_WHATSAPP_FROM") ?? "+818097242512";
// A Telnyx exige o perfil de mensagens explícito para números WhatsApp em coexistência
// (sem ele retorna erro 10004 "Invalid source number").
const TELNYX_MESSAGING_PROFILE_ID =
  Deno.env.get("TELNYX_MESSAGING_PROFILE_ID") ?? "4001a1f6-73b5-4ab7-947d-2716c508611c";
const TELNYX_TEMPLATE_DESCONTO = "desconto_15_pos_visita";

const LINE_CHANNEL_ACCESS_TOKEN = Deno.env.get("LINE_CHANNEL_ACCESS_TOKEN");

const MENSAGEM_DESCONTO_LINE =
  "Obrigado pela sua visita hoje na Kaizen Barber Shop, espero que tenha gostado do serviço realizado! Garanta 15% de Desconto se fizer o próximo agendamento ainda hoje, Deus te abençoe: https://app.kaizenbarbershop.com";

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

async function enviarPorLine(lineUserId: string): Promise<boolean> {
  if (!LINE_CHANNEL_ACCESS_TOKEN) return false;
  const resp = await fetch("https://api.line.me/v2/bot/message/push", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${LINE_CHANNEL_ACCESS_TOKEN}` },
    body: JSON.stringify({ to: lineUserId, messages: [{ type: "text", text: MENSAGEM_DESCONTO_LINE }] }),
  });
  if (!resp.ok) {
    console.error("LINE falhou:", await resp.text());
    return false;
  }
  return true;
}

async function enviarPorTelnyx(telefone: string): Promise<boolean> {
  if (!TELNYX_API_KEY) {
    console.warn("TELNYX_API_KEY não configurada.");
    return false;
  }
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
          name: TELNYX_TEMPLATE_DESCONTO,
          language: { policy: "deterministic", code: "pt_BR" },
        },
      },
    }),
  });
  if (!resp.ok) {
    console.error("Telnyx WhatsApp falhou:", resp.status, await resp.text());
    return false;
  }
  return true;
}

function json(corpo: unknown, status = 200) {
  return new Response(JSON.stringify(corpo), { status, headers: { "Content-Type": "application/json" } });
}

Deno.serve(async (req: Request) => {
  try {
    if (req.headers.get("x-webhook-secret") !== WEBHOOK_SECRET) {
      return json({ error: "não autorizado" }, 401);
    }

    const { agendamento_id, telefone_teste } = await req.json();

    if (telefone_teste) {
      const tel = normalizarTelefone(telefone_teste);
      if (!tel) return json({ ok: false, motivo: "telefone_invalido" }, 400);
      const ok = await enviarPorTelnyx(tel);
      return json({ ok, canal: "whatsapp_telnyx", teste: true });
    }

    if (!agendamento_id) return json({ error: "agendamento_id ausente" }, 400);

    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: agendamento, error } = await supabase
      .from("agendamentos")
      .select(`id, clientes ( nome, telefone, line_user_id )`)
      .eq("id", agendamento_id)
      .single();

    if (error || !agendamento) {
      console.error("Erro ao buscar agendamento:", error);
      return json({ error: "agendamento não encontrado" }, 404);
    }

    const cliente = (agendamento as any).clientes;

    if (cliente?.line_user_id && (await enviarPorLine(cliente.line_user_id))) {
      return json({ ok: true, canal: "line" });
    }

    const telefone = normalizarTelefone(cliente?.telefone);
    if (!telefone) {
      console.warn("Cliente sem telefone válido:", agendamento_id);
      return json({ ok: false, motivo: "telefone_invalido" });
    }

    if (await enviarPorTelnyx(telefone)) return json({ ok: true, canal: "whatsapp_telnyx" });

    return json({ ok: false, motivo: "todos_os_canais_falharam" }, 502);
  } catch (e) {
    console.error("Erro inesperado:", e);
    return json({ error: String(e) }, 500);
  }
});
