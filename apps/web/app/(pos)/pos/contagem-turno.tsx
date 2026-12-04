'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

import { avisarDonoDoEstoque } from '@/lib/estoque/avisar-dono';
import { groupNames, groupOf } from '@/lib/estoque/model';
import { entradaErrorMessage } from '@/lib/estoque/pos';
import {
  SHIFT_COUNT_TITLE,
  countUnitLabel,
  nextToCount,
  parseShiftCountList,
  parseShiftCountResult,
  pressCountKey,
  shiftCountEntries,
  shiftCountErrorMessage,
  type ShiftCountItem,
  type ShiftCountKind,
  type ShiftCountResult,
} from '@/lib/estoque/turno';
import { PosIcon } from './pos-icons';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', '⌫'];
const TODOS = 'Todos';
const NAO_BATEM = 'Não batem';

type Fase = 'contar' | 'conferir' | 'feito';

/** Contar diz quanto HÁ; dar entrada soma o que CHEGOU (1149). */
export type ModoEstoque = 'contagem' | 'entrada';

/**
 * A contagem do turno no caixa (1147): um cartão com foto por item, como os
 * extras da venda. Toca-se no cartão, escreve-se o que se contou no teclado e
 * "OK" passa ao seguinte. Às cegas: o número do sistema não aparece.
 *
 * Antes de guardar, o servidor diz QUAIS cartões não batem — conta-se esses
 * outra vez. Guardar põe o saldo no contado; a diferença vai no e-mail do
 * fecho. Saltar é sempre possível: a contagem nunca segura o caixa.
 *
 * Em modo "entrada" (1149) é a Entrada de mercadoria do POS: os mesmos cartões,
 * mas o número soma ao que havia, sem conferir. Nos dois modos o dono recebe
 * um e-mail com o que se guardou.
 */
export function ContagemTurno({
  supabase,
  storeId,
  kind,
  sessionId,
  online,
  onClose,
  modo = 'contagem',
  primeiro = [],
}: {
  supabase: SupabaseClient;
  storeId: string;
  kind: ShiftCountKind;
  sessionId: string | null;
  online: boolean;
  /** Fechou: com o resultado se guardou, sem nada se saltou. */
  onClose: (result: ShiftCountResult | null) => void;
  modo?: ModoEstoque;
  /** Itens que o site está a esconder: vêm primeiro, marcados. */
  primeiro?: string[];
}) {
  const entrada = modo === 'entrada';
  const [items, setItems] = useState<ShiftCountItem[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [group, setGroup] = useState(TODOS);
  const [fase, setFase] = useState<Fase>('contar');
  const [mismatched, setMismatched] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ShiftCountResult | null>(null);
  const [recebido, setRecebido] = useState<{ itens: number; unidades: number } | null>(null);
  const [nota, setNota] = useState('');
  /** A mesma contagem, repetida depois de uma resposta perdida, guarda-se uma vez. */
  const request = useRef<{ signature: string; id: string } | null>(null);

  useEffect(() => {
    let vivo = true;
    void supabase.rpc('list_shift_count_items', { p_store_id: storeId }).then(({ data, error: rpcError }) => {
      if (!vivo) return;
      if (rpcError) {
        setLoadError(shiftCountErrorMessage(rpcError.message));
        return;
      }
      const list = parseShiftCountList(data);
      if (!list) {
        setLoadError('Não foi possível ler os itens a contar.');
        return;
      }
      setItems(list.items);
    });
    return () => {
      vivo = false;
    };
  }, [storeId, supabase]);

  const grupos = useMemo(() => (items ? groupNames(items.map((item) => ({ ...item, track: true }))) : []), [items]);
  const emFalta = useMemo(() => new Set(primeiro), [primeiro]);
  const ordered = useMemo(() => {
    if (!items) return [];
    const rank = new Map(grupos.map((name, index) => [name, index]));
    return [...items].sort(
      (a, b) =>
        Number(emFalta.has(b.name)) - Number(emFalta.has(a.name)) ||
        (rank.get(groupOf(a)) ?? 0) - (rank.get(groupOf(b)) ?? 0) ||
        a.sort - b.sort ||
        a.name.localeCompare(b.name),
    );
  }, [emFalta, grupos, items]);
  const visible = useMemo(() => {
    if (group === NAO_BATEM) return ordered.filter((item) => mismatched.includes(item.ingredient_id));
    if (group === TODOS) return ordered;
    return ordered.filter((item) => groupOf(item) === group);
  }, [group, mismatched, ordered]);

  const grelha = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!selected) return;
    grelha.current?.querySelector<HTMLElement>(`[data-id="${selected}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [selected, group]);

  // O primeiro cartão escolhido é o primeiro que se vê (a carne, não a batata).
  useEffect(() => {
    if (!selected && ordered.length > 0) setSelected(ordered[0].ingredient_id);
  }, [ordered, selected]);

  // Na entrada, zero não entra: só o que chegou.
  const entries = useMemo(
    () => (items ? shiftCountEntries(items, values).filter((entry) => !entrada || entry.qty > 0) : []),
    [entrada, items, values],
  );
  const selectedItem = ordered.find((item) => item.ingredient_id === selected) ?? null;
  const selectedValue = selected ? (values[selected] ?? '') : '';

  const press = useCallback(
    (key: string) => {
      if (!selected || fase === 'feito') return;
      setValues((current) => ({ ...current, [selected]: pressCountKey(current[selected] ?? '', key) }));
    },
    [fase, selected],
  );

  const advance = useCallback(() => {
    if (!selected) return;
    const order = visible.map((item) => item.ingredient_id);
    const next = nextToCount(order, selected, values);
    if (next) setSelected(next);
  }, [selected, values, visible]);

  function requestId(): string {
    const signature = JSON.stringify(entries);
    if (request.current?.signature !== signature) {
      request.current = { signature, id: crypto.randomUUID() };
    }
    return request.current.id;
  }

  const save = useCallback(async () => {
    if (busy || entries.length === 0) return;
    setBusy(true);
    setError(null);
    const { data, error: rpcError } = await supabase.rpc('record_shift_count', {
      p_store_id: storeId,
      p_kind: kind,
      p_counts: entries,
      p_request_id: requestId(),
      p_cash_session_id: sessionId,
    });
    setBusy(false);
    if (rpcError) {
      setError(shiftCountErrorMessage(rpcError.message));
      return;
    }
    const parsed = parseShiftCountResult(data);
    setResult(parsed);
    setFase('feito');
    // O e-mail ao dono (1149). Best-effort: nunca desfaz a contagem.
    avisarDonoDoEstoque(data);
    // requestId lê `entries`; o resto é estável.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, entries, kind, sessionId, storeId, supabase]);

  /** Entrada de mercadoria (1149): soma, tudo ou nada, sem conferir. */
  const guardarEntrada = useCallback(async () => {
    if (busy || entries.length === 0) return;
    setBusy(true);
    setError(null);
    const { data, error: rpcError } = await supabase.rpc('receive_store_ingredients', {
      p_store_id: storeId,
      p_entries: entries,
      p_note: nota.trim() || null,
      p_request_id: requestId(),
    });
    setBusy(false);
    if (rpcError) {
      setError(entradaErrorMessage(rpcError.message));
      return;
    }
    setRecebido({ itens: entries.length, unidades: entries.reduce((total, entry) => total + entry.qty, 0) });
    setFase('feito');
    avisarDonoDoEstoque(data);
    // requestId lê `entries`; o resto é estável.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, entries, nota, storeId, supabase]);

  /** Primeiro confere; se tudo bate, guarda logo. */
  const conferir = useCallback(async () => {
    if (busy || entries.length === 0) return;
    setBusy(true);
    setError(null);
    const { data, error: rpcError } = await supabase.rpc('check_shift_count', {
      p_store_id: storeId,
      p_counts: entries,
    });
    setBusy(false);
    if (rpcError) {
      setError(shiftCountErrorMessage(rpcError.message));
      return;
    }
    const lista = Array.isArray((data as { mismatched?: unknown } | null)?.mismatched)
      ? ((data as { mismatched: unknown[] }).mismatched.filter((id) => typeof id === 'string') as string[])
      : [];
    if (lista.length === 0) {
      void save();
      return;
    }
    setMismatched(lista);
    setFase('conferir');
    setGroup(NAO_BATEM);
    setSelected(lista[0]);
  }, [busy, entries, save, storeId, supabase]);

  // Teclado físico: algarismos para o cartão escolhido, Enter passa ao seguinte.
  useEffect(() => {
    if (fase === 'feito') return;
    function onKey(event: KeyboardEvent) {
      const alvo = event.target as HTMLElement | null;
      if (alvo && (alvo.tagName === 'INPUT' || alvo.tagName === 'TEXTAREA' || alvo.isContentEditable)) return;
      if (/^\d$/.test(event.key)) press(event.key);
      else if (event.key === 'Backspace') press('⌫');
      else if (event.key === 'Delete') press('C');
      else if (event.key === 'Enter') advance();
      else if (event.key === 'Escape') onClose(null);
      else return;
      event.preventDefault();
      event.stopPropagation();
    }
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [advance, fase, onClose, press]);

  const titulo = entrada ? 'Entrada de mercadoria' : SHIFT_COUNT_TITLE[kind];
  const total = items?.length ?? 0;

  return (
    <div className="fixed inset-0 z-[70] grid place-items-center p-2 sm:p-4" role="dialog" aria-modal="true" aria-label={titulo}>
      <div aria-hidden className="pos-scrim" />
      <section className="pos-sheet relative flex h-[96dvh] w-full max-w-6xl flex-col overflow-hidden sm:h-auto sm:max-h-[96dvh]">
        <header className="flex items-start justify-between gap-3 border-b border-white/[0.06] px-4 pb-3 pt-4 sm:px-6">
          <div className="min-w-0">
            <p className="pos-eyebrow max-sm:hidden">ESTOQUE</p>
            <h2 className="pos-title mt-1 max-sm:!text-[1.375rem]">{titulo}</h2>
            <p className="mt-1 max-w-2xl text-xs text-ink-mute sm:text-sm">
              {entrada
                ? 'Escreve quanto CHEGOU de cada item: soma ao que já havia. O que ficar vazio não entra.'
                : fase === 'conferir'
                  ? 'Estes não batem com o sistema. Conta-os outra vez e corrige o número, se for preciso.'
                  : 'Conta o que está na loja e escreve o número em cada cartão. O que ficar vazio não conta.'}
            </p>
          </div>
          {fase !== 'feito' && total > 0 && (
            <p className="pos-num shrink-0 whitespace-nowrap rounded-full bg-bg2 px-3 py-1.5 text-sm font-bold sm:px-4 sm:py-2 sm:text-base">
              <span className="text-gold">{entries.length}</span> de {total}
            </p>
          )}
        </header>

        {fase === 'feito' ? (
          <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
            <span className="grid h-16 w-16 place-items-center rounded-full bg-[color:var(--pos-ok-soft)] text-[color:var(--pos-ok-ink)]">
              <PosIcon name="check" size={32} />
            </span>
            <p className="text-2xl font-bold">{entrada ? 'Entrada guardada' : 'Contagem guardada'}</p>
            <p className="text-ink-mute">
              {entrada
                ? recebido
                  ? `${recebido.itens} ${recebido.itens === 1 ? 'item' : 'itens'} · ${recebido.unidades} a entrar. O que voltou a haver volta ao site.`
                  : 'A mercadoria entrou no estoque.'
                : result
                  ? result.changed === 0
                    ? `${result.counted} ${result.counted === 1 ? 'item contado' : 'itens contados'} · tudo bateu com o sistema.`
                    : `${result.counted} ${result.counted === 1 ? 'item contado' : 'itens contados'} · ${result.changed} com diferença. O estoque fica com o que contaste.`
                  : 'O estoque fica com o que contaste.'}
            </p>
            <p className="text-sm text-ink-mute">O dono recebe um e-mail com o que guardaste.</p>
            <button type="button" onClick={() => onClose(result)} className="pos-btn pos-btn--primary pos-btn--lg mt-2 min-w-56">
              Concluir
            </button>
          </div>
        ) : (
          <>
            {grupos.length > 1 || fase === 'conferir' ? (
              <div className="flex gap-2 overflow-x-auto px-4 py-2 sm:px-6 sm:py-3" role="group" aria-label="Grupos">
                {[...(fase === 'conferir' ? [NAO_BATEM] : []), TODOS, ...grupos].map((name) => (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={group === name}
                    onClick={() => setGroup(name)}
                    className="pos-choice !min-h-10 shrink-0 !px-4 !text-sm sm:!min-h-11"
                  >
                    {name === NAO_BATEM ? `${name} (${mismatched.length})` : name}
                  </button>
                ))}
              </div>
            ) : null}

            <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)_auto] gap-2 overflow-hidden px-4 pb-3 sm:gap-3 sm:px-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:grid-rows-1">
              <div ref={grelha} className="min-h-0 overflow-y-auto pb-2">
                {!online && (
                  <p role="alert" className="pos-note pos-note--warn mb-3">
                    Sem ligação. {entrada ? 'A entrada' : 'A contagem'} precisa de internet para guardar — as vendas continuam.
                  </p>
                )}
                {loadError && <p role="alert" className="pos-note pos-note--danger">{loadError}</p>}
                {!items && !loadError && <p className="py-10 text-center text-ink-mute">A carregar os itens…</p>}
                {items && total === 0 && (
                  <p className="pos-note">
                    Ainda não há itens contados nesta loja. O dono ou o gerente liga-os no Estoque do painel.
                  </p>
                )}
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3 sm:gap-2 xl:grid-cols-4">
                  {visible.map((item) => (
                    <Cartao
                      key={item.ingredient_id}
                      item={item}
                      value={values[item.ingredient_id] ?? ''}
                      active={item.ingredient_id === selected}
                      recount={fase === 'conferir' && mismatched.includes(item.ingredient_id)}
                      foraDoSite={emFalta.has(item.name)}
                      somar={entrada}
                      onPick={() => setSelected(item.ingredient_id)}
                    />
                  ))}
                </div>
              </div>

              {selectedItem && (
                <aside className="flex flex-col gap-1.5 rounded-2xl bg-bg2 p-2.5 sm:gap-2 sm:p-3">
                  <div className="flex items-center gap-3 max-sm:hidden">
                    <Foto item={selectedItem} size="h-12 w-12" />
                    <div className="min-w-0">
                      <p className="truncate text-base font-bold">{selectedItem.name}</p>
                      <p className="text-sm text-ink-mute">{entrada ? 'Quanto chegou?' : 'Quanto há?'}</p>
                    </div>
                  </div>
                  <div className="pos-well !flex !min-h-14 !items-center !justify-between !gap-3 !px-4 sm:!min-h-16">
                    <span className="min-w-0 text-sm font-semibold text-ink-mute">
                      <span className="block truncate font-bold text-ink sm:hidden">{selectedItem.name}</span>
                      {countUnitLabel(selectedItem, selectedValue)}
                    </span>
                    <strong className={`pos-num shrink-0 text-3xl font-extrabold sm:text-4xl ${selectedValue ? '' : 'text-ink-mute'}`}>
                      {selectedValue ? `${entrada ? '+' : ''}${selectedValue}` : '—'}
                    </strong>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                    {KEYS.map((key) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => press(key)}
                        className={`pos-key !min-h-11 max-sm:!text-xl sm:!min-h-14 ${key === 'C' || key === '⌫' ? 'pos-key--muted' : ''}`}
                      >
                        {key}
                      </button>
                    ))}
                  </div>
                  <button type="button" onClick={advance} className="pos-btn pos-btn--lg w-full max-sm:!min-h-12 max-sm:!text-lg">
                    OK · seguinte
                    <PosIcon name="arrow" size={20} />
                  </button>
                </aside>
              )}
            </div>

            <footer className="flex flex-col gap-2 border-t border-white/[0.06] px-4 py-3 sm:flex-row sm:items-center sm:px-6">
              {error && (
                <p role="alert" className="pos-note pos-note--danger sm:mr-auto">
                  {error}
                </p>
              )}
              {entrada && (
                <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm text-ink-mute sm:max-w-sm">
                  <span className="max-sm:sr-only">Nota (fornecedor, guia) — opcional</span>
                  <input
                    type="text"
                    value={nota}
                    maxLength={200}
                    onChange={(event) => setNota(event.target.value)}
                    placeholder="Ex.: pão da padaria, guia 1234"
                    className="pos-field !min-h-12 w-full"
                  />
                </label>
              )}
              <div className="flex gap-2 sm:ml-auto">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onClose(null)}
                  className="pos-btn pos-btn--quiet pos-btn--lg min-w-0 flex-1 whitespace-nowrap max-sm:!min-h-14 max-sm:!px-3 max-sm:!text-base sm:min-w-44"
                >
                  {entrada ? 'Cancelar' : 'Contar depois'}
                </button>
                <button
                  type="button"
                  disabled={busy || !online || entries.length === 0}
                  onClick={() => void (entrada ? guardarEntrada() : fase === 'conferir' ? save() : conferir())}
                  className="pos-btn pos-btn--primary pos-btn--lg min-w-0 flex-[2] whitespace-nowrap max-sm:!min-h-14 max-sm:!px-3 max-sm:!text-base sm:min-w-64"
                >
                  {busy ? (
                    'A guardar…'
                  ) : entrada ? (
                    <>Guardar entrada ({entries.length})</>
                  ) : (
                    <>
                      <span className="sm:hidden">{fase === 'conferir' ? 'Guardar' : 'Conferir'} ({entries.length})</span>
                      <span className="max-sm:hidden">
                        {fase === 'conferir' ? 'Guardar contagem' : 'Conferir e guardar'} ({entries.length})
                      </span>
                    </>
                  )}
                </button>
              </div>
            </footer>
          </>
        )}
      </section>
    </div>
  );
}

function Foto({ item, size, onAccent = false }: { item: ShiftCountItem; size: string; onAccent?: boolean }) {
  if (item.photo_url) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={item.photo_url}
        alt=""
        loading="lazy"
        draggable={false}
        className={`${size} shrink-0 object-contain drop-shadow-[0_8px_12px_rgba(0,0,0,.45)]`}
      />
    );
  }
  return (
    <span
      aria-hidden
      className={`${size} grid shrink-0 place-items-center rounded-full text-xl font-extrabold ${
        onAccent ? 'bg-black/15 text-current' : 'bg-white/[0.06] text-gold'
      }`}
    >
      {item.name.trim().charAt(0).toUpperCase()}
    </span>
  );
}

function Cartao({
  item,
  value,
  active,
  recount,
  foraDoSite = false,
  somar = false,
  onPick,
}: {
  item: ShiftCountItem;
  value: string;
  active: boolean;
  recount: boolean;
  /** Este item em falta está a tirar produtos do site (1149). */
  foraDoSite?: boolean;
  /** Entrada: o número é o que chegou, mostra-se com "+". */
  somar?: boolean;
  onPick: () => void;
}) {
  const counted = value.trim() !== '';
  return (
    <button
      type="button"
      onClick={onPick}
      aria-pressed={active}
      data-id={item.ingredient_id}
      aria-label={`${item.name}${foraDoSite ? ' (fora do site)' : ''}${counted ? `: ${somar ? '+' : ''}${value}` : somar ? ': nada' : ': por contar'}`}
      className={`pos-choice relative !min-h-14 !justify-start !gap-3 !px-3 !py-2 !text-ink aria-pressed:!text-[color:var(--pos-on-accent)] sm:!min-h-40 sm:!flex-col sm:!justify-center sm:!gap-1 sm:!py-3 ${
        recount && !active
          ? 'outline outline-2 -outline-offset-2 outline-amber-300/80'
          : foraDoSite && !active
            ? 'outline outline-2 -outline-offset-2 outline-red-400/70'
            : ''
      }`}
    >
      {foraDoSite && (
        <span className="absolute left-2 top-2 rounded-full bg-red-500/90 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-white max-sm:static max-sm:order-last">
          Fora do site
        </span>
      )}
      {counted && !active && (
        <span className="absolute right-2 top-2 grid h-6 w-6 place-items-center rounded-full max-sm:hidden bg-[color:var(--pos-ok-soft)] text-[color:var(--pos-ok-ink)]">
          <PosIcon name="check" size={14} />
        </span>
      )}
      <Foto item={item} size="h-10 w-10 sm:h-16 sm:w-16" onAccent={active} />
      <span className="min-w-0 flex-1 text-left sm:flex-none sm:text-center">
        <span className="line-clamp-2 text-base font-bold leading-tight">{item.name}</span>
        {recount && (
          <span className="block text-xs font-bold uppercase tracking-wide opacity-90 sm:hidden">Conta outra vez</span>
        )}
      </span>
      <span className={`pos-num shrink-0 text-xl font-extrabold sm:text-2xl ${counted ? '' : 'opacity-40'}`}>
        {counted ? `${somar ? '+' : ''}${value}` : '—'}
      </span>
      {recount && (
        <span className="text-xs font-bold uppercase tracking-wide opacity-90 max-sm:hidden">Conta outra vez</span>
      )}
    </button>
  );
}
