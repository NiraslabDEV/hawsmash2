/**
 * Contagem do turno (1147): o caixa conta o estoque na abertura e no fecho, e
 * o e-mail do fecho diz ao dono se bate.
 *
 * Aqui fica só o que se testa sem ecrã: ler as respostas da BD, decidir
 * quando pedir a contagem, o que se envia e o HTML do e-mail.
 */
import { formatMT, type Cents } from '@delivery/core';

import { formatQty, parseQtyInput, unitLabel, type CountEntry, type StockUnit } from './model';

export type ShiftCountKind = 'open' | 'close' | 'spot';

export const SHIFT_COUNT_TITLE: Record<ShiftCountKind, string> = {
  open: 'Contagem de abertura',
  close: 'Contagem de fecho',
  spot: 'Contagem rápida',
};

/** O que se conta no caixa. Sem o número do sistema: a contagem é às cegas. */
export type ShiftCountItem = {
  ingredient_id: string;
  name: string;
  unit: StockUnit;
  photo_url: string | null;
  group_name: string | null;
  sort: number;
};

export type ShiftCountList = {
  session_id: string | null;
  session_opened_at: string | null;
  open_counted_at: string | null;
  close_counted_at: string | null;
  last_counted_at: string | null;
  /** De que tipo foi a última contagem da loja: uma rápida (`spot`) não substitui a abertura. */
  last_kind: ShiftCountKind | null;
  items: ShiftCountItem[];
};

export type ShiftCountResult = {
  count_id: string;
  kind: ShiftCountKind;
  counted: number;
  changed: number;
  mismatched: string[];
};

const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);
const int = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : 0);
const unit = (value: unknown): StockUnit => (value === 'g' || value === 'ml' ? value : 'un');

export function parseShiftCountList(data: unknown): ShiftCountList | null {
  if (!data || typeof data !== 'object') return null;
  const raw = data as Record<string, unknown>;
  if (!Array.isArray(raw.items)) return null;
  const items: ShiftCountItem[] = [];
  for (const entry of raw.items) {
    if (!entry || typeof entry !== 'object') continue;
    const row = entry as Record<string, unknown>;
    const id = text(row.ingredient_id);
    const name = text(row.name);
    if (!id || !name) continue;
    items.push({
      ingredient_id: id,
      name,
      unit: unit(row.unit),
      photo_url: text(row.photo_url),
      group_name: text(row.group_name),
      sort: int(row.sort),
    });
  }
  return {
    session_id: text(raw.session_id),
    session_opened_at: text(raw.session_opened_at),
    open_counted_at: text(raw.open_counted_at),
    close_counted_at: text(raw.close_counted_at),
    last_counted_at: text(raw.last_counted_at),
    last_kind: raw.last_kind === 'open' || raw.last_kind === 'close' || raw.last_kind === 'spot' ? raw.last_kind : null,
    items,
  };
}

export function parseShiftCountResult(data: unknown): ShiftCountResult | null {
  if (!data || typeof data !== 'object') return null;
  const raw = data as Record<string, unknown>;
  const id = text(raw.count_id);
  const kind = raw.kind;
  if (!id || (kind !== 'open' && kind !== 'close' && kind !== 'spot')) return null;
  return {
    count_id: id,
    kind,
    counted: int(raw.counted),
    changed: int(raw.changed),
    mismatched: Array.isArray(raw.mismatched) ? raw.mismatched.filter((value): value is string => typeof value === 'string') : [],
  };
}

/** Quem acabou de contar no fecho do turno anterior não conta outra vez ao abrir. */
export const RECENT_COUNT_MS = 30 * 60_000;

/**
 * Ao abrir o turno: pede a contagem, a menos que ela já exista ou seja de agora
 * mesmo. Só a contagem do turno (fecho/abertura) dispensa a abertura: contar o
 * pão no separador Estoque (1149) é uma contagem de um item, não da loja.
 */
export function shouldAskOpeningCount(list: ShiftCountList | null, now = Date.now()): boolean {
  if (!list || list.items.length === 0 || list.open_counted_at) return false;
  const recent = list.last_counted_at && now - Date.parse(list.last_counted_at) < RECENT_COUNT_MS;
  if (recent && list.last_kind !== 'spot') return false;
  return true;
}

/** Ao fechar o turno: pede a contagem de fecho uma vez por turno. */
export function shouldAskClosingCount(list: ShiftCountList | null): boolean {
  return !!list && list.items.length > 0 && !list.close_counted_at;
}

/** O botão do caixa: a abertura, se ainda falta; senão uma contagem rápida. */
export function manualCountKind(list: ShiftCountList | null): ShiftCountKind {
  return list?.session_id && !list.open_counted_at ? 'open' : 'spot';
}

/** O que se envia: os cartões com número. Vazio não é zero — não se contou. */
export function shiftCountEntries(items: ShiftCountItem[], values: Record<string, string>): CountEntry[] {
  const entries: CountEntry[] = [];
  for (const item of items) {
    const raw = values[item.ingredient_id];
    if (raw === undefined || raw.trim() === '') continue;
    const qty = parseQtyInput(raw);
    if (qty !== null) entries.push({ ingredient_id: item.ingredient_id, qty });
  }
  return entries;
}

/** A tecla do teclado do cartão: até 6 algarismos, "C" limpa, "⌫" apaga um. */
export function pressCountKey(value: string, key: string): string {
  if (key === 'C') return '';
  if (key === '⌫') return value.slice(0, -1);
  if (!/^\d$/.test(key)) return value;
  const next = value === '0' ? key : value + key;
  return next.length > 6 ? value : next;
}

/** O próximo cartão por contar depois deste, voltando ao início; null se acabou. */
export function nextToCount(order: string[], current: string | null, values: Record<string, string>): string | null {
  const start = current ? order.indexOf(current) : -1;
  for (let step = 1; step <= order.length; step += 1) {
    const id = order[(start + step) % order.length];
    if (id !== current && !(values[id] ?? '').trim()) return id;
  }
  return null;
}

export function shiftCountErrorMessage(message: string): string {
  if (message.includes('stock_count_denied')) return 'Este perfil não faz contagens de estoque.';
  if (message.includes('store_access_denied')) return 'Não tens acesso a esta loja.';
  if (message.includes('ingredient_not_counted')) {
    return 'Um dos itens deixou de ser contado. Fecha e abre a contagem outra vez.';
  }
  if (message.includes('invalid_counts')) return 'Há um número inválido: só números inteiros, sem sinal.';
  if (message.includes('Failed to fetch') || message.includes('NetworkError')) {
    return 'Sem ligação. A contagem fica por guardar — tenta outra vez.';
  }
  return `Não foi possível guardar a contagem: ${message}`;
}

// ─── O estoque do turno, no e-mail do fecho ───────────────────────────────────

export type ShiftStockLine = {
  ingredient_id: string;
  name: string;
  unit: StockUnit;
  cost_cents: number;
  /** null: nenhuma contagem antes deste fecho para o item. */
  opening: number | null;
  received: number;
  sold: number;
  returned: number;
  wasted: number;
  adjusted: number;
  expected: number;
  counted: number;
  difference: number;
};

export type ShiftStockReport = {
  open_counted_at: string | null;
  open_counted_by: string | null;
  close_counted_at: string | null;
  close_counted_by: string | null;
  items: ShiftStockLine[];
  sold: { ingredient_id: string; name: string; unit: StockUnit; qty: number }[];
};

export function parseShiftStockReport(data: unknown): ShiftStockReport | null {
  if (!data || typeof data !== 'object') return null;
  const raw = data as Record<string, unknown>;
  const rows = (value: unknown) =>
    (Array.isArray(value) ? value : []).filter(
      (row): row is Record<string, unknown> => !!row && typeof row === 'object' && !!text((row as Record<string, unknown>).name),
    );
  return {
    open_counted_at: text(raw.open_counted_at),
    open_counted_by: text(raw.open_counted_by),
    close_counted_at: text(raw.close_counted_at),
    close_counted_by: text(raw.close_counted_by),
    items: rows(raw.items).map((row) => ({
      ingredient_id: String(row.ingredient_id),
      name: String(row.name),
      unit: unit(row.unit),
      cost_cents: int(row.cost_cents),
      opening: typeof row.opening === 'number' ? Math.trunc(row.opening) : null,
      received: int(row.received),
      sold: int(row.sold),
      returned: int(row.returned),
      wasted: int(row.wasted),
      adjusted: int(row.adjusted),
      expected: int(row.expected),
      counted: int(row.counted),
      difference: int(row.difference),
    })),
    sold: rows(raw.sold).map((row) => ({
      ingredient_id: String(row.ingredient_id),
      name: String(row.name),
      unit: unit(row.unit),
      qty: int(row.qty),
    })),
  };
}

/** Quanto vale o que falta, ao custo. Sobras não compensam faltas de outro item. */
export function shortageCents(items: ShiftStockLine[]): number {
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

const hora = (iso: string) =>
  new Intl.DateTimeFormat('pt-PT', {
    timeZone: 'Africa/Maputo',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));

const signed = (qty: number) => (qty > 0 ? `+${qty}` : formatQty(qty));

const cell = 'padding:8px;border-bottom:1px solid #332a22';
const num = `${cell};text-align:right;white-space:nowrap`;

/** "+5 entrou · −1 perdido": o que mexeu no item além das vendas. */
function movedLine(item: ShiftStockLine): string {
  const parts: string[] = [];
  if (item.received) parts.push(`+${item.received} entrou`);
  if (item.wasted) parts.push(`−${item.wasted} perdido`);
  if (item.adjusted) parts.push(`${signed(item.adjusted)} acertos`);
  return parts.join(' · ');
}

function differenceCell(difference: number): string {
  if (difference === 0) return `<td style="${num};color:#7bd88f"><strong>Bate</strong></td>`;
  const color = difference < 0 ? '#ff8a80' : '#f4c56a';
  return `<td style="${num};color:${color}"><strong>${difference < 0 ? 'Falta' : 'Sobra'} ${Math.abs(difference)}</strong></td>`;
}

/**
 * A secção "Estoque do turno" do e-mail do fecho: por item, de onde partiu,
 * quanto se vendeu, o esperado, o contado e a diferença — as diferenças
 * primeiro. Sem contagem de fecho, diz-o e mostra o que as vendas tiraram.
 */
export function shiftStockEmailHtml(report: ShiftStockReport | null): string {
  if (!report) return '';
  const title = '<h2 style="color:#e5a93c;font-size:16px;margin-top:24px">Estoque do turno</h2>';

  if (report.items.length === 0) {
    const sold = report.sold.length
      ? `<p>Saiu pelas vendas: ${report.sold.map((item) => `${item.qty} ${escapeHtml(item.name)}`).join(' · ')}.</p>`
      : '';
    if (!report.sold.length && !report.open_counted_at) return '';
    return `${title}<p style="color:#f4c56a"><strong>Não houve contagem de estoque no fecho deste turno.</strong></p>${sold}`;
  }

  const off = report.items.filter((item) => item.difference !== 0);
  const shortage = shortageCents(report.items);
  const resumo = off.length
    ? `<strong style="color:#ff8a80">${off.length} ${off.length === 1 ? 'item não bate' : 'itens não batem'}</strong> de ${report.items.length} contados${shortage > 0 ? ` · falta ao custo: <strong>${formatMT(shortage as Cents)}</strong>` : ''}.`
    : `<strong style="color:#7bd88f">Tudo bate</strong> · ${report.items.length} itens contados.`;
  const quem = (label: string, at: string | null, by: string | null) =>
    at ? `${label} às ${hora(at)}${by ? ` por ${escapeHtml(by)}` : ''}` : null;
  const contagens = [
    quem('Abertura contada', report.open_counted_at, report.open_counted_by) ??
      'Sem contagem de abertura neste turno: parte da última contagem antes dele',
    quem('Fecho contado', report.close_counted_at, report.close_counted_by),
  ]
    .filter(Boolean)
    .join(' · ');

  const header = ['Item', 'Abertura', 'Vendido', 'Esperado', 'Contado', 'Diferença']
    .map((label, index) => `<th style="${index === 0 ? cell : num};text-align:${index === 0 ? 'left' : 'right'};color:#c9bcac;font-weight:normal">${label}</th>`)
    .join('');
  const rows = report.items
    .map((item) => {
      const moved = movedLine(item);
      const name = `${escapeHtml(item.name)}${moved ? `<br><span style="color:#c9bcac;font-size:12px">${moved}</span>` : ''}`;
      return `<tr><td style="${cell}">${name}</td><td style="${num}">${item.opening === null ? '—' : formatQty(item.opening)}</td><td style="${num}">${formatQty(item.sold - item.returned)}</td><td style="${num}">${formatQty(item.expected)}</td><td style="${num}"><strong>${formatQty(item.counted)}</strong></td>${differenceCell(item.difference)}</tr>`;
    })
    .join('');

  return `${title}<p>${resumo}</p><p style="color:#c9bcac;font-size:13px">${contagens}. Esperado = abertura + entradas − vendas − perdas ± acertos.</p><table style="width:100%;border-collapse:collapse;font-size:14px"><tr>${header}</tr>${rows}</table>`;
}

/** Texto curto do estado da contagem, para o ecrã do caixa. */
export function shiftCountStatus(list: ShiftCountList | null, at: (iso: string) => string): string | null {
  if (!list || list.items.length === 0 || !list.session_id) return null;
  if (list.close_counted_at) return `Fecho contado às ${at(list.close_counted_at)}`;
  if (list.open_counted_at) return `Abertura contada às ${at(list.open_counted_at)}`;
  return 'Falta a contagem de abertura';
}

/** "unidade(s)" do cartão, sem número. */
export function countUnitLabel(item: Pick<ShiftCountItem, 'unit'>, value: string): string {
  const qty = parseQtyInput(value);
  return unitLabel(item.unit, qty ?? 2);
}
