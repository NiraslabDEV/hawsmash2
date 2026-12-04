/**
 * O Estoque no POS (1149): o que o site esconde por falta de estoque, dito à
 * equipa da loja e ao dono. Só regras, sem ecrã.
 *
 * Lê o cardápio do balcão (`get_menu` com `p_include_unavailable`): o produto
 * que o site não mostra vem com `ingredient_short` (os itens que faltam); se só
 * uma variante cai, é a variante que o traz. É a mesma regra do site — não se
 * repete aqui, lê-se o que o servidor decidiu.
 */

type MenuLike = {
  items: Array<{
    name: string;
    ingredient_short?: string[] | null;
    variants?: Array<{ name: string; ingredient_short?: string[] | null }> | null;
  }>;
};

export type ProdutoForaDoSite = {
  /** "Classic Smash" ou, quando só uma variante cai, "Classic Smash · HAW". */
  nome: string;
  /** Os itens de estoque que faltam para o fazer. */
  falta: string[];
};

export type FaltaNoSite = {
  /** O item de estoque em falta ("Pão de Brioche"). */
  item: string;
  /** O que o site deixou de mostrar por causa dele. */
  produtos: string[];
};

const nomes = (lista: string[] | null | undefined): string[] =>
  Array.isArray(lista) ? lista.filter((nome) => typeof nome === 'string' && nome.trim() !== '') : [];

/** Cada produto (ou variante) que o site esconde agora, com o que lhe falta. */
export function produtosForaDoSite(categorias: MenuLike[]): ProdutoForaDoSite[] {
  const fora: ProdutoForaDoSite[] = [];
  for (const categoria of categorias) {
    for (const item of categoria.items) {
      const doItem = nomes(item.ingredient_short);
      if (doItem.length > 0) {
        fora.push({ nome: item.name, falta: doItem });
        continue;
      }
      for (const variante of item.variants ?? []) {
        const daVariante = nomes(variante.ingredient_short);
        if (daVariante.length > 0) fora.push({ nome: `${item.name} · ${variante.name}`, falta: daVariante });
      }
    }
  }
  return fora;
}

/**
 * Por item em falta, o que ele tira do site — o que mais tira primeiro. É o
 * que a equipa precisa de ver: "falta Pão de Brioche → 7 burgers fora".
 */
export function faltasNoSite(categorias: MenuLike[]): FaltaNoSite[] {
  const porItem = new Map<string, string[]>();
  for (const produto of produtosForaDoSite(categorias)) {
    for (const item of produto.falta) {
      const lista = porItem.get(item) ?? [];
      if (!lista.includes(produto.nome)) lista.push(produto.nome);
      porItem.set(item, lista);
    }
  }
  return [...porItem.entries()]
    .map(([item, produtos]) => ({ item, produtos }))
    .sort((a, b) => b.produtos.length - a.produtos.length || a.item.localeCompare(b.item, 'pt'));
}

/** Os nomes dos itens em falta, para os cartões da Entrada virem primeiro. */
export function itensEmFalta(categorias: MenuLike[]): string[] {
  return faltasNoSite(categorias).map((falta) => falta.item);
}

/** "Classic Smash, Double Smash e mais 5" — cabe numa linha do POS. */
export function listaCurta(produtos: string[], max = 3): string {
  if (produtos.length <= max) {
    return produtos.length <= 1 ? (produtos[0] ?? '') : `${produtos.slice(0, -1).join(', ')} e ${produtos.at(-1)}`;
  }
  return `${produtos.slice(0, max).join(', ')} e mais ${produtos.length - max}`;
}

export function entradaErrorMessage(message: string): string {
  if (message.includes('stock_count_denied') || message.includes('stock_access_denied')) {
    return 'Este perfil não dá entrada de mercadoria.';
  }
  if (message.includes('store_access_denied')) return 'Não tens acesso a esta loja.';
  if (message.includes('ingredient_not_tracked') || message.includes('store_ingredient_not_found')) {
    return 'Um dos itens deixou de ser contado. Fecha e abre a entrada outra vez.';
  }
  if (message.includes('invalid_entries')) return 'Há um número inválido: só números inteiros maiores que zero.';
  if (message.includes('invalid_note')) return 'A nota é longa demais (máximo 200 letras).';
  if (message.includes('Failed to fetch') || message.includes('NetworkError')) {
    return 'Sem ligação. A entrada fica por guardar — tenta outra vez.';
  }
  return `Não foi possível guardar a entrada: ${message}`;
}

/** O que a rota do e-mail de estoque precisa: a contagem ou a entrada que se guardou. */
export type ReferenciaDeEstoque = { countId: string } | { receiptId: string };

/**
 * Lê a resposta de qualquer RPC que guarda estoque — `record_shift_count`,
 * `count_store_ingredients` (`count_id`) ou `receive_store_ingredients`
 * (`receipt_id`). Sem referência, não há e-mail.
 */
export function referenciaDoEstoque(data: unknown): ReferenciaDeEstoque | null {
  if (!data || typeof data !== 'object') return null;
  const raw = data as Record<string, unknown>;
  if (typeof raw.count_id === 'string' && raw.count_id) return { countId: raw.count_id };
  if (typeof raw.receipt_id === 'string' && raw.receipt_id) return { receiptId: raw.receipt_id };
  return null;
}
