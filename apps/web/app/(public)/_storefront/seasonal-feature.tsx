'use client';

import { useState } from 'react';
import Image from 'next/image';
import { formatMT, type Cents } from '@delivery/core';
import type { MenuItem, MenuVariant } from './types';
import './seasonal-feature.css';

export function SeasonalFeature({ item, acceptingOrders, onAdd }: {
  item: MenuItem;
  acceptingOrders: boolean;
  onAdd: (variant: MenuVariant | null) => void;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const campaign = item.seasonal;
  if (!campaign) return null;

  const variants = item.variants ?? [];
  const sellable = variants.filter((variant) => variant.available !== false);
  const selected = sellable.find((variant) => variant.id === selectedId)
    ?? sellable.find((variant) => variant.is_default)
    ?? sellable[0]
    ?? null;
  const showOptions = variants.length > 1;
  const photo = selected?.photo_url || item.photo_url;
  const unavailable = item.available === false || (variants.length > 0 && !selected);
  const upcoming = campaign.state === 'upcoming';
  const dateOptions: Intl.DateTimeFormatOptions = { timeZone: 'Africa/Maputo', day: 'numeric', month: 'long' };
  const starts = new Date(campaign.startsAt).toLocaleDateString('pt-PT', dateOptions);
  const ends = new Date(Date.parse(campaign.endsAt) - 1).toLocaleDateString('pt-PT', dateOptions);
  const buttonText = upcoming ? `Disponível a ${starts}`
    : unavailable ? 'Indisponível de momento'
    : !acceptingOrders ? 'Loja fechada de momento'
    : 'Adicionar ao carrinho';

  return (
    <section className="hs-seasonal" aria-label={campaign.title}>
      <div className="hs-seasonal-copy">
        <p className="hs-seasonal-kicker"><span /> {campaign.title}</p>
        <p className="hs-seasonal-badge">{campaign.badge}</p>
        <h2>{item.name.replace(/\s*[—–-]\s*Combo$/i, '')}</h2>
        {!showOptions && campaign.includes && <p className="hs-seasonal-includes">{campaign.includes}</p>}
        {item.description && <p className="hs-seasonal-description">{item.description}</p>}
        {showOptions && (
          <div className="hs-seasonal-options" role="group" aria-label={`Opções de ${item.name}`}>
            {variants.map((variant) => (
              <button
                key={variant.id}
                type="button"
                aria-pressed={variant.id === selected?.id}
                disabled={variant.available === false}
                onClick={() => setSelectedId(variant.id)}
              >
                <span>{variant.name}</span>
                <strong>{formatMT(variant.price_cents as Cents)}</strong>
              </button>
            ))}
          </div>
        )}
        <div className="hs-seasonal-bottom">
          {!showOptions && <strong>{formatMT((selected?.price_cents ?? item.price_cents) as Cents)}</strong>}
          <button type="button" disabled={upcoming || unavailable || !acceptingOrders} onClick={() => onAdd(selected)}>
            {buttonText}
          </button>
        </div>
        <p className="hs-seasonal-until">Só até {ends}.</p>
      </div>
      <div className="hs-seasonal-visual">
        <span className="hs-seasonal-orbit" aria-hidden="true" />
        <span className="hs-seasonal-stamp">EDIÇÃO<br /><b>LIMITADA</b></span>
        {photo && <Image src={photo} alt={selected ? `${item.name} · ${selected.name}` : item.name} width={900} height={675} sizes="(max-width: 800px) 94vw, 55vw" priority />}
      </div>
    </section>
  );
}
