/**
 * O e-mail "Estoque actualizado" (1149): a cada contagem ou entrada de
 * mercadoria, o dono recebe o que foi feito, por quem, e as movimentações
 * desde a contagem anterior — para confirmar o que a loja disse.
 *
 * Só o que se testa sem servidor: ler a resposta de `stock_update_report` e
 * montar o assunto e o HTML. O envio é da rota `/api/emails/send-stock-email`.
 */
import { formatMT, type Cents } from '@delivery/core';

import { formatQty, notaDoMovimento, type StockUnit } from './model';
import type { ProdutoForaDoSite } from './pos';
import { SHIFT_COUNT_TITLE, type ShiftCountKind } from './turno';

export type StockCountLine = {
  ingredient_id: string;
  name: string;
  unit: StockUnit;
  cost_cents: number;
  /** Quando foi a contagem anterior deste item; null se nunca tinha sido contado. */
  since: string | null;
  /** O que se contou da vez anterior; null se nunca. */
  opening: number | null;
  received: number;
  sold: number;
  /** Em quantas vendas saiu. */
  orders: number;
  returned: number;
  wasted: number;
  adjusted: number;
  /** O sistema à hora de contar. */
  expected: number;
  counted: number;
  difference: number;
};

export type StockMovement = {
  at: string;
  name: string;
  unit: StockUnit;
  reason: 'receive' | 'waste' | 'manual' | 'count' | string;
  delta: number;
  qty_after: number;
  note: string | null;
  by_name: string | null;
};

export type StockReceiptLine = {
  ingredient_id: string;
  name: string;
  unit: StockUnit;
  qty: number;
  qty_before: number;
  qty_after: number;
};

type Base = {
  id: string;
  store_id: string;
  store_name: string;
  store_slug: string;
  by_user_id: string | null;
  by_name: string | null;
  created_at: string;
};

export type StockUpdateReport =
  | (Base & { type: 'count'; kind: ShiftCountKind; items: StockCountLine[]; movements: StockMovement[] })
  | (Base & { type: 'receipt'; note: string | null; items: StockReceiptLine[] });

const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);
const int = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : 0);
const intOrNull = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : null;
const unit = (value: unknown): StockUnit => (value === 'g' || value === 'ml' ? value : 'un');
const rows = (value: unknown): Record<string, unknown>[] =>
  (Array.isArray(value) ? value : []).filter(
    (row): row is Record<string, unknown> => !!row && typeof row === 'object' && !!text((row as Record<string, unknown>).name),
  );

export function parseStockUpdateReport(data: unknown): StockUpdateReport | null {
  if (!data || typeof data !== 'object') return null;
  const raw = data as Record<string, unknown>;
  const id = text(raw.id);
  const storeId = text(raw.store_id);
  const createdAt = text(raw.created_at);
  if (!id || !storeId || !createdAt) return null;
  const base: Base = {
    id,
    store_id: storeId,
    store_name: text(raw.store_name) ?? 'Loja',
    store_slug: text(raw.store_slug) ?? '',
    by_user_id: text(raw.by_user_id),
    by_name: text(raw.by_name),
    created_at: createdAt,
  };

  if (raw.type === 'receipt') {
    return {
      ...base,
      type: 'receipt',
      note: text(raw.note),
      items: rows(raw.items).map((row) => ({
        ingredient_id: String(row.ingredient_id),
        name: String(row.name),
        unit: unit(row.unit),
        qty: int(row.qty),
        qty_before: int(row.qty_before),
        qty_after: int(row.qty_after),
      })),
    };
  }

  if (raw.type !== 'count') return null;
  const kind = raw.kind === 'open' || raw.kind === 'close' ? raw.kind : 'spot';
  return {
    ...base,
    type: 'count',
    kind,
    items: rows(raw.items).map((row) => ({
      ingredient_id: String(row.ingredient_id),
      name: String(row.name),
      unit: unit(row.unit),
      cost_cents: int(row.cost_cents),
      since: text(row.since),
      opening: intOrNull(row.opening),
      received: int(row.received),
      sold: int(row.sold),
      orders: int(row.orders),
      returned: int(row.returned),
      wasted: int(row.wasted),
      adjusted: int(row.adjusted),
      expected: int(row.expected),
      counted: int(row.counted),
      difference: int(row.difference),
    })),
    movements: rows(raw.movements).map((row) => ({
      at: String(row.at),
      name: String(row.name),
      unit: unit(row.unit),
      reason: String(row.reason),
      delta: int(row.delta),
      qty_after: int(row.qty_after),
      note: text(row.note),
      by_name: text(row.by_name),
    })),
  };
}

/** O que falta ao custo. Uma sobra não apaga a falta de outro item. */
export function countShortageCents(items: StockCountLine[]): number {
  return items.reduce((total, item) => total + (item.difference < 0 ? -item.difference * item.cost_cents : 0), 0);
}

const escapeHtml = (value: string) =>
  value.replace(/[&<>'"]/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;',
  })[character]!);

const quando = (iso: string) =>
  new Intl.DateTimeFormat('pt-PT', {
    timeZone: 'Africa/Maputo',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));

const signed = (qty: number) => (qty > 0 ? `+${qty}` : formatQty(qty));

const REASON: Record<string, string> = {
  receive: 'Entrada',
  waste: 'Perda',
  manual: 'Acerto',
  count: 'Contagem',
};

const cell = 'padding:8px;border-bottom:1px solid #332a22;vertical-align:top';
const num = `${cell};text-align:right;white-space:nowrap`;
/** Cabeçalho: as primeiras `left` colunas são texto (à esquerda), o resto números. */
const head = (labels: string[], left = 1) =>
  `<tr>${labels
    .map(
      (label, index) =>
        `<th style="${index < left ? cell : num};text-align:${index < left ? 'left' : 'right'};color:#c9bcac;font-weight:normal">${label}</th>`,
    )
    .join('')}</tr>`;

function differenceCell(difference: number): string {
  if (difference === 0) return `<td style="${num};color:#7bd88f"><strong>Bate</strong></td>`;
  const color = difference < 0 ? '#ff8a80' : '#f4c56a';
  return `<td style="${num};color:${color}"><strong>${difference < 0 ? 'Falta' : 'Sobra'} ${Math.abs(difference)}</strong></td>`;
}

/** "Vendido 6 (4 pedidos) · +5 entrou · −1 perdido": o que mexeu desde a contagem anterior. */
function movedLine(item: StockCountLine): string {
  const parts: string[] = [];
  const saiu = item.sold - item.returned;
  if (saiu) parts.push(`${saiu} vendido${item.orders ? ` em ${item.orders} ${item.orders === 1 ? 'venda' : 'vendas'}` : ''}`);
  if (item.received) parts.push(`+${item.received} entrou`);
  if (item.wasted) parts.push(`−${item.wasted} perdido`);
  if (item.adjusted) parts.push(`${signed(item.adjusted)} acertos`);
  return parts.join(' · ');
}

function hiddenHtml(hidden: ProdutoForaDoSite[] | null): string {
  if (hidden === null) return '';
  if (hidden.length === 0) {
    return '<p style="color:#7bd88f;margin-top:20px"><strong>O site mostra tudo:</strong> nada escondido por falta de estoque.</p>';
  }
  const linhas = hidden
    .map((produto) => `<li>${escapeHtml(produto.nome)} <span style="color:#c9bcac">— falta ${escapeHtml(produto.falta.join(', '))}</span></li>`)
    .join('');
  return `<h2 style="color:#ff8a80;font-size:16px;margin-top:24px">O site ainda esconde ${hidden.length} ${hidden.length === 1 ? 'produto' : 'produtos'}</h2><p style="color:#c9bcac;font-size:13px">O sistema diz que não há estoque para os fazer. Se há na loja, falta dar entrada ou contar.</p><ul style="padding-left:18px;line-height:1.6">${linhas}</ul>`;
}

function shell(brandName: string, title: string, subtitle: string, body: string): string {
  return `<!doctype html><html lang="pt"><body style="font-family:Arial,sans-serif;background:#0a0807;color:#f6f1e6;padding:24px"><main style="max-width:640px;margin:auto;background:#151310;padding:24px;border-radius:16px"><h1 style="color:#e5a93c;font-size:22px;margin:0 0 4px">${escapeHtml(brandName)} — ${escapeHtml(title)}</h1><p style="color:#c9bcac;margin:0 0 16px">${subtitle}</p>${body}</main></body></html>`;
}

function countHtml(report: Extract<StockUpdateReport, { type: 'count' }>): string {
  const off = report.items.filter((item) => item.difference !== 0);
  const shortage = countShortageCents(report.items);
  const resumo = off.length
    ? `<strong style="color:#ff8a80">${off.length} ${off.length === 1 ? 'item não bate' : 'itens não batem'}</strong> de ${report.items.length} contados${shortage > 0 ? ` · falta ao custo: <strong>${formatMT(shortage as Cents)}</strong>` : ''}.`
    : `<strong style="color:#7bd88f">Tudo bate</strong> · ${report.items.length} ${report.items.length === 1 ? 'item contado' : 'itens contados'}.`;

  const linhas = report.items
    .map((item) => {
      const moved = movedLine(item);
      const desde = item.since ? `desde ${quando(item.since)}` : 'primeira contagem';
      const name = `${escapeHtml(item.name)}<br><span style="color:#c9bcac;font-size:12px">${desde}${moved ? ` · ${moved}` : ''}</span>`;
      return `<tr><td style="${cell}">${name}</td><td style="${num}">${item.opening === null ? '—' : formatQty(item.opening)}</td><td style="${num}">${formatQty(item.expected)}</td><td style="${num}"><strong>${formatQty(item.counted)}</strong></td>${differenceCell(item.difference)}</tr>`;
    })
    .join('');

  const movimentos = report.movements.length
    ? `<h2 style="color:#e5a93c;font-size:16px;margin-top:24px">Movimentações desde a contagem anterior</h2><p style="color:#c9bcac;font-size:13px">Entradas, perdas e acertos, com quem os fez. As vendas estão somadas na tabela acima.</p><table style="width:100%;border-collapse:collapse;font-size:13px">${head(['Quando', 'Item', 'Movimento', 'Ficou'], 2)}${report.movements
        .map((movement) => {
          const tipo = REASON[movement.reason] ?? movement.reason;
          const quem = movement.by_name ? ` · ${escapeHtml(movement.by_name)}` : '';
          const textoNota = notaDoMovimento(movement.reason, movement.note);
          const nota = textoNota ? `<br><span style="color:#c9bcac">${escapeHtml(textoNota)}</span>` : '';
          return `<tr><td style="${cell};white-space:nowrap">${quando(movement.at)}</td><td style="${cell}">${escapeHtml(movement.name)}${nota}</td><td style="${num}">${tipo} ${signed(movement.delta)}${quem}</td><td style="${num}">${formatQty(movement.qty_after)}</td></tr>`;
        })
        .join('')}</table>`
    : '<p style="color:#c9bcac;font-size:13px;margin-top:20px">Sem entradas, perdas nem acertos desde a contagem anterior: só vendas.</p>';

  return `<p>${resumo}</p><table style="width:100%;border-collapse:collapse;font-size:14px">${head(['Item', 'Contagem anterior', 'Sistema', 'Contado', 'Diferença'])}${linhas}</table><p style="color:#c9bcac;font-size:12px">Sistema = contagem anterior + entradas − vendas − perdas ± acertos. A contagem passa a ser o estoque.</p>${movimentos}`;
}

function receiptHtml(report: Extract<StockUpdateReport, { type: 'receipt' }>): string {
  const total = report.items.reduce((sum, item) => sum + item.qty, 0);
  const nota = report.note ? `<p><strong>Nota:</strong> ${escapeHtml(report.note)}</p>` : '';
  const linhas = report.items
    .map(
      (item) =>
        `<tr><td style="${cell}">${escapeHtml(item.name)}</td><td style="${num};color:#7bd88f"><strong>+${item.qty}</strong></td><td style="${num}">${formatQty(item.qty_before)}</td><td style="${num}"><strong>${formatQty(item.qty_after)}</strong></td></tr>`,
    )
    .join('');
  return `<p><strong>${report.items.length} ${report.items.length === 1 ? 'item' : 'itens'}</strong> · ${total} a entrar.</p>${nota}<table style="width:100%;border-collapse:collapse;font-size:14px">${head(['Item', 'Entrou', 'Antes', 'Ficou'])}${linhas}</table><p style="color:#c9bcac;font-size:12px">Confere com a factura ou a guia do fornecedor. Se não bate, a próxima contagem acerta o número.</p>`;
}

/**
 * Assunto e HTML do e-mail. `hidden` é o que o site esconde agora (null se não
 * se conseguiu ler: o e-mail sai na mesma, sem essa parte).
 */
export function stockUpdateEmail(
  report: StockUpdateReport,
  brandName: string,
  hidden: ProdutoForaDoSite[] | null,
): { subject: string; html: string } {
  const quem = report.by_name ? ` por ${escapeHtml(report.by_name)}` : '';
  const subtitle = `${escapeHtml(report.store_name)} · ${quando(report.created_at)}${quem}`;

  if (report.type === 'receipt') {
    return {
      subject: `Entrada de mercadoria — ${report.store_name} · ${report.items.length} ${report.items.length === 1 ? 'item' : 'itens'}`,
      html: shell(brandName, 'Entrada de mercadoria', subtitle, receiptHtml(report) + hiddenHtml(hidden)),
    };
  }

  const titulo = SHIFT_COUNT_TITLE[report.kind];
  const off = report.items.filter((item) => item.difference !== 0).length;
  return {
    subject: `${titulo} — ${report.store_name} · ${off ? `${off} ${off === 1 ? 'diferença' : 'diferenças'}` : 'tudo bate'}`,
    html: shell(brandName, titulo, subtitle, countHtml(report) + hiddenHtml(hidden)),
  };
}
