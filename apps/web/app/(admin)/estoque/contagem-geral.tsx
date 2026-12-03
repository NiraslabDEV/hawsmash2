'use client';

/**
 * Estoque → Contagem geral.
 *
 * A loja inteira de uma vez: na abertura, no fim do mês, depois de uma
 * entrega grande. Escreve-se o que há; o que fica em branco não mexe. Um item
 * que ainda não era contado passa a ser — é a contagem que liga o controlo.
 * Grava tudo numa chamada só (`count_store_ingredients`): ou entra tudo, ou
 * nada.
 */

import { useMemo, useState } from 'react';

import {
  countEntries,
  filterItems,
  formatQty,
  groupNames,
  groupOf,
  parseQtyInput,
  stockErrorMessage,
  unitLabel,
  type StockItem,
} from '@/lib/estoque/model';
import { createClient } from '@/utils/supabase/client';

import type { EstoqueDados } from './page';
import { Aviso, Chip, Foto } from './ui';

export default function ContagemGeral({ dados }: { dados: EstoqueDados }) {
  const supabase = useMemo(() => createClient(), []);
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [busca, setBusca] = useState('');
  const [soPorContar, setSoPorContar] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState<{ tone: 'ok' | 'error' | 'info'; text: string } | null>(null);

  const visiveis = filterItems(dados.items, { search: busca, filter: soPorContar ? 'nao_contados' : 'todos' });
  const grupos = groupNames(visiveis).map(
    (nome) => [nome, visiveis.filter((item) => groupOf(item) === nome)] as const,
  );
  const entradas = countEntries(dados.items, inputs);
  const preenchidos = Object.values(inputs).filter((value) => value.trim() !== '').length;

  async function guardar() {
    if (entradas.length === 0) return;
    setOcupado(true);
    setAviso(null);
    const { data, error } = await supabase.rpc('count_store_ingredients', {
      p_store_id: dados.storeId,
      p_counts: entradas,
      p_note: 'Contagem geral',
    });
    setOcupado(false);
    if (error) {
      setAviso({ tone: 'error', text: stockErrorMessage(error.message) });
      return;
    }
    const resultado = data as { counted: number; changed: number };
    setInputs({});
    setAviso({
      tone: 'ok',
      text: `Contagem de ${dados.storeName} guardada: ${resultado.counted} ${resultado.counted === 1 ? 'item' : 'itens'}, ${resultado.changed} com o número corrigido.`,
    });
    await dados.refresh();
  }

  async function copiarLista() {
    const linhas = [`Contagem ${dados.storeName} — escreve quantos há de cada:`, ''];
    for (const nome of groupNames(dados.items.filter((item) => item.active))) {
      linhas.push(`*${nome}*`);
      for (const item of dados.items.filter((entry) => entry.active && groupOf(entry) === nome)) {
        linhas.push(`${item.name} (${unitLabel(item.unit, 2)}): ____`);
      }
      linhas.push('');
    }
    try {
      await navigator.clipboard.writeText(linhas.join('\n').trim());
      setAviso({ tone: 'info', text: 'Lista copiada — cola no WhatsApp de quem vai contar.' });
    } catch {
      setAviso({ tone: 'error', text: 'O browser não deixou copiar. Tenta outra vez.' });
    }
  }

  return (
    <div className="space-y-5 pb-28">
      <section className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-2xl text-sm text-[#C9BCAC]">
          Conta o que há em <strong className="text-white">{dados.storeName}</strong> e escreve o número. O que deixares
          em branco fica como está. Um item que ainda não era contado passa a ser — e a partir daí cada venda
          desconta-o pela ficha.
        </p>
        <button
          type="button"
          onClick={() => void copiarLista()}
          className="rounded-xl border border-white/10 px-3 py-2 text-xs font-bold text-[#C9BCAC] hover:bg-white/[0.05]"
        >
          Copiar lista para o WhatsApp
        </button>
      </section>

      {aviso && <Aviso tone={aviso.tone}>{aviso.text}</Aviso>}

      <section className="flex flex-wrap items-center gap-2">
        <input
          value={busca}
          onChange={(event) => setBusca(event.target.value)}
          placeholder="Procurar item…"
          aria-label="Procurar item a contar"
          className="min-w-0 flex-1 rounded-2xl border border-white/10 bg-[#141210] px-4 py-3 text-sm text-white placeholder:text-[#6f6a62]"
        />
        <Chip active={soPorContar} onClick={() => setSoPorContar(!soPorContar)}>
          Só os que nunca foram contados
        </Chip>
      </section>

      {grupos.map(([nome, lista]) => (
        <section key={nome} className="space-y-2">
          <h2 className="text-xs font-black uppercase tracking-[0.16em] text-[#8b8378]">{nome}</h2>
          <div className="divide-y divide-white/[0.06] overflow-hidden rounded-2xl border border-white/[0.08]">
            {lista.map((item) => (
              <LinhaContagem
                key={item.ingredient_id}
                item={item}
                value={inputs[item.ingredient_id] ?? ''}
                onChange={(value) => setInputs((current) => ({ ...current, [item.ingredient_id]: value }))}
              />
            ))}
          </div>
        </section>
      ))}

      {visiveis.length === 0 && (
        <p className="rounded-2xl border border-white/[0.08] px-4 py-8 text-center text-sm text-[#8b8378]">
          {soPorContar ? 'Todos os itens já foram contados nesta loja.' : 'Nada corresponde a esta procura.'}
        </p>
      )}

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-white/[0.08] bg-[#0f0e0c]/95 px-4 py-3 backdrop-blur lg:left-64">
        <div className="mx-auto flex max-w-5xl items-center gap-3">
          <p className="min-w-0 flex-1 text-sm text-[#8b8378]">
            {preenchidos === 0
              ? 'Escreve as quantidades que contaste.'
              : `${preenchidos} ${preenchidos === 1 ? 'preenchido' : 'preenchidos'} · ${entradas.length} ${entradas.length === 1 ? 'muda' : 'mudam'} o estoque`}
          </p>
          {preenchidos > 0 && (
            <button
              type="button"
              onClick={() => setInputs({})}
              className="rounded-xl border border-white/10 px-3 py-2.5 text-sm font-bold text-[#C9BCAC]"
            >
              Limpar
            </button>
          )}
          <button
            type="button"
            disabled={ocupado || entradas.length === 0}
            onClick={() => void guardar()}
            className="rounded-xl bg-[#e5a93c] px-5 py-2.5 text-sm font-black text-black disabled:opacity-40"
          >
            {ocupado ? 'A guardar…' : `Guardar contagem${entradas.length ? ` (${entradas.length})` : ''}`}
          </button>
        </div>
      </div>
    </div>
  );
}

function LinhaContagem({
  item,
  value,
  onChange,
}: {
  item: StockItem;
  value: string;
  onChange: (value: string) => void;
}) {
  const numero = parseQtyInput(value);
  const diferenca = numero !== null && item.track ? numero - item.qty : null;
  return (
    <label className="flex items-center gap-3 px-3 py-2.5">
      <span className="block h-11 w-11 shrink-0 overflow-hidden rounded-xl bg-[radial-gradient(circle_at_50%_40%,#2a2118,#120f0c)]">
        <Foto src={item.photo_url} name={item.name} className="h-full w-full" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-bold text-white">{item.name}</span>
        <span className="block text-xs text-[#8b8378]">
          {item.track ? (
            <>
              o sistema diz{' '}
              <span className={item.qty < 0 ? 'font-bold text-[#ffb0b0]' : 'text-[#C9BCAC]'}>
                {formatQty(item.qty)} {unitLabel(item.unit, item.qty)}
              </span>
              {diferenca !== null && diferenca !== 0 && (
                <span className={`ml-1 font-bold ${diferenca > 0 ? 'text-[#a8e0b6]' : 'text-[#ffb0b0]'}`}>
                  ({diferenca > 0 ? '+' : '−'}
                  {Math.abs(diferenca)})
                </span>
              )}
            </>
          ) : (
            <span className="text-[#e5a93c]">nunca contado aqui</span>
          )}
        </span>
      </span>
      <input
        value={value}
        onChange={(event) => onChange(event.target.value.replace(/[^0-9]/g, '').slice(0, 7))}
        inputMode="numeric"
        placeholder={item.track ? String(Math.max(item.qty, 0)) : '—'}
        aria-label={`Quantidade de ${item.name}`}
        className="w-24 rounded-xl border border-white/10 bg-[#0f0e0c] px-3 py-2.5 text-center text-lg font-black tabular-nums text-white placeholder:text-[#4a453f] focus:border-[#e5a93c] focus:outline-none"
      />
    </label>
  );
}
