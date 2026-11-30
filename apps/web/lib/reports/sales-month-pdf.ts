/**
 * O relatório mensal de vendas em PDF — o que o dono leva para a reunião do mês.
 *
 * Mesmas secções do relatório de Outubro de 2026 (feito à mão e aprovado pelo
 * cliente), agora com o desenho comum dos PDFs do sistema: números do mês,
 * destaques, categorias e produtos, canais, meios, semanas, dias, horas,
 * zonas, cancelados e clientes. Não é documento fiscal e não o diz ser.
 */

import { MARGIN, PAGE, PdfDoc, pdfDateTime, pdfInt, pdfMT, type PdfBrand, type PdfOptions, type Row } from '../pdf/kit';
import {
  channelLabel,
  dayLabel,
  dayLong,
  highlights,
  hourLabel,
  livedDays,
  monthInfo,
  paymentLabel,
  pct,
  peakHours,
  salesMonthSchema,
  variantsByProduct,
  weekSegments,
  weekdayAverages,
  wholeMT,
  type SalesMonth,
} from './sales-month';
import {
  acquisitionSchema,
  change,
  googleProfiles,
  originLines,
  signedPct,
  topOrigins,
  type Acquisition,
  type GoogleLive,
} from './sales-month-acquisition';

/** O que o relatório leva além das vendas. Tudo opcional: faltar não pára o PDF. */
export type SalesMonthExtras = { acquisition?: unknown; googleLive?: GoogleLive[] };

/** MT inteiros com o sufixo (cartões e frases). */
const mt = (valueCents: number) => pdfMT(wholeMT(valueCents));
/** MT inteiros sem sufixo, para colunas com cabeçalho "MT". */
const num = (valueCents: number) => pdfInt(Math.round(valueCents / 100));
const ratio = (part: number, whole: number) => (whole > 0 ? part / whole : 0);
const blank = (length: number): Row[] => Array.from({ length }, () => []);
/** O espaço útil de uma página nova (cabeçalho curto e rodapé descontados). */
const PAGE_ROOM = PAGE[1] - 2 * MARGIN - 30 - 48;
const shortWeek = (label: string) => label.replace(/ \(.*\)$/, '');

export async function buildSalesMonthPdf(
  input: unknown,
  brand: PdfBrand,
  options: PdfOptions = {},
  extras: SalesMonthExtras = {},
): Promise<Uint8Array> {
  const report: SalesMonth = salesMonthSchema.parse(input);
  // A aquisição é marketing: se vier estragada, o relatório sai sem ela (regra 1).
  const parsedAcquisition = extras.acquisition === undefined ? null : acquisitionSchema.safeParse(extras.acquisition);
  const acquisition: Acquisition | null = parsedAcquisition?.success ? parsedAcquisition.data : null;
  const info = monthInfo(report.month);
  const generatedAt = options.generatedAt ?? new Date();
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Maputo' }).format(generatedAt);
  const upTo = livedDays(report, today);
  const inProgress = upTo < info.days;
  const storeLabel = report.store_name ?? 'Todas as lojas';
  const monthNumber = String(info.index + 1).padStart(2, '0');
  const { kpi } = report;
  const c = report.clientes;

  const doc = await PdfDoc.create(
    brand,
    {
      kind: 'RELATÓRIO DE VENDAS  ·  MENSAL',
      title: storeLabel,
      lines: [
        `${info.name} de ${info.year}`,
        inProgress ? `1 a ${upTo} de ${info.name} · mês em curso` : `1 a ${info.days} de ${info.name}`,
      ],
      running: `Relatório de vendas  ·  ${storeLabel}  ·  ${info.name} de ${info.year}`,
      footerNote: 'Relatório de gestão. Não é documento fiscal.',
    },
    { title: `Relatório de vendas — ${info.name} de ${info.year} — ${storeLabel}`, subject: storeLabel },
    { generatedAt },
  );

  // ── o mês em números ───────────────────────────────────────────────────
  const daysWithSales = Math.max(1, report.dia.length);
  const units = report.categoria.reduce((sum, row) => sum + row.q, 0);
  const cancelledN = report.cancel.reduce((sum, row) => sum + row.n, 0);
  const cancelledT = report.cancel.reduce((sum, row) => sum + row.t, 0);
  const avg = (total: number, orders: number) => mt(orders ? total / orders : 0);
  doc.cards(
    [
      ['Facturação', mt(kpi.total), `produtos ${num(kpi.sub)} · entregas ${num(kpi.taxa)}`],
      ['Pedidos entregues', pdfInt(kpi.pedidos), `${pdfInt(units)} unidades vendidas`],
      ['Ticket médio', avg(kpi.total, kpi.pedidos), `delivery ${num(kpi.delivery_pedidos ? kpi.delivery_total / kpi.delivery_pedidos : 0)} · balcão ${num(kpi.balcao_pedidos ? kpi.balcao_total / kpi.balcao_pedidos : 0)}`],
      ['Média por dia', mt(kpi.total / daysWithSales), `${pdfInt(Math.round(kpi.pedidos / daysWithSales))} pedidos por dia com vendas`],
      ['Clientes identificados', pdfInt(c.unicos), `com telefone, em ${pct(c.pedidos_com_tel, kpi.pedidos)} dos pedidos`],
      ['Clientes novos', pdfInt(c.novos), `primeira compra de sempre em ${info.name}`],
      ['Online (site)', mt(kpi.online_total), `${pdfInt(kpi.online_pedidos)} pedidos · ${pct(kpi.online_total, kpi.total)} da facturação`],
      ['Cancelados', pdfInt(cancelledN), `${mt(cancelledT)} — não contam na facturação`],
    ],
    { perRow: 4 },
  );

  doc.bullets('Destaques do mês', highlights(report, upTo));

  if (kpi.pedidos === 0) {
    doc.note(doc.tones.neutral, 'Sem vendas', `Não há pedidos entregues em ${info.name} de ${info.year} para ${storeLabel}.`);
    return doc.save();
  }

  // ── categorias e os produtos que mais facturaram ───────────────────────
  const categories = [...report.categoria].sort((a, b) => a.srt - b.srt || a.cat.localeCompare(b.cat, 'pt'));
  const productsTotal = categories.reduce((sum, row) => sum + row.t, 0);
  const tiles = [...categories.map((row) => [row.cat, pdfInt(row.q), mt(row.t)] as [string, string, string]), ['Total', pdfInt(units), mt(productsTotal)] as [string, string, string]];
  const perRow = tiles.length <= 5 ? tiles.length : Math.ceil(tiles.length / Math.ceil(tiles.length / 5));
  doc.ensure(24 + 72 * Math.ceil(tiles.length / perRow) + 20);
  doc.section('Quantidade vendida por categoria');
  doc.cards(tiles, { perRow, accent: categories.length });

  const top = report.produto.slice(0, 10);
  const topMax = top[0]?.t ?? 0;
  doc.table({
    title: `Os ${top.length} produtos que mais facturaram`,
    columns: [
      { label: 'Produto', width: 0, bold: true },
      { label: 'Unid.', width: 52, align: 'right' },
      { label: 'MT', width: 72, align: 'right' },
      { label: '% produtos', width: 66, align: 'right', muted: true },
      { label: '', width: 150 },
    ],
    rows: top.map((row) => [row.p, pdfInt(row.q), num(row.t), pct(row.t, productsTotal), { text: '', bar: ratio(row.t, topMax) }]),
    keep: true,
  });

  // ── canais e meios de pagamento ────────────────────────────────────────
  const channels = report.canal;
  const payments = report.pagamento.filter((row) => row.t > 0 || row.n > 0);
  const paid = payments.reduce((sum, row) => sum + row.t, 0);
  const mobile = payments.filter((row) => row.m === 'mpesa' || row.m === 'emola').reduce((sum, row) => sum + row.t, 0);
  const cash = payments.filter((row) => row.m === 'cash').reduce((sum, row) => sum + row.t, 0);
  const sideColumns = (first: string) => [
    { label: first, width: 0 },
    { label: 'Pedidos', width: 44, align: 'right' as const },
    { label: 'MT', width: 56, align: 'right' as const },
    { label: '%', width: 36, align: 'right' as const, muted: true },
  ];
  doc.side(
    PdfDoc.tableHeight(blank(Math.max(channels.length, payments.length)), true) + 56,
    (x, width) => {
      doc.table({
        title: 'Por canal',
        columns: sideColumns('Canal'),
        rows: channels.map((row) => [channelLabel(row.channel, row.ft), pdfInt(row.n), num(row.t), pct(row.t, kpi.total)]),
        x,
        width,
        noBreak: true,
        dense: true,
      });
      if (kpi.delivery_pedidos > 0) {
        doc.caption(
          `O delivery somou ${pdfInt(kpi.delivery_pedidos)} pedidos e ${mt(kpi.delivery_total)}, com ticket de ${avg(kpi.delivery_total, kpi.delivery_pedidos)}` +
            (kpi.balcao_pedidos ? ` — no levantamento ao balcão, ${avg(kpi.balcao_total, kpi.balcao_pedidos)}.` : '.') +
            ` Taxas de entrega cobradas: ${mt(kpi.taxa)}.`,
          { x, width },
        );
      }
    },
    (x, width) => {
      doc.table({
        title: 'Meio de pagamento',
        columns: sideColumns('Meio'),
        rows: payments.map((row) => [paymentLabel(row.m), pdfInt(row.n), num(row.t), pct(row.t, paid)]),
        x,
        width,
        noBreak: true,
        dense: true,
      });
      doc.caption(
        `Pagamentos móveis (M-Pesa + e-Mola) são ${pct(mobile, paid)} do recebido; dinheiro vivo ${pct(cash, paid)}. Num pagamento misto, o pedido conta em cada meio.`,
        { x, width },
      );
    },
    16,
  );

  // ── semanas e dias da semana ───────────────────────────────────────────
  const weeks = weekSegments(report, upTo);
  const fullWeeks = weeks.filter((week) => week.days >= 4);
  const weekdays = weekdayAverages(report, upTo);
  const strongestWeek = [...weeks].sort((a, b) => b.t - a.t)[0];
  const weekdayMax = Math.max(1, ...weekdays.map((row) => row.t));
  const bestWeekday = [...weekdays].sort((a, b) => b.t - a.t)[0];
  doc.side(
    PdfDoc.tableHeight(blank(Math.max(weeks.length, weekdays.length)), true) + 44,
    (x, width) => {
      doc.table({
        title: 'Por semana',
        columns: [
          { label: 'Semana', width: 0 },
          { label: 'Pedidos', width: 46, align: 'right' },
          { label: 'MT', width: 58, align: 'right' },
          { label: 'MT/dia', width: 52, align: 'right' },
        ],
        rows: weeks.map((row) => [row.label, pdfInt(row.n), num(row.t), num(row.t / row.days)]),
        x,
        width,
        noBreak: true,
        dense: true,
      });
      if (strongestWeek && fullWeeks.length > 1) {
        const firstWeek = fullWeeks[0]!;
        const lastWeek = fullWeeks[fullWeeks.length - 1]!;
        doc.caption(
          `Em total, a semana de ${shortWeek(strongestWeek.label)} foi a mais forte. Por dia, ${mt(firstWeek.t / firstWeek.days)} de ${shortWeek(firstWeek.label)} e ${mt(lastWeek.t / lastWeek.days)} de ${shortWeek(lastWeek.label)}.`,
          { x, width },
        );
      }
    },
    (x, width) => {
      doc.table({
        title: 'Por dia da semana',
        columns: [
          { label: 'Dia', width: 62 },
          { label: 'Pedidos/dia', width: 60, align: 'right' },
          { label: 'MT/dia', width: 56, align: 'right' },
          { label: '', width: 0 },
        ],
        rows: weekdays.map((row): Row => {
          const cells = [row.label, pdfInt(row.n), num(row.t), { text: '', bar: ratio(row.t, weekdayMax) }];
          return row.weekday === bestWeekday?.weekday ? { cells, kind: 'strong' } : cells;
        }),
        x,
        width,
        noBreak: true,
        dense: true,
      });
      const occurrences = [...new Set(weekdays.map((row) => row.occurrences))].sort();
      doc.caption(`Média de cada dia da semana em ${info.name} (${occurrences.join(' ou ')} ocorrências de cada).`, { x, width });
    },
  );

  // ── produto a produto, por categoria, com as variantes — em duas colunas ─
  const variants = variantsByProduct(report);
  const blocks = categories.map((category) => {
    const rows: Row[] = [{ cells: [category.cat, pdfInt(category.q), num(category.t)], kind: 'group' }];
    for (const product of report.produto
      .filter((row) => row.cat === category.cat)
      .sort((a, b) => b.t - a.t || a.p.localeCompare(b.p, 'pt'))) {
      rows.push([product.p, { text: pdfInt(product.q), bold: true }, num(product.t)]);
      const split = variants.get(product.p);
      if (split) rows.push({ note: split });
    }
    return rows;
  });
  const productColumns = [
    { label: 'Produto', width: 0 },
    { label: 'Qtd.', width: 42, align: 'right' as const },
    { label: 'MT', width: 60, align: 'right' as const },
  ];
  const allRows = blocks.flat();
  // Corta a meio da lista; se o corte cair dentro de uma categoria, a coluna da
  // direita repete o nome dela. Um produto nunca se separa das suas variantes.
  const half = PdfDoc.tableHeight(allRows, true) / 2;
  const leftRows: Row[] = [];
  const rightRows: Row[] = [];
  blocks.forEach((block, blockIndex) => {
    const category = categories[blockIndex]!;
    block.forEach((row, rowIndex) => {
      const isNote = !Array.isArray(row) && 'note' in row;
      if (rightRows.length === 0 && (isNote || PdfDoc.tableHeight(leftRows.concat([row]), true) <= half + 8)) {
        leftRows.push(row);
        return;
      }
      if (rightRows.length === 0 && rowIndex > 0) rightRows.push({ cells: [`${category.cat} (cont.)`, '', ''], kind: 'group' });
      rightRows.push(row);
    });
  });
  const twoColumns = Math.max(PdfDoc.tableHeight(leftRows, true), PdfDoc.tableHeight(rightRows, true)) + 34;
  if (twoColumns <= PAGE_ROOM) {
    doc.side(
      twoColumns,
      (x, width) => doc.table({ title: 'Quantidade vendida por produto', columns: productColumns, rows: leftRows, x, width, noBreak: true, dense: true }),
      (x, width) => {
        if (rightRows.length) doc.table({ title: 'Quantidade vendida por produto (cont.)', columns: productColumns, rows: rightRows, x, width, noBreak: true, dense: true });
      },
      16,
    );
  } else {
    doc.table({ title: 'Quantidade vendida por produto', columns: productColumns, rows: allRows, dense: true });
  }
  doc.caption('Qtd. = unidades vendidas em pedidos entregues. MT pelo preço de venda de cada item, sem taxas de entrega. Por baixo de cada produto, a divisão por variante.');

  // ── dia a dia ──────────────────────────────────────────────────────────
  const days = report.dia;
  const best = [...days].sort((a, b) => b.t - a.t)[0]!;
  const worst = [...days].sort((a, b) => a.t - b.t)[0]!;
  const busiest = [...days].sort((a, b) => b.n - a.n)[0]!;
  const dayRows: Row[] = [
    ...days.map((row): Row => {
      const bar = { text: '', bar: ratio(row.t, best.t) };
      return row.d === best.d
        ? { cells: [`${dayLabel(row.d)} — melhor dia`, pdfInt(row.n), num(row.t), bar], kind: 'strong' }
        : [dayLabel(row.d), pdfInt(row.n), num(row.t), bar];
    }),
    { cells: ['Total', pdfInt(kpi.pedidos), num(kpi.total), ''], kind: 'total' },
  ];
  doc.ensure(PdfDoc.tableHeight(dayRows, true) + 26);
  doc.table({
    title: 'Vendas por dia',
    aside: `${pdfInt(days.length)} ${days.length === 1 ? 'dia' : 'dias'} com vendas`,
    columns: [
      { label: 'Dia', width: 130 },
      { label: 'Pedidos', width: 60, align: 'right' },
      { label: 'MT', width: 80, align: 'right' },
      { label: '', width: 0 },
    ],
    rows: dayRows,
    dense: true,
  });
  const capital = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
  doc.caption(
    `Melhor dia: ${dayLong(best.d)} (${mt(best.t)}). Pior: ${dayLong(worst.d)} (${mt(worst.t)}, ${pdfInt(worst.n)} pedidos).` +
      (busiest.d !== best.d ? ` ${capital(dayLong(busiest.d))} teve o maior número de pedidos do mês (${pdfInt(busiest.n)}).` : ''),
  );

  // ── horas, zonas, mesas e cancelados ───────────────────────────────────
  const hours = report.hora;
  const hourMax = Math.max(1, ...hours.map((row) => row.t));
  const peak = peakHours(report);
  const zones = report.zona;
  const onlineCancel = report.cancel.filter((row) => row.channel === 'delivery' || row.channel === 'pickup');
  const onlineCancelN = onlineCancel.reduce((sum, row) => sum + row.n, 0);
  const withProof = onlineCancel.reduce((sum, row) => sum + row.com_comprovativo, 0);
  const cancelParts = report.cancel.map((row) => `${pdfInt(row.n)} ${channelLabel(row.channel, row.ft).toLowerCase()}`).join(', ');
  doc.side(
    Math.max(PdfDoc.tableHeight(blank(hours.length), true) + 40, PdfDoc.tableHeight(blank(zones.length), true) + 200),
    (x, width) => {
      doc.table({
        title: 'Por hora',
        columns: [
          { label: 'Hora', width: 62 },
          { label: 'Pedidos', width: 48, align: 'right' },
          { label: 'MT', width: 58, align: 'right' },
          { label: '', width: 0 },
        ],
        rows: hours.map((row): Row => {
          const cells = [hourLabel(row.h), pdfInt(row.n), num(row.t), { text: '', bar: ratio(row.t, hourMax) }];
          return row.h === peak.peak ? { cells, kind: 'strong' } : cells;
        }),
        x,
        width,
        noBreak: true,
        dense: true,
      });
      if (peak.peak !== null) {
        doc.caption(
          `Das ${peak.from}h às ${peak.to % 24}h entra ${pct(peak.t, kpi.total)} da facturação; o pico é entre as ${peak.peak}h e as ${(peak.peak + 1) % 24}h.`,
          { x, width },
        );
      }
    },
    (x, width) => {
      doc.table({
        title: 'Delivery por zona',
        columns: [
          { label: 'Zona', width: 0 },
          { label: 'Pedidos', width: 46, align: 'right' },
          { label: 'MT', width: 58, align: 'right' },
          { label: 'Taxas', width: 50, align: 'right', muted: true },
        ],
        rows: zones.map((row) => [row.zona, pdfInt(row.n), num(row.t), num(row.fee)]),
        empty: 'Sem entregas no mês.',
        x,
        width,
        noBreak: true,
        dense: true,
      });
      doc.section('Mesas', { x, width });
      doc.caption(
        kpi.mesa_pedidos
          ? `${pdfInt(kpi.mesa_pedidos)} pedidos servidos à mesa, ${mt(kpi.mesa_total)} (${pct(kpi.mesa_total, kpi.total)} da facturação), ticket de ${avg(kpi.mesa_total, kpi.mesa_pedidos)}.`
          : 'Sem pedidos à mesa no mês.',
        { x, width },
      );
      doc.section('Cancelados', { x, width });
      doc.caption(
        cancelledN
          ? `${pdfInt(cancelledN)} pedidos, ${mt(cancelledT)} — ${cancelParts}. Não contam na facturação.` +
              (onlineCancelN ? ` Dos ${pdfInt(onlineCancelN)} cancelados do site, ${pdfInt(withProof)} tinham comprovativo enviado; os outros não chegaram a pagar.` : '')
          : 'Nenhum pedido cancelado no mês.',
        { x, width },
      );
    },
  );

  // ── aquisição: de onde vêm as visitas e os pedidos do site ─────────────
  if (acquisition && acquisition.funil.visitas > 0) {
    const f = acquisition.funil;
    const lines = originLines(acquisition);
    const top = topOrigins(lines);
    const knownOrders = lines.filter((line) => line.key !== 'unknown').reduce((sum, line) => sum + line.pedidos, 0);
    const allOrders = lines.reduce((sum, line) => sum + line.pedidos, 0);
    const visitsChange = change(f.visitas, acquisition.funil_anterior.visitas);
    const conversion = f.visitas ? Math.round((kpi.online_pedidos * 1000) / f.visitas) / 10 : 0;

    doc.ensure(24 + 70 + 120);
    doc.section('Aquisição — o site', { aside: 'visitas = sessões que viram o cardápio' });
    doc.cards(
      [
        ['Visitas ao site', pdfInt(f.visitas), visitsChange === null ? `${pdfInt(f.sessoes)} sessões no total` : `${signedPct(visitsChange)} face a ${info.previous}`],
        ['Juntaram ao carrinho', pdfInt(f.carrinho), `${pct(f.carrinho, f.visitas)} das visitas`],
        ['Pedidos do site', pdfInt(kpi.online_pedidos), `entregues · ${mt(kpi.online_total)}`],
        ['Conversão', `${String(conversion).replace('.', ',')}%`, 'pedidos entregues por visita'],
      ],
      { accent: 0 },
    );

    const funnelRows: Row[] = [
      ['Viram o cardápio', pdfInt(f.visitas), '100%', { text: '', bar: 1 }],
      ['Juntaram ao carrinho', pdfInt(f.carrinho), pct(f.carrinho, f.visitas), { text: '', bar: ratio(f.carrinho, f.visitas) }],
      ['Abriram o checkout', pdfInt(f.checkout), pct(f.checkout, f.visitas), { text: '', bar: ratio(f.checkout, f.visitas) }],
      ['Escolheram o pagamento', pdfInt(f.pagamento), pct(f.pagamento, f.visitas), { text: '', bar: ratio(f.pagamento, f.visitas) }],
      { cells: ['Pedido entregue', pdfInt(kpi.online_pedidos), pct(kpi.online_pedidos, f.visitas), { text: '', bar: ratio(kpi.online_pedidos, f.visitas) }], kind: 'strong' },
    ];
    doc.table({
      title: 'Do cardápio ao pedido',
      columns: [
        { label: 'Etapa', width: 170 },
        { label: 'Sessões', width: 70, align: 'right' },
        { label: '% visitas', width: 70, align: 'right', muted: true },
        { label: '', width: 0 },
      ],
      rows: funnelRows,
      keep: true,
      dense: true,
    });
    doc.caption(
      `Quem volta mais tarde para pagar abre uma sessão nova, por isso as etapas podem não descer sempre. "Pedido entregue" conta pedidos, um por pedido, e não compras por sessão.`,
    );

    const visitsMax = Math.max(1, ...top.map((line) => line.visitas));
    doc.table({
      title: 'De onde vêm os clientes do site',
      aside: `comparação: ${info.previous}`,
      columns: [
        { label: 'Origem', width: 0 },
        { label: 'Visitas', width: 54, align: 'right' },
        { label: 'vs ant.', width: 48, align: 'right', muted: true },
        { label: 'Carrinho', width: 54, align: 'right' },
        { label: 'Pedidos', width: 54, align: 'right' },
        { label: 'MT', width: 66, align: 'right' },
        { label: 'Novos', width: 46, align: 'right' },
        { label: '', width: 70 },
      ],
      rows: top.map((line): Row => {
        const cells = [
          line.label,
          line.key === 'unknown' ? '—' : pdfInt(line.visitas),
          line.key === 'unknown' ? '' : signedPct(change(line.visitas, line.visitasAntes)),
          line.key === 'unknown' ? '—' : pdfInt(line.carrinho),
          pdfInt(line.pedidos),
          num(line.t),
          pdfInt(line.novos),
          { text: '', bar: line.key === 'unknown' ? 0 : ratio(line.visitas, visitsMax) },
        ];
        return line.key === 'unknown' ? { cells, kind: 'total' } : cells;
      }),
      keep: true,
      dense: true,
    });
    const leader = top.find((line) => line.key !== 'unknown');
    doc.caption(
      (leader ? `${leader.label} traz ${pct(leader.visitas, f.visitas)} das visitas. ` : '') +
        (allOrders
          ? `A origem é conhecida em ${pdfInt(knownOrders)} dos ${pdfInt(allOrders)} pedidos do site (${pct(knownOrders, allOrders)}): é a última campanha ou rede de onde o cliente veio. `
          : '') +
        `"Novos" = clientes cuja primeira compra de sempre foi esse pedido do site.`,
    );

    // ── Google: a pesquisa e o perfil da loja ───────────────────────────
    const google = lines.filter((line) => line.key === 'google' || line.key === 'google_ads');
    const gVisits = google.reduce((sum, line) => sum + line.visitas, 0);
    const gBefore = google.reduce((sum, line) => sum + line.visitasAntes, 0);
    const gOrders = google.reduce((sum, line) => sum + line.pedidos, 0);
    const gCents = google.reduce((sum, line) => sum + line.t, 0);
    const gNew = google.reduce((sum, line) => sum + line.novos, 0);
    const profiles = googleProfiles(acquisition, extras.googleLive).filter((profile) => profile.linked);
    const withRating = profiles.filter((profile) => profile.rating !== null || profile.reviews !== null);
    doc.ensure(24 + 70 + 60);
    doc.section('Google');
    const cards: Array<[string, string, string?]> = [
      ['Visitas pelo Google', pdfInt(gVisits), gBefore ? `${signedPct(change(gVisits, gBefore))} face a ${info.previous}` : `${pct(gVisits, f.visitas)} das visitas do site`],
      ['Pedidos pelo Google', pdfInt(gOrders), gOrders ? `${mt(gCents)} · origem conhecida` : 'com origem registada'],
      ['Clientes novos', pdfInt(gNew), 'primeira compra vinda do Google'],
    ];
    for (const profile of withRating.slice(0, 2)) {
      const stars = profile.rating === null ? '—' : `${profile.rating.toFixed(1).replace('.', ',')} ★`;
      const reviewsDelta = profile.reviews !== null && profile.prevReviews !== null ? profile.reviews - profile.prevReviews : null;
      const hint = [
        profile.reviews !== null ? `${pdfInt(profile.reviews)} avaliações` : null,
        reviewsDelta !== null ? `${reviewsDelta >= 0 ? '+' : ''}${reviewsDelta} no mês` : null,
        profile.readToday ? 'lido hoje' : null,
      ].filter(Boolean).join(' · ');
      cards.push([withRating.length > 1 || report.store_name === null ? `Nota no Google · ${profile.storeName}` : 'Nota no Google', stars, hint]);
    }
    doc.cards(cards.slice(0, 4), { accent: null });
    doc.caption(
      `Visitas pelo Google = quem chegou ao site a partir da pesquisa ou do Maps do Google.` +
        (withRating.length
          ? ' A nota e as avaliações vêm do perfil da loja no Google.'
          : ''),
    );
  }

  // ── clientes ───────────────────────────────────────────────────────────
  const since = c.base_desde ? `desde ${monthInfo(`${c.base_desde.slice(0, 7)}-01`).name.toLowerCase()} de ${c.base_desde.slice(0, 4)}` : '';
  doc.ensure(24 + 70 + 70);
  doc.section('Clientes');
  doc.cards(
    [
      ['Clientes identificados', pdfInt(c.unicos), `${pdfInt(c.pedidos_com_tel)} pedidos com telefone`],
      ['Novos', pdfInt(c.novos), `${pdfInt(c.ped_novos)} pedidos · ${mt(c.gasto_novos)}`],
      ['Já eram clientes', pdfInt(c.recorrentes), `${pdfInt(c.ped_rec)} pedidos · ${mt(c.gasto_rec)}`],
      ['Base total de clientes', pdfInt(c.base_total), `todos os que já compraram${since ? `, ${since}` : ''}`],
    ],
    { accent: null },
  );
  doc.caption(
    `Conta-se um cliente pelo número de telefone. ${pdfInt(c.pedidos_sem_tel)} pedidos (${pct(c.pedidos_sem_tel, kpi.pedidos)}), quase todos de balcão e mesa, não têm telefone e não entram nesta secção. "Novo" = a primeira compra desse telefone, em qualquer loja, foi em ${info.name}.`,
  );

  const novosTotal = report.novos_canal.reduce((sum, row) => sum + row.n, 0);
  const novosMax = Math.max(1, ...weeks.map((row) => row.novos));
  const distTotal = c.dist.reduce((sum, row) => sum + row.n, 0);
  const repeat = c.dist.filter((row) => row.k >= 2).reduce((sum, row) => sum + row.n, 0);
  doc.side(
    Math.max(
      PdfDoc.tableHeight(blank(weeks.length), true) + PdfDoc.tableHeight(blank(report.novos_canal.length), true),
      PdfDoc.tableHeight(blank(c.dist.length), true) + 60,
    ),
    (x, width) => {
      doc.table({
        title: 'Clientes novos por semana',
        columns: [
          { label: 'Semana', width: 0 },
          { label: 'Novos', width: 46, align: 'right' },
          { label: '', width: 110 },
        ],
        rows: weeks.map((row) => [row.label, { text: pdfInt(row.novos), bold: true }, { text: '', bar: ratio(row.novos, novosMax) }]),
        x,
        width,
        noBreak: true,
        dense: true,
      });
      doc.table({
        title: 'Por onde entraram os novos',
        columns: [
          { label: 'Canal', width: 0 },
          { label: 'Novos', width: 46, align: 'right' },
          { label: '%', width: 36, align: 'right', muted: true },
        ],
        rows: report.novos_canal.map((row) => [channelLabel(row.channel, row.ft), { text: pdfInt(row.n), bold: true }, pct(row.n, novosTotal)]),
        empty: 'Sem clientes novos no mês.',
        x,
        width,
        noBreak: true,
        dense: true,
      });
    },
    (x, width) => {
      doc.table({
        title: `Quantas vezes compraram em ${info.name}`,
        columns: [
          { label: 'Pedidos no mês', width: 0 },
          { label: 'Clientes', width: 52, align: 'right' },
          { label: '%', width: 36, align: 'right', muted: true },
        ],
        rows: c.dist.map((row) => [row.k >= 5 ? '5 ou mais' : `${row.k} ${row.k === 1 ? 'pedido' : 'pedidos'}`, { text: pdfInt(row.n), bold: true }, pct(row.n, distTotal)]),
        x,
        width,
        noBreak: true,
        dense: true,
      });
      doc.caption(
        `${pdfInt(repeat)} clientes (${pct(repeat, distTotal)}) compraram mais de uma vez no mês. Dos ${pdfInt(c.novos)} novos, ${pdfInt(c.novos_voltaram)} já repetiram.` +
          (c.perdidos ? ` ${pdfInt(c.perdidos)} clientes que compraram em ${info.previous} não voltaram em ${info.name}.` : ''),
        { x, width },
      );
    },
  );

  doc.table({
    title: `Os ${c.top.length} clientes que mais gastaram`,
    columns: [
      { label: 'Cliente', width: 0 },
      { label: 'Telefone', width: 90 },
      { label: 'Pedidos', width: 70, align: 'right' },
      { label: 'MT', width: 90, align: 'right', bold: true },
    ],
    rows: c.top.map((row) => [
      { text: row.nome?.trim() || 'Sem nome', sub: row.novo ? 'novo' : null },
      row.tel ? `••• ${row.tel}` : '—',
      pdfInt(row.pedidos),
      num(row.gasto),
    ]),
    empty: 'Sem clientes identificados no mês.',
    keep: true,
    dense: true,
  });

  const discountNote = kpi.desc > 0 ? ` Descontos no mês: ${mt(kpi.desc)} em ${pdfInt(kpi.com_desc)} pedidos.` : '';
  const lastDay = inProgress ? `${String(upTo).padStart(2, '0')}/${monthNumber}/${info.year} (mês em curso)` : `${info.days}/${monthNumber}/${info.year}`;
  doc.note(doc.tones.neutral, 'Sobre este relatório', [
    `Fonte: o sistema, pedidos entregues criados entre 01/${monthNumber}/${info.year} e ${lastDay}, à hora de Maputo. Facturação = total pago pelo cliente, com taxas de entrega.${discountNote}`,
    `Os meios de pagamento somam o que entrou: os pagamentos registados no balcão e, nos pedidos do site, o meio e o total do pedido. Comparação com ${info.previous}: média por dia com vendas. Emitido a ${pdfDateTime(generatedAt)}.`,
  ]);

  return doc.save();
}
