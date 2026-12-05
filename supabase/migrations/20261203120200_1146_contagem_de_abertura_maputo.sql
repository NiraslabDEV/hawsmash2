-- 1146 — Contagem de abertura de 3 Dez (Maputo) e os itens que ela trouxe.
--
-- ⚠ NÃO COPIAR para outra instalação. Dados desta casa; só corre onde a marca
-- é esta. Depende da 1144 (estoque único) e da 1145 (fichas da casa).
--
-- O dono mandou a contagem feita na abertura do caixa de 3 Dez em Maputo:
--   Haw 123 · Wagyu 166 · Angus 37 · Pães 76 · Lombo 11 · Ciabata 28 ·
--   Massas 16 · Queijo 18 · Frango 103 · Batatas 41 (em duas saquetas) ·
--   Wagyu dog 4 · Haw dog 16 · Pão haw dog 18 · Atum 4 · Flamingo 3 pacotes
-- "Tirando o que foi vendido, será isso o que vais controlar."
--
-- E respondeu no mesmo dia (B-020):
--   · o queijo contado são PORÇÕES de queijo de pizza — o único queijo que se
--     controla; o cheddar dos burgers não se conta por agora;
--   · batata em saquinhos (um por porção); lombo em porções (1 no Hawsteak);
--   · atum em latas: uma lata em cada pizza de atum;
--   · cada extra tira 1 do seu item;
--   · o Smash do mês leva uma porção de parmesão; o combo, batata e uma
--     garrafinha de Coca-Cola normal;
--   · Macon, Brisket, Brigadeiros, Natas, Joe's Chips e café não se contam.
--
-- 1. Cria os itens que ainda não existiam.
-- 2. Fichas: Haw Dog (salsicha da variante + pão), Hawsteak Ciabatta (lombo +
--    ciabatta), cada pizza (massa + queijo de pizza), Pizza Atum (+ lata),
--    Batata Frita (saquinho), Smash do mês (Angus + pão + parmesão; o combo
--    leva o saquinho de batata e a garrafinha de Coca-Cola) e os extras (1 cada).
-- 3. Saldo de Maputo = contagem − o que as vendas gastaram desde a abertura
--    do caixa desse dia, calculado pelas fichas já completas. Funciona seja
--    qual for o dia em que isto se aplica: tudo o que se vendeu depois da
--    contagem é descontado. Corre uma vez só (marca em event_log).
--
-- Fica por confirmar (B-020): o Flamingo e onde sai, os custos, a contagem da
-- Matola e as bebidas.

do $$
declare
  v_store uuid;
  v_opened timestamptz;
  v_key constant text := 'maputo-2026-12-03';
  v_angus uuid;
  v_lombo uuid;
  v_ciabatta uuid;
  v_massa uuid;
  v_queijo_pizza uuid;
  v_parmesao uuid;
  v_salsicha_haw uuid;
  v_salsicha_wagyu uuid;
  v_pao_dog uuid;
  v_batata uuid;
  v_atum uuid;
  v_azeitonas uuid;
  v_jalapenos uuid;
  v_flamingo uuid;
  v_frango uuid;
  v_pao uuid;
  v_macon uuid;
  v_brisket uuid;
  v_cheddar uuid;
  v_coca uuid;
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
  v_lombo := private.ensure_stock_item('Lombo (porção)', null, 'Carnes');
  v_salsicha_haw := private.ensure_stock_item('Salsicha Haw Dog', null, 'Carnes');
  v_salsicha_wagyu := private.ensure_stock_item('Salsicha Wagyu Dog', null, 'Carnes');
  v_frango := private.ensure_stock_item('Frango smash (unidade)', null, 'Carnes');
  v_ciabatta := private.ensure_stock_item('Pão ciabatta', null, 'Pão e queijo');
  v_pao_dog := private.ensure_stock_item('Pão de Haw Dog', null, 'Pão e queijo');
  v_parmesao := private.ensure_stock_item('Parmesão (porção)', null, 'Pão e queijo');
  v_massa := private.ensure_stock_item('Massa de pizza', null, 'Pizza');
  v_queijo_pizza := private.ensure_stock_item('Queijo de pizza (porção)', '/assets/storefront/extras/queijo.webp', 'Pizza');
  v_atum := private.ensure_stock_item('Atum (lata)', '/assets/storefront/extras/atum.webp', 'Pizza');
  v_azeitonas := private.ensure_stock_item('Azeitonas (porção)', '/assets/storefront/extras/azeitonas.webp', 'Extras');
  v_jalapenos := private.ensure_stock_item('Jalapeños (porção)', '/assets/storefront/extras/jalapeno.webp', 'Extras');
  v_batata := private.ensure_stock_item('Batata (saquinho)', null, 'Acompanhamentos');
  v_flamingo := private.ensure_stock_item('Flamingo (pacote)', null, 'Acompanhamentos');
  select id into v_pao from public.ingredients where name ilike 'p_o de brioche' order by created_at limit 1;
  select id into v_macon from public.ingredients where name ilike 'macon%' order by created_at limit 1;
  select id into v_brisket from public.ingredients where name = 'Brisket (porção)';
  select id into v_cheddar from public.ingredients where name = 'Queijo cheddar (fatia)';
  -- A bebida do combo: o item da garrafinha normal (a 1145 cria um por sabor).
  v_coca := private.ensure_stock_item(
    'Coca-Cola Garrafinha · Normal', '/assets/storefront/bebidas/garrafinha-coca-normal.webp', 'Bebidas'
  );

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

  -- Hawsteak Ciabatta: uma porção de lombo e uma ciabatta.
  insert into public.recipe_items (menu_item_id, variant_id, ingredient_id, qty)
  select mi.id, null, x.ingredient_id, 1
  from public.menu_items mi
  cross join (values (v_lombo), (v_ciabatta)) as x(ingredient_id)
  where mi.name = 'Hawsteak Ciabatta'
  on conflict (menu_item_id, ingredient_id, coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid))
  do nothing;

  -- Cada pizza leva uma massa e uma porção de queijo de pizza.
  insert into public.recipe_items (menu_item_id, variant_id, ingredient_id, qty)
  select mi.id, null, x.ingredient_id, 1
  from public.menu_items mi
  join public.menu_categories mc on mc.id = mi.category_id
  cross join (values (v_massa), (v_queijo_pizza)) as x(ingredient_id)
  where mc.name ilike 'pizza%'
  on conflict (menu_item_id, ingredient_id, coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid))
  do nothing;

  -- A pizza de atum leva uma lata.
  insert into public.recipe_items (menu_item_id, variant_id, ingredient_id, qty)
  select mi.id, null, v_atum, 1
  from public.menu_items mi
  join public.menu_categories mc on mc.id = mi.category_id
  where mc.name ilike 'pizza%'
    and mi.name ilike '%atum%'
  on conflict (menu_item_id, ingredient_id, coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid))
  do nothing;

  -- Batata Frita: um saquinho.
  insert into public.recipe_items (menu_item_id, variant_id, ingredient_id, qty)
  select mi.id, null, v_batata, 1
  from public.menu_items mi
  where mi.name = 'Batata Frita'
  on conflict (menu_item_id, ingredient_id, coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid))
  do nothing;

  -- Smash do mês: smash Angus num pão, com uma porção de parmesão; o combo
  -- leva o saquinho de batata e uma garrafinha de Coca-Cola normal.
  insert into public.recipe_items (menu_item_id, variant_id, ingredient_id, qty)
  select mi.id, null, x.ingredient_id, 1
  from public.menu_items mi
  join public.menu_categories mc on mc.id = mi.category_id
  cross join (values (v_angus), (v_pao), (v_parmesao)) as x(ingredient_id)
  where mc.name ilike 'smash do m%'
    and x.ingredient_id is not null
  on conflict (menu_item_id, ingredient_id, coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid))
  do nothing;

  insert into public.recipe_items (menu_item_id, variant_id, ingredient_id, qty)
  select mv.menu_item_id, mv.id, x.ingredient_id, 1
  from public.menu_item_variants mv
  join public.menu_items mi on mi.id = mv.menu_item_id
  join public.menu_categories mc on mc.id = mi.category_id
  cross join (values (v_batata), (v_coca)) as x(ingredient_id)
  where mc.name ilike 'smash do m%'
    and mv.name ilike 'combo%'
  on conflict (menu_item_id, ingredient_id, coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid))
  do nothing;

  -- Extras: cada um tira 1 do seu item. Na pizza, o "Queijo" é o queijo de
  -- pizza; no burger não há extra de queijo. Itens que não se contam (Macon,
  -- Brisket, azeitonas, jalapeños) ficam ligados e não mexem em nada até se
  -- começar a contá-los. Não mexe num extra que o dono já ligou.
  update public.menu_addons a
  set ingredient_id = x.ingredient_id,
      ingredient_qty = 1
  from (
    select a2.id,
      case
        when lower(btrim(a2.name)) = 'queijo' and mc.name ilike 'pizza%' then v_queijo_pizza
        when lower(btrim(a2.name)) = 'atum' then v_atum
        when lower(btrim(a2.name)) = 'azeitonas' then v_azeitonas
        when lower(btrim(a2.name)) in ('jalapeños', 'jalapenos') then v_jalapenos
        when lower(btrim(a2.name)) = 'macon' then v_macon
        when lower(btrim(a2.name)) = 'brisket' then v_brisket
      end as ingredient_id
    from public.menu_addons a2
    join public.menu_items mi on mi.id = a2.menu_item_id
    join public.menu_categories mc on mc.id = mi.category_id
    where a2.ingredient_id is null
  ) x
  where x.id = a.id
    and x.ingredient_id is not null;

  -- O cheddar dos burgers não se conta por agora: se alguém o ligou, desliga
  -- (com ele ligado e a zero, o site escondia os burgers).
  update public.store_ingredients si
  set track = false
  where si.ingredient_id = v_cheddar
    and si.track;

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
        (v_queijo_pizza, 18),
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
