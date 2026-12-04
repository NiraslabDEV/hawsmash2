import { staffFetch } from '@/lib/admin/staff-fetch';

import { referenciaDoEstoque } from './pos';

/**
 * Depois de guardar uma contagem ou uma entrada (POS ou painel), pede o e-mail
 * "Estoque actualizado" ao dono (1149). Best-effort: falhar o e-mail nunca
 * desfaz o que se guardou nem segura o caixa. A rota envia uma vez por
 * contagem, só a quem a fez pedir, e sempre ao dono.
 */
export function avisarDonoDoEstoque(data: unknown): void {
  const body = referenciaDoEstoque(data);
  if (!body) return;
  void staffFetch('/api/emails/send-stock-email', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }).catch(() => undefined);
}
