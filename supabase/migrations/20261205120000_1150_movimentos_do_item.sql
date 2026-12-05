-- 1150 — "Últimos movimentos" do item volta a funcionar.
--
-- list_ingredient_movements (1026) ordenava o jsonb_agg por `x.created_at`,
-- mas `x` é a coluna jsonb do subselect, não uma tabela: a função dava
-- "missing FROM-clause entry for table x" em todas as chamadas, e a ficha do
-- item no painel (/estoque) mostrava sempre "Ainda sem movimentos nesta loja."
-- Desde 27 Ago nunca mostrou uma entrada, perda, venda ou contagem.
--
-- Mesma assinatura, mesmas permissões, mesmo resultado prometido: só a ordem
-- passa a ler a coluna certa (t.created_at). Forward-only, sem dados tocados.

create or replace function public.list_ingredient_movements(
  p_store_id uuid,
  p_ingredient_id uuid default null,
  p_limit integer default 100
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 500);
  v_result jsonb;
begin
  if (select auth.uid()) is null then
    raise exception 'not_authenticated' using errcode = 'P0020';
  end if;
  if not private.auth_can_store(p_store_id) then
    raise exception 'stock_access_denied' using errcode = 'P0403';
  end if;

  select coalesce(jsonb_agg(t.x order by t.created_at desc), '[]'::jsonb)
  into v_result
  from (
    select
      im.created_at,
      jsonb_build_object(
        'id', im.id,
        'ingredient_id', im.ingredient_id,
        'ingredient_name', i.name,
        'unit', i.unit,
        'delta', im.delta,
        'qty_after', im.qty_after,
        'reason', im.reason,
        'order_id', im.order_id,
        'order_number', o.order_number,
        'note', im.note,
        'created_by', sp.full_name,
        'created_at', im.created_at
      ) as x
    from public.ingredient_movements im
    join public.ingredients i on i.id = im.ingredient_id
    left join public.orders o on o.id = im.order_id
    left join public.staff_profiles sp on sp.user_id = im.created_by
    where im.store_id = p_store_id
      and (p_ingredient_id is null or im.ingredient_id = p_ingredient_id)
    order by im.created_at desc
    limit v_limit
  ) t(created_at, x);

  return v_result;
end;
$$;

revoke all on function public.list_ingredient_movements(uuid, uuid, integer) from public, anon;
grant execute on function public.list_ingredient_movements(uuid, uuid, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- service_role lê e limpa as contagens e as entradas (1147, 1148)
-- ---------------------------------------------------------------------------
-- As duas tabelas nasceram sem SELECT nem DELETE para o service_role (as outras
-- de estoque têm). O suporte não as conseguia consultar pelo servidor e as
-- limpezas dos testes falhavam caladas, deixando lixo e utilizadores por apagar.
-- Continua sem INSERT/UPDATE: só as RPCs escrevem.
grant select, delete on table public.stock_counts to service_role;
grant select, delete on table public.stock_receipts to service_role;

notify pgrst, 'reload schema';
