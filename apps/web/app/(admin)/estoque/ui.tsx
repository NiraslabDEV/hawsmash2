'use client';

/**
 * Peças do ecrã de Estoque: cartão com foto, folha que sobe do fundo, contador
 * de quantidade e etiqueta de estado. Só apresentação — nenhuma regra aqui.
 */

import { useEffect, type ReactNode } from 'react';

import { stockState, formatQty, unitLabel, type StockItem } from '@/lib/estoque/model';

export const TONE_CLASSES: Record<'muted' | 'ok' | 'warn' | 'danger', string> = {
  muted: 'bg-white/[0.07] text-[#C9BCAC]',
  ok: 'bg-[#16281c] text-[#a8e0b6]',
  warn: 'bg-[#e5a93c]/20 text-[#e5a93c]',
  danger: 'bg-[#7a2b2b]/50 text-[#ffb0b0]',
};

export function Foto({
  src,
  name,
  className = '',
  contain = true,
}: {
  src: string | null;
  name: string;
  className?: string;
  contain?: boolean;
}) {
  if (src) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        alt=""
        loading="lazy"
        decoding="async"
        draggable={false}
        className={`${contain ? 'object-contain p-2' : 'object-cover'} ${className}`}
      />
    );
  }
  // Sem foto: as iniciais em grande, na cor da casa. Lê-se de longe.
  const initials = name
    .replace(/[(),·]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? '')
    .join('');
  return (
    <span
      aria-hidden
      className={`grid place-items-center bg-gradient-to-br from-[#2a2118] to-[#14110F] text-2xl font-black tracking-tight text-[#e5a93c]/80 ${className}`}
    >
      {initials || '?'}
    </span>
  );
}

export function EstadoPill({ item }: { item: Pick<StockItem, 'track' | 'qty' | 'low_qty'> }) {
  const info = stockState(item);
  return (
    <span className={`rounded-full px-2.5 py-1 text-[11px] font-black uppercase tracking-wide ${TONE_CLASSES[info.tone]}`}>
      {info.label}
    </span>
  );
}

export function Saldo({ item, big = false }: { item: Pick<StockItem, 'track' | 'qty' | 'unit'>; big?: boolean }) {
  if (!item.track) {
    return <span className={`${big ? 'text-3xl' : 'text-xl'} font-black text-[#6f6a62]`}>—</span>;
  }
  return (
    <span className="flex items-baseline gap-1.5">
      <span
        className={`${big ? 'text-5xl' : 'text-3xl'} font-black tabular-nums ${
          item.qty < 0 ? 'text-[#ff9b9b]' : item.qty === 0 ? 'text-[#ffb0b0]' : 'text-white'
        }`}
      >
        {formatQty(item.qty)}
      </span>
      <span className="text-xs font-semibold text-[#8b8378]">{unitLabel(item.unit, item.qty)}</span>
    </span>
  );
}

/**
 * Folha: sobe do fundo no telemóvel, centrada no ecrã grande. Fecha com Esc
 * e com o fundo — nunca com um "tens a certeza?" do browser.
 */
export function Folha({
  title,
  subtitle,
  onClose,
  children,
  footer,
  wide = false,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 backdrop-blur-sm sm:items-center sm:p-4"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      role="presentation"
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`flex max-h-[94vh] w-full ${wide ? 'max-w-3xl' : 'max-w-xl'} flex-col overflow-hidden rounded-t-3xl border border-white/[0.08] bg-[#14110F] shadow-[0_24px_80px_rgba(0,0,0,0.6)] sm:rounded-3xl`}
      >
        <header className="flex items-start justify-between gap-3 border-b border-white/[0.06] px-5 py-4">
          <div className="min-w-0">
            {subtitle && (
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#8b8378]">{subtitle}</p>
            )}
            <h2 className="mt-0.5 truncate text-lg font-black text-white">{title}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/[0.06] text-lg text-[#C9BCAC] hover:bg-white/[0.12]"
          >
            ×
          </button>
        </header>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <footer className="border-t border-white/[0.06] px-5 py-3">{footer}</footer>}
      </section>
    </div>
  );
}

/** −  [ 3 ]  +  — para dedos, não para rato. */
export function Contador({
  value,
  onChange,
  min = 0,
  disabled = false,
  label,
}: {
  value: number;
  onChange: (next: number) => void;
  min?: number;
  disabled?: boolean;
  label: string;
}) {
  return (
    <div className="flex items-center gap-1.5" role="group" aria-label={label}>
      <button
        type="button"
        disabled={disabled || value <= min}
        onClick={() => onChange(value - 1)}
        aria-label={`Menos ${label}`}
        className="grid h-9 w-9 place-items-center rounded-xl bg-white/[0.06] text-lg font-black text-white hover:bg-white/[0.12] disabled:opacity-30"
      >
        −
      </button>
      <span className="w-8 text-center text-lg font-black tabular-nums text-white">{value}</span>
      <button
        type="button"
        disabled={disabled}
        onClick={() => onChange(value + 1)}
        aria-label={`Mais ${label}`}
        className="grid h-9 w-9 place-items-center rounded-xl bg-[#e5a93c] text-lg font-black text-black hover:brightness-110 disabled:opacity-30"
      >
        +
      </button>
    </div>
  );
}

export function Aviso({ tone, children }: { tone: 'ok' | 'error' | 'info'; children: ReactNode }) {
  const classes =
    tone === 'ok'
      ? 'border-[#2f6b3f] bg-[#16281c] text-[#a8e0b6]'
      : tone === 'error'
        ? 'border-[#7a2b2b] bg-[#2a1616] text-[#ffb0b0]'
        : 'border-[#e5a93c]/40 bg-[#e5a93c]/[0.07] text-[#f0d9a8]';
  return <p className={`rounded-2xl border px-4 py-3 text-sm ${classes}`}>{children}</p>;
}

export function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`shrink-0 rounded-full border px-3.5 py-1.5 text-sm font-bold transition ${
        active
          ? 'border-[#e5a93c] bg-[#e5a93c]/15 text-[#e5a93c]'
          : 'border-white/10 text-[#C9BCAC] hover:bg-white/[0.05]'
      }`}
    >
      {children}
    </button>
  );
}

export function NumeroGrande({
  value,
  onChange,
  placeholder,
  label,
  autoFocus = false,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  label: string;
  autoFocus?: boolean;
}) {
  return (
    <input
      value={value}
      onChange={(event) => onChange(event.target.value.replace(/[^0-9]/g, '').slice(0, 7))}
      inputMode="numeric"
      autoFocus={autoFocus}
      aria-label={label}
      placeholder={placeholder}
      className="w-full rounded-2xl border border-white/10 bg-[#0f0e0c] px-4 py-3 text-center text-3xl font-black tabular-nums text-white placeholder:text-[#4a453f] focus:border-[#e5a93c] focus:outline-none"
    />
  );
}
