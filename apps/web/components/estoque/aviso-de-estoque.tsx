'use client';

import { chaveDoAviso, tituloDoAviso, tomDosAvisos, type AvisoDeEstoque } from '@/lib/estoque/avisos';

const MAX_LINHAS = 6;

/**
 * O aviso que salta quando um item fica a acabar ou acaba (POS e painel).
 *
 * Não é um diálogo modal: fica por cima do ecrã, colorido, mas a venda
 * continua por baixo (regra 1). Sai com "OK" ou "Ver estoque" e não volta a
 * saltar neste aparelho para o mesmo item no mesmo estado.
 */
export function AvisoDeEstoquePopup({
  avisos,
  dica,
  onVer,
  onOk,
  className = '',
}: {
  avisos: AvisoDeEstoque[];
  /** O que fazer: "Quando chegar, dá entrada no Estoque." */
  dica?: string;
  onVer: () => void;
  onOk: () => void;
  /** Onde fica: cada ecrã sabe o que não pode tapar. */
  className?: string;
}) {
  if (avisos.length === 0) return null;
  const vermelho = tomDosAvisos(avisos) === 'acabou';
  const linhas = avisos.slice(0, MAX_LINHAS);
  const resto = avisos.length - linhas.length;

  return (
    <section
      role="alert"
      aria-label="Aviso de estoque"
      className={`fixed z-[35] w-[min(30rem,calc(100vw-1.5rem))] overflow-hidden rounded-2xl border-2 shadow-[0_18px_50px_rgba(0,0,0,0.55)] backdrop-blur ${
        vermelho ? 'border-red-400/80 bg-[#2a1111]/95' : 'border-amber-300/80 bg-[#2a2010]/95'
      } ${className}`}
    >
      <div
        className={`flex items-center gap-3 px-4 py-3 ${
          vermelho ? 'bg-red-500 text-white' : 'bg-amber-400 text-[#2a1710]'
        }`}
      >
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden className="shrink-0">
          <path d="M12 3 2 20h20L12 3Z" strokeLinejoin="round" />
          <path d="M12 10v4M12 17.5v.01" strokeLinecap="round" />
        </svg>
        <h2 className="text-base font-extrabold leading-tight sm:text-lg">{tituloDoAviso(avisos)}</h2>
      </div>

      <ul className="space-y-1.5 px-4 pt-3">
        {linhas.map((aviso) => (
          <li key={chaveDoAviso(aviso)} className="flex items-baseline gap-2 text-sm text-white">
            <span
              aria-hidden
              className={`h-2.5 w-2.5 shrink-0 translate-y-[-1px] rounded-full ${
                aviso.nivel === 'acabou' ? 'bg-red-400' : 'bg-amber-300'
              }`}
            />
            <span className="min-w-0 truncate font-bold">{aviso.nome}</span>
            <span className={`shrink-0 text-xs font-bold uppercase tracking-wide ${aviso.nivel === 'acabou' ? 'text-red-300' : 'text-amber-200'}`}>
              {aviso.nivel === 'acabou' ? 'acabou' : 'a acabar'}
              {aviso.loja ? ` · ${aviso.loja}` : ''}
            </span>
          </li>
        ))}
        {resto > 0 && <li className="text-sm text-white/60">e mais {resto}</li>}
      </ul>
      {dica && <p className="px-4 pt-2 text-xs text-white/70">{dica}</p>}

      <div className="flex gap-2 p-4">
        <button
          type="button"
          onClick={onVer}
          className={`min-h-12 flex-1 rounded-xl px-4 text-sm font-extrabold ${
            vermelho ? 'bg-red-500 text-white hover:bg-red-400' : 'bg-amber-400 text-[#2a1710] hover:bg-amber-300'
          }`}
        >
          Ver estoque
        </button>
        <button
          type="button"
          onClick={onOk}
          className="min-h-12 rounded-xl border border-white/20 px-5 text-sm font-extrabold text-white hover:bg-white/10"
        >
          OK
        </button>
      </div>
    </section>
  );
}
