-- Desconto de 1ª visita: o valor com desconto é arredondado PARA CIMA para
-- o múltiplo de ¥500 (facilita o troco). Ex.: 40% -> Corte ¥2.400 vira
-- ¥2.500, Corte + Barba ¥3.900 vira ¥4.000. Mesma regra no app
-- (ClientePublico.jsx > precoPrimeiraVisita).
--
-- Aplicado no Supabase como migração "primeira_visita_arredonda_500":
--   * private.preco_primeira_visita(preco, pct)
--   * private.aplicar_desconto_primeira_visita usa a função acima quando o
--     desconto aplicado é o de 1ª visita (cupons continuam sem arredondar)
--   * private.recalcular_preco_ao_trocar_servico usa a mesma regra quando o
--     agendamento tem desconto_primeira_visita
create or replace function private.preco_primeira_visita(p_preco numeric, p_pct int)
returns numeric language sql immutable as $$
  select least(p_preco, ceil(round(p_preco * (100 - p_pct) / 100.0) / 500.0) * 500)
$$;
