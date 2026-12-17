-- ============================================================================
-- Pacotes por assinatura (cartão de crédito, cobrança recorrente no Stripe)
--
-- Os pacotes continuam sendo cadastrados em Cadastros > Pacotes > Meus
-- Pacotes (tabela servicos, eh_pacote = true). O que muda:
--
--   * pacote_itens: quais serviços o pacote dá direito e quantos por período
--     (quantidade null = ilimitado). Ex.: Combo = Corte x2 + Barba x2.
--   * O período de cobrança sai da validade do pacote: 30 dias = todo mês,
--     60 dias = a cada 2 meses.
--   * assinaturas_pacotes: a assinatura do cliente (Stripe). O período vigente
--     [periodo_inicio, periodo_fim) vem do Stripe e é atualizado a cada
--     renovação (função pacote-assinatura, ação "sincronizar", via pg_cron).
--   * Na reserva o banco aplica o pacote sozinho (trigger trg_zzzz_pacote_
--     assinatura, depois do vale presente):
--       - serviço incluído e com sessão sobrando -> sai de graça;
--       - serviço maior que contém um serviço do pacote (ex.: pacote de Corte
--         e o cliente marca "Corte + Barba") -> usa a sessão e cobra só a
--         diferença;
--       - não acumula com 1ª visita (40%), cupom, promoção nem os 15% de
--         retorno no mesmo dia.
--     A sessão conta pela DATA DO ATENDIMENTO dentro do período pago. Cancelou
--     -> a sessão volta. Faltou -> a sessão é perdida.
--   * Não vale para agendamento feito para outra pessoa ("Atendimento para:").
-- ============================================================================

create table if not exists public.pacote_itens (
  id uuid primary key default gen_random_uuid(),
  pacote_id uuid not null references public.servicos(id) on delete cascade,
  servico_id uuid not null references public.servicos(id),
  quantidade int check (quantidade is null or quantidade > 0),
  unique (pacote_id, servico_id)
);

alter table public.pacote_itens enable row level security;
drop policy if exists staff_acesso_total on public.pacote_itens;
create policy staff_acesso_total on public.pacote_itens for all to authenticated
  using (private.eh_staff()) with check (private.eh_staff());
drop policy if exists publico_le_itens on public.pacote_itens;
create policy publico_le_itens on public.pacote_itens for select to anon using (true);

create table if not exists public.assinaturas_pacotes (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid not null references public.clientes(id) on delete cascade,
  pacote_id uuid not null references public.servicos(id),
  status text not null default 'pendente' check (status in ('pendente', 'ativa', 'inadimplente', 'cancelada')),
  cancela_no_fim boolean not null default false,
  valor numeric,
  intervalo_meses int not null default 1 check (intervalo_meses between 1 and 12),
  periodo_inicio date,
  periodo_fim date,
  metodo_pagamento text not null default 'cartao' check (metodo_pagamento in ('cartao', 'dinheiro', 'outro')),
  stripe_subscription_id text unique,
  stripe_customer_id text,
  stripe_session_id text unique,
  idioma text,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  cancelada_em timestamptz
);

create index if not exists assinaturas_pacotes_cliente_idx on public.assinaturas_pacotes (cliente_id, status);

alter table public.assinaturas_pacotes enable row level security;
drop policy if exists staff_acesso_total on public.assinaturas_pacotes;
create policy staff_acesso_total on public.assinaturas_pacotes for all to authenticated
  using (private.eh_staff()) with check (private.eh_staff());

alter table public.agendamentos
  add column if not exists assinatura_pacote_id uuid references public.assinaturas_pacotes(id) on delete set null,
  add column if not exists pacote_itens_usados uuid[];

create index if not exists agendamentos_assinatura_pacote_idx on public.agendamentos (assinatura_pacote_id) where assinatura_pacote_id is not null;

-- Itens dos pacotes que já existem
insert into public.pacote_itens (pacote_id, servico_id, quantidade)
select p.id, s.id, x.qtd
  from (values
    ('Pacote 2 Cortes Quinzenal', 'Corte', 2),
    ('Pacote 4 Cortes Semanal',   'Corte', 4),
    ('Pacote Barba Ilimitada',    'Barba', null),
    ('Pacote Combo',              'Corte', 2),
    ('Pacote Combo',              'Barba', 2)
  ) as x(pacote, servico, qtd)
  join public.servicos p on p.nome = x.pacote and p.eh_pacote
  join public.servicos s on s.nome = x.servico and not coalesce(s.eh_pacote, false) and s.ativo
on conflict (pacote_id, servico_id) do nothing;

-- ---------------------------------------------------------------------------
-- Sessões já usadas no período (por serviço), sem contar um agendamento.
-- ---------------------------------------------------------------------------
create or replace function private.pacote_usos(p_assinatura uuid, p_inicio date, p_fim date, p_ignorar uuid default null)
returns table (servico_id uuid, usados int)
language sql stable security definer set search_path = public as $$
  select u.servico_id, count(*)::int
    from agendamentos a
    cross join lateral unnest(a.pacote_itens_usados) as u(servico_id)
   where a.assinatura_pacote_id = p_assinatura
     and a.status <> 'CANCELADO'
     and a.data_hora::date >= p_inicio
     and a.data_hora::date < p_fim
     and (p_ignorar is null or a.id <> p_ignorar)
   group by u.servico_id
$$;

-- ---------------------------------------------------------------------------
-- Aplica o pacote na reserva. Roda por último entre os BEFORE triggers.
-- ---------------------------------------------------------------------------
create or replace function private.aplicar_pacote_assinatura()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_ass assinaturas_pacotes;
  v_pacote_nome text;
  v_serv record;
  v_partes text[];
  v_parte text;
  v_item record;
  v_usados uuid[];
  v_valor_coberto numeric;
  v_preco numeric;
  v_data date := new.data_hora::date;
  v_tinha boolean := false;
  v_nota text;
begin
  if tg_op = 'UPDATE' then
    if new.servico_id is not distinct from old.servico_id
       and new.data_hora is not distinct from old.data_hora
       and new.cliente_id is not distinct from old.cliente_id then
      return new;
    end if;
    v_tinha := old.assinatura_pacote_id is not null;
    new.assinatura_pacote_id := null;
    new.pacote_itens_usados := null;
  end if;

  if new.status = 'CANCELADO'
     or new.vale_presente_id is not null
     or new.origem_pagamento = 'assinatura'
     or coalesce(new.observacoes, '') like '%Atendimento para:%' then
    return new;
  end if;

  select s.id, s.nome, coalesce(s.preco, s.preco_minimo) as preco into v_serv
    from servicos s where s.id = new.servico_id;
  if v_serv.id is null then
    return new;
  end if;
  v_preco := coalesce(v_serv.preco, new.preco_final, 0);

  -- Partes do serviço: "Corte + Barba" -> {Corte, Barba}
  v_partes := array(select trim(p) from unnest(string_to_array(v_serv.nome, '+')) p where trim(p) <> '');

  for v_ass in
    select * from assinaturas_pacotes
     where cliente_id = new.cliente_id
       and status = 'ativa'
       and periodo_inicio is not null and periodo_fim is not null
       and v_data >= periodo_inicio and v_data < periodo_fim
     order by criado_em
     for update
  loop
    v_usados := '{}';
    v_valor_coberto := 0;

    -- 1) O próprio serviço está no pacote
    select i.servico_id, coalesce(s.preco, s.preco_minimo) as preco into v_item
      from pacote_itens i
      join servicos s on s.id = i.servico_id
      left join private.pacote_usos(v_ass.id, v_ass.periodo_inicio, v_ass.periodo_fim, new.id) u on u.servico_id = i.servico_id
     where i.pacote_id = v_ass.pacote_id and i.servico_id = new.servico_id
       and (i.quantidade is null or coalesce(u.usados, 0) < i.quantidade);
    if v_item.servico_id is not null then
      v_usados := array[v_item.servico_id];
      v_valor_coberto := v_preco;
    elsif array_length(v_partes, 1) > 1 then
      -- 2) Serviço composto: usa as partes que o pacote cobre
      foreach v_parte in array v_partes loop
        select i.servico_id, coalesce(s.preco, s.preco_minimo) as preco into v_item
          from pacote_itens i
          join servicos s on s.id = i.servico_id
          left join private.pacote_usos(v_ass.id, v_ass.periodo_inicio, v_ass.periodo_fim, new.id) u on u.servico_id = i.servico_id
         where i.pacote_id = v_ass.pacote_id
           and lower(trim(s.nome)) = lower(v_parte)
           and not (i.servico_id = any(v_usados))
           and (i.quantidade is null or coalesce(u.usados, 0) < i.quantidade)
         limit 1;
        if v_item.servico_id is not null then
          v_usados := v_usados || v_item.servico_id;
          v_valor_coberto := v_valor_coberto + coalesce(v_item.preco, 0);
        end if;
      end loop;
    end if;

    if array_length(v_usados, 1) > 0 then
      select nome into v_pacote_nome from servicos where id = v_ass.pacote_id;
      new.assinatura_pacote_id := v_ass.id;
      new.pacote_itens_usados := v_usados;
      new.origem_pagamento := 'pacote';
      new.preco_antes_desconto := v_preco;
      new.preco_final := greatest(0, v_preco - v_valor_coberto);
      new.desconto_primeira_visita := false;
      new.cupom_fidelidade_id := null;
      new.promocao_id := null;
      new.elegivel_desconto_recorrencia := false;

      v_nota := '📦 ' || coalesce(v_pacote_nome, 'Pacote');
      if new.preco_final > 0 then
        v_nota := v_nota || ' — cobrar diferença ¥' || new.preco_final::int;
      end if;
      if coalesce(new.observacoes, '') not like '%📦%' then
        new.observacoes := v_nota || coalesce(' | ' || nullif(new.observacoes, ''), '');
      end if;
      return new;
    end if;
  end loop;

  -- Remarcou para fora do período / sem sessão: volta a ser cobrado normal
  if v_tinha then
    new.origem_pagamento := 'avulso';
    new.preco_final := coalesce(old.preco_antes_desconto, v_preco);
    new.observacoes := nullif(regexp_replace(coalesce(new.observacoes, ''), '^📦[^|]*(\| )?', ''), '');
  end if;
  return new;
end $$;

drop trigger if exists trg_zzzz_pacote_assinatura on public.agendamentos;
create trigger trg_zzzz_pacote_assinatura
  before insert or update of servico_id, data_hora, cliente_id on public.agendamentos
  for each row execute function private.aplicar_pacote_assinatura();

-- ---------------------------------------------------------------------------
-- Leitura para o cliente (com o comprovante do telefone verificado)
-- ---------------------------------------------------------------------------
create or replace function public.meus_pacotes(p_token uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_cliente uuid;
begin
  select cliente_id into v_cliente from telefones_verificados where token = p_token and expira_em > now();
  if v_cliente is null then
    return jsonb_build_object('ok', false, 'erro', 'token_invalido');
  end if;

  return jsonb_build_object('ok', true, 'assinaturas', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', a.id,
      'pacote_id', a.pacote_id,
      'pacote_nome', p.nome,
      'status', a.status,
      'cancela_no_fim', a.cancela_no_fim,
      'valor', a.valor,
      'intervalo_meses', a.intervalo_meses,
      'periodo_inicio', a.periodo_inicio,
      'periodo_fim', a.periodo_fim,
      'itens', coalesce((
        select jsonb_agg(jsonb_build_object(
          'servico_id', i.servico_id,
          'servico_nome', s.nome,
          'quantidade', i.quantidade,
          'usados', coalesce(u.usados, 0)
        ) order by s.nome)
          from pacote_itens i
          join servicos s on s.id = i.servico_id
          left join private.pacote_usos(a.id, a.periodo_inicio, a.periodo_fim) u on u.servico_id = i.servico_id
         where i.pacote_id = a.pacote_id), '[]'::jsonb)
    ) order by a.criado_em desc)
      from assinaturas_pacotes a
      join servicos p on p.id = a.pacote_id
     where a.cliente_id = v_cliente
       and a.status in ('ativa', 'inadimplente')
  ), '[]'::jsonb));
end $$;

revoke all on function public.meus_pacotes(uuid) from public;
grant execute on function public.meus_pacotes(uuid) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Lista para o Admin (Cadastros > Pacotes > Venda de Pacotes)
-- ---------------------------------------------------------------------------
create or replace function public.pacotes_assinaturas_admin()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not private.eh_staff() then
    raise exception 'SEM_PERMISSAO';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', a.id,
      'cliente_id', a.cliente_id,
      'cliente_nome', c.nome,
      'cliente_telefone', c.telefone,
      'pacote_nome', p.nome,
      'status', a.status,
      'cancela_no_fim', a.cancela_no_fim,
      'valor', a.valor,
      'intervalo_meses', a.intervalo_meses,
      'metodo_pagamento', a.metodo_pagamento,
      'periodo_inicio', a.periodo_inicio,
      'periodo_fim', a.periodo_fim,
      'criado_em', a.criado_em,
      'itens', coalesce((
        select jsonb_agg(jsonb_build_object(
          'servico_nome', s.nome,
          'quantidade', i.quantidade,
          'usados', coalesce(u.usados, 0)
        ) order by s.nome)
          from pacote_itens i
          join servicos s on s.id = i.servico_id
          left join private.pacote_usos(a.id, a.periodo_inicio, a.periodo_fim) u on u.servico_id = i.servico_id
         where i.pacote_id = a.pacote_id), '[]'::jsonb)
    ) order by (a.status = 'ativa') desc, a.criado_em desc)
      from assinaturas_pacotes a
      join clientes c on c.id = a.cliente_id
      join servicos p on p.id = a.pacote_id
     where a.status <> 'pendente'
  ), '[]'::jsonb);
end $$;

revoke all on function public.pacotes_assinaturas_admin() from public, anon;
grant execute on function public.pacotes_assinaturas_admin() to authenticated;

-- ---------------------------------------------------------------------------
-- Renovação: de hora em hora confere no Stripe as assinaturas cujo período
-- está acabando (ou com pagamento pendente) e atualiza o período.
-- ---------------------------------------------------------------------------
create or replace function private.sincronizar_pacotes_assinatura()
returns void language plpgsql security definer set search_path = public, extensions as $$
begin
  if not exists (
    select 1 from assinaturas_pacotes
     where stripe_subscription_id is not null
       and status in ('ativa', 'inadimplente')
       and (status = 'inadimplente' or periodo_fim is null
            or periodo_fim <= ((now() at time zone 'Asia/Tokyo')::date + 1))
  ) then
    return;
  end if;
  perform net.http_post(
    url := 'https://unnoljaucmqygdrzhppn.supabase.co/functions/v1/pacote-assinatura',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', 'kzn_pac_c4e1f09a7b3d4e8f9a215c6d7e8f3b21'),
    body := jsonb_build_object('acao', 'sincronizar')
  );
end $$;

select cron.unschedule('sincronizar-pacotes-assinatura')
 where exists (select 1 from cron.job where jobname = 'sincronizar-pacotes-assinatura');
select cron.schedule('sincronizar-pacotes-assinatura', '7 * * * *', $$select private.sincronizar_pacotes_assinatura()$$);

-- ---------------------------------------------------------------------------
-- Aplicado depois (migrações pacotes_venda_balcao e meus_pacotes_metodo):
--   * public.vender_pacote_balcao(cliente, pacote, forma, registrar_caixa):
--     venda em dinheiro/PayPay/maquininha no Admin. Libera 1 período (emenda
--     no fim do período atual, se ainda houver) e lança a entrada no caixa.
--   * public.encerrar_pacote_balcao(id): encerra venda lançada por engano.
--   * private.sincronizar_pacotes_assinatura também encerra os períodos de
--     balcão vencidos.
--   * meus_pacotes devolve metodo_pagamento.
--   * Combo: Corte x2 + Corte e Barba x2 (planos_assinatura "Plano Mensal"
--     desativado; a aba antiga "Assinatura" saiu do app).
-- Ver o SQL completo no histórico de migrações do Supabase.
-- ---------------------------------------------------------------------------
