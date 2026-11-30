/**
 * O relatório mensal de vendas — os números que `get_monthly_sales_report`
 * devolve (1142) e as leituras que o PDF faz deles.
 *
 * Tudo em centavos inteiros. Aqui só se agrupa e compara: semanas do mês,
 * médias por dia da semana, etiquetas de canal e meio, e as frases de
 * destaque. O que é venda, cliente ou cliente novo decide-o a BD.
 */

import { z } from 'zod';

const count = z.coerce.number().int().nonnegative();
const cents = z.coerce.number().int();
const nullableCents = z.coerce.number().int().nullable().transform((value) => value ?? 0);
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const salesMonthSchema = z.object({
  month: z.string().regex(/^\d{4}-\d{2}-01$/),
  store_id: z.string().uuid().nullable(),
  store_name: z.string().nullable(),
  kpi: z.object({
    pedidos: count,
    total: cents,
    sub: cents,
    taxa: cents,
    desc: cents,
    com_desc: count,
    online_pedidos: count,
    online_total: cents,
    delivery_pedidos: count,
    delivery_total: cents,
    balcao_pedidos: count,
    balcao_total: cents,
    mesa_pedidos: count,
    mesa_total: cents,
    lojas: count,
  }),
  anterior: z.object({ pedidos: count, total: cents, dias: count }),
  dia: z.array(z.object({ d: isoDay, n: count, t: cents })),
  hora: z.array(z.object({ h: z.coerce.number().int().min(0).max(23), n: count, t: cents })),
  canal: z.array(z.object({ channel: z.string(), ft: z.string(), n: count, t: cents })),
  pagamento: z.array(z.object({ m: z.string().nullable(), n: count, t: nullableCents })),
  zona: z.array(z.object({ zona: z.string(), n: count, t: cents, fee: nullableCents })),
  categoria: z.array(z.object({ cat: z.string(), srt: z.coerce.number().int(), q: count, t: cents })),
  produto: z.array(z.object({ cat: z.string(), p: z.string(), q: count, t: cents })),
  variante: z.array(z.object({ p: z.string(), v: z.string().nullable(), q: count })),
  cancel: z.array(z.object({ channel: z.string(), ft: z.string(), n: count, t: cents, com_comprovativo: count })),
  clientes: z.object({
    pedidos_com_tel: count,
    pedidos_sem_tel: count,
    unicos: count,
    novos: count,
    recorrentes: count,
    gasto_novos: cents,
    gasto_rec: cents,
    ped_novos: count,
    ped_rec: count,
    novos_voltaram: count,
    dist: z.array(z.object({ k: z.coerce.number().int().min(1), n: count })),
    novos_dia: z.array(z.object({ d: isoDay, n: count })),
    top: z.array(z.object({ nome: z.string().nullable(), tel: z.string().nullable(), pedidos: count, gasto: cents, novo: z.boolean() })),
    base_total: count,
    base_desde: isoDay.nullable(),
    perdidos: count,
  }),
  novos_canal: z.array(z.object({ channel: z.string(), ft: z.string(), n: count })),
});

export type SalesMonth = z.infer<typeof salesMonthSchema>;

export const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
/** Índice ISO: 1 = segunda … 7 = domingo. */
const WEEKDAY_SHORT = ['', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
const WEEKDAY_LONG = ['', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado', 'domingo'];

const PAYMENT_LABEL: Record<string, string> = {
  mpesa: 'M-Pesa',
  emola: 'e-Mola',
  credit_card: 'Cartão',
  cash: 'Dinheiro',
  no_payment: 'Sem meio registado',
};

/** Canal comercial + forma de entrega, como o dono os lê: "Site — delivery". */
export function channelLabel(channel: string, fulfillment: string): string {
  if (channel === 'dine_in') return 'Mesa';
  const where = channel === 'counter' ? 'Balcão' : channel === 'delivery' || channel === 'pickup' ? 'Site' : channel;
  const how =
    fulfillment === 'delivery' ? 'delivery' : fulfillment === 'pickup' ? 'levantamento' : fulfillment === 'dine_in' ? 'mesa' : fulfillment;
  return `${where} — ${how}`;
}

export const paymentLabel = (method: string | null) => (method ? PAYMENT_LABEL[method] ?? method : 'Sem meio registado');

/** `2026-11-07` → 6 (sábado). A data já é de Maputo: não passa por fusos. */
export function isoWeekday(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number) as [number, number, number];
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return day === 0 ? 7 : day;
}

const pad = (value: number) => String(value).padStart(2, '0');
const dayOf = (isoDate: string) => Number(isoDate.slice(8, 10));

export function monthInfo(month: string) {
  const year = Number(month.slice(0, 4));
  const index = Number(month.slice(5, 7)) - 1;
  const days = new Date(Date.UTC(year, index + 1, 0)).getUTCDate();
  return {
    year,
    index,
    name: MONTHS[index]!,
    previous: MONTHS[(index + 11) % 12]!,
    days,
    iso: (day: number) => `${year}-${pad(index + 1)}-${pad(day)}`,
  };
}

/** Percentagem inteira (`16%`), para leitura rápida. */
export const pct = (part: number, whole: number) => (whole > 0 ? `${Math.round((part * 100) / whole)}%` : '0%');

/** Centavos arredondados ao metical: o relatório fala em MT inteiros. */
export const wholeMT = (valueCents: number) => Math.round(valueCents / 100) * 100;

const fmtInt = (value: number) => String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const fmtMT = (valueCents: number) => `${fmtInt(valueCents / 100)} MT`;

/**
 * O último dia do mês já vivido, para as médias de um mês em curso não
 * contarem o futuro. Hoje só conta se já vendeu. Mês fechado: todos os dias.
 */
export function livedDays(report: SalesMonth, today: string): number {
  const info = monthInfo(report.month);
  const month = report.month.slice(0, 7);
  if (today.slice(0, 7) > month) return info.days;
  if (today.slice(0, 7) < month) return 0;
  return Math.max(dayOf(today) - 1, ...report.dia.map((row) => dayOf(row.d)));
}

export type WeekSegment = { from: number; to: number; label: string; days: number; n: number; t: number; novos: number };

/** As semanas do mês (segunda a domingo), cortadas nas pontas do mês. */
export function weekSegments(report: SalesMonth, upTo: number): WeekSegment[] {
  const info = monthInfo(report.month);
  const byDay = new Map(report.dia.map((row) => [dayOf(row.d), row]));
  const novos = new Map(report.clientes.novos_dia.map((row) => [dayOf(row.d), row.n]));
  const segments: WeekSegment[] = [];
  let start = 1;
  while (start <= info.days) {
    let end = start;
    while (end < info.days && isoWeekday(info.iso(end)) !== 7) end += 1;
    const lived = Math.max(0, Math.min(end, upTo) - start + 1);
    let n = 0;
    let t = 0;
    let fresh = 0;
    for (let day = start; day <= end; day += 1) {
      n += byDay.get(day)?.n ?? 0;
      t += byDay.get(day)?.t ?? 0;
      fresh += novos.get(day) ?? 0;
    }
    const first = isoWeekday(info.iso(start));
    const last = isoWeekday(info.iso(end));
    const partial = first !== 1 || last !== 7;
    const label =
      start === end
        ? `${start} (${WEEKDAY_SHORT[first]!.toLowerCase()})`
        : `${start} a ${end}${partial ? ` (${WEEKDAY_SHORT[first]!.toLowerCase()}–${WEEKDAY_SHORT[last]!.toLowerCase()})` : ''}`;
    if (lived > 0) segments.push({ from: start, to: end, label, days: lived, n, t, novos: fresh });
    start = end + 1;
  }
  return segments;
}

export type WeekdayAverage = { weekday: number; label: string; occurrences: number; n: number; t: number };

/** A média de cada dia da semana: quantas segundas houve e quanto fez cada uma. */
export function weekdayAverages(report: SalesMonth, upTo: number): WeekdayAverage[] {
  const info = monthInfo(report.month);
  const totals = new Map<number, { n: number; t: number; occurrences: number }>();
  for (let day = 1; day <= Math.min(upTo, info.days); day += 1) {
    const weekday = isoWeekday(info.iso(day));
    const entry = totals.get(weekday) ?? { n: 0, t: 0, occurrences: 0 };
    entry.occurrences += 1;
    totals.set(weekday, entry);
  }
  for (const row of report.dia) {
    const entry = totals.get(isoWeekday(row.d));
    if (!entry) continue;
    entry.n += row.n;
    entry.t += row.t;
  }
  return [1, 2, 3, 4, 5, 6, 7]
    .filter((weekday) => totals.has(weekday))
    .map((weekday) => {
      const entry = totals.get(weekday)!;
      const label = WEEKDAY_LONG[weekday]!;
      return {
        weekday,
        label: label.charAt(0).toUpperCase() + label.slice(1),
        occurrences: entry.occurrences,
        n: Math.round(entry.n / entry.occurrences),
        t: Math.round(entry.t / entry.occurrences),
      };
    });
}

export const dayLabel = (isoDate: string) => `${WEEKDAY_SHORT[isoWeekday(isoDate)]} ${isoDate.slice(8, 10)}`;
export const dayLong = (isoDate: string) => `${WEEKDAY_LONG[isoWeekday(isoDate)]} ${dayOf(isoDate)}`;
export const hourLabel = (hour: number) => `${pad(hour)}h–${pad((hour + 1) % 24)}h`;

/** As variantes de cada produto: "Wagyu 330 · Haw 354". Sem divisão, nada. */
export function variantsByProduct(report: SalesMonth): Map<string, string> {
  const grouped = new Map<string, Array<{ v: string; q: number }>>();
  for (const row of report.variante) {
    const list = grouped.get(row.p) ?? [];
    list.push({ v: row.v ?? 'sem variante', q: row.q });
    grouped.set(row.p, list);
  }
  const out = new Map<string, string>();
  for (const [product, list] of grouped) {
    if (list.length < 2) continue;
    out.set(product, list.sort((a, b) => b.q - a.q).map((item) => `${item.v} ${fmtInt(item.q)}`).join('  ·  '));
  }
  return out;
}

/** A janela de 4 horas seguidas com mais facturação e a hora de pico. */
export function peakHours(report: SalesMonth) {
  const byHour = new Map(report.hora.map((row) => [row.h, row.t]));
  let best = { from: 0, t: -1 };
  for (let from = 0; from <= 20; from += 1) {
    const t = [0, 1, 2, 3].reduce((sum, offset) => sum + (byHour.get(from + offset) ?? 0), 0);
    if (t > best.t) best = { from, t };
  }
  const peak = [...report.hora].sort((a, b) => b.t - a.t)[0];
  return { from: best.from, to: best.from + 4, t: Math.max(0, best.t), peak: peak?.h ?? null };
}

export type Highlight = { lead?: string; text: string };

/** As frases do topo: o que o dono quer saber antes de ler as tabelas. */
export function highlights(report: SalesMonth, upTo: number): Highlight[] {
  const info = monthInfo(report.month);
  const { kpi } = report;
  if (kpi.pedidos === 0) return [{ text: `Não houve pedidos entregues em ${info.name}.` }];
  const out: Highlight[] = [];

  const perDay = kpi.total / Math.max(1, report.dia.length);
  let first = `em ${fmtInt(kpi.pedidos)} pedidos.`;
  if (report.anterior.total > 0 && report.anterior.dias > 0) {
    const before = report.anterior.total / report.anterior.dias;
    const change = Math.round(((perDay - before) * 100) / before);
    first += ` Por dia com vendas, ${info.name} fez ${fmtMT(perDay)}, contra ${fmtMT(before)} em ${info.previous}: ${change > 0 ? '+' : ''}${change}%.`;
  }
  out.push({ lead: fmtMT(kpi.total), text: first });

  const weekdays = weekdayAverages(report, upTo);
  if (weekdays.length === 7) {
    const weekend = report.dia.filter((row) => isoWeekday(row.d) >= 5).reduce((sum, row) => sum + row.t, 0);
    const weakest = [...weekdays].sort((a, b) => a.t - b.t).slice(0, 2);
    out.push({
      lead: 'Sexta, sábado e domingo',
      text: `fazem ${pct(weekend, kpi.total)} da facturação. ${weakest.map((day, index) => (index ? day.label.toLowerCase() : day.label)).join(' e ')} são os dias mais fracos (média de ${weakest.map((day) => fmtMT(day.t)).join(' e ')}).`,
    });
  }

  const productsTotal = report.categoria.reduce((sum, row) => sum + row.t, 0);
  const topCategory = [...report.categoria].sort((a, b) => b.t - a.t)[0];
  const topProduct = report.produto[0];
  if (topCategory && topProduct && productsTotal > 0) {
    out.push({
      lead: topCategory.cat,
      text: `são ${pct(topCategory.t, productsTotal)} da venda de produtos; ${topProduct.p} lidera (${fmtInt(topProduct.q)} unidades, ${fmtMT(topProduct.t)}).`,
    });
  }

  const c = report.clientes;
  if (c.novos > 0) {
    // Só semanas com pelo menos 4 dias vividos: uma ponta de 1 dia não é tendência.
    const weeks = weekSegments(report, upTo).filter((week) => week.days >= 4);
    const firstWeek = weeks[0];
    const lastWeek = weeks[weeks.length - 1];
    const trend =
      firstWeek && lastWeek && weeks.length >= 3 && firstWeek.novos !== lastWeek.novos
        ? ` A entrada de clientes novos ${lastWeek.novos < firstWeek.novos ? 'abrandou' : 'subiu'} de ${firstWeek.novos} na 1.ª semana para ${lastWeek.novos} na última.`
        : '';
    out.push({
      lead: `${fmtInt(c.novos)} clientes novos`,
      text: `(${pct(c.novos, c.unicos)} dos identificados) trouxeram ${fmtMT(c.gasto_novos)}; ${fmtInt(c.novos_voltaram)} deles já voltaram a comprar no mês.${trend}`,
    });
  }

  const onlineCancel = report.cancel.filter((row) => row.channel === 'delivery' || row.channel === 'pickup');
  const cancelled = onlineCancel.reduce((sum, row) => sum + row.n, 0);
  if (cancelled > 0) {
    const ratio = Math.round((kpi.online_pedidos + cancelled) / cancelled);
    out.push({
      lead: `No site, ${fmtInt(cancelled)} ${cancelled === 1 ? 'pedido foi cancelado' : 'pedidos foram cancelados'}`,
      text: `(${fmtMT(onlineCancel.reduce((sum, row) => sum + row.t, 0))}) — cerca de 1 em cada ${ratio} pedidos feitos online.`,
    });
  }
  return out;
}
