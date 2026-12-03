/**
 * Lançar no painel (1148): a entrada de mercadoria e a contagem geral com os
 * mesmos cartões e o mesmo teclado do caixa. Só regras, sem ecrã.
 */
import { countEntries, parseQtyInput, type CountEntry, type StockItem } from './model';

export type ModoLancar = 'entrada' | 'contagem';

const MAX = 999_999;

/** Na entrada só aparecem os itens contados; na contagem, todos os activos. */
export function lancarItems(items: StockItem[], modo: ModoLancar): StockItem[] {
  return items.filter((item) => item.active && (modo === 'contagem' || item.track));
}

/** Somar um atalho ao que já está escrito. */
export function quickAdd(value: string, amount: number): string {
  return String(Math.min((parseQtyInput(value) ?? 0) + amount, MAX));
}

/** O que a entrada envia: só números maiores que zero, de itens contados. */
export function receiveEntries(items: StockItem[], values: Record<string, string>): CountEntry[] {
  const entries: CountEntry[] = [];
  for (const item of items) {
    if (!item.active || !item.track) continue;
    const qty = parseQtyInput(values[item.ingredient_id] ?? '');
    if (qty !== null && qty > 0) entries.push({ ingredient_id: item.ingredient_id, qty });
  }
  return entries;
}

/** O que cada modo grava: a entrada soma, a contagem diz quanto há. */
export function lancarEntries(items: StockItem[], values: Record<string, string>, modo: ModoLancar): CountEntry[] {
  return modo === 'entrada' ? receiveEntries(items, values) : countEntries(items, values);
}

export type Preview = {
  /** Quanto fica depois de guardar; null sem número escrito. */
  after: number | null;
  /** Contagem: contado − sistema (só em itens já contados). */
  difference: number | null;
};

export function lancarPreview(item: Pick<StockItem, 'qty' | 'track'>, value: string, modo: ModoLancar): Preview {
  const qty = parseQtyInput(value);
  if (qty === null) return { after: null, difference: null };
  if (modo === 'entrada') return { after: item.qty + qty, difference: null };
  return { after: qty, difference: item.track ? qty - item.qty : null };
}

/** "3 itens · 74 unidades a entrar" — o rodapé da entrada. */
export function entradaResumo(entries: CountEntry[]): string {
  if (entries.length === 0) return 'Toca num cartão e escreve quanto chegou.';
  const total = entries.reduce((sum, entry) => sum + entry.qty, 0);
  return `${entries.length} ${entries.length === 1 ? 'item' : 'itens'} · ${total} a entrar`;
}

export function lancarErrorMessage(message: string): string {
  if (message.includes('stock_access_denied') || message.includes('store_access_denied')) {
    return 'Só o dono e o gerente da loja dão entrada e fazem a contagem geral.';
  }
  if (message.includes('ingredient_not_tracked')) {
    return 'Um dos itens ainda não é contado. Conta-o primeiro na Contagem; depois a entrada soma.';
  }
  if (message.includes('invalid_entries') || message.includes('invalid_counts')) {
    return 'Há um número inválido: só números inteiros, sem sinal.';
  }
  if (message.includes('invalid_note')) return 'A nota é longa demais (máximo 200 letras).';
  if (message.includes('Failed to fetch') || message.includes('NetworkError')) {
    return 'Sem ligação. Nada foi guardado — tenta outra vez.';
  }
  return `Não foi possível guardar: ${message}`;
}
