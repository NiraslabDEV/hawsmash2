import { describe, expect, it } from 'vitest';

import { parseMarketingConfig } from '../marketing-config';

describe('etiquetas de marketing sem o cardápio', () => {
  it('fica só com as cinco etiquetas, aparadas', () => {
    expect(
      parseMarketingConfig({
        gtm_container_id: ' GTM-ABC ',
        meta_pixel_id: '',
        ga4_measurement_id: 'G-1',
        gads_conversion_id: null,
        gads_conversion_label: 'x',
        owner_email: 'nao@vai.mz',
      }),
    ).toEqual({
      gtm_container_id: 'GTM-ABC',
      meta_pixel_id: null,
      ga4_measurement_id: 'G-1',
      gads_conversion_id: null,
      gads_conversion_label: 'x',
    });
  });

  it('sem nenhuma etiqueta não há config — nem aviso de cookies', () => {
    expect(parseMarketingConfig({ gtm_container_id: '  ', meta_pixel_id: null })).toBeNull();
    expect(parseMarketingConfig(null)).toBeNull();
    expect(parseMarketingConfig('GTM-1')).toBeNull();
  });
});
