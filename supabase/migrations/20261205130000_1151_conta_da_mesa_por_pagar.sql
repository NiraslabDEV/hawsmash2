-- 1151 — A conta da mesa, por pagar, em papel.
--
-- Pedido da loja (5 Dez): a caixa abre a mesa no POS, carrega num botão e sai
-- um resumo da conta — cada artigo com o preço e o total — para levar à mesa
-- e cobrar. É só um resumo: não fecha nada, não mexe em dinheiro nem stock.
-- Quando o cliente paga, "FECHAR CONTA" (close_table_bill) faz o que já fazia:
-- regista o pagamento e imprime o talão com os pagamentos e o troco.
--
-- O papel usa o mesmo formato do talão da conta paga (talao_completo, 1081),
-- que as bridges das lojas já sabem imprimir — sem actualizar os mini-PCs.
-- Sem pagamentos, o talão não leva o selo "PAGO"; as observações dizem que
-- não é recibo.
--
-- O "Pedir a conta" do garçom (1127) continua a ser o aviso ao balcão; este é
-- o papel para o cliente.

-- ---------------------------------------------------------------------------
-- 1. As linhas da conta: o mesmo artigo de vários pedidos numa linha só
-- ---------------------------------------------------------------------------
-- A mesma agregação do talão da conta paga (build_table_bill_ticket, 1081).
create or replace function private.table_ticket_lines(p_order_ids uuid[])
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'name', l.name,
      'quantity', l.qty,
      'notes', l.notes,
      'line_total_cents', l.line_total_cents
    ) order by l.first_seen
  ), '[]'::jsonb)
  from (
    select
      artigo.name,
      artigo.notes,
      sum(artigo.qty)::integer as qty,
      sum(artigo.line_total)::integer as line_total_cents,
      min(artigo.created_at) as first_seen
    from (
      select
        case
          when nullif(btrim(oi.variant_name_snapshot), '') is null
            or strpos(lower(oi.name_snapshot), lower(btrim(oi.variant_name_snapshot))) > 0
          then oi.name_snapshot
          else oi.name_snapshot || ' ' || btrim(oi.variant_name_snapshot)
        end
        || coalesce(
          ' + ' || (
            select string_agg(a.value ->> 'name', ' + ' order by a.ordinality)
            from jsonb_array_elements(
              case when jsonb_typeof(oi.addons) = 'array' then oi.addons else '[]'::jsonb end
            ) with ordinality as a(value, ordinality)
          ),
          ''
        ) as name,
        oi.notes,
        oi.qty,
        oi.qty * oi.unit_price_cents as line_total,
        o.created_at
      from public.order_items oi
      join public.orders o on o.id = oi.order_id
      where oi.order_id = any(p_order_ids)
    ) artigo
    group by artigo.name, artigo.notes
  ) l;
$$;
revoke all on function private.table_ticket_lines(uuid[]) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. O caixa imprime a conta por pagar
-- ---------------------------------------------------------------------------
-- p_payload: { requestId, deviceId, tableId }. O requestId é de cada toque:
-- repetir o mesmo não imprime outra vez; um toque novo é uma via nova.
create or replace function public.print_table_tab(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_request_id uuid;
  v_device_id uuid;
  v_table_id uuid;
  v_store public.stores%rowtype;
  v_table public.tables%rowtype;
  v_ids uuid[];
  v_subtotal integer;
  v_discount integer;
  v_total integer;
  v_name text;
  v_job_id uuid;
begin
  begin
    v_request_id := nullif(p_payload ->> 'requestId', '')::uuid;
    v_device_id := nullif(p_payload ->> 'deviceId', '')::uuid;
    v_table_id := nullif(p_payload ->> 'tableId', '')::uuid;
  exception when invalid_text_representation then
    raise exception 'invalid_pos_payload' using errcode = 'P0007';
  end;
  if v_request_id is null or v_table_id is null then
    raise exception 'invalid_pos_payload' using errcode = 'P0007';
  end if;

  -- Terminal da loja e perfil de caixa (owner, manager ou cashier).
  v_store := private.pos_device_store(v_device_id);

  if exists (
    select 1 from public.print_jobs pj
    where pj.store_id = v_store.id and pj.request_id = v_request_id
  ) then
    return jsonb_build_object('request_id', v_request_id, 'duplicate', true);
  end if;

  select t.* into v_table from public.tables t where t.id = v_table_id and t.store_id = v_store.id;
  if not found then
    raise exception 'invalid_table' using errcode = 'P0060';
  end if;

  select
    array_agg(o.id),
    coalesce(sum(o.subtotal_cents), 0)::integer,
    coalesce(sum(o.discount_cents), 0)::integer,
    coalesce(sum(o.total_cents), 0)::integer
  into v_ids, v_subtotal, v_discount, v_total
  from private.table_tab_order_ids(v_store.id, v_table.id) t(id)
  join public.orders o on o.id = t.id;
  if v_ids is null then
    raise exception 'table_has_no_open_orders' using errcode = 'P0409';
  end if;
  v_name := private.table_tab_name(v_store.id, v_table.id);

  insert into public.print_jobs (store_id, order_id, station, kind, reprint_seq, request_id, payload)
  values (
    v_store.id, null, 'counter', 'order', 0, v_request_id,
    jsonb_build_object(
      'template', 'kitchen',
      'formato', 'talao_completo',
      'via', null,
      'station', 'counter',
      'store_short_name', v_store.short_name,
      'store_address', v_store.address,
      'store_phone', v_store.phone,
      'receipt_footer', null,
      'order_number', 'CONTA MESA ' || v_table.number,
      'daily_number', v_table.number,
      'channel', 'dine_in',
      'fulfillment_type', 'dine_in',
      'customer_name', coalesce(v_name, 'Mesa ' || v_table.number),
      'customer_phone', null,
      'address', null,
      'delivery_zone', null,
      'scheduled_for', null,
      'items', private.table_ticket_lines(v_ids),
      'notes', 'CONTA POR PAGAR - NÃO É RECIBO',
      'subtotal_cents', v_subtotal,
      'delivery_fee_cents', 0,
      'discount_cents', v_discount,
      'total_cents', v_total,
      'payment_method', null,
      'payments', null,
      'cash_received_cents', null,
      'change_cents', null,
      'created_at', now()
    )
  )
  on conflict (store_id, request_id, station, kind) where request_id is not null do nothing
  returning id into v_job_id;

  insert into public.event_log (store_id, actor_user_id, type, payload)
  values (v_store.id, v_uid, 'table.tab_printed', jsonb_build_object(
    'request_id', v_request_id, 'device_id', v_device_id, 'table_number', v_table.number,
    'order_ids', to_jsonb(v_ids), 'total_cents', v_total, 'job_id', v_job_id));

  update public.devices set last_seen_at = now() where id = v_device_id;

  return jsonb_build_object('request_id', v_request_id, 'table_number', v_table.number,
    'total_cents', v_total, 'order_count', cardinality(v_ids), 'duplicate', false);
end;
$$;

revoke all on function public.print_table_tab(jsonb) from public, anon;
grant execute on function public.print_table_tab(jsonb) to authenticated;

notify pgrst, 'reload schema';
