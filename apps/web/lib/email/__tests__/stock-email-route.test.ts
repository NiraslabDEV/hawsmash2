import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * O e-mail "Estoque actualizado" (1149) sai do POS depois de cada contagem ou
 * entrada. A rota não é um relé: sem sessão não envia, só quem contou pede o
 * seu e-mail, só logo a seguir, uma vez — e o destinatário é sempre o dono.
 */
const state = vi.hoisted(() => ({
  auth: vi.fn(),
  send: vi.fn(),
  report: vi.fn(),
  sent: [] as unknown[],
  inserted: vi.fn(),
  menu: vi.fn(),
}));

vi.mock('@/lib/cash/server-client', () => ({ cashClientFromRequest: state.auth }));
vi.mock('@/lib/email/transport', () => ({ isEmailConfigured: async () => true, sendMail: state.send }));
vi.mock('@/lib/brand/server', () => ({ getBrand: async () => ({ name: 'Marca' }) }));

function chain(result: () => unknown, onInsert?: (row: unknown) => void) {
  const c: Record<string, unknown> = {};
  for (const method of ['select', 'eq', 'gte', 'limit', 'single']) c[method] = vi.fn(() => c);
  c.insert = vi.fn((row: unknown) => {
    onInsert?.(row);
    return c;
  });
  c.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve);
  return c;
}

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    rpc: (name: string, args: unknown) => state.report(name, args),
    from: (table: string) => {
      if (table === 'event_log') return chain(() => ({ data: state.sent, error: null }), state.inserted);
      if (table === 'stores') return chain(() => ({ data: { owner_email: 'dono@loja.test' }, error: null }));
      return chain(() => ({ data: { owner_email: null }, error: null }));
    },
  }),
}));

import { POST } from '@/app/api/emails/send-stock-email/route';

const countId = '30000000-0000-4000-8000-000000000001';
const post = (body: unknown) =>
  new Request('https://loja.example/api/emails/send-stock-email', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

function report(overrides: Record<string, unknown> = {}) {
  return {
    type: 'count',
    kind: 'spot',
    id: countId,
    store_id: 'loja-1',
    store_name: 'Maputo',
    store_slug: 'maputo',
    by_user_id: 'caixa-1',
    by_name: 'Ana',
    created_at: new Date().toISOString(),
    items: [],
    movements: [],
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://exemplo.supabase.co';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-de-teste';
  state.sent = [];
  state.report.mockResolvedValue({ data: report(), error: null });
  state.send.mockResolvedValue({ ok: true });
  state.menu.mockResolvedValue({
    data: { categories: [{ id: 'c', name: 'Burgers', items: [{ id: 'i', name: 'Classic Smash', description: null, price_cents: 30000, ingredient_short: ['Pao de Brioche'] }] }] },
    error: null,
  });
  state.auth.mockResolvedValue({ user: { id: 'caixa-1' }, supabase: { rpc: state.menu } });
});

describe('rota do e-mail de estoque', () => {
  it('sem sessão: 401 e nada enviado', async () => {
    state.auth.mockResolvedValue(null);
    expect((await POST(post({ countId }))).status).toBe(401);
    expect(state.send).not.toHaveBeenCalled();
  });

  it('corpo com destinatário é recusado: o e-mail vai sempre ao dono', async () => {
    expect((await POST(post({ countId, to: 'PLACEHOLDER_VITIMA@example.test' }))).status).toBe(400);
    const res = await POST(post({ countId }));
    expect(res.status).toBe(200);
    expect(state.send).toHaveBeenCalledWith(expect.objectContaining({ to: 'dono@loja.test', event: 'stock', storeId: 'loja-1' }));
  });

  it('só quem contou pede o e-mail da sua contagem', async () => {
    state.auth.mockResolvedValue({ user: { id: 'outra-pessoa' }, supabase: { rpc: state.menu } });
    expect((await POST(post({ countId }))).status).toBe(403);
    expect(state.send).not.toHaveBeenCalled();
  });

  it('não reenvia contagens antigas', async () => {
    state.report.mockResolvedValue({ data: report({ created_at: new Date(Date.now() - 60 * 60_000).toISOString() }), error: null });
    expect((await POST(post({ countId }))).status).toBe(409);
    expect(state.send).not.toHaveBeenCalled();
  });

  it('uma vez por contagem: repetir o pedido não manda outro e-mail', async () => {
    expect((await POST(post({ countId }))).status).toBe(200);
    expect(state.inserted).toHaveBeenCalledWith(expect.objectContaining({ type: 'stock.update_emailed', payload: { ref: countId, kind: 'count' } }));
    state.sent = [{ id: 'ja-foi' }];
    const again = await POST(post({ countId }));
    expect(await again.json()).toMatchObject({ success: true, replayed: true });
    expect(state.send).toHaveBeenCalledTimes(1);
  });

  it('o e-mail diz o que o site esconde, lido com a sessão de quem contou', async () => {
    await POST(post({ countId }));
    expect(state.menu).toHaveBeenCalledWith('get_menu', { p_store_slug: 'maputo', p_include_unavailable: true });
    const { html } = state.send.mock.calls[0][0] as { html: string };
    expect(html).toContain('O site ainda esconde 1 produto');
    expect(html).toContain('Classic Smash');
  });

  it('e-mail desligado pelo dono no painel não é erro', async () => {
    state.send.mockResolvedValue({ ok: false, error: 'email_disabled' });
    const res = await POST(post({ countId }));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ disabled: true });
  });
});
