-- 1145 — Itens de estoque e fichas técnicas desta casa.
--
-- ⚠ NÃO COPIAR para outra instalação. É a migração de DADOS desta casa; a de
-- estrutura, portável, é a 1144. Só corre onde a marca é esta.
--
-- Pedido do dono (3 Dez): um estoque só, a ficha técnica a mandar.
--   · Não há bacon nesta casa — é Macon. O item "Bacon (fatia)" sai.
--   · O Classic HAW tinha perdido a carne na ficha: vendia sem baixar RAW.
--   · Fichas novas só onde o próprio cardápio diz a quantidade (a descrição
--     ou o nome da variante). O resto vai ao cliente para confirmar — uma
--     quantidade inventada faria o estoque mentir com ar de certo.
--     BLOQUEIO: B-020 (o que falta confirmar com o cliente).
--
-- Idempotente. Não desfaz nada do que o dono já tiver mudado no painel: fotos
-- e grupos só se preenchem quando estão vazios, linhas de ficha só entram
-- quando não existem, extras só se ligam quando ainda não estão ligados.

do $$
declare
  v_raw uuid;
  v_wagyu uuid;
  v_queijo uuid;
  v_brisket uuid;
  v_macon uuid;
  v_pao uuid;
  v_bacon uuid;
  v_frango uuid;
  v_brigadeiro uuid;
  v_nata uuid;
  v_item record;
  v_variant record;
  v_ingredient uuid;
begin
  if not exists (select 1 from public.brand_settings b where b.name ilike 'hawsmash%') then
    return;
  end if;

  select id into v_raw from public.ingredients where name = 'Carne RAW';
  select id into v_wagyu from public.ingredients where name = 'Carne WAGYU';
  select id into v_queijo from public.ingredients where name = 'Queijo cheddar (fatia)';
  select id into v_brisket from public.ingredients where name = 'Brisket (porção)';
  select id into v_bacon from public.ingredients where name = 'Bacon (fatia)';
  select id into v_macon from public.ingredients where name ilike 'macon%' order by created_at limit 1;
  select id into v_pao from public.ingredients where name ilike 'p_o de brioche' order by created_at limit 1;

  -- -------------------------------------------------------------------------
  -- 1. Bacon → Macon
  -- -------------------------------------------------------------------------
  if v_macon is null then
    v_macon := private.ensure_stock_item('Macon (fatia)', '/assets/storefront/extras/bacon.webp', 'Carnes');
  end if;

  if v_bacon is not null then
    if not exists (select 1 from public.recipe_items r where r.ingredient_id = v_bacon)
      and not exists (select 1 from public.menu_addons a where a.ingredient_id = v_bacon)
      and not exists (select 1 from public.ingredient_movements m where m.ingredient_id = v_bacon)
    then
      -- Nunca entrou numa venda nem numa contagem: não há história a guardar.
      delete from public.ingredients where id = v_bacon;
    else
      update public.ingredients set active = false where id = v_bacon;
    end if;
  end if;

  if v_pao is null then
    v_pao := private.ensure_stock_item('Pão de brioche', null, 'Pão e queijo');
  end if;

  -- -------------------------------------------------------------------------
  -- 2. Fotos e grupos (os cartões do Estoque)
  -- -------------------------------------------------------------------------
  update public.ingredients i
  set photo_url = coalesce(i.photo_url, x.photo_url),
      group_name = coalesce(i.group_name, x.group_name)
  from (values
    (v_raw,     '/assets/storefront/extras/carne.webp',   'Carnes'),
    (v_wagyu,   '/assets/storefront/extras/carne.webp',   'Carnes'),
    (v_brisket, '/assets/storefront/extras/brisket.webp', 'Carnes'),
    (v_macon,   '/assets/storefront/extras/bacon.webp',   'Carnes'),
    (v_queijo,  '/assets/storefront/extras/queijo.webp',  'Pão e queijo'),
    (v_pao,     null,                                      'Pão e queijo')
  ) as x(id, photo_url, group_name)
  where i.id = x.id;

  -- -------------------------------------------------------------------------
  -- 3. O pão: todos os burgers cuja descrição diz "Pão Brioche" levam um.
  -- -------------------------------------------------------------------------
  insert into public.recipe_items (menu_item_id, variant_id, ingredient_id, qty)
  select mi.id, null, v_pao, 1
  from public.menu_items mi
  where mi.description ilike '%pão brioche%'
  on conflict (
    menu_item_id, ingredient_id,
    coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid)
  ) do nothing;

  -- -------------------------------------------------------------------------
  -- 4. Carne por variante: o Classic HAW que tinha perdido a linha, e o Macon
  --    Smash (variantes RAW/WAGYU — a mesma carne das outras).
  -- -------------------------------------------------------------------------
  insert into public.recipe_items (menu_item_id, variant_id, ingredient_id, qty)
  select mv.menu_item_id, mv.id,
    case when upper(mv.name) = 'WAGYU' then v_wagyu else v_raw end,
    1
  from public.menu_item_variants mv
  join public.menu_items mi on mi.id = mv.menu_item_id
  where mi.name in ('Classic Smash', 'Macon Smash')
    and upper(mv.name) in ('HAW', 'RAW', 'WAGYU')
    and v_raw is not null and v_wagyu is not null
  on conflict (
    menu_item_id, ingredient_id,
    coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid)
  ) do nothing;

  -- Queijo do Macon Smash e do Chicken Smash: a descrição diz "Queijo
  -- Cheddar", e o Classic leva uma fatia.
  insert into public.recipe_items (menu_item_id, variant_id, ingredient_id, qty)
  select mi.id, null, v_queijo, 1
  from public.menu_items mi
  where mi.name in ('Macon Smash', 'Chicken Smash')
    and v_queijo is not null
  on conflict (
    menu_item_id, ingredient_id,
    coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid)
  ) do nothing;

  -- -------------------------------------------------------------------------
  -- 5. Chicken Smash: Single leva 1 frango, Double leva 2.
  -- -------------------------------------------------------------------------
  if exists (select 1 from public.menu_items where name = 'Chicken Smash') then
    v_frango := private.ensure_stock_item('Frango smash (unidade)', null, 'Carnes');
    insert into public.recipe_items (menu_item_id, variant_id, ingredient_id, qty)
    select mv.menu_item_id, mv.id, v_frango,
      case when lower(mv.name) = 'double' then 2 else 1 end
    from public.menu_item_variants mv
    join public.menu_items mi on mi.id = mv.menu_item_id
    where mi.name = 'Chicken Smash'
      and lower(mv.name) in ('single', 'double')
    on conflict (
      menu_item_id, ingredient_id,
      coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid)
    ) do nothing;
  end if;

  -- -------------------------------------------------------------------------
  -- 6. Sobremesas que se contam à unidade: a variante diz quantas.
  -- -------------------------------------------------------------------------
  for v_item in
    select mi.id, mi.name, mi.photo_url
    from public.menu_items mi
    where mi.name in ('Brigadeiros', 'Pastéis de Nata')
  loop
    v_ingredient := private.ensure_stock_item(
      case when v_item.name = 'Brigadeiros' then 'Brigadeiro (unidade)' else 'Pastel de nata (unidade)' end,
      v_item.photo_url,
      'Sobremesas'
    );
    for v_variant in
      select mv.id, mv.name,
        -- "1x4 Brigadeiros" → 4 · "6 unidades" → 6 · "1 unidade" → 1
        nullif(substring(lower(mv.name) from '(\d+)\s*(?:brigadeiros|unidades?)\s*$'), '')::integer as n
      from public.menu_item_variants mv
      where mv.menu_item_id = v_item.id
    loop
      if v_variant.n is not null and v_variant.n > 0 then
        insert into public.recipe_items (menu_item_id, variant_id, ingredient_id, qty)
        values (v_item.id, v_variant.id, v_ingredient, v_variant.n)
        on conflict (
          menu_item_id, ingredient_id,
          coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid)
        ) do nothing;
      end if;
    end loop;
  end loop;

  -- -------------------------------------------------------------------------
  -- 7. Bebidas: cada bebida (e cada sabor) é um item, um por venda. O café
  --    faz-se na casa — não se conta à unidade.
  -- -------------------------------------------------------------------------
  for v_item in
    select mi.id, mi.name, mi.photo_url, mc.name as category_name
    from public.menu_items mi
    join public.menu_categories mc on mc.id = mi.category_id
    where mc.name ilike 'bebidas%'
      and mi.name not ilike '%café%'
      and not exists (select 1 from public.recipe_items r where r.menu_item_id = mi.id)
  loop
    if exists (
      select 1 from public.menu_item_variants mv where mv.menu_item_id = v_item.id and mv.active
    ) then
      for v_variant in
        select mv.id, mv.name, mv.photo_url
        from public.menu_item_variants mv
        where mv.menu_item_id = v_item.id and mv.active
      loop
        v_ingredient := private.ensure_stock_item(
          v_item.name || ' · ' || v_variant.name,
          coalesce(v_variant.photo_url, v_item.photo_url),
          'Bebidas'
        );
        insert into public.recipe_items (menu_item_id, variant_id, ingredient_id, qty)
        values (v_item.id, v_variant.id, v_ingredient, 1)
        on conflict (
          menu_item_id, ingredient_id,
          coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid)
        ) do nothing;
      end loop;
    else
      v_ingredient := private.ensure_stock_item(v_item.name, v_item.photo_url, 'Bebidas');
      insert into public.recipe_items (menu_item_id, variant_id, ingredient_id, qty)
      values (v_item.id, null, v_ingredient, 1)
      on conflict (
        menu_item_id, ingredient_id,
        coalesce(variant_id, '00000000-0000-0000-0000-000000000000'::uuid)
      ) do nothing;
    end if;
  end loop;

  -- -------------------------------------------------------------------------
  -- 8. Extra "Brisket" nos burgers: uma porção, a mesma do Smoked Brisket.
  --    Os outros extras (Macon, Queijo, Atum…) esperam a quantidade do cliente.
  -- -------------------------------------------------------------------------
  if v_brisket is not null then
    update public.menu_addons a
    set ingredient_id = v_brisket,
        ingredient_qty = 1
    from public.menu_items mi
    join public.menu_categories mc on mc.id = mi.category_id
    where a.menu_item_id = mi.id
      and mc.name ilike 'burger%'
      and lower(btrim(a.name)) = 'brisket'
      and a.ingredient_id is null;
  end if;

  insert into public.event_log (type, payload)
  values ('recipe.installation_seeded', jsonb_build_object('migration', '1145'));
end;
$$;
