import { acquisitionSchema } from '../../sales-month-acquisition';

/** Um mês de aquisição de exemplo (números redondos, nenhum cliente real). */
export const acquisition = acquisitionSchema.parse({
  month: '2026-11-01',
  funil: { sessoes: 1900, visitas: 1400, carrinho: 600, checkout: 580, pagamento: 460 },
  funil_anterior: { visitas: 1000, carrinho: 400 },
  visitas: [
    { channel: 'organic_social', source: 'instagram', visitas: 700, carrinho: 280, checkout: 270 },
    { channel: 'direct', source: 'direto', visitas: 390, carrinho: 160, checkout: 160 },
    { channel: 'internal', source: 'interno', visitas: 10, carrinho: 2, checkout: 2 },
    { channel: 'organic_search', source: 'google', visitas: 300, carrinho: 150, checkout: 140 },
    { channel: 'referral', source: 'l.wl.co', visitas: 14, carrinho: 8, checkout: 9 },
  ],
  visitas_anterior: [{ channel: 'organic_search', source: 'google', visitas: 200 }],
  pedidos: [
    { channel: null, source: null, n: 200, t: 2_000_000 },
    { channel: 'organic_social', source: 'instagram', n: 110, t: 1_400_000 },
    { channel: 'organic_search', source: 'google', n: 50, t: 700_000 },
  ],
  pedidos_anterior: [],
  novos: [{ channel: 'organic_search', source: 'google', n: 20 }],
  google: [{ store_id: 's1', store_name: 'Maputo', place_id: 'ChIJ-teste', rating: null, review_count: null, prev_rating: null, prev_review_count: null }],
});

