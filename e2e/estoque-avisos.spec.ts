// Avisos de estoque (5 Dez): quando um item fica a acabar ou acaba, o Estoque
// acende (amarelo / vermelho) no POS e no painel, e salta um aviso por cima do
// ecrã — uma vez por item e por estado. No POS vê-se quanto há de cada item.
//
// Mexe no estoque de Maputo (com itens próprios, apagados no fim): SÓ corre
// contra o Supabase local.
import { expect, test, type Page } from '@playwright/test';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
const local = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(supabaseUrl);

test.skip(!local || !serviceKey, 'Mexe no estoque de Maputo: só contra o Supabase local.');

const DIR = 'output/estoque-avisos';
const password = 'E2E-Avisos-Estoque-2026!';
const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
const tag = suffix.slice(-5);
// O "0" põe-nos no topo da lista do aviso, à frente do que a base local já tenha a acabar.
const PAO = `0 Pão E2E ${tag}`;
const CARNE = `0 Carne E2E ${tag}`;
const emails = {
  pc: `avisos-pc-${suffix}@delivery.test`,
  tel: `avisos-tel-${suffix}@delivery.test`,
  gerente: `avisos-gerente-${suffix}@delivery.test`,
};

let admin: SupabaseClient;
let storeId: string;
let deviceId: string;
const userIds: string[] = [];
const ingredientIds: Record<string, string> = {};

async function saldo(nome: string, qty: number, low_qty: number) {
  await admin
    .from('store_ingredients')
    .upsert(
      { store_id: storeId, ingredient_id: ingredientIds[nome], track: true, qty, low_qty },
      { onConflict: 'store_id,ingredient_id' },
    );
}

test.beforeAll(async () => {
  admin = createClient(supabaseUrl, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: store } = await admin.from('stores').select('id').eq('slug', 'maputo').single();
  storeId = store!.id;

  for (const nome of [PAO, CARNE]) {
    const { data, error } = await admin
      .from('ingredients')
      .insert({ name: nome, unit: 'un', cost_cents: 1000, group_name: 'E2E' })
      .select('id')
      .single();
    if (error) throw new Error(`E2E avisos: item — ${error.message}`);
    ingredientIds[nome] = data!.id;
  }
  await saldo(PAO, 3, 5); // a acabar
  await saldo(CARNE, 0, 0); // acabou

  for (const [quem, email] of Object.entries(emails)) {
    const { data: user } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
    const userId = user.user!.id;
    userIds.push(userId);
    await admin
      .from('staff_profiles')
      .insert({ user_id: userId, full_name: `Avisos ${quem}`, role: quem === 'gerente' ? 'manager' : 'cashier', active: true });
    await admin.from('staff_stores').insert({ user_id: userId, store_id: storeId });
  }
  const { data: device } = await admin
    .from('devices')
    .insert({ store_id: storeId, kind: 'pos', label: 'POS Avisos', device_key_hash: `avisos-${suffix}`, active: true })
    .select('id')
    .single();
  deviceId = device!.id;
});

test.afterAll(async () => {
  if (!admin) return;
  for (const id of Object.values(ingredientIds)) {
    await admin.from('ingredient_movements').delete().eq('ingredient_id', id);
    await admin.from('store_ingredients').delete().eq('ingredient_id', id);
    await admin.from('ingredients').delete().eq('id', id);
  }
  if (deviceId) await admin.from('devices').delete().eq('id', deviceId);
  for (const userId of userIds) {
    await admin.from('event_log').delete().eq('actor_user_id', userId);
    await admin.from('staff_stores').delete().eq('user_id', userId);
    await admin.from('staff_profiles').delete().eq('user_id', userId);
    await admin.auth.admin.deleteUser(userId);
  }
});

async function entrarNoPos(page: Page, email: string) {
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
}

const popup = (page: Page) => page.getByRole('alert', { name: 'Aviso de estoque' });

test.describe('no PC da loja', () => {
  test.use({ viewport: { width: 1366, height: 768 } });

  test('o aviso salta, o Estoque acende e mostra quanto há', async ({ page }) => {
    await saldo(PAO, 3, 5);
    await saldo(CARNE, 0, 0);
    await entrarNoPos(page, emails.pc);

    // Salta por cima da venda, com o que acabou e o que está a acabar.
    await expect(popup(page)).toBeVisible();
    await expect(popup(page)).toContainText(CARNE);
    await expect(popup(page)).toContainText(PAO);
    // O separador acende a vermelho: há coisa que acabou.
    await expect(page.locator('button[data-estoque="acabou"]')).toContainText('Estoque');
    await page.screenshot({ path: `${DIR}/01-pc-aviso.png` });

    // OK: fica visto neste aparelho e não volta a saltar.
    await popup(page).getByRole('button', { name: 'OK' }).click();
    await expect(popup(page)).toHaveCount(0);
    const vistos = await page.evaluate(() => window.localStorage.getItem('hs_estoque_avisos_vistos:pos:maputo') ?? '');
    expect(vistos).toContain('0 pao e2e');
    await page.evaluate(() => window.dispatchEvent(new Event('hs:estoque-mudou')));
    await page.waitForTimeout(1500);
    await expect(popup(page)).toHaveCount(0);

    // O pão passa de "a acabar" a "acabou": salta outra vez, só com ele.
    await saldo(PAO, 0, 5);
    await page.evaluate(() => window.dispatchEvent(new Event('hs:estoque-mudou')));
    await expect(popup(page)).toContainText(`Acabou: ${PAO}`);
    await popup(page).getByRole('button', { name: 'Ver estoque' }).click();

    // No Estoque: o aviso sai e vê-se quanto há de cada item, com a cor do estado.
    await expect(popup(page)).toHaveCount(0);
    const cartao = page.locator('li[data-estado]').filter({ hasText: PAO });
    await expect(cartao).toHaveAttribute('data-estado', 'esgotado');
    await expect(cartao).toContainText('0');
    await saldo(PAO, 3, 5);
    await page.evaluate(() => window.dispatchEvent(new Event('hs:estoque-mudou')));
    await expect(cartao).toHaveAttribute('data-estado', 'baixo');
    await expect(page.getByRole('region', { name: /A acabar/ })).toContainText(PAO);
    await page.screenshot({ path: `${DIR}/02-pc-estoque.png`, fullPage: true });
  });
});

test.describe('no telemóvel', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('o aviso salta e o "Mais" fica com a cor do estoque', async ({ page }) => {
    await saldo(PAO, 3, 5);
    await saldo(CARNE, 0, 0);
    await entrarNoPos(page, emails.tel);
    await expect(popup(page)).toContainText(CARNE);
    await expect(page.getByLabel('Há estoque que acabou')).toBeVisible();
    await page.screenshot({ path: `${DIR}/03-telemovel-aviso.png` });
    await popup(page).getByRole('button', { name: 'OK' }).click();
    await page.getByRole('button', { name: /^Mais/ }).click();
    await expect(page.getByRole('button', { name: /^Estoque · / })).toBeVisible();
    await page.screenshot({ path: `${DIR}/04-telemovel-mais.png` });
  });
});

test.describe('no painel', () => {
  test.use({ viewport: { width: 1366, height: 768 } });

  test('o gerente vê o Estoque aceso no menu e o aviso leva-o ao que pede atenção', async ({ page }) => {
    await saldo(PAO, 3, 5);
    await saldo(CARNE, 0, 0);
    await page.goto('/login?next=/pedidos');
    await page.getByRole('button', { name: 'Recusar' }).click({ timeout: 5000 }).catch(() => {});
    await page.getByPlaceholder('dono@restaurante.com').fill(emails.gerente);
    await page.getByPlaceholder('••••••••').fill(password);
    await page.getByRole('button', { name: 'Entrar' }).click();
    await expect(page).toHaveURL(/\/pedidos$/);

    await expect(page.locator('a[href="/estoque"][data-estoque="acabou"]')).toBeVisible();
    await expect(popup(page)).toContainText(CARNE);
    await page.screenshot({ path: `${DIR}/05-painel-aviso.png` });

    await popup(page).getByRole('button', { name: 'Ver estoque' }).click();
    await expect(page).toHaveURL(/\/estoque\?filtro=atencao/);
    await expect(popup(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: new RegExp(CARNE) })).toHaveAttribute('data-tom', 'danger');
    await expect(page.getByRole('button', { name: new RegExp(PAO) })).toHaveAttribute('data-tom', 'warn');
    await page.screenshot({ path: `${DIR}/06-painel-estoque.png` });
  });
});
