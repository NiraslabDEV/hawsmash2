import { describe, expect, it } from 'vitest';

import {
  manualCountKind,
  nextToCount,
  parseShiftCountList,
  parseShiftStockReport,
  pressCountKey,
  shiftCountEntries,
  shiftStockEmailHtml,
  shortageCents,
  shouldAskClosingCount,
  shouldAskOpeningCount,
  type ShiftCountItem,
  type ShiftCountList,
} from '../turno';

const item = (id: string, over: Partial<ShiftCountItem> = {}): ShiftCountItem => ({
  ingredient_id: id,
  name: id,
  unit: 'un',
  photo_url: null,
  group_name: 'Carnes',
  sort: 1,
  ...over,
});

const list = (over: Partial<ShiftCountList> = {}): ShiftCountList => ({
  session_id: 'turno',
  session_opened_at: '2026-12-03T06:00:00Z',
  open_counted_at: null,
  close_counted_at: null,
  last_counted_at: null,
  last_kind: null,
  items: [item('carne'), item('pao')],
  ...over,
});

describe('quando pedir a contagem', () => {
  const now = Date.parse('2026-12-03T08:00:00Z');

  it('ao abrir: pede, a menos que já exista ou seja de há pouco', () => {
    expect(shouldAskOpeningCount(list(), now)).toBe(true);
    expect(shouldAskOpeningCount(list({ open_counted_at: '2026-12-03T07:59:00Z' }), now)).toBe(false);
    // A troca de turno: quem saiu contou há 10 minutos.
    expect(shouldAskOpeningCount(list({ last_counted_at: '2026-12-03T07:50:00Z' }), now)).toBe(false);
    expect(shouldAskOpeningCount(list({ last_counted_at: '2026-12-03T07:50:00Z', last_kind: 'close' }), now)).toBe(false);
    // Contar só o pão no separador Estoque, há 10 minutos, não é a contagem da loja.
    expect(shouldAskOpeningCount(list({ last_counted_at: '2026-12-03T07:50:00Z', last_kind: 'spot' }), now)).toBe(true);
    expect(shouldAskOpeningCount(list({ last_counted_at: '2026-12-02T22:00:00Z' }), now)).toBe(true);
    expect(shouldAskOpeningCount(list({ items: [] }), now)).toBe(false);
    expect(shouldAskOpeningCount(null, now)).toBe(false);
  });

  it('ao fechar: uma vez por turno', () => {
    expect(shouldAskClosingCount(list())).toBe(true);
    expect(shouldAskClosingCount(list({ close_counted_at: '2026-12-03T21:00:00Z' }))).toBe(false);
    expect(shouldAskClosingCount(list({ items: [] }))).toBe(false);
  });

  it('o botão faz a abertura que falta; depois, contagens rápidas', () => {
    expect(manualCountKind(list())).toBe('open');
    expect(manualCountKind(list({ open_counted_at: '2026-12-03T06:05:00Z' }))).toBe('spot');
    expect(manualCountKind(list({ session_id: null }))).toBe('spot');
  });
});

describe('escrever a contagem', () => {
  it('o teclado: algarismos, apagar, limpar, sem zeros à esquerda e até 6 dígitos', () => {
    expect(pressCountKey('', '1')).toBe('1');
    expect(pressCountKey('12', '3')).toBe('123');
    expect(pressCountKey('0', '5')).toBe('5');
    expect(pressCountKey('123', '⌫')).toBe('12');
    expect(pressCountKey('123', 'C')).toBe('');
    expect(pressCountKey('999999', '1')).toBe('999999');
    expect(pressCountKey('', '0')).toBe('0');
  });

  it('envia só os cartões com número; vazio não é zero', () => {
    const items = [item('carne'), item('pao'), item('queijo')];
    expect(shiftCountEntries(items, { carne: '123', pao: '', queijo: '0' })).toEqual([
      { ingredient_id: 'carne', qty: 123 },
      { ingredient_id: 'queijo', qty: 0 },
    ]);
  });

  it('"OK" passa ao próximo por contar e dá a volta', () => {
    const order = ['a', 'b', 'c', 'd'];
    expect(nextToCount(order, 'a', {})).toBe('b');
    expect(nextToCount(order, 'b', { c: '4' })).toBe('d');
    expect(nextToCount(order, 'd', { b: '1' })).toBe('a');
    expect(nextToCount(order, 'a', { b: '1', c: '2', d: '3' })).toBeNull();
  });

  it('lê a lista da BD e ignora linhas sem nome', () => {
    const parsed = parseShiftCountList({
      session_id: 's1',
      open_counted_at: null,
      items: [{ ingredient_id: 'x', name: 'Carne', unit: 'un', sort: 2 }, { ingredient_id: 'y' }],
    });
    expect(parsed?.items).toEqual([
      { ingredient_id: 'x', name: 'Carne', unit: 'un', photo_url: null, group_name: null, sort: 2 },
    ]);
    expect(parseShiftCountList({ items: 'nada' })).toBeNull();
  });
});

describe('estoque do turno no e-mail do fecho', () => {
  const report = parseShiftStockReport({
    open_counted_at: '2026-12-03T06:05:00Z',
    open_counted_by: 'Ana',
    close_counted_at: '2026-12-03T21:10:00Z',
    close_counted_by: 'Ana',
    items: [
      { ingredient_id: 'c', name: 'Carne <RAW>', unit: 'un', cost_cents: 7500, opening: 10, received: 0, sold: 3, returned: 0, wasted: 0, adjusted: 0, expected: 7, counted: 6, difference: -1 },
      { ingredient_id: 'p', name: 'Pão', unit: 'un', cost_cents: 1000, opening: 18, received: 5, sold: 0, returned: 0, wasted: 1, adjusted: 0, expected: 22, counted: 22, difference: 0 },
    ],
    sold: [{ ingredient_id: 'c', name: 'Carne <RAW>', unit: 'un', qty: 3 }],
  });

  it('a falta vale-se ao custo; sobras não tapam faltas', () => {
    expect(shortageCents(report!.items)).toBe(7500);
    expect(
      shortageCents([
        { ...report!.items[0], difference: -2 },
        { ...report!.items[1], difference: 3 },
      ]),
    ).toBe(15000);
  });

  it('mostra o que não bate, de onde partiu e o que mexeu, com o nome escapado', () => {
    const html = shiftStockEmailHtml(report);
    expect(html).toContain('Estoque do turno');
    expect(html).toContain('1 item não bate');
    expect(html).toContain('Carne &lt;RAW&gt;');
    expect(html).not.toContain('<RAW>');
    expect(html).toContain('Falta 1');
    expect(html).toContain('+5 entrou · −1 perdido');
    expect(html).toContain('Abertura contada às 08:05 por Ana');
    expect(html).toContain('Fecho contado às 23:10 por Ana');
  });

  it('tudo bate: diz-o', () => {
    const html = shiftStockEmailHtml({ ...report!, items: [report!.items[1]] });
    expect(html).toContain('Tudo bate');
  });

  it('sem contagem de fecho: avisa e diz o que as vendas tiraram', () => {
    const html = shiftStockEmailHtml({ ...report!, items: [], close_counted_at: null });
    expect(html).toContain('Não houve contagem de estoque no fecho');
    expect(html).toContain('3 Carne &lt;RAW&gt;');
  });

  it('loja que não conta nada: sem secção', () => {
    expect(
      shiftStockEmailHtml({ open_counted_at: null, open_counted_by: null, close_counted_at: null, close_counted_by: null, items: [], sold: [] }),
    ).toBe('');
    expect(shiftStockEmailHtml(null)).toBe('');
  });
});
