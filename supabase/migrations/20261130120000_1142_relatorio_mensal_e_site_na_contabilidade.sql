-- 1142: o relatório mensal de vendas e o site na exportação do contabilista.
--
-- 1) export_sales_for_accounting só lia `payments`. O site por comprovativo
--    (M-Pesa/e-Mola conferidos à mão) nunca escreve aí: o meio fica no próprio
--    pedido. Resultado: o CSV e o resumo do contabilista deixavam de fora todas
--    as vendas do site (Novembro de 2026: ~590 mil MT). Agora o pedido do site
--    já aprovado e sem linha de pagamento entra como um pagamento confirmado do
--    total, no meio que o pedido regista. Quem tem linha em `payments`
--    (balcão, mesa, Paysuite) continua exactamente igual.
--
-- 2) get_monthly_sales_report: o relatório do mês por loja (ou de todas, só o
--    dono), o mesmo que o de Outubro de 2026 feito à mão — facturação, produtos,
--    dias, horas, canais, meios, zonas, cancelados e clientes. Só leitura.

create or replace function public.export_sales_for_accounting(
  p_store_id uuid default null,
  p_from timestamptz default null,
  p_to timestamptz default null
)
returns table (
  store_name text,
  sale_date date,
  sale_time text,
  order_number text,
  daily_number integer,
  channel text,
  order_status text,
  customer_name text,
  customer_phone text,
  subtotal_cents integer,
  delivery_fee_cents integer,
  order_total_cents integer,
  payment_method text,
  payment_amount_cents integer,
  payment_status text,
  payment_reference text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_from timestamptz := coalesce(p_from, date_trunc('month', now()));
  v_to   timestamptz := coalesce(p_to, now() + interval '1 day');
begin
  if (select auth.uid()) is null then
    raise exception 'not_authenticated' using errcode = 'P0020';
  end if;

  if p_store_id is null then
    if not private.auth_is_owner() then
      raise exception 'export_access_denied' using errcode = 'P0403';
    end if;
  elsif not private.auth_can_store(p_store_id) then
    raise exception 'export_access_denied' using errcode = 'P0403';
  end if;

  if private.auth_role() not in ('owner', 'manager') then
    raise exception 'export_access_denied' using errcode = 'P0403';
  end if;

  if v_to <= v_from then
    raise exception 'invalid_period' using errcode = 'P0007';
  end if;

  return query
  select * from (
    select
      s.short_name,
      (o.created_at at time zone 'Africa/Maputo')::date,
      to_char(o.created_at at time zone 'Africa/Maputo', 'HH24:MI'),
      o.order_number,
      o.daily_number,
      o.channel,
      o.status,
      o.customer_name,
      o.customer_phone,
      o.subtotal_cents,
      o.delivery_fee_cents,
      o.total_cents,
      p.method,
      p.amount_cents,
      p.status,
      p.provider_ref
    from public.payments p
    join public.orders o on o.id = p.order_id
    join public.stores s on s.id = o.store_id
    where p.status in ('confirmed', 'refunded')
      and o.created_at >= v_from
      and o.created_at < v_to
      and (p_store_id is null or o.store_id = p_store_id)

    union all

    -- Site por comprovativo: aprovado = pago; o dinheiro é o total do pedido.
    select
      s.short_name,
      (o.created_at at time zone 'Africa/Maputo')::date,
      to_char(o.created_at at time zone 'Africa/Maputo', 'HH24:MI'),
      o.order_number,
      o.daily_number,
      o.channel,
      o.status,
      o.customer_name,
      o.customer_phone,
      o.subtotal_cents,
      o.delivery_fee_cents,
      o.total_cents,
      o.payment_method,
      o.total_cents,
      'confirmed'::text,
      coalesce(o.payment_reference, o.payment_provider_ref)
    from public.orders o
    join public.stores s on s.id = o.store_id
    where o.channel in ('delivery', 'pickup')
      and o.status in ('paid', 'approved', 'in_preparation', 'ready', 'delivered')
      and o.payment_method is distinct from 'no_payment'
      and o.total_cents > 0
      and not exists (select 1 from public.payments p where p.order_id = o.id)
      and o.created_at >= v_from
      and o.created_at < v_to
      and (p_store_id is null or o.store_id = p_store_id)
  ) linhas
  order by 2, 3, 4;
end;
$$;

revoke all on function public.export_sales_for_accounting(uuid, timestamptz, timestamptz)
  from public, anon;
grant execute on function public.export_sales_for_accounting(uuid, timestamptz, timestamptz)
  to authenticated;

create or replace function public.get_monthly_sales_report(
  p_month date,
  p_store_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  -- Horas de parede em Maputo: `lt` abaixo é `created_at at time zone 'Africa/Maputo'`.
  v_from timestamp := date_trunc('month', p_month::timestamp);
  v_to   timestamp := date_trunc('month', p_month::timestamp) + interval '1 month';
  v_prev timestamp := date_trunc('month', p_month::timestamp) - interval '1 month';
begin
  if (select auth.uid()) is null then
    raise exception 'not_authenticated' using errcode = 'P0020';
  end if;

  if p_month is null then
    raise exception 'invalid_period' using errcode = 'P0007';
  end if;

  if p_store_id is null then
    if not private.auth_is_owner() then
      raise exception 'report_access_denied' using errcode = 'P0403';
    end if;
  elsif not private.auth_can_store(p_store_id) then
    raise exception 'report_access_denied' using errcode = 'P0403';
  end if;

  if private.auth_role() not in ('owner', 'manager') then
    raise exception 'report_access_denied' using errcode = 'P0403';
  end if;

  return (
  with base as (
    select o.id, o.store_id, o.status, o.channel, o.fulfillment_type, o.customer_name,
           o.total_cents, o.subtotal_cents, o.delivery_fee_cents, o.delivery_zone_id, o.payment_method,
           o.payment_proof_path,
           coalesce(o.discount_cents, 0) + coalesce(o.bogo_discount_cents, 0)
             + coalesce(o.delivery_discount_cents, 0) + coalesce(o.manual_discount_cents, 0) as discount,
           (o.created_at at time zone 'Africa/Maputo') as lt,
           nullif(right(regexp_replace(coalesce(o.customer_phone, ''), '\D', '', 'g'), 9), '') as tel
    from public.orders o
  ),
  o as (
    select * from base
    where status = 'delivered' and lt >= v_from and lt < v_to
      and (p_store_id is null or store_id = p_store_id)
  ),
  c as (
    select * from base
    where status = 'cancelled' and lt >= v_from and lt < v_to
      and (p_store_id is null or store_id = p_store_id)
  ),
  prev as (
    select * from base
    where status = 'delivered' and lt >= v_prev and lt < v_from
      and (p_store_id is null or store_id = p_store_id)
  ),
  it as (
    select i.order_id, i.name_snapshot, i.variant_name_snapshot, i.qty, i.unit_price_cents,
           coalesce(mc.name, 'Sem categoria') as cat, coalesce(mc.sort, 9999) as cat_sort
    from public.order_items i
    join o on o.id = i.order_id
    left join public.menu_items mi on mi.id = i.menu_item_id
    left join public.menu_categories mc on mc.id = mi.category_id
  ),
  -- Um cliente é um telefone; "novo" = primeira compra de sempre (todas as lojas) no mês.
  primeiro as (
    select tel, min(lt) as primeiro from base where status = 'delivered' and tel is not null group by tel
  ),
  cli as (
    select o.tel, max(o.customer_name) as nome, count(*) as pedidos, sum(o.total_cents) as gasto,
           p.primeiro, (p.primeiro >= v_from) as novo
    from o join primeiro p using (tel)
    where o.tel is not null
    group by o.tel, p.primeiro
  ),
  -- O que entrou por meio: os pagamentos do balcão; nos pedidos sem linha de
  -- pagamento (site por comprovativo), o meio e o total do próprio pedido.
  pag as (
    select p.order_id, p.method, sum(p.amount_cents) as t
    from public.payments p join o on o.id = p.order_id
    where p.status = 'confirmed'
    group by 1, 2
    union all
    select o.id, o.payment_method, o.total_cents
    from o
    where not exists (select 1 from public.payments p where p.order_id = o.id and p.status = 'confirmed')
  ),
  dia as (
    select lt::date as d, count(*) as n, sum(total_cents) as t from o group by 1
  )
  select jsonb_build_object(
    'month', to_char(v_from, 'YYYY-MM-DD'),
    'store_id', p_store_id,
    'store_name', (select s.short_name from public.stores s where s.id = p_store_id),
    'kpi', (select jsonb_build_object(
        'pedidos', count(*), 'total', coalesce(sum(total_cents), 0), 'sub', coalesce(sum(subtotal_cents), 0),
        'taxa', coalesce(sum(delivery_fee_cents), 0), 'desc', coalesce(sum(discount), 0),
        'com_desc', count(*) filter (where discount > 0),
        'online_pedidos', count(*) filter (where channel in ('delivery', 'pickup')),
        'online_total', coalesce(sum(total_cents) filter (where channel in ('delivery', 'pickup')), 0),
        'delivery_pedidos', count(*) filter (where fulfillment_type = 'delivery'),
        'delivery_total', coalesce(sum(total_cents) filter (where fulfillment_type = 'delivery'), 0),
        'balcao_pedidos', count(*) filter (where channel = 'counter' and fulfillment_type = 'pickup'),
        'balcao_total', coalesce(sum(total_cents) filter (where channel = 'counter' and fulfillment_type = 'pickup'), 0),
        'mesa_pedidos', count(*) filter (where fulfillment_type = 'dine_in'),
        'mesa_total', coalesce(sum(total_cents) filter (where fulfillment_type = 'dine_in'), 0),
        'lojas', count(distinct store_id)
      ) from o),
    'anterior', (select jsonb_build_object(
        'pedidos', count(*), 'total', coalesce(sum(total_cents), 0), 'dias', count(distinct lt::date)
      ) from prev),
    'dia', coalesce((select jsonb_agg(jsonb_build_object('d', d, 'n', n, 't', t) order by d) from dia), '[]'::jsonb),
    'hora', coalesce((select jsonb_agg(x order by x.h) from (
        select extract(hour from lt)::int as h, count(*) as n, sum(total_cents) as t from o group by 1
      ) x), '[]'::jsonb),
    'canal', coalesce((select jsonb_agg(x order by x.t desc) from (
        select channel, fulfillment_type as ft, count(*) as n, sum(total_cents) as t from o group by 1, 2
      ) x), '[]'::jsonb),
    'pagamento', coalesce((select jsonb_agg(x order by x.t desc) from (
        select method as m, count(distinct order_id) as n, sum(t) as t from pag group by 1
      ) x), '[]'::jsonb),
    'zona', coalesce((select jsonb_agg(x order by x.n desc) from (
        select coalesce(z.name, 'Sem zona') as zona, count(*) as n, sum(o.total_cents) as t, sum(o.delivery_fee_cents) as fee
        from o left join public.delivery_zones z on z.id = o.delivery_zone_id
        where o.fulfillment_type = 'delivery' group by 1
      ) x), '[]'::jsonb),
    'categoria', coalesce((select jsonb_agg(x order by x.srt, x.cat) from (
        select cat, min(cat_sort) as srt, sum(qty) as q, sum(qty * unit_price_cents) as t from it group by 1
      ) x), '[]'::jsonb),
    'produto', coalesce((select jsonb_agg(x order by x.t desc, x.p) from (
        select cat, name_snapshot as p, sum(qty) as q, sum(qty * unit_price_cents) as t from it group by 1, 2
      ) x), '[]'::jsonb),
    'variante', coalesce((select jsonb_agg(x order by x.p, x.q desc) from (
        select name_snapshot as p, variant_name_snapshot as v, sum(qty) as q from it group by 1, 2
      ) x), '[]'::jsonb),
    'cancel', coalesce((select jsonb_agg(x order by x.n desc) from (
        select channel, fulfillment_type as ft, count(*) as n, coalesce(sum(total_cents), 0) as t,
               count(*) filter (where payment_proof_path is not null) as com_comprovativo
        from c group by 1, 2
      ) x), '[]'::jsonb),
    'clientes', (select jsonb_build_object(
        'pedidos_com_tel', (select count(*) from o where tel is not null),
        'pedidos_sem_tel', (select count(*) from o where tel is null),
        'unicos', count(*),
        'novos', count(*) filter (where novo),
        'recorrentes', count(*) filter (where not novo),
        'gasto_novos', coalesce(sum(gasto) filter (where novo), 0),
        'gasto_rec', coalesce(sum(gasto) filter (where not novo), 0),
        'ped_novos', coalesce(sum(pedidos) filter (where novo), 0),
        'ped_rec', coalesce(sum(pedidos) filter (where not novo), 0),
        'novos_voltaram', count(*) filter (where novo and pedidos >= 2),
        'dist', coalesce((select jsonb_agg(x order by x.k) from (
            select least(pedidos, 5)::int as k, count(*) as n from cli group by 1
          ) x), '[]'::jsonb),
        'novos_dia', coalesce((select jsonb_agg(x order by x.d) from (
            select primeiro::date as d, count(*) as n from cli where novo group by 1
          ) x), '[]'::jsonb),
        'top', coalesce((select jsonb_agg(x) from (
            select nome, right(tel, 3) as tel, pedidos, gasto, novo from cli order by gasto desc, pedidos desc limit 15
          ) x), '[]'::jsonb),
        'base_total', (select count(*) from primeiro where primeiro < v_to),
        'base_desde', (select to_char(min(primeiro), 'YYYY-MM-DD') from primeiro),
        'perdidos', (select count(*) from (select distinct tel from prev where tel is not null) a
                     where not exists (select 1 from o where o.tel = a.tel))
      ) from cli),
    'novos_canal', coalesce((select jsonb_agg(x order by x.n desc) from (
        select fo.channel, fo.fulfillment_type as ft, count(*) as n from (
          select distinct on (o.tel) o.tel, o.channel, o.fulfillment_type
          from o join cli using (tel) where cli.novo order by o.tel, o.lt
        ) fo group by 1, 2
      ) x), '[]'::jsonb)
  )
  );
end;
$$;

revoke all on function public.get_monthly_sales_report(date, uuid) from public, anon;
grant execute on function public.get_monthly_sales_report(date, uuid) to authenticated;
