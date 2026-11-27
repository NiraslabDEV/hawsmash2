import { describe, expect, it } from 'vitest';
import { checkoutFieldErrors, firstCheckoutError, visibleValue } from '../checkout-fields';

const ok = { name: 'Ana', phone: '841234567', email: 'ana@gmail.com', zoneId: 'z1', address: 'Av. 24 de Julho', delivery: true };

describe('checkoutFieldErrors', () => {
  it('tudo preenchido não tem erros', () => {
    expect(checkoutFieldErrors(ok)).toEqual({});
  });

  it('falta de email aponta ao email, não ao nome nem ao telefone', () => {
    const errors = checkoutFieldErrors({ ...ok, email: '' });
    expect(Object.keys(errors)).toEqual(['email']);
    expect(firstCheckoutError(errors)).toBe('email');
  });

  it('morada escrita sem zona aponta à zona, não à morada', () => {
    const errors = checkoutFieldErrors({ ...ok, zoneId: '' });
    expect(Object.keys(errors)).toEqual(['zone']);
  });

  it('levantar não pede zona nem morada', () => {
    expect(checkoutFieldErrors({ ...ok, delivery: false, zoneId: '', address: '' })).toEqual({});
  });

  it('email com espaço do teclado no fim é aceite; sem domínio não é', () => {
    expect(checkoutFieldErrors({ ...ok, email: 'ana@gmail.com ' })).toEqual({});
    expect(checkoutFieldErrors({ ...ok, email: 'ana@gmail' }).email).toBeTruthy();
  });

  it('o primeiro erro segue a ordem do ecrã', () => {
    expect(firstCheckoutError(checkoutFieldErrors({ ...ok, address: '', phone: '' }))).toBe('phone');
  });
});

describe('visibleValue', () => {
  it('autopreenchimento silencioso: vale o que está no campo', () => {
    expect(visibleValue('Ana', '')).toBe('Ana');
  });

  it('campo ausente ou vazio fica com o estado', () => {
    expect(visibleValue(undefined, 'Ana')).toBe('Ana');
    expect(visibleValue('', '')).toBe('');
  });
});
