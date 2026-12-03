-- 1147 — Contagem do turno: o caixa conta o estoque ao abrir e ao fechar.
--
-- Pedido do dono (3 Dez): quem está no caixa conta os itens na abertura e no
-- fecho, em cartões com foto, e o e-mail do fecho mostra se bate.
--
-- Regras:
--   * Conta-se às cegas. O caixa não vê o número do sistema; vê só, antes de
--     guardar, QUAIS itens não batem, para os contar outra vez (um dedo a mais
--     no teclado não vira uma falta). A diferença em número vai para o dono.
--   * Conta só o que já é contado (`store_ingredients.track`). Ligar um item
--     novo é do dono/gerente, no painel: um item ligado a zero esconde produtos
--     no site.
--   * Contar é dizer quanto HÁ: o saldo passa a ser o contado, com movimento
--     'count'. Repetir o mesmo pedido (`p_request_id`) devolve a mesma
--     contagem e não regista nada outra vez (regra 4).
--   * Nunca pára a venda (regra 1): a contagem é um passo do caixa que se
--     pode saltar; a venda não depende dela.
--
-- Perfis: owner, manager e cashier da loja. A cozinha não conta.

-- ---------------------------------------------------------------------------
-- 1. A contagem, guardada como foi feita
-- ---------------------------------------------------------------------------
create table if not exists public.stock_counts (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  cash_session_id uuid references public.cash_sessions(id) on delete set null,
  kind text not null check (kind in ('open', 'close', 'spot')),
  request_id uuid not null unique,
  counted_by uuid references auth.users(id) on delete set null,
  -- [{ingredient_id, name, unit, cost_cents, system_qty, counted_qty, difference}]
  items jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array'),
  created_at timestamptz not null default now()
);

create index if not exists stock_counts_store_created_at_idx
  on public.stock_counts (store_id, created_at desc);
create index if not exists stock_counts_session_idx
  on public.stock_counts (cash_session_id, kind, created_at desc);

alter table public.stock_counts enable row level security;

drop policy if exists stock_counts_select on public.stock_counts;
create policy stock_counts_select on public.stock_counts
for select to authenticated
using (
  (select private.auth_can_store(store_id))
  and (select private.auth_role()) in ('owner', 'manager', 'cashier')
);

revoke all on table public.stock_counts from public, anon, authenticated;
grant select on table public.stock_counts to authenticated;

comment on table public.stock_counts is
  'Contagens do turno (1147): abertura, fecho e rapidas. Escreve-se so por record_shift_count.';

-- ---------------------------------------------------------------------------
-- 2. Quem pode contar
-- ---------------------------------------------------------------------------
create or replace function private.assert_shift_counter(p_store_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_role text;
begin
  if (select auth.uid()) is null then
    raise exception 'not_authenticated' using errcode = 'P0020';
  end if;

  v_role := private.auth_role();
  if v_role is null or v_role not in ('owner', 'manager', 'cashier') then
    raise exception 'stock_count_denied' using errcode = 'P0403';
  end if;

  if p_store_id is null or not private.auth_can_store(p_store_id) then
    raise exception 'store_access_denied' using errcode = 'P0403';
  end if;
end;
$$;

revoke all on function private.assert_shift_counter(uuid) from public, anon, authenticated;

-- Lê e valida a lista que vem do POS: [{ingredient_id, qty}], sem repetidos,
-- inteiros de 0 a 1 000 000, só itens contados desta loja.
create or replace function private.shift_count_entries(p_store_id uuid, p_counts jsonb)
returns table (ingredient_id uuid, counted integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_entry jsonb;
  v_ingredient_id uuid;
  v_qty integer;
  v_seen uuid[] := array[]::uuid[];
begin
  if p_counts is null
    or jsonb_typeof(p_counts) <> 'array'
    or jsonb_array_length(p_counts) = 0
    or jsonb_array_length(p_counts) > 500
  then
    raise exception 'invalid_counts' using errcode = 'P0007';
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

    if not exists (
      select 1
      from public.store_ingredients si
      join public.ingredients i on i.id = si.ingredient_id
      where si.store_id = p_store_id
        and si.ingredient_id = v_ingredient_id
        and si.track
        and i.active
    ) then
      raise exception 'ingredient_not_counted' using errcode = 'P0404';
    end if;

    ingredient_id := v_ingredient_id;
    counted := v_qty;
    return next;
  end loop;
end;
$$;

revoke all on function private.shift_count_entries(uuid, jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. O que se conta no caixa, sem o número do sistema
-- ---------------------------------------------------------------------------
create or replace function public.list_shift_count_items(p_store_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_session record;
  v_items jsonb;
  v_last record;
begin
  perform private.assert_shift_counter(p_store_id);

  select cs.id, cs.opened_at
  into v_session
  from public.cash_sessions cs
  where cs.store_id = p_store_id
    and cs.closed_at is null
  order by cs.opened_at desc
  limit 1;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'ingredient_id', i.id,
        'name', i.name,
        'unit', i.unit,
        'photo_url', i.photo_url,
        'group_name', i.group_name,
        'sort', i.sort
      )
      order by coalesce(i.group_name, 'zzz'), i.sort, i.name
    ),
    '[]'::jsonb
  )
  into v_items
  from public.store_ingredients si
  join public.ingredients i on i.id = si.ingredient_id
  where si.store_id = p_store_id
    and si.track
    and i.active;

  select sc.created_at, sc.kind
  into v_last
  from public.stock_counts sc
  where sc.store_id = p_store_id
  order by sc.created_at desc
  limit 1;

  return jsonb_build_object(
    'store_id', p_store_id,
    'session_id', v_session.id,
    'session_opened_at', v_session.opened_at,
    'open_counted_at', (
      select max(sc.created_at) from public.stock_counts sc
      where v_session.id is not null and sc.cash_session_id = v_session.id and sc.kind = 'open'
    ),
    'close_counted_at', (
      select max(sc.created_at) from public.stock_counts sc
      where v_session.id is not null and sc.cash_session_id = v_session.id and sc.kind = 'close'
    ),
    'last_counted_at', v_last.created_at,
    'last_kind', v_last.kind,
    'items', v_items
  );
end;
$$;

revoke all on function public.list_shift_count_items(uuid) from public, anon;
grant execute on function public.list_shift_count_items(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Conferir antes de guardar: quais não batem (sem dizer por quanto)
-- ---------------------------------------------------------------------------
create or replace function public.check_shift_count(p_store_id uuid, p_counts jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_mismatched jsonb;
begin
  perform private.assert_shift_counter(p_store_id);

  select coalesce(jsonb_agg(e.ingredient_id), '[]'::jsonb)
  into v_mismatched
  from private.shift_count_entries(p_store_id, p_counts) e
  join public.store_ingredients si
    on si.store_id = p_store_id and si.ingredient_id = e.ingredient_id
  where si.qty <> e.counted;

  return jsonb_build_object('mismatched', v_mismatched);
end;
$$;

revoke all on function public.check_shift_count(uuid, jsonb) from public, anon;
grant execute on function public.check_shift_count(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Guardar a contagem
-- ---------------------------------------------------------------------------
create or replace function public.record_shift_count(
  p_store_id uuid,
  p_kind text,
  p_counts jsonb,
  p_request_id uuid,
  p_cash_session_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_existing public.stock_counts%rowtype;
  v_session_id uuid := p_cash_session_id;
  v_count_id uuid;
  v_row record;
  v_items jsonb := '[]'::jsonb;
  v_mismatched jsonb := '[]'::jsonb;
  v_counted integer := 0;
  v_changed integer := 0;
  v_note text;
begin
  perform private.assert_shift_counter(p_store_id);

  if p_kind is null or p_kind not in ('open', 'close', 'spot') then
    raise exception 'invalid_count_kind' using errcode = 'P0007';
  end if;
  if p_request_id is null then
    raise exception 'request_id_required' using errcode = 'P0007';
  end if;

  -- O mesmo toque, repetido depois de uma resposta perdida, devolve a mesma
  -- contagem. Só para a mesma loja: a chave não abre contagens de outra.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('stock_count:' || p_request_id::text, 0)
  );
  select * into v_existing from public.stock_counts sc where sc.request_id = p_request_id;
  if found then
    if v_existing.store_id <> p_store_id then
      raise exception 'request_id_conflict' using errcode = 'P0409';
    end if;
    return jsonb_build_object(
      'count_id', v_existing.id,
      'kind', v_existing.kind,
      'counted', jsonb_array_length(v_existing.items),
      'changed', (
        select count(*)::integer from jsonb_array_elements(v_existing.items) x
        where (x ->> 'difference')::integer <> 0
      ),
      'mismatched', (
        select coalesce(jsonb_agg(x -> 'ingredient_id'), '[]'::jsonb)
        from jsonb_array_elements(v_existing.items) x
        where (x ->> 'difference')::integer <> 0
      ),
      'replayed', true
    );
  end if;

  -- O turno: o que veio, se for desta loja; senão o turno aberto da loja.
  if v_session_id is not null and not exists (
    select 1 from public.cash_sessions cs
    where cs.id = v_session_id and cs.store_id = p_store_id
  ) then
    raise exception 'cash_session_not_found' using errcode = 'P0404';
  end if;
  if v_session_id is null then
    select cs.id into v_session_id
    from public.cash_sessions cs
    where cs.store_id = p_store_id and cs.closed_at is null
    order by cs.opened_at desc
    limit 1;
  end if;

  v_note := case p_kind
    when 'open' then 'Contagem de abertura do turno'
    when 'close' then 'Contagem de fecho do turno'
    else 'Contagem rápida no caixa'
  end;

  for v_row in
    select e.ingredient_id, e.counted, si.qty as system_qty, i.name, i.unit, i.cost_cents
    from private.shift_count_entries(p_store_id, p_counts) e
    join public.store_ingredients si
      on si.store_id = p_store_id and si.ingredient_id = e.ingredient_id
    join public.ingredients i on i.id = e.ingredient_id
  loop
    -- Lê de novo com o cadeado: uma venda pode ter tirado entretanto.
    select si.qty into v_row.system_qty
    from public.store_ingredients si
    where si.store_id = p_store_id and si.ingredient_id = v_row.ingredient_id
    for update;

    update public.store_ingredients si
    set qty = v_row.counted
    where si.store_id = p_store_id and si.ingredient_id = v_row.ingredient_id;

    v_counted := v_counted + 1;
    if v_row.counted <> v_row.system_qty then
      perform private.record_ingredient_movement(
        p_store_id, v_row.ingredient_id, v_row.counted - v_row.system_qty, 'count', null, v_note, v_row.counted
      );
      v_changed := v_changed + 1;
      v_mismatched := v_mismatched || to_jsonb(v_row.ingredient_id);
    end if;

    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'ingredient_id', v_row.ingredient_id,
      'name', v_row.name,
      'unit', v_row.unit,
      'cost_cents', v_row.cost_cents,
      'system_qty', v_row.system_qty,
      'counted_qty', v_row.counted,
      'difference', v_row.counted - v_row.system_qty
    ));
  end loop;

  insert into public.stock_counts (store_id, cash_session_id, kind, request_id, counted_by, items)
  values (p_store_id, v_session_id, p_kind, p_request_id, v_uid, v_items)
  returning id into v_count_id;

  insert into public.event_log (store_id, actor_user_id, type, payload)
  values (
    p_store_id, v_uid, 'stock.shift_counted',
    jsonb_build_object(
      'count_id', v_count_id,
      'kind', p_kind,
      'cash_session_id', v_session_id,
      'counted', v_counted,
      'changed', v_changed
    )
  );

  return jsonb_build_object(
    'count_id', v_count_id,
    'kind', p_kind,
    'counted', v_counted,
    'changed', v_changed,
    'mismatched', v_mismatched,
    'replayed', false
  );
end;
$$;

revoke all on function public.record_shift_count(uuid, text, jsonb, uuid, uuid) from public, anon;
grant execute on function public.record_shift_count(uuid, text, jsonb, uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. O estoque do turno, para o e-mail do fecho
--
-- Por item: de onde partiu (a contagem de abertura deste turno; sem ela, a
-- última contagem antes de o turno abrir), o que entrou, saiu e se perdeu
-- entre essa contagem e a de fecho, o esperado (o sistema à hora do fecho),
-- o contado e a diferença. Sem contagem de fecho, diz só o que saiu.
-- ---------------------------------------------------------------------------
create or replace function public.shift_stock_report(p_cash_session_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_session record;
  v_end timestamptz;
  v_open record;
  v_close record;
  v_items jsonb;
  v_sold jsonb;
begin
  select cs.id, cs.store_id, cs.opened_at, cs.closed_at
  into v_session
  from public.cash_sessions cs
  where cs.id = p_cash_session_id;

  if not found then
    raise exception 'cash_session_not_found' using errcode = 'P0404';
  end if;
  perform private.assert_shift_counter(v_session.store_id);

  v_end := coalesce(v_session.closed_at, pg_catalog.now());

  select sc.created_at, coalesce(sp.full_name, '') as by_name
  into v_open
  from public.stock_counts sc
  left join public.staff_profiles sp on sp.user_id = sc.counted_by
  where sc.cash_session_id = v_session.id and sc.kind = 'open'
  order by sc.created_at
  limit 1;

  select sc.created_at, coalesce(sp.full_name, '') as by_name
  into v_close
  from public.stock_counts sc
  left join public.staff_profiles sp on sp.user_id = sc.counted_by
  where sc.cash_session_id = v_session.id and sc.kind = 'close'
  order by sc.created_at desc
  limit 1;

  with fecho as (
    -- A última contagem de fecho deste turno para cada item.
    select distinct on ((x ->> 'ingredient_id')::uuid)
      (x ->> 'ingredient_id')::uuid as ingredient_id,
      (x ->> 'system_qty')::integer as expected,
      (x ->> 'counted_qty')::integer as counted,
      (x ->> 'difference')::integer as difference,
      sc.created_at as closed_at
    from public.stock_counts sc
    cross join lateral jsonb_array_elements(sc.items) x
    where sc.cash_session_id = v_session.id and sc.kind = 'close'
    order by (x ->> 'ingredient_id')::uuid, sc.created_at desc
  ),
  partida as (
    -- A abertura deste turno; sem ela, a última contagem antes de abrir.
    select distinct on (f.ingredient_id)
      f.ingredient_id,
      (x ->> 'counted_qty')::integer as opening,
      sc.created_at as opened_at
    from fecho f
    join public.stock_counts sc
      on sc.store_id = v_session.store_id
     and sc.created_at < f.closed_at
     and (
       (sc.cash_session_id = v_session.id and sc.kind = 'open')
       or sc.created_at <= v_session.opened_at
     )
    cross join lateral jsonb_array_elements(sc.items) x
    where (x ->> 'ingredient_id')::uuid = f.ingredient_id
    order by f.ingredient_id,
      (sc.cash_session_id = v_session.id and sc.kind = 'open') desc,
      sc.created_at desc
  ),
  pelo_meio as (
    select f.ingredient_id,
      coalesce(sum(m.delta) filter (where m.reason = 'receive'), 0)::integer as received,
      coalesce(-sum(m.delta) filter (where m.reason = 'sale'), 0)::integer as sold,
      coalesce(sum(m.delta) filter (where m.reason = 'void'), 0)::integer as returned,
      coalesce(-sum(m.delta) filter (where m.reason = 'waste'), 0)::integer as wasted,
      coalesce(sum(m.delta) filter (where m.reason in ('manual', 'count')), 0)::integer as adjusted
    from fecho f
    left join partida p on p.ingredient_id = f.ingredient_id
    left join public.ingredient_movements m
      on m.store_id = v_session.store_id
     and m.ingredient_id = f.ingredient_id
     and m.created_at > coalesce(p.opened_at, v_session.opened_at)
     and m.created_at < f.closed_at
    group by f.ingredient_id
  )
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'ingredient_id', f.ingredient_id,
      'name', i.name,
      'unit', i.unit,
      'cost_cents', i.cost_cents,
      'opening', p.opening,
      'received', pm.received,
      'sold', pm.sold,
      'returned', pm.returned,
      'wasted', pm.wasted,
      'adjusted', pm.adjusted,
      'expected', f.expected,
      'counted', f.counted,
      'difference', f.difference
    )
    order by (f.difference <> 0) desc, coalesce(i.group_name, 'zzz'), i.sort, i.name
  ), '[]'::jsonb)
  into v_items
  from fecho f
  join public.ingredients i on i.id = f.ingredient_id
  left join partida p on p.ingredient_id = f.ingredient_id
  left join pelo_meio pm on pm.ingredient_id = f.ingredient_id;

  -- O que as vendas do turno tiraram, contado ou não no fecho.
  select coalesce(jsonb_agg(
    jsonb_build_object('ingredient_id', s.ingredient_id, 'name', i.name, 'unit', i.unit, 'qty', s.qty)
    order by s.qty desc, i.name
  ), '[]'::jsonb)
  into v_sold
  from (
    select m.ingredient_id, (-sum(m.delta))::integer as qty
    from public.ingredient_movements m
    where m.store_id = v_session.store_id
      and m.reason in ('sale', 'void')
      and m.created_at >= v_session.opened_at
      and m.created_at <= v_end
    group by m.ingredient_id
    having -sum(m.delta) <> 0
  ) s
  join public.ingredients i on i.id = s.ingredient_id;

  return jsonb_build_object(
    'session_id', v_session.id,
    'store_id', v_session.store_id,
    'open_counted_at', v_open.created_at,
    'open_counted_by', nullif(v_open.by_name, ''),
    'close_counted_at', v_close.created_at,
    'close_counted_by', nullif(v_close.by_name, ''),
    'items', v_items,
    'sold', v_sold
  );
end;
$$;

revoke all on function public.shift_stock_report(uuid) from public, anon;
grant execute on function public.shift_stock_report(uuid) to authenticated;
