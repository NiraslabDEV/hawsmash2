-- 1149 — Estoque no POS: o caixa dá entrada de mercadoria e o dono recebe e-mail.
--
-- Sexta, 4 Dez: em Maputo o pão de brioche foi reposto na loja mas não no
-- sistema. O caixa não tinha onde dar entrada — a Entrada (1148) era só do
-- painel, dono e gerente —, o saldo chegou a zero às 18:51 e o site escondeu os
-- sete burgers até alguém dar pela falta.
--
-- Pedido do dono (4 Dez): uma secção de Estoque no POS, onde a equipa da loja
-- dá entrada do que chegou e actualiza as contagens; e, a cada contagem ou
-- entrada, um e-mail ao dono com o que foi feito e as movimentações, para ele
-- confirmar.
--
-- O que muda:
--   1. receive_store_ingredients aceita o caixa da loja (antes: dono e gerente).
--      As outras regras ficam: tudo ou nada, idempotente por p_request_id, só
--      itens contados. O controlo é o e-mail ao dono (abaixo) e o event_log.
--      A perda e o acerto manual continuam só do gerente: são o que esconderia
--      uma falta.
--   2. stock_update_report: o que o e-mail precisa, de uma contagem do caixa
--      (stock_counts) ou de uma entrada (stock_receipts). Só service_role — é a
--      rota do servidor que o chama, depois de confirmar que quem pede o e-mail
--      é quem fez a contagem. Assim o caixa não lê por aqui o número do sistema
--      (a contagem é às cegas, 1147).
--   3. O e-mail "Estoque actualizado" (chave 'stock') entra nos e-mails do
--      sistema, para o dono o poder desligar ou personalizar no painel.
--   4. count_store_ingredients (a contagem do painel) guarda a contagem em
--      stock_counts, como as do caixa, e devolve count_id: o gerente que conta
--      no painel também gera o e-mail ao dono.

-- ---------------------------------------------------------------------------
-- 1. Entrada de mercadoria: também o caixa da loja
-- ---------------------------------------------------------------------------
create or replace function public.receive_store_ingredients(
  p_store_id uuid,
  p_entries jsonb,
  p_note text default null,
  p_request_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_existing public.stock_receipts%rowtype;
  v_receipt_id uuid;
  v_entry jsonb;
  v_ingredient_id uuid;
  v_qty integer;
  v_seen uuid[] := array[]::uuid[];
  v_row record;
  v_after integer;
  v_items jsonb := '[]'::jsonb;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_movement_note text;
begin
  -- 1149: dono, gerente e caixa da loja (o caixa dá entrada no POS).
  perform private.assert_shift_counter(p_store_id);

  if p_request_id is null then
    raise exception 'request_id_required' using errcode = 'P0007';
  end if;
  if v_note is not null and length(v_note) > 200 then
    raise exception 'invalid_note' using errcode = 'P0007';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('stock_receipt:' || p_request_id::text, 0)
  );
  select * into v_existing from public.stock_receipts r where r.request_id = p_request_id;
  if found then
    if v_existing.store_id <> p_store_id then
      raise exception 'request_id_conflict' using errcode = 'P0409';
    end if;
    return jsonb_build_object(
      'receipt_id', v_existing.id,
      'received', jsonb_array_length(v_existing.items),
      'items', v_existing.items,
      'replayed', true
    );
  end if;

  if p_entries is null
    or jsonb_typeof(p_entries) <> 'array'
    or jsonb_array_length(p_entries) = 0
    or jsonb_array_length(p_entries) > 500
  then
    raise exception 'invalid_entries' using errcode = 'P0007';
  end if;

  v_movement_note := coalesce('Entrada · ' || v_note, 'Entrada de mercadoria');

  for v_entry in select value from jsonb_array_elements(p_entries)
  loop
    begin
      v_ingredient_id := (v_entry ->> 'ingredient_id')::uuid;
      v_qty := (v_entry ->> 'qty')::integer;
    exception when others then
      raise exception 'invalid_entries' using errcode = 'P0007';
    end;

    if v_ingredient_id is null or v_qty is null or v_qty <= 0 or v_qty > 1000000 then
      raise exception 'invalid_entries' using errcode = 'P0007';
    end if;
    if v_ingredient_id = any (v_seen) then
      raise exception 'duplicate_ingredient:%', v_ingredient_id using errcode = 'P0007';
    end if;
    v_seen := array_append(v_seen, v_ingredient_id);

    select si.qty, si.track, i.active, i.name, i.unit
    into v_row
    from public.store_ingredients si
    join public.ingredients i on i.id = si.ingredient_id
    where si.store_id = p_store_id
      and si.ingredient_id = v_ingredient_id
    for update of si;

    if not found then
      raise exception 'store_ingredient_not_found' using errcode = 'P0404';
    end if;
    if not v_row.track or not v_row.active then
      raise exception 'ingredient_not_tracked' using errcode = 'P0409';
    end if;

    v_after := v_row.qty + v_qty;
    update public.store_ingredients si
    set qty = v_after
    where si.store_id = p_store_id and si.ingredient_id = v_ingredient_id;

    perform private.record_ingredient_movement(
      p_store_id, v_ingredient_id, v_qty, 'receive', null, v_movement_note, v_after
    );

    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'ingredient_id', v_ingredient_id,
      'name', v_row.name,
      'unit', v_row.unit,
      'qty', v_qty,
      'qty_before', v_row.qty,
      'qty_after', v_after
    ));
  end loop;

  insert into public.stock_receipts (store_id, request_id, received_by, note, items)
  values (p_store_id, p_request_id, v_uid, v_note, v_items)
  returning id into v_receipt_id;

  insert into public.event_log (store_id, actor_user_id, type, payload)
  values (
    p_store_id, v_uid, 'stock.received',
    jsonb_build_object('receipt_id', v_receipt_id, 'note', v_note, 'items', v_items)
  );

  return jsonb_build_object(
    'receipt_id', v_receipt_id,
    'received', jsonb_array_length(v_items),
    'items', v_items,
    'replayed', false
  );
end;
$$;

revoke all on function public.receive_store_ingredients(uuid, jsonb, text, uuid) from public, anon;
grant execute on function public.receive_store_ingredients(uuid, jsonb, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. O relatório de uma contagem ou de uma entrada, para o e-mail do dono
--
-- Contagem: por item, a contagem anterior (do caixa ou do painel) e o que
-- entrou, saiu e se perdeu desde ela; o esperado (o sistema à hora de contar),
-- o contado e a diferença. Mais a lista das movimentações que não são vendas
-- (entradas, perdas, acertos), com quem e quando.
-- Entrada: o que entrou, de quanto para quanto, a nota e quem.
-- O que o site esconde junta-o a rota, com o get_menu da sessão de quem contou
-- (a mesma regra que o POS mostra).
-- ---------------------------------------------------------------------------
create or replace function public.stock_update_report(
  p_count_id uuid default null,
  p_receipt_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_count public.stock_counts%rowtype;
  v_receipt public.stock_receipts%rowtype;
  v_store_id uuid;
  v_store record;
  v_by uuid;
  v_by_name text;
  v_items jsonb := '[]'::jsonb;
  v_movements jsonb := '[]'::jsonb;
  v_base jsonb;
begin
  if (p_count_id is null) = (p_receipt_id is null) then
    raise exception 'one_reference_required' using errcode = 'P0007';
  end if;

  if p_receipt_id is not null then
    select * into v_receipt from public.stock_receipts r where r.id = p_receipt_id;
    if not found then
      raise exception 'stock_receipt_not_found' using errcode = 'P0404';
    end if;
    v_store_id := v_receipt.store_id;
    v_by := v_receipt.received_by;
  else
    select * into v_count from public.stock_counts c where c.id = p_count_id;
    if not found then
      raise exception 'stock_count_not_found' using errcode = 'P0404';
    end if;
    v_store_id := v_count.store_id;
    v_by := v_count.counted_by;
  end if;

  select s.slug, coalesce(nullif(s.short_name, ''), s.name) as label
  into v_store
  from public.stores s
  where s.id = v_store_id;

  select sp.full_name into v_by_name from public.staff_profiles sp where sp.user_id = v_by;

  v_base := jsonb_build_object(
    'store_id', v_store_id,
    'store_name', v_store.label,
    'by_user_id', v_by,
    'by_name', v_by_name,
    'store_slug', v_store.slug
  );

  if p_receipt_id is not null then
    return v_base || jsonb_build_object(
      'type', 'receipt',
      'id', v_receipt.id,
      'created_at', v_receipt.created_at,
      'note', v_receipt.note,
      'items', v_receipt.items
    );
  end if;

  with contado as (
    select
      (x ->> 'ingredient_id')::uuid as ingredient_id,
      x ->> 'name' as name,
      x ->> 'unit' as unit,
      coalesce((x ->> 'cost_cents')::integer, 0) as cost_cents,
      (x ->> 'system_qty')::integer as expected,
      (x ->> 'counted_qty')::integer as counted,
      (x ->> 'difference')::integer as difference
    from jsonb_array_elements(v_count.items) x
  ),
  janela as (
    -- A contagem anterior de cada item: no caixa (stock_counts) ou no painel
    -- (movimento 'count'). Sem nenhuma, a última semana — e a partida fica "—".
    select c.ingredient_id, p.at as since, p.qty as opening,
      coalesce(p.at, v_count.created_at - interval '7 days') as desde
    from contado c
    left join lateral (
      select u.at, u.qty
      from (
        select sc.created_at as at, (y ->> 'counted_qty')::integer as qty
        from public.stock_counts sc
        cross join lateral jsonb_array_elements(sc.items) y
        where sc.store_id = v_count.store_id
          and sc.created_at < v_count.created_at
          and (y ->> 'ingredient_id')::uuid = c.ingredient_id
        union all
        select m.created_at, m.qty_after
        from public.ingredient_movements m
        where m.store_id = v_count.store_id
          and m.ingredient_id = c.ingredient_id
          and m.reason = 'count'
          and m.created_at < v_count.created_at
      ) u
      order by u.at desc
      limit 1
    ) p on true
  ),
  mov as (
    select m.*
    from janela j
    join public.ingredient_movements m
      on m.store_id = v_count.store_id
     and m.ingredient_id = j.ingredient_id
     and m.created_at > j.desde
     and m.created_at < v_count.created_at
  ),
  resumo as (
    select j.ingredient_id,
      coalesce(sum(m.delta) filter (where m.reason = 'receive'), 0)::integer as received,
      coalesce(-sum(m.delta) filter (where m.reason = 'sale'), 0)::integer as sold,
      count(distinct m.order_id) filter (where m.reason = 'sale')::integer as orders,
      coalesce(sum(m.delta) filter (where m.reason = 'void'), 0)::integer as returned,
      coalesce(-sum(m.delta) filter (where m.reason = 'waste'), 0)::integer as wasted,
      coalesce(sum(m.delta) filter (where m.reason in ('manual', 'count')), 0)::integer as adjusted
    from janela j
    left join mov m on m.ingredient_id = j.ingredient_id
    group by j.ingredient_id
  )
  select
    (
      select coalesce(jsonb_agg(jsonb_build_object(
        'ingredient_id', c.ingredient_id,
        'name', c.name,
        'unit', c.unit,
        'cost_cents', c.cost_cents,
        'since', j.since,
        'opening', j.opening,
        'received', r.received,
        'sold', r.sold,
        'orders', r.orders,
        'returned', r.returned,
        'wasted', r.wasted,
        'adjusted', r.adjusted,
        'expected', c.expected,
        'counted', c.counted,
        'difference', c.difference
      ) order by (c.difference <> 0) desc, coalesce(i.group_name, 'zzz'), i.sort, c.name), '[]'::jsonb)
      from contado c
      join janela j on j.ingredient_id = c.ingredient_id
      join resumo r on r.ingredient_id = c.ingredient_id
      left join public.ingredients i on i.id = c.ingredient_id
    ),
    (
      select coalesce(jsonb_agg(jsonb_build_object(
        'at', m.created_at,
        'name', i.name,
        'unit', i.unit,
        'reason', m.reason,
        'delta', m.delta,
        'qty_after', m.qty_after,
        'note', m.note,
        'by_name', sp.full_name
      ) order by m.created_at), '[]'::jsonb)
      from (
        select * from mov where mov.reason not in ('sale', 'void')
        order by mov.created_at desc
        limit 200
      ) m
      join public.ingredients i on i.id = m.ingredient_id
      left join public.staff_profiles sp on sp.user_id = m.created_by
    )
  into v_items, v_movements;

  return v_base || jsonb_build_object(
    'type', 'count',
    'id', v_count.id,
    'kind', v_count.kind,
    'created_at', v_count.created_at,
    'items', v_items,
    'movements', v_movements
  );
end;
$$;

revoke all on function public.stock_update_report(uuid, uuid) from public, anon, authenticated;
grant execute on function public.stock_update_report(uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 3. O e-mail "Estoque actualizado" nos e-mails do sistema
-- ---------------------------------------------------------------------------
alter table public.email_system_templates
  drop constraint if exists email_system_templates_key_check;
alter table public.email_system_templates
  add constraint email_system_templates_key_check
  check (key in ('paid', 'cancelled', 'proof', 'account_code', 'cash_close', 'cash_day', 'digest', 'monthly', 'alerts', 'stock'));

-- ---------------------------------------------------------------------------
-- 4. A contagem no painel também fica em stock_counts
-- ---------------------------------------------------------------------------
-- O dono quer o e-mail "a cada contagem", e o gerente conta no painel
-- (/estoque, aba Contagem ou um item só). count_store_ingredients faz o mesmo
-- de antes e guarda a contagem como as do caixa (kind 'spot', sem turno), com
-- o sistema, o contado e a diferença de cada item; devolve count_id para a rota
-- do e-mail. A contagem seguinte passa a ver esta como "a anterior".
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
  v_count_items jsonb := '[]'::jsonb;
  v_count_id uuid;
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

    select si.qty, si.track, i.name, i.unit, i.cost_cents
    into v_row
    from public.store_ingredients si
    join public.ingredients i on i.id = si.ingredient_id
    where si.store_id = p_store_id
      and si.ingredient_id = v_ingredient_id
    for update of si;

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

    -- Um item que não era contado não tinha número do sistema: a primeira
    -- contagem não tem diferença, é o arranque.
    v_count_items := v_count_items || jsonb_build_array(jsonb_build_object(
      'ingredient_id', v_ingredient_id,
      'name', v_row.name,
      'unit', v_row.unit,
      'cost_cents', v_row.cost_cents,
      'system_qty', case when v_row.track then v_row.qty else v_qty end,
      'counted_qty', v_qty,
      'difference', case when v_row.track then v_qty - v_row.qty else 0 end
    ));
  end loop;

  insert into public.stock_counts (store_id, cash_session_id, kind, request_id, counted_by, items)
  values (p_store_id, null, 'spot', gen_random_uuid(), v_uid, v_count_items)
  returning id into v_count_id;

  insert into public.event_log (store_id, actor_user_id, type, payload)
  values (
    p_store_id, v_uid, 'ingredient.counted',
    jsonb_build_object(
      'note', v_note, 'counted', v_counted, 'changed', v_changed, 'items', v_summary, 'count_id', v_count_id
    )
  );

  return jsonb_build_object(
    'store_id', p_store_id, 'counted', v_counted, 'changed', v_changed, 'count_id', v_count_id
  );
end;
$$;

revoke all on function public.count_store_ingredients(uuid, jsonb, text) from public, anon;
grant execute on function public.count_store_ingredients(uuid, jsonb, text) to authenticated;

notify pgrst, 'reload schema';
