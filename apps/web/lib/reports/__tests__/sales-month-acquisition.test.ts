import { describe, expect, it } from 'vitest';

import { acquisitionSchema, change, googleProfiles, originKey, originLabel, originLines, topOrigins } from '../sales-month-acquisition';
import { acquisition } from './fixtures/acquisition';

describe('aquisição — origens', () => {
  it('nomes que o dono lê; directo e interno juntam-se', () => {
    expect(originLabel(originKey('organic_social', 'instagram'))).toBe('Instagram');
    expect(originLabel(originKey('organic_search', 'google'))).toBe('Google (pesquisa)');
    expect(originLabel(originKey('paid_search', 'google'))).toBe('Google Ads');
    expect(originLabel(originKey('referral', 'l.wl.co'))).toBe('WhatsApp');
    expect(originKey('internal', 'interno')).toBe('direct');
    expect(originLabel(originKey(null, null))).toBe('Sem origem registada');
  });

  it('junta visitas, pedidos e novos na mesma linha; sem origem fica no fim', () => {
    const lines = originLines(acquisition);
    expect(lines[0]).toMatchObject({ key: 'instagram', visitas: 700, pedidos: 110, t: 1_400_000 });
    expect(lines.find((line) => line.key === 'direct')!.visitas).toBe(400);
    expect(lines.find((line) => line.key === 'google')).toMatchObject({ visitas: 300, visitasAntes: 200, pedidos: 50, novos: 20 });
    expect(lines[lines.length - 1]!.key).toBe('unknown');
  });

  it('as origens pequenas juntam-se em "Outras"', () => {
    const top = topOrigins(originLines(acquisition), 3);
    expect(top.map((line) => line.key)).toEqual(['instagram', 'direct', 'other', 'unknown']);
    expect(top[2]).toMatchObject({ visitas: 314, pedidos: 50 });
  });

  it('variação só com base para comparar', () => {
    expect(change(300, 200)).toBe(50);
    expect(change(10, 0)).toBeNull();
  });

  it('o Google lido hoje só entra onde o mês não tem fotografia', () => {
    const [profile] = googleProfiles(acquisition, [{ storeId: 's1', rating: 4.6, reviewCount: 200 }]);
    expect(profile).toMatchObject({ linked: true, rating: 4.6, reviews: 200, readToday: true });
    const snap = acquisitionSchema.parse({ ...acquisition, google: [{ ...acquisition.google[0], rating: 4.5, review_count: 190 }] });
    expect(googleProfiles(snap, [{ storeId: 's1', rating: 4.6, reviewCount: 200 }])[0]).toMatchObject({ rating: 4.5, readToday: false });
  });
});
