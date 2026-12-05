'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

import {
  avisosDoEstoque,
  avisosPorMostrar,
  gravarVistos,
  juntarFaltasDoSite,
  lerVistos,
  marcarVistos,
  tomDosAvisos,
  vistosQueValem,
  type AvisoDeEstoque,
} from './avisos';
import type { StockItem } from './model';

/** Quem guarda estoque noutro ecrã avisa por aqui: o separador e o aviso actualizam logo. */
export const ESTOQUE_MUDOU = 'hs:estoque-mudou';

export function avisarQueEstoqueMudou() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(ESTOQUE_MUDOU));
}

export type LojaDoEstoque = { storeId: string; nome?: string | null };

/**
 * O estoque das lojas, os avisos (a acabar / acabou) e o que ainda não saltou
 * neste aparelho. Lê `list_store_ingredients` — a BD decide quem pode — a cada
 * minuto com o ecrã à vista, e logo que alguém guarda estoque.
 *
 * Best-effort: falhar a leitura deixa o último estado conhecido e não diz nada
 * a quem está a vender (regra 1).
 */
export function useEstoque({
  supabase,
  lojas,
  ambito,
  faltas,
  enabled = true,
  intervaloMs = 60_000,
}: {
  supabase: SupabaseClient;
  lojas: LojaDoEstoque[];
  /** Onde se guardam os vistos: "pos:maputo", "painel:<user>". */
  ambito: string;
  /** O que o cardápio diz que o site esconde (POS, uma loja). */
  faltas?: { loja: LojaDoEstoque; nomes: string[] };
  enabled?: boolean;
  intervaloMs?: number;
}) {
  const [itens, setItens] = useState<Record<string, StockItem[]>>({});
  const [vistos, setVistos] = useState<string[]>([]);
  const [lido, setLido] = useState(false);
  const lojasRef = useRef(lojas);
  lojasRef.current = lojas;
  const chaveDasLojas = lojas.map((loja) => `${loja.storeId}:${loja.nome ?? ''}`).join('|');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    setVistos(lerVistos(window.localStorage, ambito));
  }, [ambito]);

  const recarregar = useCallback(async () => {
    const lidas = await Promise.all(
      lojasRef.current.map(async (loja) => {
        try {
          const { data, error } = await supabase.rpc('list_store_ingredients', { p_store_id: loja.storeId });
          if (error || !Array.isArray(data)) return null;
          return [loja.storeId, data as StockItem[]] as const;
        } catch {
          return null;
        }
      }),
    );
    const boas = lidas.filter((lida): lida is readonly [string, StockItem[]] => lida !== null);
    if (boas.length === 0) return;
    setItens((antes) => {
      const depois = { ...antes };
      for (const [storeId, lista] of boas) depois[storeId] = lista;
      return depois;
    });
    setLido(true);
    // chaveDasLojas: as lojas mudaram → lê outra vez.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, chaveDasLojas]);

  useEffect(() => {
    if (!enabled || lojas.length === 0) return;
    void recarregar();
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') void recarregar();
    }, intervaloMs);
    const visivel = () => {
      if (document.visibilityState === 'visible') void recarregar();
    };
    const mudou = () => void recarregar();
    document.addEventListener('visibilitychange', visivel);
    window.addEventListener(ESTOQUE_MUDOU, mudou);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', visivel);
      window.removeEventListener(ESTOQUE_MUDOU, mudou);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, recarregar, intervaloMs, lojas.length]);

  const avisos = useMemo<AvisoDeEstoque[]>(() => {
    const varias = lojas.length > 1;
    let todos = lojas.flatMap((loja) =>
      avisosDoEstoque(itens[loja.storeId] ?? [], { storeId: loja.storeId, nome: varias ? loja.nome : null }),
    );
    if (faltas && faltas.nomes.length > 0) {
      todos = juntarFaltasDoSite(todos, faltas.nomes, {
        storeId: faltas.loja.storeId,
        nome: varias ? faltas.loja.nome : null,
      });
    }
    return todos;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itens, chaveDasLojas, faltas?.loja.storeId, faltas?.nomes.join('|')]);

  // O item que voltou a ter estoque esquece o aviso — só depois de uma leitura boa.
  useEffect(() => {
    if (!lido) return;
    setVistos((antes) => {
      const depois = vistosQueValem(avisos, antes);
      if (depois.length === antes.length) return antes;
      gravarVistos(window.localStorage, ambito, depois);
      return depois;
    });
  }, [avisos, lido, ambito]);

  const porMostrar = useMemo(() => (lido ? avisosPorMostrar(avisos, vistos) : []), [avisos, vistos, lido]);

  const dispensar = useCallback(() => {
    setVistos((antes) => {
      const depois = marcarVistos(antes, porMostrar);
      gravarVistos(window.localStorage, ambito, depois);
      return depois;
    });
  }, [porMostrar, ambito]);

  return { itens, avisos, porMostrar, dispensar, recarregar, tom: tomDosAvisos(avisos), lido };
}
