-- Confirmação do horário para o CLIENTE (WhatsApp + LINE + e-mail) assim que
-- ele agenda. Antes só a equipe era avisada; quem marcava pelo navegador do
-- Instagram/Facebook fechava a tela e ficava sem nenhum registro do horário.

alter table public.agendamentos
  add column if not exists idioma text,
  add column if not exists confirmacao_enviada_em timestamptz,
  add column if not exists confirmacao_canais text[];

create or replace function public.confirmar_agendamento_cliente()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Só horários de verdade e com antecedência: quem a equipe encaixa na hora
  -- (cliente já na cadeira) não precisa receber mensagem.
  if new.status = 'CANCELADO'
     or new.data_hora < (now() at time zone 'Asia/Tokyo') + interval '30 minutes' then
    return new;
  end if;

  perform net.http_post(
    url := 'https://unnoljaucmqygdrzhppn.supabase.co/functions/v1/confirmar-agendamento-cliente',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-webhook-secret', 'kzn_wh_conf_120deb8a70d791ebe2d040fcce151918'
    ),
    body := jsonb_build_object('agendamento_id', new.id)
  );
  return new;
end;
$$;

drop trigger if exists trg_confirmar_agendamento_cliente on public.agendamentos;
create trigger trg_confirmar_agendamento_cliente
  after insert on public.agendamentos
  for each row execute function public.confirmar_agendamento_cliente();
