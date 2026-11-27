import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';

import { createClient } from '@/utils/supabase/server';
import { ACCOUNT_COOKIE, clearAccountCookie } from '@/lib/account/session';
import {
  HISTORY_LIMIT,
  historyFromRows,
  type HistoryItemRow,
  type HistoryOrderRow,
} from '@/lib/account/order-history';

export const dynamic = 'force-dynamic';

const PRIVATE = { 'Cache-Control': 'private, no-store' };

/**
 * GET → os últimos pedidos do cliente deste dispositivo.
 *
 * O telefone sai do cookie httpOnly (`account_me`), nunca de um parâmetro: o
 * browser não escolhe de quem são os pedidos que lê. Sem sessão, a resposta é
 * "não estás reconhecido" — não um erro, para a página explicar o caminho.
 */
export async function GET() {
  const token = (await cookies()).get(ACCOUNT_COOKIE)?.value;
  if (!token) return NextResponse.json({ signedIn: false, orders: [] }, { headers: PRIVATE });

  const supabase = await createClient();
  const { data: profile, error: meError } = await supabase.rpc('account_me', { p_token: token });
  const phone = !meError && profile && typeof profile.phone === 'string' ? profile.phone : null;
  if (!phone) {
    const res = NextResponse.json({ signedIn: false, orders: [] }, { headers: PRIVATE });
    clearAccountCookie(res);
    return res;
  }

  const { data: orders, error } = await supabase
    .from('orders')
    .select('id,order_number,created_at,status,total_cents,fulfillment_type,stores(slug,short_name)')
    .eq('customer_phone', phone)
    .neq('status', 'draft')
    .order('created_at', { ascending: false })
    .limit(HISTORY_LIMIT);

  if (error) {
    return NextResponse.json(
      { error: 'Não foi possível carregar os teus pedidos.' },
      { status: 502, headers: PRIVATE },
    );
  }

  const rows = (orders ?? []) as unknown as HistoryOrderRow[];
  let items: HistoryItemRow[] = [];
  if (rows.length) {
    const { data } = await supabase
      .from('order_items')
      .select('order_id,menu_item_id,name_snapshot,qty,variant_name_snapshot,addons,notes')
      .in('order_id', rows.map((o) => o.id))
      .order('id');
    items = (data ?? []) as HistoryItemRow[];
  }

  return NextResponse.json(
    { signedIn: true, name: profile.name ?? null, orders: historyFromRows(rows, items) },
    { headers: PRIVATE },
  );
}
