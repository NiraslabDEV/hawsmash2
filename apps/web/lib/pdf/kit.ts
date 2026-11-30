/**
 * O kit dos PDFs do sistema — um só desenho para todos os documentos.
 *
 * Fecho de turno, fecho do dia, resumo para o contabilista: o mesmo cabeçalho
 * com a marca, os mesmos cartões, tabelas, assinaturas e rodapé com paginação.
 * Quem escreve um documento novo só diz *o quê*; o *como* fica aqui.
 *
 * Fontes padrão do PDF (Helvetica): não há ficheiro de fonte para empacotar
 * nem para falhar no deploy. O preço é o alfabeto WinAnsi — `pdfSafe` limpa o
 * resto (emoji num nome de produto não pode partir o PDF).
 *
 * A cor, o nome e o NUIT vêm da marca (`brand_settings`), nunca do código (§18.2).
 * As contas de apresentação são em centavos inteiros; nada aqui é float de dinheiro.
 */

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type RGB } from 'pdf-lib';

export type PdfBrand = {
  name: string;
  legalName?: string | null;
  nuit?: string | null;
  /** Cor de destaque (theme.gold). */
  accent?: string | null;
  /** Destaque escuro, legível em papel branco (theme.goldDeep). */
  accentDeep?: string | null;
  /** Fundo do cabeçalho (theme.bg0). */
  dark?: string | null;
};

/** A marca resolvida (`getBrand()`) no formato do kit. */
export function pdfBrandFrom(brand: {
  name: string;
  legalName?: string | null;
  nuit?: string | null;
  theme?: { gold?: string; goldDeep?: string; bg0?: string } | null;
}): PdfBrand {
  return {
    name: brand.name,
    legalName: brand.legalName,
    nuit: brand.nuit,
    accent: brand.theme?.gold,
    accentDeep: brand.theme?.goldDeep,
    dark: brand.theme?.bg0,
  };
}

export type PdfHeader = {
  /** O tipo de documento, por baixo da marca: `FECHO DE CAIXA · TURNO`. */
  kind: string;
  /** À direita, em destaque: a loja (ou "Todas as lojas"). */
  title: string;
  /** À direita, por baixo do título: período, turno, morada. */
  lines?: Array<string | null | undefined>;
  /** Número do documento, em mono e na cor da marca. */
  number?: string | null;
  /** O que diz o cabeçalho curto das páginas seguintes. */
  running: string;
  /** A frase do rodapé depois da identificação legal. */
  footerNote: string;
};

export type PdfMeta = { title: string; subject?: string };
export type PdfOptions = { generatedAt?: Date };

export const PAGE: [number, number] = [595.28, 841.89];
export const MARGIN = 40;
export const CONTENT = PAGE[0] - 2 * MARGIN;
const FOOTER_SPACE = 48;
const SIGNATURES_HEIGHT = 62;

const WIN_ANSI_EXTRA = new Set(Array.from('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ'));

/** O texto como a Helvetica do PDF o consegue desenhar. */
export function pdfSafe(value: string): string {
  return Array.from(
    value
      .normalize('NFC')
      .replace(/[\u00A0\u2007\u2009\u202F]/g, ' ')
      .replace(/\u2212/g, '-')
      .replace(/\u2192/g, '-'),
  )
    .filter((ch) => {
      const code = ch.codePointAt(0)!;
      return (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || WIN_ANSI_EXTRA.has(ch);
    })
    .join('')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;:!?])/g, '$1')
    .trim();
}

/** `5 670 MT`, `44 430 MT`, `12,50 MT` — sempre agrupado, para as colunas alinharem. */
export function pdfMT(valueCents: number): string {
  const negative = valueCents < 0;
  const abs = Math.abs(valueCents);
  const units = Math.floor(abs / 100);
  const fraction = abs % 100;
  const grouped = String(units).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${negative ? '-' : ''}${grouped}${fraction ? `,${String(fraction).padStart(2, '0')}` : ''} MT`;
}

/** Com sinal explícito: `+150 MT`, `-150 MT`, `0 MT`. */
export const pdfSignedMT = (valueCents: number) => (valueCents > 0 ? `+${pdfMT(valueCents)}` : pdfMT(valueCents));

/** Inteiro com espaços de milhar: `1 234`. */
export const pdfInt = (value: number) => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

/** Percentagem com uma casa (`54,9%`) a partir de inteiros. */
export function percent(part: number, whole: number): string {
  if (whole <= 0) return '0%';
  const tenths = Math.round((part * 1000) / whole);
  const units = Math.floor(tenths / 10);
  const rest = tenths % 10;
  return rest ? `${units},${rest}%` : `${units}%`;
}

const maputo = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('pt-PT', { timeZone: 'Africa/Maputo', hour12: false, ...options });
export const pdfDateTime = (iso: string | Date) =>
  maputo({ day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
export const pdfTime = (iso: string | Date) => maputo({ hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

/** `2026-11-27` → `27/11/2026`, sem passar por fusos. */
export function pdfDate(isoDate: string): string {
  const [year, month, day] = isoDate.slice(0, 10).split('-');
  return year && month && day ? `${day}/${month}/${year}` : isoDate;
}

export function pdfDuration(fromIso: string, toIso: string): string {
  const minutes = Math.max(0, Math.round((new Date(toIso).getTime() - new Date(fromIso).getTime()) / 60000));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest} min`;
  return rest ? `${hours}h ${String(rest).padStart(2, '0')}min` : `${hours}h`;
}

function hexColor(value: string | null | undefined, fallback: string): RGB {
  const match = /^#?([0-9a-f]{6})$/i.exec((value ?? '').trim());
  const hex = match ? match[1]! : fallback;
  return rgb(
    parseInt(hex.slice(0, 2), 16) / 255,
    parseInt(hex.slice(2, 4), 16) / 255,
    parseInt(hex.slice(4, 6), 16) / 255,
  );
}

export type TextOptions = {
  size?: number;
  font?: PDFFont;
  color?: RGB;
  align?: 'left' | 'right' | 'center';
  maxWidth?: number;
};

export type Tone = { fg: RGB; bg: RGB };

/**
 * Uma célula de tabela: texto, ou texto com um complemento mais claro a seguir.
 * `bar` (0 a 1) desenha uma barra na cor da marca em vez de texto.
 */
export type Cell = string | { text: string; sub?: string | null; color?: RGB; bold?: boolean; bar?: number };

/**
 * Uma linha de tabela. `group` é o cabeçalho de um grupo (categoria), `total`
 * a linha que fecha e `strong` uma linha em destaque; `{ note }` é uma
 * sub-linha pequena por baixo da anterior (as variantes de um produto).
 */
export type Row = Cell[] | { cells: Cell[]; kind?: 'group' | 'total' | 'strong' } | { note: string };

/** Um destaque com o início a negrito: `{ lead: '1 674 pedidos', text: 'em Novembro.' }`. */
export type Bullet = string | { lead?: string; text: string };

export type Column = { label: string; width: number; align?: 'left' | 'right'; bold?: boolean; muted?: boolean };

export class PdfDoc {
  readonly fonts: { regular: PDFFont; bold: PDFFont; mono: PDFFont };
  readonly colors: {
    accent: RGB;
    accentDeep: RGB;
    dark: RGB;
    ink: RGB;
    muted: RGB;
    faint: RGB;
    rule: RGB;
    panel: RGB;
    white: RGB;
    onDarkMuted: RGB;
  };
  readonly tones: { ok: Tone; short: Tone; over: Tone; neutral: Tone };
  page!: PDFPage;
  y = 0;
  private readonly pages: PDFPage[] = [];

  private constructor(
    private readonly pdf: PDFDocument,
    fonts: PdfDoc['fonts'],
    private readonly brand: PdfBrand,
    private readonly header: PdfHeader,
    private readonly options: PdfOptions,
  ) {
    this.fonts = fonts;
    this.colors = {
      accent: hexColor(brand.accent, 'e5a93c'),
      accentDeep: hexColor(brand.accentDeep, 'a8731a'),
      dark: hexColor(brand.dark, '14110f'),
      ink: rgb(0.11, 0.1, 0.09),
      muted: rgb(0.43, 0.41, 0.38),
      faint: rgb(0.64, 0.62, 0.58),
      rule: rgb(0.87, 0.85, 0.81),
      panel: rgb(0.972, 0.964, 0.948),
      white: rgb(1, 1, 1),
      onDarkMuted: rgb(0.74, 0.71, 0.66),
    };
    this.tones = {
      ok: { fg: rgb(0.1, 0.5, 0.27), bg: rgb(0.9, 0.96, 0.92) },
      short: { fg: rgb(0.72, 0.14, 0.11), bg: rgb(0.99, 0.92, 0.91) },
      over: { fg: rgb(0.62, 0.4, 0.02), bg: rgb(1, 0.95, 0.86) },
      neutral: { fg: this.colors.ink, bg: this.colors.panel },
    };
  }

  static async create(brand: PdfBrand, header: PdfHeader, meta: PdfMeta, options: PdfOptions = {}): Promise<PdfDoc> {
    const pdf = await PDFDocument.create();
    pdf.setTitle(pdfSafe(meta.title));
    if (meta.subject) pdf.setSubject(pdfSafe(meta.subject));
    pdf.setAuthor(brand.legalName || brand.name);
    pdf.setCreator(brand.name);
    pdf.setProducer(brand.name);
    pdf.setLanguage('pt-MZ');
    const fonts = {
      regular: await pdf.embedFont(StandardFonts.Helvetica),
      bold: await pdf.embedFont(StandardFonts.HelveticaBold),
      mono: await pdf.embedFont(StandardFonts.Courier),
    };
    const doc = new PdfDoc(pdf, fonts, brand, header, options);
    doc.addPage();
    return doc;
  }

  // ── primitivas ──────────────────────────────────────────────────────────

  fit(value: string, font: PDFFont, size: number, maxWidth?: number): string {
    let out = pdfSafe(value);
    if (!maxWidth || font.widthOfTextAtSize(out, size) <= maxWidth) return out;
    while (out.length > 1 && font.widthOfTextAtSize(`${out}…`, size) > maxWidth) out = out.slice(0, -1);
    return `${out.trimEnd()}…`;
  }

  /** Desenha e devolve a largura usada. */
  text(value: string, x: number, y: number, o: TextOptions = {}, target: PDFPage = this.page): number {
    const size = o.size ?? 10;
    const font = o.font ?? this.fonts.regular;
    const out = this.fit(value, font, size, o.maxWidth);
    const width = font.widthOfTextAtSize(out, size);
    const left = o.align === 'right' ? x - width : o.align === 'center' ? x - width / 2 : x;
    target.drawText(out, { x: left, y, size, font, color: o.color ?? this.colors.ink });
    return width;
  }

  wrap(value: string, font: PDFFont, size: number, maxWidth: number): string[] {
    const lines: string[] = [];
    let current = '';
    for (const word of pdfSafe(value).split(' ')) {
      const next = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= maxWidth || !current) current = next;
      else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
    return lines;
  }

  box(x: number, y: number, width: number, height: number, o: { color?: RGB; border?: RGB; radius?: number } = {}) {
    const r = Math.min(o.radius ?? 0, height / 2, width / 2);
    if (!r) {
      this.page.drawRectangle({ x, y, width, height, color: o.color, borderColor: o.border, borderWidth: o.border ? 0.75 : 0 });
      return;
    }
    const w = width;
    const h = height;
    const path = `M ${r} 0 H ${w - r} Q ${w} 0 ${w} ${r} V ${h - r} Q ${w} ${h} ${w - r} ${h} H ${r} Q 0 ${h} 0 ${h - r} V ${r} Q 0 0 ${r} 0 Z`;
    this.page.drawSvgPath(path, { x, y: y + h, color: o.color, borderColor: o.border, borderWidth: o.border ? 0.75 : 0 });
  }

  hr(x: number, y: number, width: number, color = this.colors.rule, thickness = 0.75, target: PDFPage = this.page) {
    target.drawLine({ start: { x, y }, end: { x: x + width, y }, thickness, color });
  }

  // ── páginas ─────────────────────────────────────────────────────────────

  addPage() {
    this.page = this.pdf.addPage(PAGE);
    this.pages.push(this.page);
    this.y = this.pages.length === 1 ? this.drawFirstHeader() : this.drawRunningHeader();
  }

  /** Garante `height` pontos até ao rodapé; se não houver, página nova (true). */
  ensure(height: number): boolean {
    if (this.y - height < MARGIN + FOOTER_SPACE) {
      this.addPage();
      return true;
    }
    return false;
  }

  private drawFirstHeader(): number {
    const { accent, dark, white, onDarkMuted } = this.colors;
    const { bold, regular, mono } = this.fonts;
    const top = PAGE[1];
    const band = 112;
    this.page.drawRectangle({ x: 0, y: top - band, width: PAGE[0], height: band, color: dark });
    this.page.drawRectangle({ x: 0, y: top - band - 3, width: PAGE[0], height: 3, color: accent });
    this.text(this.brand.name.toUpperCase(), MARGIN, top - 50, { size: 24, font: bold, color: accent, maxWidth: 300 });
    this.text(this.header.kind, MARGIN, top - 70, { size: 10, font: bold, color: white, maxWidth: 300 });
    // A razão social só quando diz mais do que o nome da marca.
    const legalName =
      this.brand.legalName && this.brand.legalName.trim().toUpperCase() !== this.brand.name.trim().toUpperCase()
        ? this.brand.legalName
        : '';
    const legal = [legalName, this.brand.nuit ? `NUIT ${this.brand.nuit}` : ''].filter(Boolean).join('  ·  ');
    if (legal) this.text(legal, MARGIN, top - 88, { size: 8, color: onDarkMuted, maxWidth: 300 });

    const right = PAGE[0] - MARGIN;
    let lineY = top - 46;
    this.text(this.header.title, right, lineY, { size: 13, font: bold, color: white, align: 'right', maxWidth: 230 });
    lineY -= 16;
    for (const line of (this.header.lines ?? []).filter(Boolean) as string[]) {
      this.text(line, right, lineY, { size: 9, font: regular, color: onDarkMuted, align: 'right', maxWidth: 230 });
      lineY -= 14;
    }
    if (this.header.number) this.text(this.header.number, right, lineY - 1, { size: 9, font: mono, color: accent, align: 'right' });
    return top - band - 3 - 28;
  }

  private drawRunningHeader(): number {
    const top = PAGE[1] - MARGIN;
    this.text(this.brand.name.toUpperCase(), MARGIN, top, { size: 10, font: this.fonts.bold, color: this.colors.accentDeep });
    this.text(this.header.running, PAGE[0] - MARGIN, top, { size: 8, color: this.colors.muted, align: 'right', maxWidth: 360 });
    this.hr(MARGIN, top - 8, CONTENT, this.colors.accent, 1.5);
    return top - 30;
  }

  // ── blocos ──────────────────────────────────────────────────────────────

  /** Título de secção na posição actual; avança o cursor. */
  section(title: string, o: { x?: number; width?: number; aside?: string } = {}) {
    const x = o.x ?? MARGIN;
    const width = o.width ?? CONTENT;
    this.text(title.toUpperCase(), x, this.y, { size: 8.5, font: this.fonts.bold, color: this.colors.accentDeep, maxWidth: o.aside ? width - 140 : width });
    if (o.aside) this.text(o.aside, x + width, this.y, { size: 8, color: this.colors.muted, align: 'right', maxWidth: 200 });
    this.hr(x, this.y - 7, width);
    this.y -= 24;
  }

  /** Linha de rótulo + valor em colunas (período, pessoas). */
  infoRow(items: Array<[string, string]>, widths?: number[]) {
    const share = CONTENT / items.length;
    let x = MARGIN;
    items.forEach(([label, value], index) => {
      const width = widths?.[index] ?? share;
      this.text(label.toUpperCase(), x, this.y, { size: 7, font: this.fonts.bold, color: this.colors.faint, maxWidth: width - 10 });
      this.text(value, x, this.y - 14, { size: 10, font: this.fonts.bold, maxWidth: width - 10 });
      x += width;
    });
    this.y -= 36;
  }

  /** A faixa do veredicto: CAIXA CERTO / FALTA / SOBRA. */
  verdict(tone: Tone, title: string, detail: string, amount: string) {
    const h = 34;
    this.box(MARGIN, this.y - h, CONTENT, h, { color: tone.bg, radius: 6 });
    this.page.drawRectangle({ x: MARGIN, y: this.y - h, width: 4, height: h, color: tone.fg });
    const titleWidth = this.text(title, MARGIN + 16, this.y - 21, { size: 11, font: this.fonts.bold, color: tone.fg });
    const amountWidth = this.fonts.bold.widthOfTextAtSize(pdfSafe(amount), 12);
    this.text(detail, MARGIN + 28 + titleWidth, this.y - 21, { size: 9, maxWidth: CONTENT - titleWidth - amountWidth - 60 });
    this.text(amount, MARGIN + CONTENT - 14, this.y - 21.5, { size: 12, font: this.fonts.bold, color: tone.fg, align: 'right' });
    this.y -= 50;
  }

  /**
   * Cartões de números grandes; o primeiro leva a cor da marca (`accent` escolhe
   * outro, `null` nenhum). Com `perRow` partem-se em filas.
   */
  cards(items: Array<[string, string, string?]>, o: { perRow?: number; accent?: number | null } = {}) {
    const perRow = Math.max(1, o.perRow ?? items.length);
    const accentIndex = o.accent === undefined ? 0 : o.accent;
    const gap = 10;
    for (let start = 0; start < items.length; start += perRow) {
      const row = items.slice(start, start + perRow);
      const width = (CONTENT - gap * (perRow - 1)) / perRow;
      // A nota do cartão quebra em duas linhas em vez de ser cortada; a fila cresce.
      const hints = row.map(([, , hint]) => (hint ? this.wrap(hint, this.fonts.regular, 7.5, width - 20).slice(0, 2) : []));
      const h = hints.some((lines) => lines.length > 1) ? 70 : 62;
      this.ensure(h + 20);
      row.forEach(([label, value], offset) => {
        const index = start + offset;
        const x = MARGIN + offset * (width + gap);
        this.box(x, this.y - h, width, h, { color: this.colors.panel, radius: 6 });
        this.page.drawRectangle({ x, y: this.y - h + 10, width: 3, height: h - 20, color: index === accentIndex ? this.colors.accent : this.colors.rule });
        this.text(label.toUpperCase(), x + 14, this.y - 18, { size: 7, font: this.fonts.bold, color: this.colors.muted, maxWidth: width - 20 });
        this.text(value, x + 14, this.y - 38, { size: perRow > 4 ? 13 : 15, font: this.fonts.bold, maxWidth: width - 20 });
        hints[offset]!.forEach((line, lineIndex) =>
          this.text(line, x + 14, this.y - 52 - lineIndex * 9, { size: 7.5, color: this.colors.faint, maxWidth: width - 20 }),
        );
      });
      this.y -= h + (start + perRow < items.length ? 10 : 22);
    }
  }

  /** Quebra de linha com partes a negrito (os destaques). */
  private richWrap(parts: Array<{ text: string; bold?: boolean }>, size: number, maxWidth: number) {
    type Piece = { text: string; bold: boolean };
    const lines: Piece[][] = [];
    let line: Piece[] = [];
    let width = 0;
    const space = this.fonts.regular.widthOfTextAtSize(' ', size);
    for (const part of parts) {
      const font = part.bold ? this.fonts.bold : this.fonts.regular;
      for (const word of pdfSafe(part.text).split(' ').filter(Boolean)) {
        const w = font.widthOfTextAtSize(word, size);
        if (line.length && width + space + w > maxWidth) {
          lines.push(line);
          line = [];
          width = 0;
        }
        width += (line.length ? space : 0) + w;
        line.push({ text: word, bold: Boolean(part.bold) });
      }
    }
    if (line.length) lines.push(line);
    return lines;
  }

  /** Lista de destaques numa caixa, com o início de cada um a negrito. */
  bullets(title: string, items: Bullet[]) {
    const size = 9.5;
    const lead = 13;
    const inner = CONTENT - 46;
    const wrapped = items.map((item) => {
      const value = typeof item === 'string' ? { text: item } : item;
      return this.richWrap([...(value.lead ? [{ text: value.lead, bold: true }] : []), { text: value.text }], size, inner);
    });
    const height = 30 + wrapped.reduce((sum, lines) => sum + lines.length * lead + 4, 0);
    this.ensure(height + 10);
    this.box(MARGIN, this.y - height, CONTENT, height, { color: this.colors.panel, radius: 6 });
    this.text(title.toUpperCase(), MARGIN + 16, this.y - 17, { size: 7.5, font: this.fonts.bold, color: this.colors.accentDeep });
    let y = this.y - 33;
    const space = this.fonts.regular.widthOfTextAtSize(' ', size);
    for (const lines of wrapped) {
      this.box(MARGIN + 17, y + 2.5, 4, 4, { color: this.colors.accent, radius: 2 });
      for (const line of lines) {
        let x = MARGIN + 30;
        for (const piece of line) {
          const font = piece.bold ? this.fonts.bold : this.fonts.regular;
          this.page.drawText(piece.text, { x, y, size, font, color: this.colors.ink });
          x += font.widthOfTextAtSize(piece.text, size) + space;
        }
        y -= lead;
      }
      y -= 4;
    }
    this.y -= height + 20;
  }

  /** Uma nota curta e clara por baixo de uma tabela. */
  caption(value: string, o: { x?: number; width?: number } = {}) {
    const x = o.x ?? MARGIN;
    const width = o.width ?? CONTENT;
    const lines = this.wrap(value, this.fonts.regular, 8, width);
    this.y += 6;
    lines.forEach((line) => {
      this.text(line, x, this.y, { size: 8, color: this.colors.muted });
      this.y -= 11;
    });
    this.y -= 12;
  }

  /**
   * Dois blocos lado a lado. Cada um recebe a sua coluna (x, largura) e desenha
   * a partir do mesmo y; no fim, o cursor fica por baixo do mais comprido.
   * `height` é a estimativa para não partir os dois a meio de uma página.
   */
  side(height: number, left: (x: number, width: number) => void, right: (x: number, width: number) => void, gap = 24) {
    this.ensure(height);
    const width = (CONTENT - gap) / 2;
    const top = this.y;
    left(MARGIN, width);
    const leftEnd = this.y;
    this.y = top;
    right(MARGIN + width + gap, width);
    this.y = Math.min(leftEnd, this.y);
  }

  /** O espaço que cabe até ao rodapé, a partir do cursor. */
  get room(): number {
    return this.y - MARGIN - FOOTER_SPACE;
  }

  /** A altura que uma tabela vai ocupar (para `side` e para não a partir). */
  static tableHeight(rows: Row[], dense = false): number {
    const [rowH, noteH] = dense ? [15, 10] : [18, 12];
    const body = rows.reduce<number>((sum, row) => sum + (!Array.isArray(row) && 'note' in row ? noteH : rowH), 0);
    return 24 + 22 + Math.max(body, rowH) + 14;
  }

  /**
   * Linhas de conta com sinal à esquerda (`+`, `-`, `=`), numa coluna.
   * Devolve o y onde acabou — para pôr duas colunas lado a lado.
   */
  ledger(
    x: number,
    width: number,
    startY: number,
    rows: Array<{ sign?: string; label: string; value: string; strong?: boolean; dim?: boolean; tone?: Tone; ruleBefore?: boolean }>,
  ): number {
    let y = startY;
    for (const row of rows) {
      if (row.ruleBefore) {
        this.hr(x, y + 9, width);
        y -= 6;
      }
      if (row.tone) {
        this.box(x, y - 7, width, 22, { color: row.tone.bg, radius: 4 });
        this.text(row.label, x + 14, y, { size: 10, font: this.fonts.bold, color: row.tone.fg });
        this.text(row.value, x + width - 8, y, { size: 10, font: this.fonts.bold, color: row.tone.fg, align: 'right' });
        y -= 26;
        continue;
      }
      const color = row.dim ? this.colors.faint : this.colors.ink;
      const font = row.strong ? this.fonts.bold : this.fonts.regular;
      if (row.sign) this.text(row.sign, x + 2, y, { size: 10, font: this.fonts.bold, color: this.colors.muted });
      this.text(row.label, x + 14, y, { size: 9.5, font, color, maxWidth: width - 110 });
      this.text(row.value, x + width, y, { size: 9.5, font, color, align: 'right' });
      y -= 18;
    }
    return y;
  }

  /** Barras de repartição (meios de pagamento, canais). Devolve o y final. */
  bars(x: number, width: number, startY: number, items: Array<[string, number]>, format: (value: number) => string = pdfMT): number {
    const total = items.reduce((sum, [, value]) => sum + value, 0);
    let y = startY;
    for (const [label, value] of items) {
      const nameWidth = this.text(label, x, y, { size: 9.5, font: this.fonts.bold, color: value ? this.colors.ink : this.colors.faint, maxWidth: width - 120 });
      this.text(percent(value, total), x + nameWidth + 6, y, { size: 8, color: this.colors.faint });
      this.text(format(value), x + width, y, { size: 9.5, color: value ? this.colors.ink : this.colors.faint, align: 'right' });
      this.box(x, y - 10, width, 4, { color: this.colors.rule, radius: 2 });
      if (value > 0 && total > 0) this.box(x, y - 10, Math.max(4, (width * value) / total), 4, { color: this.colors.accent, radius: 2 });
      y -= 26;
    }
    return y;
  }

  /** Caixa de nota (motivo, observação), na cor do tom. */
  note(tone: Tone, title: string, body: string | string[]) {
    const lines = (Array.isArray(body) ? body : [body]).flatMap((part) => this.wrap(part, this.fonts.regular, 9.5, CONTENT - 32)).slice(0, 14);
    const height = 30 + lines.length * 13;
    this.ensure(height + 10);
    this.box(MARGIN, this.y - height, CONTENT, height, { color: tone.bg, radius: 6 });
    this.text(title.toUpperCase(), MARGIN + 16, this.y - 17, { size: 7.5, font: this.fonts.bold, color: tone.fg });
    lines.forEach((line, index) => this.text(line, MARGIN + 16, this.y - 32 - index * 13, { size: 9.5 }));
    this.y -= height + 20;
  }

  /**
   * Tabela com cabeçalho escuro, zebra e cabeçalho repetido quando muda de página.
   * As larguras somam até `CONTENT`; a coluna sem largura fica com o resto.
   */
  table(o: {
    title: string;
    aside?: string;
    columns: Column[];
    rows: Row[];
    empty?: string;
    minRows?: number;
    /** Coluna própria (para `side`); por omissão a largura toda. */
    x?: number;
    width?: number;
    /** Quem chama já garantiu o espaço (tabelas lado a lado não partem). */
    noBreak?: boolean;
    /** Não partir: se não couber aqui e couber numa página, começa na seguinte. */
    keep?: boolean;
    /** Linhas mais baixas e letra mais pequena (listas longas, colunas estreitas). */
    dense?: boolean;
  }) {
    const rowH = o.dense ? 15 : 18;
    const noteH = o.dense ? 10 : 12;
    const fontSize = o.dense ? 8.5 : 9.5;
    const mutedSize = o.dense ? 8 : 8.5;
    const pad = o.dense ? 4 : 5;
    const left = o.x ?? MARGIN;
    const width = o.width ?? CONTENT;
    const whole = PdfDoc.tableHeight(o.rows, o.dense);
    if (!o.noBreak) {
      const keep = o.keep && whole <= PAGE[1] - 2 * MARGIN - 30 - FOOTER_SPACE;
      this.ensure(keep ? whole : 24 + 22 + rowH * Math.min(Math.max(o.rows.length, 1), o.minRows ?? 3));
    }
    this.section(o.title, { aside: o.aside, x: left, width });
    if (o.rows.length === 0) {
      this.text(o.empty ?? 'Sem registos.', left, this.y, { size: 9.5, color: this.colors.muted, maxWidth: width });
      this.y -= 22;
      return;
    }
    // A coluna com largura 0 fica com o resto; o texto à direita usa a borda direita menos 8.
    const fixed = o.columns.reduce((sum, column) => sum + column.width, 0);
    const widths = o.columns.map((column) => column.width || Math.max(0, width - fixed));
    const lefts: number[] = [];
    let cursor = left;
    for (const w of widths) {
      lefts.push(cursor);
      cursor += w;
    }
    const drawHead = () => {
      this.box(left, this.y - 6, width, 20, { color: this.colors.dark, radius: 3 });
      o.columns.forEach((column, index) => {
        const x = column.align === 'right' ? lefts[index]! + widths[index]! - 8 : lefts[index]! + 8;
        this.text(column.label.toUpperCase(), x, this.y, { size: 7.5, font: this.fonts.bold, color: this.colors.white, align: column.align ?? 'left', maxWidth: widths[index]! - 10 });
      });
      this.y -= 22;
    };
    drawHead();
    let stripe = false;
    let dataRows = 0;
    for (const row of o.rows) {
      if (!Array.isArray(row) && 'note' in row) {
        if (!o.noBreak && this.ensure(noteH)) {
          this.section(`${o.title} (cont.)`, { aside: o.aside, x: left, width });
          drawHead();
        }
        // A sub-linha herda o fundo da linha de cima.
        if (stripe) this.page.drawRectangle({ x: left, y: this.y + rowH - pad - noteH, width, height: noteH, color: this.colors.panel });
        this.text(row.note, left + 16, this.y + rowH - pad - noteH + 3, { size: o.dense ? 7 : 7.5, color: this.colors.accentDeep, maxWidth: width - 24 });
        this.y -= noteH;
        continue;
      }
      if (!o.noBreak && this.ensure(rowH)) {
        this.section(`${o.title} (cont.)`, { aside: o.aside, x: left, width });
        drawHead();
      }
      const kind = Array.isArray(row) ? undefined : row.kind;
      const cells = Array.isArray(row) ? row : row.cells;
      if (kind === 'group') {
        stripe = false;
        dataRows = 0;
        this.page.drawRectangle({ x: left, y: this.y - pad, width, height: rowH, color: this.colors.panel });
        this.page.drawRectangle({ x: left, y: this.y - pad, width: 2.5, height: rowH, color: this.colors.accent });
      } else if (kind === 'total') {
        stripe = false;
        this.hr(left, this.y + rowH - pad, width, this.colors.muted);
      } else {
        stripe = dataRows % 2 === 1;
        dataRows += 1;
        if (stripe) this.page.drawRectangle({ x: left, y: this.y - pad, width, height: rowH, color: this.colors.panel });
      }
      cells.forEach((cell, index) => {
        const column = o.columns[index];
        if (!column) return;
        const value = typeof cell === 'string' ? { text: cell } : cell;
        const columnWidth = widths[index]!;
        if (typeof value.bar === 'number') {
          const barWidth = (columnWidth - 16) * Math.min(1, Math.max(0, value.bar));
          if (barWidth > 0) this.box(lefts[index]! + 8, this.y - 1, Math.max(3, barWidth), o.dense ? 6 : 7, { color: this.colors.accent, radius: 2 });
          return;
        }
        const font = value.bold || column.bold || kind ? this.fonts.bold : this.fonts.regular;
        const color = value.color ?? (column.muted ? this.colors.muted : this.colors.ink);
        const size = column.muted ? mutedSize : fontSize;
        const inner = columnWidth - 16;
        if (column.align === 'right') {
          this.text(value.text, lefts[index]! + columnWidth - 8, this.y, { size, font, color, align: 'right', maxWidth: inner });
          return;
        }
        const x = lefts[index]! + 8;
        const used = this.text(value.text, x, this.y, { size, font, color, maxWidth: inner });
        if (value.sub && used < inner - 20) {
          this.text(value.sub, x + used + 6, this.y, { size: 8.5, color: this.colors.muted, maxWidth: inner - used - 6 });
        }
      });
      this.y -= rowH;
    }
    this.y -= 14;
  }

  /** Resumo encostado à direita (a conta que fecha uma tabela). `withSignatures` mantém as assinaturas juntas. */
  summary(rows: Array<{ sign?: string; label: string; value: string; strong?: boolean }>, o: { withSignatures?: boolean } = {}) {
    this.ensure(12 + rows.length * 17 + 36 + (o.withSignatures ? SIGNATURES_HEIGHT : 0));
    const width = 250;
    const x = MARGIN + CONTENT - width;
    this.y -= 6;
    for (const row of rows) {
      if (row.strong) {
        this.hr(x, this.y + 9, width);
        this.y -= 6;
      }
      const size = row.strong ? 10.5 : 9.5;
      const font = row.strong ? this.fonts.bold : this.fonts.regular;
      if (row.sign) this.text(row.sign, x, this.y, { size: 10, font: this.fonts.bold, color: this.colors.muted });
      this.text(row.label, x + 14, this.y, { size, font, maxWidth: width - 120 });
      this.text(row.value, MARGIN + CONTENT - 8, this.y, { size, font, align: 'right' });
      this.y -= 17;
    }
    this.y -= 13;
  }

  /** Linhas de assinatura, lado a lado. */
  signatures(items: Array<[string, string?]>) {
    this.ensure(SIGNATURES_HEIGHT);
    this.y -= 26;
    const gap = 40;
    const width = (CONTENT - gap * (items.length - 1)) / items.length;
    items.forEach(([label, name], index) => {
      const x = MARGIN + index * (width + gap);
      this.hr(x, this.y, width, this.colors.muted);
      this.text(label.toUpperCase(), x, this.y - 13, { size: 7, font: this.fonts.bold, color: this.colors.muted, maxWidth: width });
      if (name) this.text(name, x, this.y - 26, { size: 9.5, font: this.fonts.bold, maxWidth: width });
    });
    this.y -= 36;
  }

  /** Rodapé em todas as páginas e os bytes. */
  async save(): Promise<Uint8Array> {
    const generated = pdfDateTime(this.options.generatedAt ?? new Date());
    const legal = [this.brand.legalName || this.brand.name, this.brand.nuit ? `NUIT ${this.brand.nuit}` : ''].filter(Boolean).join('  ·  ');
    this.pages.forEach((target, index) => {
      this.hr(MARGIN, MARGIN + 18, CONTENT, this.colors.rule, 0.75, target);
      this.text(`${legal}  ·  ${this.header.footerNote}`, MARGIN, MARGIN + 4, { size: 7, color: this.colors.faint, maxWidth: CONTENT - 170 }, target);
      this.text(`Gerado em ${generated}  ·  Página ${index + 1} de ${this.pages.length}`, MARGIN + CONTENT, MARGIN + 4, {
        size: 7,
        color: this.colors.faint,
        align: 'right',
      }, target);
    });
    return this.pdf.save();
  }
}

/** O número curto de um documento a partir do seu uuid: `D52C4C7C`. */
export const shortDocId = (id: string) => id.replace(/-/g, '').slice(0, 8).toUpperCase();

/** O veredicto de uma diferença de gaveta. */
export function drawerVerdict(doc: PdfDoc, differenceCents: number) {
  return differenceCents === 0 ? doc.tones.ok : differenceCents < 0 ? doc.tones.short : doc.tones.over;
}
