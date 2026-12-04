import { NextResponse } from 'next/server';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';

import { getBrand } from '@/lib/brand/server';
import { cashClientFromRequest } from '@/lib/cash/server-client';
import { isEmailConfigured, sendMail } from '@/lib/email/transport';
import { parseStockUpdateReport, stockUpdateEmail } from '@/lib/estoque/email';
import { produtosForaDoSite, type ProdutoForaDoSite } from '@/lib/estoque/pos';
import { parseMenuCategories } from '@/lib/pos/offline-store';

/**
 * E-mail "Estoque actualizado" (1149): o POS chama-o, best-effort, logo depois
 * de guardar uma contagem ou uma entrada de mercadoria. O dono recebe o que foi
 * feito, por quem, e as movimentações desde a contagem anterior.
 *
 * Só quem fez a contagem (ou a entrada) pede o seu e-mail, e só logo a seguir:
 * a rota não serve para ler relatórios antigos — nem para o caixa ver o número
 * do sistema, que a contagem às cegas lhe esconde (o relatório vai só ao dono).
 */

const bodySchema = z.union([
  z.object({ countId: z.string().uuid() }).strict(),
  z.object({ receiptId: z.string().uuid() }).strict(),
]);

const JANELA_MS = 30 * 60_000;
const EVENTO = 'stock.update_emailed';

function serviceClient(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export async function POST(request: Request) {
  if (!(await isEmailConfigured())) {
    return NextResponse.json({ error: 'Serviço de email não configurado.' }, { status: 503 });
  }

  let body: z.infer<typeof bodySchema>;
  try {
    body = bodySchema.parse(await request.json());
  } catch {
    return NextResponse.json({ error: 'Pedido inválido.' }, { status: 400 });
  }

  const auth = await cashClientFromRequest(request);
  if (!auth) return NextResponse.json({ error: 'Autenticação necessária.' }, { status: 401 });

  const admin = serviceClient();
  if (!admin) return NextResponse.json({ error: 'Servidor sem acesso à base.' }, { status: 503 });

  const { data, error } = await admin.rpc('stock_update_report', {
    p_count_id: 'countId' in body ? body.countId : null,
    p_receipt_id: 'receiptId' in body ? body.receiptId : null,
  });
  const report = error ? null : parseStockUpdateReport(data);
  if (!report) return NextResponse.json({ error: 'Contagem não encontrada.' }, { status: 404 });

  if (report.by_user_id !== auth.user.id) {
    return NextResponse.json({ error: 'Só quem contou pede este e-mail.' }, { status: 403 });
  }
  if (Date.now() - Date.parse(report.created_at) > JANELA_MS) {
    return NextResponse.json({ error: 'Esta contagem já não é de agora.' }, { status: 409 });
  }

  // Uma vez por contagem: o POS repete o pedido quando a resposta se perde.
  const { data: enviado } = await admin
    .from('event_log')
    .select('id')
    .eq('store_id', report.store_id)
    .eq('type', EVENTO)
    .gte('created_at', new Date(Date.now() - 2 * JANELA_MS).toISOString())
    .eq('payload->>ref', report.id)
    .limit(1);
  if (enviado && enviado.length > 0) return NextResponse.json({ success: true, replayed: true });

  // Para onde vai: como o fecho de caixa — o e-mail da loja, senão o do dono.
  const [{ data: store }, { data: settings }] = await Promise.all([
    admin.from('stores').select('owner_email').eq('id', report.store_id).single(),
    admin.from('settings').select('owner_email').eq('id', 1).single(),
  ]);
  const to = store?.owner_email || process.env.OWNER_EMAIL || settings?.owner_email;
  if (!to) return NextResponse.json({ error: 'Email do dono não configurado.' }, { status: 503 });

  // O que o site esconde agora, pela sessão de quem contou: o mesmo get_menu
  // que o POS lê. Se falhar, o e-mail sai sem essa parte.
  let hidden: ProdutoForaDoSite[] | null = null;
  try {
    const menu = await auth.supabase.rpc('get_menu', {
      p_store_slug: report.store_slug,
      p_include_unavailable: true,
    });
    if (!menu.error && menu.data) {
      hidden = produtosForaDoSite(parseMenuCategories((menu.data as { categories?: unknown }).categories));
    }
  } catch {
    hidden = null;
  }

  const { subject, html } = stockUpdateEmail(report, (await getBrand()).name, hidden);
  const result = await sendMail({ event: 'stock', storeId: report.store_id, to, subject, html });
  // O dono desligou este e-mail no painel: não é erro.
  if (!result.ok && result.error === 'email_disabled') {
    return NextResponse.json({ success: true, disabled: true });
  }
  if (!result.ok) {
    console.error('[stock-email]', result.error);
    return NextResponse.json({ error: 'Não foi possível enviar o email.' }, { status: 502 });
  }

  await admin.from('event_log').insert({
    store_id: report.store_id,
    actor_user_id: auth.user.id,
    type: EVENTO,
    payload: { ref: report.id, kind: report.type },
  });

  return NextResponse.json({ success: true });
}
