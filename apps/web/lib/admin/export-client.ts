import { createClient } from '@/utils/supabase/client';

/**
 * Pede um ficheiro de relatório à API com o token do painel. A API valida-o
 * com getUser e executa a RPC com o mesmo utilizador; com 401 renova uma vez.
 */
export async function fetchStaffReport(path: string, params: URLSearchParams): Promise<Response> {
  const supabase = createClient();
  const { data: { session }, error } = await supabase.auth.getSession();
  if (error || !session?.access_token) throw new Error('A sessão expirou. Volte a entrar no painel.');
  const send = (token: string) => fetch(`${path}?${params.toString()}`, {
    headers: { Authorization: `Bearer ${token}` }, cache: 'no-store',
  });
  const response = await send(session.access_token);
  if (response.status !== 401) return response;
  const { data: renewed, error: refreshError } = await supabase.auth.refreshSession();
  if (refreshError || !renewed.session?.access_token) throw new Error('A sessão expirou. Volte a entrar no painel.');
  return send(renewed.session.access_token);
}

/** A exportação do contabilista (CSV ou resumo em PDF). */
export const fetchAccountingExport = (params: URLSearchParams) => fetchStaffReport('/api/reports/export-sales', params);
