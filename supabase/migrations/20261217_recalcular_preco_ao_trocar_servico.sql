-- Trocar o serviço de um agendamento (ex.: Admin > troca rápida de Corte
-- para Corte + Barba) recalcula o preço mantendo o mesmo desconto que já
-- estava aplicado (40% de 1ª visita, cupom etc.). Antes o preço ficava o do
-- serviço antigo. Roda antes dos outros triggers de preço (nome trg_a_).
create or replace function private.recalcular_preco_ao_trocar_servico()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_novo numeric;
  v_antigo numeric;
  v_fator numeric := 1;
begin
  if new.servico_id is not distinct from old.servico_id
     or new.preco_final is distinct from old.preco_final
     or new.status in ('REALIZADO', 'CANCELADO')
     or new.vale_presente_id is not null
     or coalesce(new.origem_pagamento, '') in ('pacote', 'assinatura') then
    return new;
  end if;

  select coalesce(preco, preco_minimo) into v_novo from servicos where id = new.servico_id;
  if v_novo is null or v_novo <= 0 then
    return new;
  end if;
  v_antigo := coalesce(old.preco_antes_desconto, (select coalesce(preco, preco_minimo) from servicos where id = old.servico_id));
  if v_antigo > 0 and old.preco_final is not null then
    v_fator := least(1, old.preco_final / v_antigo);
  end if;

  new.preco_final := round(v_novo * v_fator);
  if old.preco_antes_desconto is not null then
    new.preco_antes_desconto := v_novo;
  end if;
  return new;
end $$;

drop trigger if exists trg_a_preco_ao_trocar_servico on public.agendamentos;
create trigger trg_a_preco_ao_trocar_servico
  before update of servico_id on public.agendamentos
  for each row execute function private.recalcular_preco_ao_trocar_servico();
