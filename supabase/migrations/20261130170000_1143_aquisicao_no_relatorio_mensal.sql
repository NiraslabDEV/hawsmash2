-- 1143: a aquisição e o Google no relatório mensal; a origem dos pedidos do site, para trás.
--
-- 1) Origem dos pedidos, para trás (o mesmo de 1121). A gravação ao vivo da
--    origem (record_order_attribution, chamada por /api/create-order e
--    /api/payments) nunca funcionou em produção: o cookie dl_attr_* chega ao
--    servidor codificado duas vezes e readCookie só o descodificava uma — o
--    JSON falhava e a função saía sem gravar (corrigido no código nesta
--    mesma entrega). As 279 linhas que existiam vieram todas de 1121.
--    Repete-se a reposição a partir do evento `purchase` do browser para os
--    pedidos que entretanto ficaram sem linha. Só acrescenta (on conflict do
--    nothing); nenhuma atribuição existente muda. Linhas repostas: created_at
--    da migration e user_agent nulo.
--
-- 2) get_monthly_acquisition_report: visitas do site por origem (sessões que
--    viram o cardápio), funil, pedidos e clientes novos por origem, o mês
--    anterior para comparar, e a fotografia do Google de cada loja. Só leitura,
--    mesma porta do relatório de vendas (1142).

insert into public.order_attribution (
  order_id, store_id, session_id, channel, source, medium, campaign
)
select distinct on (o.id)
  o.id,
  o.store_id,
  e.session_id,
  coalesce(nullif(left(e.channel, 40), ''), 'direct'),
  coalesce(nullif(left(e.source, 120), ''), 'direto'),
  coalesce(nullif(left(e.medium, 120), ''), '(nenhum)'),
  nullif(left(e.campaign, 200), '')
from public.orders o
join public.analytics_events e
  on e.type = 'purchase'
 and private.try_uuid(coalesce(e.payload->>'order_id', e.payload->>'orderId')) = o.id
 and e.session_id not like 'server\_%'
 and e.session_id <> 'unknown'
where not private.is_pos_order(o.channel, o.client_sale_id)
  and not exists (select 1 from public.order_attribution a where a.order_id = o.id)
order by o.id, e.created_at, e.id
on conflict (order_id) do nothing;

create or replace function public.get_monthly_acquisition_report(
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
  -- Instantes reais: o mês em Maputo.
  v_from timestamptz := date_trunc('month', p_month::timestamp) at time zone 'Africa/Maputo';
  v_to   timestamptz := (date_trunc('month', p_month::timestamp) + interval '1 month') at time zone 'Africa/Maputo';
  v_prev timestamptz := (date_trunc('month', p_month::timestamp) - interval '1 month') at time zone 'Africa/Maputo';
  v_month date := date_trunc('month', p_month::timestamp)::date;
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
    with s as (
      select * from public.analytics_session_stats st
      where st.started_at >= v_from and st.started_at < v_to
        and (p_store_id is null or st.store_id = p_store_id)
    ),
    sp as (
      select * from public.analytics_session_stats st
      where st.started_at >= v_prev and st.started_at < v_from
        and (p_store_id is null or st.store_id = p_store_id)
    ),
    -- Pedidos do site entregues no mês, com a origem quando se conhece.
    o as (
      select o.id, o.total_cents, o.created_at,
             nullif(right(regexp_replace(coalesce(o.customer_phone, ''), '\D', '', 'g'), 9), '') as tel,
             a.channel, a.source
      from public.orders o
      left join public.order_attribution a on a.order_id = o.id
      where o.status = 'delivered'
        and o.channel in ('delivery', 'pickup')
        and o.created_at >= v_from and o.created_at < v_to
        and (p_store_id is null or o.store_id = p_store_id)
    ),
    op as (
      select a.channel, a.source
      from public.orders o
      left join public.order_attribution a on a.order_id = o.id
      where o.status = 'delivered'
        and o.channel in ('delivery', 'pickup')
        and o.created_at >= v_prev and o.created_at < v_from
        and (p_store_id is null or o.store_id = p_store_id)
    ),
    -- Primeira compra de sempre de cada telefone (todas as lojas, todos os canais).
    primeiro as (
      select distinct on (t.tel) t.tel, t.id, t.created_at
      from (
        select o.id, o.created_at,
               nullif(right(regexp_replace(coalesce(o.customer_phone, ''), '\D', '', 'g'), 9), '') as tel
        from public.orders o
        where o.status = 'delivered'
      ) t
      where t.tel is not null
      order by t.tel, t.created_at, t.id
    ),
    novos as (
      select o.channel, o.source
      from o join primeiro p on p.id = o.id
    )
    select jsonb_build_object(
      'month', to_char(v_month, 'YYYY-MM-DD'),
      'funil', (select jsonb_build_object(
          'sessoes', count(*),
          'visitas', count(*) filter (where saw_menu),
          'carrinho', count(*) filter (where added_to_cart),
          'checkout', count(*) filter (where began_checkout),
          'pagamento', count(*) filter (where added_payment)
        ) from s),
      'funil_anterior', (select jsonb_build_object(
          'visitas', count(*) filter (where saw_menu),
          'carrinho', count(*) filter (where added_to_cart)
        ) from sp),
      'visitas', coalesce((select jsonb_agg(x order by x.visitas desc, x.channel, x.source) from (
          select coalesce(channel, 'direct') as channel, coalesce(source, 'direto') as source,
                 count(*) filter (where saw_menu) as visitas,
                 count(*) filter (where added_to_cart) as carrinho,
                 count(*) filter (where began_checkout) as checkout
          from s group by 1, 2
          having count(*) filter (where saw_menu) > 0
        ) x), '[]'::jsonb),
      'visitas_anterior', coalesce((select jsonb_agg(x) from (
          select coalesce(channel, 'direct') as channel, coalesce(source, 'direto') as source,
                 count(*) filter (where saw_menu) as visitas
          from sp group by 1, 2
          having count(*) filter (where saw_menu) > 0
        ) x), '[]'::jsonb),
      'pedidos', coalesce((select jsonb_agg(x order by x.n desc) from (
          select channel, source, count(*) as n, sum(total_cents) as t
          from o group by 1, 2
        ) x), '[]'::jsonb),
      'pedidos_anterior', coalesce((select jsonb_agg(x) from (
          select channel, source, count(*) as n from op group by 1, 2
        ) x), '[]'::jsonb),
      'novos', coalesce((select jsonb_agg(x order by x.n desc) from (
          select channel, source, count(*) as n from novos group by 1, 2
        ) x), '[]'::jsonb),
      'google', coalesce((select jsonb_agg(x order by x.sort, x.store_name) from (
          select st.id as store_id, st.short_name as store_name, st.sort,
                 st.google_place_id as place_id,
                 cur.rating, cur.review_count, cur.captured_at,
                 prev.rating as prev_rating, prev.review_count as prev_review_count
          from public.stores st
          left join public.google_profile_snapshots cur on cur.store_id = st.id and cur.month = v_month
          left join public.google_profile_snapshots prev on prev.store_id = st.id
                 and prev.month = (v_month - interval '1 month')::date
          where st.active and (p_store_id is null or st.id = p_store_id)
        ) x), '[]'::jsonb)
    )
  );
end;
$$;

revoke all on function public.get_monthly_acquisition_report(date, uuid) from public, anon;
grant execute on function public.get_monthly_acquisition_report(date, uuid) to authenticated;
