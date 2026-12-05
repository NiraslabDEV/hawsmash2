// A conta da mesa por pagar (1151): a caixa abre a mesa no POS, carrega em
// "Imprimir conta" e sai no balcão o resumo com os preços e o total, marcado
// "NÃO É RECIBO". Não fecha nada — a mesa continua por pagar.
//
// Lança um pedido numa mesa de Maputo: SÓ corre contra o Supabase local.
import { expect, test } from '@playwright/test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
const anonKey = process.env.SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
const local = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(supabaseUrl);

test.skip(!local || !serviceKey || !anonKey, 'Lança um pedido numa mesa de Maputo: só contra o Supabase local.');

const DIR = 'output/pos-conta-mesa';
const MESA = 96;
const password = 'E2E-Conta-Mesa-2026!';
const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
const email = `pos-conta-mesa-${suffix}@delivery.test`;

let admin: SupabaseClient;
let storeId: string;
let userId: string;
let deviceId: string;
let tableId: string;
let orderId: string | null = null;
let classicId: string;
let dineInAntes: boolean | null = null;
let itemAntes: { available: boolean; track_stock: boolean; stock_qty: number | null } | null = null;
let saldos: { ingredient_id: string; qty: number }[] = [];

test.beforeAll(async () => {
  admin = createClient(supabaseUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

  const { data: store } = await admin.from('stores').select('id').eq('slug', 'maputo').single();
  storeId = store!.id;

  // O Classic Smash marcado para a mesa e com estoque — repõe-se tudo no fim.
  const { data: classic } = await admin.from('menu_items').select('id,available_dine_in').eq('name', 'Classic Smash').single();
  classicId = classic!.id;
  dineInAntes = classic!.available_dine_in;
  await admin.from('menu_items').update({ available_dine_in: true }).eq('id', classicId);
  const { data: item } = await admin
    .from('store_items')
    .select('available,track_stock,stock_qty')
    .eq('store_id', storeId)
    .eq('menu_item_id', classicId)
    .single();
  itemAntes = item;
  await admin
    .from('store_items')
    .update({ available: true, track_stock: true, stock_qty: 50 })
    .eq('store_id', storeId)
    .eq('menu_item_id', classicId);
  const { data: antes } = await admin.from('store_ingredients').select('ingredient_id,qty').eq('store_id', storeId);
  saldos = (antes ?? []) as typeof saldos;
  await admin.from('store_ingredients').update({ qty: 100000 }).eq('store_id', storeId);
  const { data: variantes } = await admin.from('menu_item_variants').select('id,name').eq('menu_item_id', classicId);
  const haw = variantes!.find((v) => v.name === 'HAW')!;

  const { data: user } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  userId = user.user!.id;
  await admin.from('staff_profiles').insert({ user_id: userId, full_name: 'Caixa Mesa', role: 'cashier', active: true });
  await admin.from('staff_stores').insert({ user_id: userId, store_id: storeId });

  const { data: device } = await admin
    .from('devices')
    .insert({ store_id: storeId, kind: 'pos', label: 'POS Mesa', device_key_hash: `conta-mesa-${suffix}`, active: true })
    .select('id')
    .single();
  deviceId = device!.id;

  await admin.from('tables').delete().eq('store_id', storeId).eq('number', MESA);
  const { data: mesa } = await admin
    .from('tables')
    .insert({ store_id: storeId, number: MESA, active: true })
    .select('id')
    .single();
  tableId = mesa!.id;

  // Um pedido na mesa, lançado pela própria caixa (o mesmo caminho do POS).
  const caixa = createClient(supabaseUrl, anonKey, { auth: { autoRefreshToken: false, persistSession: false } });
  await caixa.auth.signInWithPassword({ email, password });
  const { data: lancado, error } = await caixa.rpc('launch_table_order', {
    p_payload: {
      clientSaleId: crypto.randomUUID(),
      deviceId,
      tableId,
      customerName: 'João',
      items: [{ menuItemId: classicId, variantId: haw.id, qty: 2 }],
    },
  });
  if (error) throw new Error(`E2E conta da mesa: lançar — ${error.message}`);
  orderId = lancado.order_id as string;
});

test.afterAll(async () => {
  if (!admin) return;
  if (orderId) {
    await admin.from('print_jobs').delete().eq('order_id', orderId);
    await admin.from('stock_movements').delete().eq('order_id', orderId);
    await admin.from('event_log').delete().eq('order_id', orderId);
    await admin.from('orders').delete().eq('id', orderId);
  }
  if (dineInAntes !== null) await admin.from('menu_items').update({ available_dine_in: dineInAntes }).eq('id', classicId);
  if (itemAntes) await admin.from('store_items').update(itemAntes).eq('store_id', storeId).eq('menu_item_id', classicId);
  for (const saldo of saldos) {
    await admin.from('store_ingredients').update({ qty: saldo.qty }).eq('store_id', storeId).eq('ingredient_id', saldo.ingredient_id);
  }
  if (userId) {
    await admin.from('print_jobs').delete().eq('store_id', storeId).eq('payload->>order_number', `CONTA MESA ${MESA}`);
    await admin.from('event_log').delete().eq('actor_user_id', userId);
  }
  if (tableId) await admin.from('tables').delete().eq('id', tableId);
  if (deviceId) await admin.from('devices').delete().eq('id', deviceId);
  if (userId) {
    await admin.from('staff_stores').delete().eq('user_id', userId);
    await admin.from('staff_profiles').delete().eq('user_id', userId);
    await admin.auth.admin.deleteUser(userId);
  }
});

test.use({ viewport: { width: 1366, height: 768 } });

test('a caixa imprime a conta da mesa por pagar e a mesa continua aberta', async ({ page }) => {
  await page.addInitScript((id) => window.localStorage.setItem('hs_pos_device_id', id), deviceId);
  await page.goto('/login?next=/pos');
  await page.getByRole('button', { name: 'Recusar' }).click({ timeout: 5000 }).catch(() => {});
  await page.getByPlaceholder('dono@restaurante.com').fill(email);
  await page.getByPlaceholder('••••••••').fill(password);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page).toHaveURL(/\/pos$/);
  await expect(page.getByText('CRIAR PIN')).toBeVisible();
  await page.getByLabel('PIN', { exact: true }).fill('4826');
  await page.getByLabel('Confirmar PIN').fill('4826');
  await page.getByRole('button', { name: 'Guardar PIN' }).click();
  await page.getByRole('button', { name: 'Recusar' }).click({ timeout: 5000 }).catch(() => {});

  await page.getByRole('button', { name: /^Mesas/ }).first().click();
  // O cartão da mesa lê-se "MESA 96 · João · 2 pedidos".
  await page.locator('button[aria-pressed]').filter({ hasText: new RegExp(`MESA\\s*${MESA}(?!\\d)`) }).click();

  const imprimir = page.getByRole('button', { name: 'Imprimir conta' });
  await expect(imprimir).toBeEnabled();
  await imprimir.click();
  await expect(page.getByRole('status').filter({ hasText: `Conta da mesa ${MESA} a sair no balcão` })).toBeVisible();
  await page.screenshot({ path: `${DIR}/01-conta-impressa.png` });

  // O papel na fila do balcão: preços, total e "NÃO É RECIBO", sem pagamento.
  const { data: papel } = await admin
    .from('print_jobs')
    .select('kind,station,payload')
    .eq('store_id', storeId)
    .eq('payload->>order_number', `CONTA MESA ${MESA}`);
  expect(papel).toHaveLength(1);
  expect(papel![0]).toMatchObject({
    kind: 'order',
    station: 'counter',
    payload: { formato: 'talao_completo', payments: null, notes: 'CONTA POR PAGAR - NÃO É RECIBO' },
  });

  // Não fechou nada: o pedido continua por pagar e o FECHAR CONTA está lá.
  const { data: pedido } = await admin.from('orders').select('table_bill_id').eq('id', orderId!).single();
  expect(pedido?.table_bill_id).toBeNull();
  await expect(page.getByRole('button', { name: /FECHAR CONTA/ })).toBeEnabled();
});
