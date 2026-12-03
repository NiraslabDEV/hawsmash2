-- 1146 — Contagem de abertura de 3 Dez (Maputo) e os itens que ela trouxe.
--
-- ⚠ NÃO COPIAR para outra instalação. Dados desta casa; só corre onde a marca
-- é esta. Depende da 1144 (estoque único) e da 1145 (fichas da casa).
--
-- O dono mandou a contagem feita na abertura do caixa de 3 Dez:
--   Haw 123 · Wagyu 166 · Angus 37 · Pães 76 · Lombo 11 · Ciabata 28 ·
--   Massas 16 · Queijo 18 · Frango 103 · Batatas 41 (em duas saquetas) ·
--   Wagyu dog 4 · Haw dog 16 · Pão haw dog 18 · Atum 4 · Flamingo 3 pacotes
-- "Tirando o que foi vendido, será isso o que vais controlar."
--
-- 1. Cria os itens que ainda não existiam (Angus, lombo, ciabatta, massa,
--    salsichas, pão do Haw Dog, batata, atum, Flamingo).
-- 2. Fichas que o próprio nome diz: Haw Dog (salsicha da variante + pão),
--    Hawsteak Ciabatta (1 lombo + 1 ciabatta), cada pizza (1 massa), Batata
--    Frita (1 porção), Smash do mês (1 Angus + 1 pão; o combo leva batata).
--    Atum por pizza e o Flamingo ficam por confirmar (B-020).
-- 3. Saldo de Maputo = contagem − o que as vendas gastaram desde a abertura
--    do caixa desse dia, calculado pelas fichas já completas. Funciona seja
--    qual for o dia em que isto se aplica: tudo o que se vendeu depois da
--    contagem é descontado. Corre uma vez só (marca em event_log).
--
-- Contas em unidades/porções, como a lista veio. BLOQUEIO: B-020 (confirmar
-- queijo em fatias, batata em porções, atum e Flamingo).

do $$
declare
  v_store uuid;
  v_opened timestamptz;
  v_key constant text := 'maputo-2026-12-03';
  v_angus uuid;
  v_lombo uuid;
  v_ciabatta uuid;
  v_massa uuid;
  v_salsicha_haw uuid;
  v_salsicha_wagyu uuid;
  v_pao_dog uuid;
  v_batata uuid;
  v_atum uuid;
  v_flamingo uuid;
  v_frango uuid;
  v_pao uuid;
  v_row record;
  v_previous integer;
  v_qty integer;
  v_summary jsonb := '[]'::jsonb;
begin
  if not exists (select 1 from public.brand_settings b where b.name ilike 'hawsmash%') then
    return;
  end if;

  -- -------------------------------------------------------------------------
  -- 1. Itens novos
  -- -------------------------------------------------------------------------
  v_angus := private.ensure_stock_item('Carne Angus', '/assets/storefront/extras/carne.webp', 'Carnes');
  v_lombo := private.ensure_stock_item('Lombo', null, 'Carnes');
  v_salsicha_haw := private.ensure_stock_item('Salsicha Haw Dog', null, 'Carnes');
  v_salsicha_wagyu := private.ensure_stock_item('Salsicha Wagyu Dog', null, 'Carnes');
  v_ciabatta := private.ensure_stock_item('Pão ciabatta', null, 'Pão e queijo');
  v_pao_dog := private.ensure_stock_item('Pão de Haw Dog', null, 'Pão e queijo');
  v_massa := private.ensure_stock_item('Massa de pizza', null, 'Pizza');
  v_atum := private.ensure_stock_item('Atum', '/assets/storefront/extras/atum.webp', 'Pizza');
  v_batata := private.ensure_stock_item('Batata (porção)', null, 'Acompanhamentos');
  v_flamingo := private.ensure_stock_item('Flamingo (pacote)', null, 'Acompanhamentos');
  v_frango := private.ensure_stock_item('Frango smash (unidade)', null, 'Carnes');
  select id into v_pao from public.ingredients where name ilike 'p_o de brioche' order by created_at limit 1;

  -- -------------------------------------------------------------------------
  -- 2. Fichas
  -- -------------------------------------------------------------------------
  -- Haw Dog: o pão é de todas as variantes; a salsicha é a da variante.
  insert into public.recipe_items (menu_item_id, variant_id, ingredient_id, qty)
  select mi.id, null, v_pao_dog, 1
  from public.menu_items mi
  where mi.name = 'Haw Dog'
  on conflict (menu_item_id, ingredient_id, coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid))
  do nothing;

  insert into public.recipe_items (menu_item_id, variant_id, ingredient_id, qty)
  select mv.menu_item_id, mv.id,
    case when lower(mv.name) = 'wagyu' then v_salsicha_wagyu else v_salsicha_haw end,
    1
  from public.menu_item_variants mv
  join public.menu_items mi on mi.id = mv.menu_item_id
  where mi.name = 'Haw Dog'
    and lower(mv.name) in ('haw', 'wagyu')
  on conflict (menu_item_id, ingredient_id, coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid))
  do nothing;

  -- Hawsteak Ciabatta: um lombo e uma ciabatta.
  insert into public.recipe_items (menu_item_id, variant_id, ingredient_id, qty)
  select mi.id, null, x.ingredient_id, 1
  from public.menu_items mi
  cross join (values (v_lombo), (v_ciabatta)) as x(ingredient_id)
  where mi.name = 'Hawsteak Ciabatta'
  on conflict (menu_item_id, ingredient_id, coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid))
  do nothing;

  -- Cada pizza leva uma massa.
  insert into public.recipe_items (menu_item_id, variant_id, ingredient_id, qty)
  select mi.id, null, v_massa, 1
  from public.menu_items mi
  join public.menu_categories mc on mc.id = mi.category_id
  where mc.name ilike 'pizza%'
  on conflict (menu_item_id, ingredient_id, coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid))
  do nothing;

  -- Batata Frita: uma porção.
  insert into public.recipe_items (menu_item_id, variant_id, ingredient_id, qty)
  select mi.id, null, v_batata, 1
  from public.menu_items mi
  where mi.name = 'Batata Frita'
  on conflict (menu_item_id, ingredient_id, coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid))
  do nothing;

  -- Smash do mês: smash Angus de 100 g num pão; o combo leva a batata.
  insert into public.recipe_items (menu_item_id, variant_id, ingredient_id, qty)
  select mi.id, null, x.ingredient_id, 1
  from public.menu_items mi
  join public.menu_categories mc on mc.id = mi.category_id
  cross join (values (v_angus), (v_pao)) as x(ingredient_id)
  where mc.name ilike 'smash do m%'
    and x.ingredient_id is not null
  on conflict (menu_item_id, ingredient_id, coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid))
  do nothing;

  insert into public.recipe_items (menu_item_id, variant_id, ingredient_id, qty)
  select mv.menu_item_id, mv.id, v_batata, 1
  from public.menu_item_variants mv
  join public.menu_items mi on mi.id = mv.menu_item_id
  join public.menu_categories mc on mc.id = mi.category_id
  where mc.name ilike 'smash do m%'
    and mv.name ilike 'combo%'
  on conflict (menu_item_id, ingredient_id, coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid))
  do nothing;

  -- -------------------------------------------------------------------------
  -- 3. A contagem de abertura de Maputo, menos o que se vendeu desde então
  -- -------------------------------------------------------------------------
  select s.id into v_store from public.stores s where s.slug = 'maputo';
  if v_store is null then
    return;
  end if;

  -- A contagem foi feita na abertura do caixa de 3 Dez. Sem esse caixa (uma
  -- base de testes, outra instalação) não há âncora honesta: não se carrega.
  select min(cs.opened_at) into v_opened
  from public.cash_sessions cs
  where cs.store_id = v_store
    and cs.opened_at >= timestamptz '2026-12-03 00:00:00 Africa/Maputo'
    and cs.opened_at <  timestamptz '2026-12-04 00:00:00 Africa/Maputo';
  if v_opened is null then
    return;
  end if;

  if exists (
    select 1 from public.event_log e
    where e.type = 'stock.opening_count_loaded' and e.payload ->> 'key' = v_key
  ) then
    return;
  end if;

  for v_row in
    with contagem(ingredient_id, counted) as (
      values
        ((select id from public.ingredients where name = 'Carne RAW'), 123),
        ((select id from public.ingredients where name = 'Carne WAGYU'), 166),
        (v_angus, 37),
        (v_pao, 76),
        (v_lombo, 11),
        (v_ciabatta, 28),
        (v_massa, 16),
        ((select id from public.ingredients where name = 'Queijo cheddar (fatia)'), 18),
        (v_frango, 103),
        (v_batata, 41),
        (v_salsicha_wagyu, 4),
        (v_salsicha_haw, 16),
        (v_pao_dog, 18),
        (v_atum, 4),
        (v_flamingo, 3)
    ),
    vendido as (
      -- Pedidos que gastam estoque: pagos, aprovados, em preparo, prontos ou
      -- entregues. Anulados (cancelled) e por pagar não gastam.
      select n.ingredient_id, sum(n.qty)::integer as sold
      from public.orders o
      cross join lateral private.order_ingredient_needs(o.id) n
      where o.store_id = v_store
        and o.created_at >= v_opened
        and o.status in ('paid', 'approved', 'in_preparation', 'ready', 'delivered')
      group by n.ingredient_id
    )
    select c.ingredient_id, c.counted, coalesce(v.sold, 0) as sold
    from contagem c
    left join vendido v on v.ingredient_id = c.ingredient_id
    where c.ingredient_id is not null
  loop
    v_qty := v_row.counted - v_row.sold;

    select si.qty into v_previous
    from public.store_ingredients si
    where si.store_id = v_store and si.ingredient_id = v_row.ingredient_id
    for update;

    if not found then
      insert into public.store_ingredients (store_id, ingredient_id, track, qty)
      values (v_store, v_row.ingredient_id, true, v_qty);
      v_previous := 0;
    else
      update public.store_ingredients si
      set qty = v_qty, track = true
      where si.store_id = v_store and si.ingredient_id = v_row.ingredient_id;
    end if;

    if v_qty <> v_previous then
      perform private.record_ingredient_movement(
        v_store, v_row.ingredient_id, v_qty - v_previous, 'count', null,
        format('Contagem da abertura de 03/12: %s, menos %s vendidos depois', v_row.counted, v_row.sold),
        v_qty
      );
    end if;

    v_summary := v_summary || jsonb_build_array(jsonb_build_object(
      'ingredient_id', v_row.ingredient_id,
      'counted', v_row.counted,
      'sold', v_row.sold,
      'previous_qty', v_previous,
      'qty', v_qty
    ));
  end loop;

  insert into public.event_log (store_id, type, payload)
  values (
    v_store,
    'stock.opening_count_loaded',
    jsonb_build_object('key', v_key, 'opened_at', v_opened, 'items', v_summary)
  );
end;
$$;
