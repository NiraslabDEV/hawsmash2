-- 1148 — Entrada de mercadoria: vários itens de uma vez, no painel.
--
-- Pedido do dono (3 Dez): no backoffice, dar entrada como se conta no caixa —
-- cartões com foto, tocar, escrever quanto chegou. Uma entrega do fornecedor
-- traz carne, pão e queijo juntos; regista-se tudo num só "Guardar".
--
-- Regras:
--   * Tudo ou nada: ou entram todos os itens da entrega, ou nenhum.
--   * Repetir o mesmo pedido (`p_request_id`) não soma duas vezes (regra 4):
--     devolve a mesma entrada.
--   * Só itens já contados (`track`) e activos: somar a um número que nunca
--     foi contado não quer dizer nada — conta-se primeiro.
--   * Dono e gerente da loja (como as outras entradas do painel).
--   * Cada item fica com movimento 'receive' (o histórico do item mostra-o) e
--     a entrega inteira fica em `stock_receipts`, com a nota (fornecedor).

create table if not exists public.stock_receipts (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  request_id uuid not null unique,
  received_by uuid references auth.users(id) on delete set null,
  note text,
  -- [{ingredient_id, name, unit, qty, qty_before, qty_after}]
  items jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array'),
  created_at timestamptz not null default now()
);

create index if not exists stock_receipts_store_created_at_idx
  on public.stock_receipts (store_id, created_at desc);

alter table public.stock_receipts enable row level security;

drop policy if exists stock_receipts_select on public.stock_receipts;
create policy stock_receipts_select on public.stock_receipts
for select to authenticated
using (
  (select private.auth_can_store(store_id))
  and (select private.auth_role()) in ('owner', 'manager')
);

revoke all on table public.stock_receipts from public, anon, authenticated;
grant select on table public.stock_receipts to authenticated;

comment on table public.stock_receipts is
  'Entradas de mercadoria em lote (1148). Escreve-se so por receive_store_ingredients.';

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
  perform private.assert_stock_manager(p_store_id);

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
