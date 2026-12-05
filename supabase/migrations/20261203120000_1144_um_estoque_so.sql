-- 1144 — Um estoque só. A ficha técnica manda.
--
-- Até aqui havia três sítios com cara de estoque:
--   · Cardápio → "Controlar estoque" gravava menu_items.track_stock/stock_qty,
--     colunas obsoletas desde a F6 que a venda já não lia. Ao criar um produto o
--     número era copiado para cada loja, e um gatilho de Junho ainda vivo
--     (set_available_on_stock) escondia o produto nas DUAS lojas se se
--     guardasse 0 — e não o trazia de volta.
--   · Estoque → Produtos: store_items.track_stock, um saldo por produto.
--   · Estoque → Ingredientes: o que de facto baixa, pela ficha técnica.
--
-- A partir daqui só existe o terceiro. Tudo o que se conta é um item de
-- estoque (`ingredients`). Uma bebida conta-se como item próprio que a venda
-- gasta um a um ("Coca-Cola · Zero"). A ficha técnica diz quanto gasta cada
-- produto, cada variante e — novo — cada extra ("+ Macon").
--
-- E muda uma regra (CLAUDE.md §1, regra 1): a contagem deixa de recusar
-- vendas. Uma contagem errada (o sistema diz 0, há carne no frigorífico) não
-- pode parar o balcão nem fazer falhar a confirmação de um M-Pesa já pago. O
-- saldo pode ficar negativo — e negativo quer dizer "a contagem está errada,
-- conta já", visível no painel e registado no event_log. O que impede vender o
-- que não há é o cardápio: com o saldo a zero, o produto sai do site e do
-- WhatsApp antes de o cliente pagar; no balcão aparece com aviso.
--
-- Portável: estrutura e regras, sem dados de nenhuma loja. O que é desta casa
-- (fichas, fotos, o bacon que afinal é macon) fica na 1145.
-- Forward-only e idempotente.

-- ---------------------------------------------------------------------------
-- 1. Colunas novas
-- ---------------------------------------------------------------------------

-- Foto e grupo de cada item de estoque: o ecrã é de cartões, e um cartão sem
-- foto obriga a ler. O grupo arruma Carnes / Bebidas / Sobremesas.
alter table public.ingredients
  add column if not exists photo_url text,
  add column if not exists group_name text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'ingredients_photo_url_len'
  ) then
    alter table public.ingredients
      add constraint ingredients_photo_url_len check (photo_url is null or length(photo_url) <= 500);
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'ingredients_group_name_len'
  ) then
    alter table public.ingredients
      add constraint ingredients_group_name_len check (group_name is null or length(group_name) <= 40);
  end if;
end;
$$;

comment on column public.ingredients.photo_url is
  'Foto do cartão no Estoque (1144). Caminho /assets/… ou URL https do bucket de fotos.';
comment on column public.ingredients.group_name is
  'Grupo dos cartões no Estoque (1144): Carnes, Bebidas, Sobremesas… Texto livre, da casa.';

-- Ficha técnica do extra: "+ Macon" gasta N fatias de Macon. Um extra gasta um
-- item de estoque — é o caso real; dois itens num extra seria um produto.
alter table public.menu_addons
  add column if not exists ingredient_id uuid references public.ingredients(id) on delete set null,
  add column if not exists ingredient_qty integer not null default 1;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'menu_addons_ingredient_qty_check'
  ) then
    alter table public.menu_addons
      add constraint menu_addons_ingredient_qty_check check (ingredient_qty > 0);
  end if;
end;
$$;

create index if not exists menu_addons_ingredient_idx
  on public.menu_addons (ingredient_id)
  where ingredient_id is not null;

comment on column public.menu_addons.ingredient_id is
  'Item de estoque que este extra gasta (1144). Null = o extra não mexe no estoque.';

-- ---------------------------------------------------------------------------
-- 2. O saldo pode ficar negativo
--
-- DECISÃO: negativo em vez de recusar. Recusar transformava um erro de
-- contagem numa venda perdida (ou num M-Pesa pago sem pedido). Negativo é
-- honesto: a venda aconteceu, a contagem é que está atrasada.
-- ---------------------------------------------------------------------------
alter table public.store_ingredients drop constraint if exists store_ingredients_qty_check;
alter table public.ingredient_movements drop constraint if exists ingredient_movements_qty_after_check;

-- O alerta de "acabou" dispara quando se ATRAVESSA o zero, não em cada venda
-- feita com o saldo já negativo — senão o painel de alertas vira ruído.
create or replace function private.record_ingredient_movement(
  p_store_id uuid,
  p_ingredient_id uuid,
  p_delta integer,
  p_reason text,
  p_order_id uuid default null,
  p_note text default null,
  p_qty_after integer default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_movement_id uuid;
  v_row record;
  v_qty_after integer := p_qty_after;
  v_qty_before integer;
begin
  if p_delta = 0 then
    return null;
  end if;

  select si.qty, si.low_qty, si.track, i.name, i.unit
  into v_row
  from public.store_ingredients si
  join public.ingredients i on i.id = si.ingredient_id
  where si.store_id = p_store_id
    and si.ingredient_id = p_ingredient_id;

  if not found then
    raise exception 'store_ingredient_not_found' using errcode = 'P0404';
  end if;

  v_qty_after := coalesce(v_qty_after, v_row.qty);
  v_qty_before := v_qty_after - p_delta;

  insert into public.ingredient_movements (
    store_id, ingredient_id, delta, qty_after, reason, order_id, note, created_by
  ) values (
    p_store_id,
    p_ingredient_id,
    p_delta,
    v_qty_after,
    p_reason,
    p_order_id,
    nullif(btrim(coalesce(p_note, '')), ''),
    (select auth.uid())
  )
  returning id into v_movement_id;

  -- Best-effort: o alerta nunca pode reverter a venda que o gerou.
  if p_delta < 0 and v_row.track then
    if v_qty_after <= 0 and v_qty_before > 0 then
      insert into public.event_log (order_id, store_id, actor_user_id, type, payload)
      values (
        p_order_id, p_store_id, (select auth.uid()), 'ingredient.out',
        jsonb_build_object(
          'ingredient_id', p_ingredient_id, 'ingredient_name', v_row.name,
          'unit', v_row.unit, 'qty', v_qty_after, 'low_qty', v_row.low_qty,
          'movement_id', v_movement_id, 'reason', p_reason
        )
      );
    elsif v_qty_after > 0 and v_row.low_qty > 0 and v_qty_after <= v_row.low_qty then
      insert into public.event_log (order_id, store_id, actor_user_id, type, payload)
      values (
        p_order_id, p_store_id, (select auth.uid()), 'ingredient.low',
        jsonb_build_object(
          'ingredient_id', p_ingredient_id, 'ingredient_name', v_row.name,
          'unit', v_row.unit, 'qty', v_qty_after, 'low_qty', v_row.low_qty,
          'movement_id', v_movement_id, 'reason', p_reason
        )
      );
    end if;
  end if;

  return v_movement_id;
end;
$$;

revoke all on function private.record_ingredient_movement(uuid, uuid, integer, text, uuid, text, integer)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. O que um pedido gasta: ficha do produto + da variante + dos extras
--
-- Os extras vivem em order_items.addons como fotografia {name, price_cents}
-- (1077). Resolve-se pelo nome, no produto da linha — como a variante já se
-- resolve pelo variant_name_snapshot. Corre no momento da venda, que é o
-- momento em que a fotografia e o cardápio coincidem.
-- ---------------------------------------------------------------------------
create or replace function private.order_line_ingredient_needs(p_order_id uuid)
returns table (order_item_id uuid, ingredient_id uuid, qty integer)
language sql
stable
security definer
set search_path = ''
as $$
  select oi.id, r.ingredient_id, (r.qty * oi.qty)::integer
  from public.order_items oi
  join public.recipe_items r on r.menu_item_id = oi.menu_item_id
  left join public.menu_item_variants mv
    on mv.menu_item_id = oi.menu_item_id
   and mv.name = oi.variant_name_snapshot
  where oi.order_id = p_order_id
    and oi.menu_item_id is not null
    and (r.variant_id is null or r.variant_id = mv.id)
  union all
  select oi.id, a.ingredient_id, (a.ingredient_qty * oi.qty)::integer
  from public.order_items oi
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(oi.addons) = 'array' then oi.addons else '[]'::jsonb end
  ) e(value)
  cross join lateral (
    select ma.ingredient_id, ma.ingredient_qty
    from public.menu_addons ma
    where ma.menu_item_id = oi.menu_item_id
      and lower(btrim(ma.name)) = lower(btrim(e.value ->> 'name'))
    order by ma.active desc, ma.created_at
    limit 1
  ) a
  where oi.order_id = p_order_id
    and oi.menu_item_id is not null
    and a.ingredient_id is not null;
$$;

revoke all on function private.order_line_ingredient_needs(uuid) from public, anon, authenticated;

create or replace function private.order_ingredient_needs(p_order_id uuid)
returns table (ingredient_id uuid, qty integer, cost_cents bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select n.ingredient_id, sum(n.qty)::integer, sum(n.qty * i.cost_cents)::bigint
  from private.order_line_ingredient_needs(p_order_id) n
  join public.ingredients i on i.id = n.ingredient_id
  group by n.ingredient_id;
$$;

revoke all on function private.order_ingredient_needs(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Consumo na venda: nunca recusa
--
-- Mesma idempotência de sempre (o livro de movimentos). O que muda: falta de
-- saldo já não lança out_of_ingredient. O saldo desce abaixo de zero e fica um
-- `order.ingredient_insufficient` no event_log — que agora persiste, porque a
-- transacção já não reverte.
-- ---------------------------------------------------------------------------
create or replace function private.consume_order_ingredients(p_order_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_store_id uuid;
  v_need record;
  v_track boolean;
  v_new_qty integer;
  v_consumed integer := 0;
begin
  select o.store_id into v_store_id
  from public.orders o
  where o.id = p_order_id;

  if v_store_id is null then
    raise exception 'order_not_found' using errcode = 'P0002';
  end if;

  if exists (
    select 1 from public.ingredient_movements im
    where im.order_id = p_order_id and im.reason = 'sale'
  ) then
    return 0;
  end if;

  for v_need in
    select n.ingredient_id, n.qty
    from private.order_ingredient_needs(p_order_id) n
    where n.qty > 0
    order by n.ingredient_id
  loop
    select si.track into v_track
    from public.store_ingredients si
    where si.store_id = v_store_id
      and si.ingredient_id = v_need.ingredient_id
    for update;

    if not found or not v_track then
      continue;
    end if;

    update public.store_ingredients si
    set qty = si.qty - v_need.qty
    where si.store_id = v_store_id
      and si.ingredient_id = v_need.ingredient_id
    returning si.qty into v_new_qty;

    if v_new_qty < 0 then
      insert into public.event_log (order_id, store_id, type, payload)
      values (
        p_order_id, v_store_id, 'order.ingredient_insufficient',
        jsonb_build_object(
          'ingredient_id', v_need.ingredient_id,
          'ingredient_name', (select i.name from public.ingredients i where i.id = v_need.ingredient_id),
          'requested_qty', v_need.qty,
          'qty_after', v_new_qty
        )
      );
    end if;

    perform private.record_ingredient_movement(
      v_store_id, v_need.ingredient_id, -v_need.qty, 'sale', p_order_id, null, v_new_qty
    );
    v_consumed := v_consumed + v_need.qty;
  end loop;

  -- Custo da linha, congelado — agora com os extras. Vale para todas as linhas
  -- com ficha, mesmo as de itens não contados: o CMV não depende de quem conta.
  update public.order_items oi
  set cost_cents = c.line_cost
  from (
    select n.order_item_id, sum(n.qty * i.cost_cents)::integer as line_cost
    from private.order_line_ingredient_needs(p_order_id) n
    join public.ingredients i on i.id = n.ingredient_id
    group by n.order_item_id
  ) c
  where oi.id = c.order_item_id;

  return v_consumed;
end;
$$;

revoke all on function private.consume_order_ingredients(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Itens de estoque para o que se vende como está
--
-- Uma bebida não tem receita: a venda gasta uma lata. Em vez de um segundo
-- estoque (o antigo store_items.stock_qty), cria-se um item de estoque por
-- produto — ou por variante, quando a variante é outra coisa na prateleira
-- (Coca-Cola Normal e Zero) — e a ficha "1 por venda".
-- ---------------------------------------------------------------------------
create or replace function private.ensure_stock_item(
  p_name text,
  p_photo_url text,
  p_group_name text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := left(btrim(p_name), 80);
  v_id uuid;
begin
  select i.id into v_id from public.ingredients i where i.name = v_name;
  if v_id is null then
    insert into public.ingredients (name, unit, cost_cents, active, sort, photo_url, group_name)
    values (v_name, 'un', 0, true, 100, nullif(p_photo_url, ''), left(nullif(btrim(p_group_name), ''), 40))
    on conflict (name) do nothing
    returning id into v_id;
    if v_id is null then
      select i.id into v_id from public.ingredients i where i.name = v_name;
    end if;
  end if;
  return v_id;
end;
$$;

revoke all on function private.ensure_stock_item(text, text, text) from public, anon, authenticated;

create or replace function public.create_product_stock_items(p_menu_item_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_item record;
  v_variant record;
  v_ingredient_id uuid;
  v_created jsonb := '[]'::jsonb;
  v_skipped jsonb := '[]'::jsonb;
  v_has_variants boolean;
begin
  perform private.assert_recipe_owner();

  if p_menu_item_ids is null or cardinality(p_menu_item_ids) = 0 then
    return jsonb_build_object('created', '[]'::jsonb, 'skipped', '[]'::jsonb);
  end if;
  if cardinality(p_menu_item_ids) > 200 then
    raise exception 'too_many_items' using errcode = 'P0007';
  end if;

  for v_item in
    select mi.id, mi.name, mi.photo_url, mc.name as category_name
    from public.menu_items mi
    left join public.menu_categories mc on mc.id = mi.category_id
    where mi.id = any (p_menu_item_ids)
    order by mi.sort, mi.name
  loop
    -- Um produto com ficha já gasta o que gasta. Juntar-lhe "1 por venda"
    -- contaria a mesma coisa duas vezes.
    if exists (select 1 from public.recipe_items r where r.menu_item_id = v_item.id) then
      v_skipped := v_skipped || jsonb_build_array(jsonb_build_object('menu_item_id', v_item.id, 'reason', 'has_recipe'));
      continue;
    end if;

    v_has_variants := exists (
      select 1 from public.menu_item_variants mv
      where mv.menu_item_id = v_item.id and mv.active
    );

    if v_has_variants then
      for v_variant in
        select mv.id, mv.name, mv.photo_url
        from public.menu_item_variants mv
        where mv.menu_item_id = v_item.id and mv.active
        order by mv.sort, mv.name
      loop
        v_ingredient_id := private.ensure_stock_item(
          v_item.name || ' · ' || v_variant.name,
          coalesce(v_variant.photo_url, v_item.photo_url),
          v_item.category_name
        );
        insert into public.recipe_items (menu_item_id, variant_id, ingredient_id, qty)
        values (v_item.id, v_variant.id, v_ingredient_id, 1)
        on conflict (
          menu_item_id, ingredient_id,
          coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid)
        ) do nothing;
        v_created := v_created || jsonb_build_array(jsonb_build_object(
          'menu_item_id', v_item.id, 'variant_id', v_variant.id, 'ingredient_id', v_ingredient_id
        ));
      end loop;
    else
      v_ingredient_id := private.ensure_stock_item(v_item.name, v_item.photo_url, v_item.category_name);
      insert into public.recipe_items (menu_item_id, variant_id, ingredient_id, qty)
      values (v_item.id, null, v_ingredient_id, 1)
      on conflict (
        menu_item_id, ingredient_id,
        coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid)
      ) do nothing;
      v_created := v_created || jsonb_build_array(jsonb_build_object(
        'menu_item_id', v_item.id, 'variant_id', null, 'ingredient_id', v_ingredient_id
      ));
    end if;
  end loop;

  if jsonb_array_length(v_created) > 0 then
    insert into public.event_log (actor_user_id, type, payload)
    values (v_uid, 'recipe.product_stock_items_created', jsonb_build_object('items', v_created));
  end if;

  return jsonb_build_object('created', v_created, 'skipped', v_skipped);
end;
$$;

revoke all on function public.create_product_stock_items(uuid[]) from public, anon;
grant execute on function public.create_product_stock_items(uuid[]) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Ficha do extra
--
-- O mesmo extra repete-se em cada produto ("Macon" em seis burgers). O painel
-- liga-os de uma vez; aqui só se valida e regista.
-- ---------------------------------------------------------------------------
create or replace function public.link_addons_to_ingredient(
  p_addon_ids uuid[],
  p_ingredient_id uuid,
  p_qty integer default 1
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  perform private.assert_recipe_owner();

  if p_addon_ids is null or cardinality(p_addon_ids) = 0 or cardinality(p_addon_ids) > 200 then
    raise exception 'invalid_addons' using errcode = 'P0007';
  end if;
  if p_ingredient_id is not null and (p_qty is null or p_qty <= 0 or p_qty > 1000) then
    raise exception 'invalid_recipe_qty' using errcode = 'P0007';
  end if;
  if p_ingredient_id is not null and not exists (
    select 1 from public.ingredients i where i.id = p_ingredient_id
  ) then
    raise exception 'ingredient_not_found' using errcode = 'P0404';
  end if;

  update public.menu_addons a
  set ingredient_id = p_ingredient_id,
      ingredient_qty = case when p_ingredient_id is null then a.ingredient_qty else p_qty end
  where a.id = any (p_addon_ids);
  get diagnostics v_count = row_count;

  insert into public.event_log (actor_user_id, type, payload)
  values (
    (select auth.uid()),
    'recipe.addon_linked',
    jsonb_build_object(
      'addon_ids', to_jsonb(p_addon_ids),
      'ingredient_id', p_ingredient_id,
      'qty', p_qty,
      'updated', v_count
    )
  );

  return jsonb_build_object('updated', v_count);
end;
$$;

revoke all on function public.link_addons_to_ingredient(uuid[], uuid, integer) from public, anon;
grant execute on function public.link_addons_to_ingredient(uuid[], uuid, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Foto e grupo do item de estoque (é catálogo: do dono)
-- ---------------------------------------------------------------------------
create or replace function public.set_ingredient_details(
  p_id uuid,
  p_photo_url text,
  p_group_name text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_photo text := nullif(btrim(coalesce(p_photo_url, '')), '');
  v_group text := nullif(btrim(coalesce(p_group_name, '')), '');
begin
  perform private.assert_recipe_owner();

  if v_photo is not null and (
    length(v_photo) > 500
    or not (v_photo like '/%' or v_photo like 'https://%')
  ) then
    raise exception 'invalid_photo_url' using errcode = 'P0007';
  end if;
  if v_group is not null and length(v_group) > 40 then
    raise exception 'invalid_group_name' using errcode = 'P0007';
  end if;

  update public.ingredients
  set photo_url = v_photo,
      group_name = v_group
  where id = p_id;

  if not found then
    raise exception 'ingredient_not_found' using errcode = 'P0404';
  end if;

  insert into public.event_log (actor_user_id, type, payload)
  values (
    (select auth.uid()),
    'ingredient.updated',
    jsonb_build_object('ingredient_id', p_id, 'photo_url', v_photo, 'group_name', v_group)
  );

  return jsonb_build_object('ingredient_id', p_id, 'photo_url', v_photo, 'group_name', v_group);
end;
$$;

revoke all on function public.set_ingredient_details(uuid, text, text) from public, anon;
grant execute on function public.set_ingredient_details(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Contagem: um item ou a loja inteira de uma vez
--
-- Contar é dizer quanto HÁ. Repetir a mesma contagem não muda nada (o delta é
-- zero), por isso é idempotente sem chave. Contar liga o controlo: é a
-- contagem que torna o número verdadeiro.
-- ---------------------------------------------------------------------------
create or replace function public.count_store_ingredients(
  p_store_id uuid,
  p_counts jsonb,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_entry jsonb;
  v_ingredient_id uuid;
  v_qty integer;
  v_row record;
  v_note text := coalesce(nullif(btrim(coalesce(p_note, '')), ''), 'Contagem');
  v_counted integer := 0;
  v_changed integer := 0;
  v_summary jsonb := '[]'::jsonb;
  v_seen uuid[] := array[]::uuid[];
begin
  perform private.assert_stock_manager(p_store_id);

  if jsonb_typeof(p_counts) <> 'array'
    or jsonb_array_length(p_counts) = 0
    or jsonb_array_length(p_counts) > 500
  then
    raise exception 'invalid_counts' using errcode = 'P0007';
  end if;
  if length(v_note) > 200 then
    raise exception 'invalid_note' using errcode = 'P0007';
  end if;

  for v_entry in select value from jsonb_array_elements(p_counts)
  loop
    begin
      v_ingredient_id := (v_entry ->> 'ingredient_id')::uuid;
      v_qty := (v_entry ->> 'qty')::integer;
    exception when others then
      raise exception 'invalid_counts' using errcode = 'P0007';
    end;

    if v_ingredient_id is null or v_qty is null or v_qty < 0 or v_qty > 1000000 then
      raise exception 'invalid_counts' using errcode = 'P0007';
    end if;
    if v_ingredient_id = any (v_seen) then
      raise exception 'duplicate_ingredient:%', v_ingredient_id using errcode = 'P0007';
    end if;
    v_seen := array_append(v_seen, v_ingredient_id);

    select si.qty, si.track
    into v_row
    from public.store_ingredients si
    where si.store_id = p_store_id
      and si.ingredient_id = v_ingredient_id
    for update;

    if not found then
      raise exception 'store_ingredient_not_found' using errcode = 'P0404';
    end if;

    update public.store_ingredients si
    set qty = v_qty,
        track = true
    where si.store_id = p_store_id
      and si.ingredient_id = v_ingredient_id;

    v_counted := v_counted + 1;

    if v_qty <> v_row.qty then
      perform private.record_ingredient_movement(
        p_store_id, v_ingredient_id, v_qty - v_row.qty, 'count', null, v_note, v_qty
      );
      v_changed := v_changed + 1;
    end if;

    v_summary := v_summary || jsonb_build_array(jsonb_build_object(
      'ingredient_id', v_ingredient_id,
      'previous_qty', v_row.qty,
      'previous_track', v_row.track,
      'qty', v_qty
    ));
  end loop;

  insert into public.event_log (store_id, actor_user_id, type, payload)
  values (
    p_store_id, v_uid, 'ingredient.counted',
    jsonb_build_object('note', v_note, 'counted', v_counted, 'changed', v_changed, 'items', v_summary)
  );

  return jsonb_build_object('store_id', p_store_id, 'counted', v_counted, 'changed', v_changed);
end;
$$;

revoke all on function public.count_store_ingredients(uuid, jsonb, text) from public, anon;
grant execute on function public.count_store_ingredients(uuid, jsonb, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 9. Listagem da loja com foto, grupo e quem usa cada item
-- ---------------------------------------------------------------------------
create or replace function public.list_store_ingredients(p_store_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if (select auth.uid()) is null then
    raise exception 'not_authenticated' using errcode = 'P0020';
  end if;
  if not private.auth_can_store(p_store_id) then
    raise exception 'stock_access_denied' using errcode = 'P0403';
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'ingredient_id', i.id,
        'name', i.name,
        'unit', i.unit,
        'cost_cents', i.cost_cents,
        'active', i.active,
        'sort', i.sort,
        'photo_url', i.photo_url,
        'group_name', i.group_name,
        'track', si.track,
        'qty', si.qty,
        'low_qty', si.low_qty,
        'value_cents', greatest(si.qty, 0) * i.cost_cents,
        'level', private.stock_level(si.track, si.qty, si.low_qty),
        'negative', si.track and si.qty < 0,
        'recipe_uses', (
          select count(distinct r.menu_item_id)::integer
          from public.recipe_items r
          where r.ingredient_id = i.id
        ),
        'addon_uses', (
          select count(*)::integer
          from public.menu_addons a
          where a.ingredient_id = i.id
        )
      )
      order by coalesce(i.group_name, 'zzz'), i.sort, i.name
    ),
    '[]'::jsonb
  )
  into v_result
  from public.store_ingredients si
  join public.ingredients i on i.id = si.ingredient_id
  where si.store_id = p_store_id;

  return v_result;
end;
$$;

revoke all on function public.list_store_ingredients(uuid) from public, anon;
grant execute on function public.list_store_ingredients(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 10. Reformar o estoque por produto
-- ---------------------------------------------------------------------------

-- O gatilho de Junho: guardar 0 no Cardápio escondia o produto nas duas lojas.
drop trigger if exists set_available_on_stock on public.menu_items;

-- Quem tinha saldo por produto passa a tê-lo como item de estoque, com o mesmo
-- número, a mesma loja e o rasto de uma contagem. Nada se perde. Um produto
-- que já tem ficha só perde o contador paralelo — a ficha é que conta.
do $$
declare
  v_row record;
  v_ingredient_id uuid;
  v_before integer;
begin
  for v_row in
    select si.store_id, si.menu_item_id, si.stock_qty, si.low_stock_qty,
           mi.name, mi.photo_url, mc.name as category_name
    from public.store_items si
    join public.menu_items mi on mi.id = si.menu_item_id
    left join public.menu_categories mc on mc.id = mi.category_id
    where si.track_stock
  loop
    if not exists (select 1 from public.recipe_items r where r.menu_item_id = v_row.menu_item_id) then
      v_ingredient_id := private.ensure_stock_item(v_row.name, v_row.photo_url, v_row.category_name);
      insert into public.recipe_items (menu_item_id, variant_id, ingredient_id, qty)
      values (v_row.menu_item_id, null, v_ingredient_id, 1)
      on conflict (
        menu_item_id, ingredient_id,
        coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid)
      ) do nothing;
    else
      v_ingredient_id := null;
    end if;

    if v_ingredient_id is not null then
      select si.qty into v_before
      from public.store_ingredients si
      where si.store_id = v_row.store_id and si.ingredient_id = v_ingredient_id
      for update;

      update public.store_ingredients si
      set qty = greatest(v_row.stock_qty, 0),
          low_qty = greatest(coalesce(v_row.low_stock_qty, 0), 0),
          track = true
      where si.store_id = v_row.store_id and si.ingredient_id = v_ingredient_id;

      if greatest(v_row.stock_qty, 0) <> coalesce(v_before, 0) then
        perform private.record_ingredient_movement(
          v_row.store_id, v_ingredient_id, greatest(v_row.stock_qty, 0) - coalesce(v_before, 0),
          'count', null, 'Transferido do estoque por produto (1144)', greatest(v_row.stock_qty, 0)
        );
      end if;
    end if;

    update public.store_items si
    set track_stock = false
    where si.store_id = v_row.store_id and si.menu_item_id = v_row.menu_item_id;

    insert into public.event_log (store_id, type, payload)
    values (
      v_row.store_id, 'stock.product_tracking_retired',
      jsonb_build_object(
        'menu_item_id', v_row.menu_item_id,
        'stock_qty', v_row.stock_qty,
        'ingredient_id', v_ingredient_id
      )
    );
  end loop;
end;
$$;

-- As colunas do catálogo já não querem dizer nada (F6). Ficam a zero para que
-- um produto novo não semeie um saldo fantasma em cada loja.
update public.menu_items
set track_stock = false,
    stock_qty = 0
where track_stock or coalesce(stock_qty, 0) <> 0;

-- A porta de entrada do estoque por produto fecha-se. Desligar continua a ser
-- possível (é o que esvazia uma instalação antiga); ligar já não.
create or replace function public.set_stock_tracking(
  p_store_id uuid,
  p_menu_item_id uuid,
  p_track_stock boolean,
  p_low_stock_qty integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_row record;
begin
  perform private.assert_stock_manager(p_store_id);

  if p_track_stock is null then
    raise exception 'track_stock_required' using errcode = 'P0007';
  end if;
  if p_track_stock then
    raise exception 'product_stock_retired' using errcode = 'P0007',
      hint = 'O estoque conta-se nos itens de estoque e na ficha técnica (1144).';
  end if;
  if p_low_stock_qty is not null and p_low_stock_qty < 0 then
    raise exception 'invalid_low_stock_qty' using errcode = 'P0007';
  end if;

  update public.store_items si
  set track_stock = false,
      low_stock_qty = coalesce(p_low_stock_qty, si.low_stock_qty)
  where si.store_id = p_store_id
    and si.menu_item_id = p_menu_item_id
  returning si.track_stock, si.stock_qty, si.low_stock_qty into v_row;

  if not found then
    raise exception 'store_item_not_found' using errcode = 'P0404';
  end if;

  insert into public.event_log (store_id, actor_user_id, type, payload)
  values (
    p_store_id,
    v_uid,
    'stock.tracking_changed',
    jsonb_build_object(
      'menu_item_id', p_menu_item_id,
      'track_stock', v_row.track_stock,
      'low_stock_qty', v_row.low_stock_qty
    )
  );

  return jsonb_build_object(
    'store_id', p_store_id,
    'menu_item_id', p_menu_item_id,
    'track_stock', v_row.track_stock,
    'stock_qty', v_row.stock_qty,
    'low_stock_qty', v_row.low_stock_qty
  );
end;
$$;

revoke all on function public.set_stock_tracking(uuid, uuid, boolean, integer) from public, anon;
grant execute on function public.set_stock_tracking(uuid, uuid, boolean, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 11. Esgota sozinho: o cardápio olha para os itens de estoque
--
-- Por loja, um produto (ou uma variante) cuja ficha pede um item contado com
-- saldo abaixo do que uma unidade gasta:
--   · site, WhatsApp, agentes (cardápio público) → sai do cardápio. A variante
--     sem carne sai da escolha; o produto sai quando nenhuma variante se faz.
--   · balcão e garçom (p_include_unavailable) → fica, com `ingredient_short`
--     a dizer o que falta. Vende-se na mesma (regra 1): pode haver carne que a
--     contagem não viu, e quem está ao balcão vê o aviso.
-- Itens não contados (track = false) nunca esgotam nada.
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regprocedure('private.get_menu_before_ingredients(text,text,boolean)') is null then
    alter function public.get_menu(text, text, boolean) set schema private;
    alter function private.get_menu(text, text, boolean) rename to get_menu_before_ingredients;
  end if;
end;
$$;

revoke all on function private.get_menu_before_ingredients(text, text, boolean)
  from public, anon, authenticated;

create or replace function public.get_menu(
  p_store_slug text,
  p_channel text default null,
  p_include_unavailable boolean default false
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_menu jsonb;
  v_store_id uuid;
  v_short jsonb;
  v_categories jsonb := '[]'::jsonb;
  v_category jsonb;
  v_items jsonb;
  v_item jsonb;
  v_variant jsonb;
  v_variants jsonb;
  v_kept jsonb;
  v_item_short jsonb;
  v_variant_short jsonb;
  v_all_short jsonb;
  v_any_ok boolean;
  v_has_variants boolean;
begin
  v_menu := private.get_menu_before_ingredients(p_store_slug, p_channel, p_include_unavailable);

  begin
    v_store_id := nullif(v_menu #>> '{store,id}', '')::uuid;
  exception when invalid_text_representation then
    v_store_id := null;
  end;

  if v_store_id is null or jsonb_typeof(v_menu -> 'categories') <> 'array' then
    return v_menu;
  end if;

  -- "produto:variante" (ou "produto:-" para a linha de todas) → nomes em falta.
  select coalesce(jsonb_object_agg(s.chave, s.nomes), '{}'::jsonb)
  into v_short
  from (
    select
      r.menu_item_id::text || ':' || coalesce(r.variant_id::text, '-') as chave,
      jsonb_agg(distinct i.name) as nomes
    from public.recipe_items r
    join public.store_ingredients si
      on si.ingredient_id = r.ingredient_id
     and si.store_id = v_store_id
    join public.ingredients i on i.id = r.ingredient_id
    where si.track
      and si.qty < r.qty
    group by 1
  ) s;

  -- Nada em falta: o cardápio sai como estava (caminho de todos os dias).
  if v_short = '{}'::jsonb then
    return v_menu;
  end if;

  for v_category in select value from jsonb_array_elements(v_menu -> 'categories')
  loop
    v_items := '[]'::jsonb;

    for v_item in
      select value from jsonb_array_elements(
        case when jsonb_typeof(v_category -> 'items') = 'array' then v_category -> 'items' else '[]'::jsonb end
      )
    loop
      v_item_short := coalesce(v_short -> ((v_item ->> 'id') || ':-'), '[]'::jsonb);
      v_variants := case
        when jsonb_typeof(v_item -> 'variants') = 'array' then v_item -> 'variants'
        else '[]'::jsonb
      end;
      v_has_variants := jsonb_array_length(v_variants) > 0;
      v_kept := '[]'::jsonb;
      v_any_ok := false;
      v_all_short := v_item_short;

      for v_variant in select value from jsonb_array_elements(v_variants)
      loop
        v_variant_short := coalesce(v_short -> ((v_item ->> 'id') || ':' || (v_variant ->> 'id')), '[]'::jsonb);
        if jsonb_array_length(v_variant_short) = 0 then
          v_any_ok := true;
          v_kept := v_kept || jsonb_build_array(v_variant);
        else
          v_all_short := v_all_short || v_variant_short;
          if p_include_unavailable then
            v_kept := v_kept || jsonb_build_array(v_variant || jsonb_build_object('ingredient_short', v_variant_short));
          end if;
        end if;
      end loop;

      if jsonb_array_length(v_item_short) > 0 or (v_has_variants and not v_any_ok) then
        -- Não se faz nenhuma unidade.
        if p_include_unavailable then
          v_items := v_items || jsonb_build_array(
            v_item
            || jsonb_build_object('variants', v_kept)
            || jsonb_build_object('ingredient_short', (
              select coalesce(jsonb_agg(distinct x.value), '[]'::jsonb)
              from jsonb_array_elements(v_all_short) x
            ))
          );
        end if;
      elsif v_has_variants then
        v_items := v_items || jsonb_build_array(v_item || jsonb_build_object('variants', v_kept));
      else
        v_items := v_items || jsonb_build_array(v_item);
      end if;
    end loop;

    if jsonb_array_length(v_items) > 0 or p_include_unavailable then
      v_categories := v_categories || jsonb_build_array(
        (v_category - 'items') || jsonb_build_object('items', v_items)
      );
    end if;
  end loop;

  return v_menu || jsonb_build_object('categories', v_categories);
end;
$$;

revoke all on function public.get_menu(text, text, boolean) from public;
grant execute on function public.get_menu(text, text, boolean) to anon, authenticated, service_role;

notify pgrst, 'reload schema';
