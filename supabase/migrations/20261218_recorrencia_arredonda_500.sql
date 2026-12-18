-- Desconto de 15% (agendou o próximo no dia em que foi atendido): o valor
-- com desconto é arredondado para o múltiplo de ¥500 MAIS PRÓXIMO (troco).
-- Ex.: Corte ¥3.400 -> ¥3.500; Corte + Barba ¥5.525 -> ¥5.500.
-- Aplicado no Supabase como migração "recorrencia_arredonda_500":
--   * private.preco_recorrencia(preco)
--   * public.aplicar_desconto_recorrencia usa a função acima e recalcula
--     quando o serviço é trocado. Mesma regra em Comandas.jsx.
create or replace function private.preco_recorrencia(p_preco numeric)
returns numeric language sql immutable as $$
  select least(p_preco, round(p_preco * 0.85 / 500.0) * 500)
$$;
