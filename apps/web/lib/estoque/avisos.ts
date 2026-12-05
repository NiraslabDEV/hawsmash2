/**
 * Avisos de estoque — pedido da loja (5 Dez): quando um item está a acabar ou
 * acabou, a loja tem de dar por isso sem ir procurar. O separador Estoque do
 * POS e o Estoque do painel acendem (amarelo = a acabar, vermelho = acabou) e
 * salta um aviso por cima do ecrã — uma vez por item e por estado, em cada
 * aparelho. Só regras, sem ecrã.
 *
 * "A acabar" é o nível que o dono põe em cada item ("Avisar quando ficar com",
 * `store_ingredients.low_qty`). Sem nível, o item só avisa quando acaba.
 *
 * O aviso nunca pára a venda (regra 1): não é um diálogo modal, e falhar a
 * leitura do estoque só deixa o último estado conhecido.
 */

import { normalize, stockState } from './model';

export type NivelDoAviso = 'acabou' | 'a_acabar';

export type AvisoDeEstoque = {
  /** A loja do item: um dono vê as duas lojas no painel. */
  storeId: string;
  /** "Maputo" — só se mostra quando há mais de uma loja. */
  loja: string | null;
  nome: string;
  nivel: NivelDoAviso;
};

export type TomDosAvisos = 'acabou' | 'a_acabar' | null;

type ItemDeEstoque = {
  name: string;
  active?: boolean;
  track: boolean;
  qty: number;
  low_qty: number;
};

/** O que pede atenção numa loja: primeiro o que acabou, depois o que está a acabar. */
export function avisosDoEstoque(
  items: readonly ItemDeEstoque[],
  loja: { storeId: string; nome?: string | null },
): AvisoDeEstoque[] {
  const avisos: AvisoDeEstoque[] = [];
  for (const item of items) {
    if (item.active === false) continue;
    const { state } = stockState(item);
    const nivel: NivelDoAviso | null =
      state === 'esgotado' || state === 'negativo' ? 'acabou' : state === 'baixo' ? 'a_acabar' : null;
    if (nivel) avisos.push({ storeId: loja.storeId, loja: loja.nome ?? null, nome: item.name, nivel });
  }
  return ordenarAvisos(avisos);
}

/**
 * Junta o que o site esconde (o cardápio diz que item falta) ao que a contagem
 * diz que acabou. O site pode esconder um burger com 50 g de carne em casa —
 * para quem está na loja, acabou na mesma.
 */
export function juntarFaltasDoSite(
  avisos: readonly AvisoDeEstoque[],
  faltas: readonly string[],
  loja: { storeId: string; nome?: string | null },
): AvisoDeEstoque[] {
  const porNome = new Map(avisos.map((aviso) => [`${aviso.storeId}:${normalize(aviso.nome)}`, aviso]));
  for (const nome of faltas) {
    const chave = `${loja.storeId}:${normalize(nome)}`;
    const existente = porNome.get(chave);
    if (existente?.nivel === 'acabou') continue;
    porNome.set(chave, { storeId: loja.storeId, loja: loja.nome ?? null, nome, nivel: 'acabou' });
  }
  return ordenarAvisos([...porNome.values()]);
}

function ordenarAvisos(avisos: AvisoDeEstoque[]): AvisoDeEstoque[] {
  return avisos.sort(
    (a, b) =>
      (a.nivel === b.nivel ? 0 : a.nivel === 'acabou' ? -1 : 1) ||
      (a.loja ?? '').localeCompare(b.loja ?? '', 'pt') ||
      a.nome.localeCompare(b.nome, 'pt'),
  );
}

/** A cor do separador: o pior estado manda. */
export function tomDosAvisos(avisos: readonly Pick<AvisoDeEstoque, 'nivel'>[]): TomDosAvisos {
  if (avisos.some((aviso) => aviso.nivel === 'acabou')) return 'acabou';
  return avisos.length > 0 ? 'a_acabar' : null;
}

export function contarAvisos(avisos: readonly Pick<AvisoDeEstoque, 'nivel'>[]) {
  const acabou = avisos.filter((aviso) => aviso.nivel === 'acabou').length;
  return { acabou, aAcabar: avisos.length - acabou };
}

/** "2 acabaram · 1 a acabar" — o título do separador e a etiqueta do "Mais". */
export function resumoDosAvisos(avisos: readonly Pick<AvisoDeEstoque, 'nivel'>[]): string {
  const { acabou, aAcabar } = contarAvisos(avisos);
  const partes: string[] = [];
  if (acabou > 0) partes.push(acabou === 1 ? '1 acabou' : `${acabou} acabaram`);
  if (aAcabar > 0) partes.push(`${aAcabar} a acabar`);
  return partes.join(' · ');
}

// ─── O aviso que salta ────────────────────────────────────────────────────────

/** Por nome: o cardápio só conhece o nome do item que falta. */
export function chaveDoAviso(aviso: Pick<AvisoDeEstoque, 'storeId' | 'nome' | 'nivel'>): string {
  return `${aviso.storeId}:${normalize(aviso.nome)}:${aviso.nivel}`;
}

/** O que ainda não saltou neste aparelho. */
export function avisosPorMostrar(avisos: readonly AvisoDeEstoque[], vistos: readonly string[]): AvisoDeEstoque[] {
  const jaVistos = new Set(vistos);
  return avisos.filter((aviso) => !jaVistos.has(chaveDoAviso(aviso)));
}

/**
 * Os vistos que ainda valem. O item que voltou a ter estoque sai da lista,
 * para avisar outra vez da próxima vez que acabar. Chamar só com uma leitura
 * que correu bem — uma falha de rede não é "voltou tudo ao normal".
 */
export function vistosQueValem(avisos: readonly AvisoDeEstoque[], vistos: readonly string[]): string[] {
  const actuais = new Set(avisos.map(chaveDoAviso));
  return vistos.filter((chave) => actuais.has(chave));
}

export function marcarVistos(vistos: readonly string[], avisos: readonly AvisoDeEstoque[]): string[] {
  return [...new Set([...vistos, ...avisos.map(chaveDoAviso)])].slice(-MAX_VISTOS);
}

const MAX_VISTOS = 300;
const PREFIXO = 'hs_estoque_avisos_vistos:';

type Armazem = Pick<Storage, 'getItem' | 'setItem'>;

export function lerVistos(storage: Armazem, ambito: string): string[] {
  try {
    const raw = JSON.parse(storage.getItem(PREFIXO + ambito) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw.filter((chave): chave is string => typeof chave === 'string') : [];
  } catch {
    return [];
  }
}

export function gravarVistos(storage: Armazem, ambito: string, vistos: readonly string[]): void {
  try {
    storage.setItem(PREFIXO + ambito, JSON.stringify(vistos.slice(-MAX_VISTOS)));
  } catch {
    // Quota cheia ou modo privado: o aviso volta a saltar, mais nada.
  }
}

/** O título do aviso que salta: diz o mais grave primeiro. */
export function tituloDoAviso(avisos: readonly Pick<AvisoDeEstoque, 'nome' | 'nivel'>[]): string {
  const { acabou, aAcabar } = contarAvisos(avisos);
  if (avisos.length === 1) {
    const [aviso] = avisos;
    return aviso.nivel === 'acabou' ? `Acabou: ${aviso.nome}` : `Está a acabar: ${aviso.nome}`;
  }
  if (aAcabar === 0) return `Acabaram ${acabou} itens`;
  if (acabou === 0) return `${aAcabar} itens a acabar`;
  return `Estoque: ${resumoDosAvisos(avisos)}`;
}
