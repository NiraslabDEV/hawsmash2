import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({ createClient: vi.fn(), getUser: vi.fn(), rpc: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient: mock.createClient }));
vi.mock('../../brand/server', () => ({ getBrand: async () => ({ name: 'Casa Teste', legalName: null, nuit: null, theme: {} }) }));
import { GET } from '../../../app/api/reports/sales-month/route';

const report = {
  month: '2026-11-01',
  store_id: null,
  store_name: null,
  kpi: { pedidos: 0, total: 0, sub: 0, taxa: 0, desc: 0, com_desc: 0, online_pedidos: 0, online_total: 0, delivery_pedidos: 0, delivery_total: 0, balcao_pedidos: 0, balcao_total: 0, mesa_pedidos: 0, mesa_total: 0, lojas: 0 },
  anterior: { pedidos: 0, total: 0, dias: 0 },
  dia: [], hora: [], canal: [], pagamento: [], zona: [], categoria: [], produto: [], variante: [], cancel: [],
  clientes: {
    pedidos_com_tel: 0, pedidos_sem_tel: 0, unicos: 0, novos: 0, recorrentes: 0, gasto_novos: 0, gasto_rec: 0,
    ped_novos: 0, ped_rec: 0, novos_voltaram: 0, dist: [], novos_dia: [], top: [], base_total: 0, base_desde: null, perdidos: 0,
  },
  novos_canal: [],
};
const request = (query = 'store_id=all&month=2026-11', token = 'PLACEHOLDER_TOKEN') =>
  new Request(`http://localhost/api/reports/sales-month?${query}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:3020');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'PLACEHOLDER_ANON');
  mock.getUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
  mock.rpc.mockResolvedValue({ data: report, error: null });
  mock.createClient.mockReturnValue({ auth: { getUser: mock.getUser }, rpc: mock.rpc });
});

describe('GET sales-month', () => {
  it('gera o PDF com a sessão do painel e pede o mês pelo dia 1', async () => {
    const res = await GET(request());
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('content-disposition')).toContain('relatorio-vendas-2026-11.pdf');
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(mock.createClient).toHaveBeenCalledWith('http://127.0.0.1:3020', 'PLACEHOLDER_ANON', expect.objectContaining({ global: { headers: { Authorization: 'Bearer PLACEHOLDER_TOKEN' } } }));
    expect(mock.rpc).toHaveBeenCalledWith('get_monthly_sales_report', { p_month: '2026-11-01', p_store_id: null });
    expect(mock.rpc).toHaveBeenCalledWith('get_monthly_acquisition_report', { p_month: '2026-11-01', p_store_id: null });
    expect(Buffer.from(await res.arrayBuffer()).subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('sem sessão não chama a RPC', async () => {
    expect((await GET(request(undefined, ''))).status).toBe(401);
    mock.getUser.mockResolvedValue({ data: { user: null }, error: { message: 'expired' } });
    expect((await GET(request())).status).toBe(401);
    expect(mock.rpc).not.toHaveBeenCalled();
  });

  it('mês ou loja inválidos: 400', async () => {
    expect((await GET(request('store_id=all&month=2026-13'))).status).toBe(400);
    expect((await GET(request('store_id=maputo&month=2026-11'))).status).toBe(400);
  });

  it('a recusa da BD chega como 403; a função em falta como 503', async () => {
    mock.rpc.mockResolvedValue({ data: null, error: { code: 'P0403', message: 'report_access_denied' } });
    expect((await GET(request())).status).toBe(403);
    mock.rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'not found' } });
    expect((await GET(request())).status).toBe(503);
  });

  it('a aquisição falhar não impede o relatório', async () => {
    mock.rpc.mockImplementation(async (fn: string) =>
      fn === 'get_monthly_sales_report' ? { data: report, error: null } : { data: null, error: { code: 'PGRST202', message: 'not found' } },
    );
    expect((await GET(request())).status).toBe(200);
    mock.rpc.mockImplementation(async (fn: string) => {
      if (fn === 'get_monthly_sales_report') return { data: report, error: null };
      throw new Error('rede');
    });
    expect((await GET(request())).status).toBe(200);
  });

  it('dados fora do contrato não geram um PDF a meio', async () => {
    mock.rpc.mockResolvedValue({ data: { ...report, month: 'x' }, error: null });
    expect((await GET(request())).status).toBe(503);
  });
});
