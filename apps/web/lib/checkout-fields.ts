/**
 * O que falta no formulário do checkout, campo a campo.
 *
 * Um alerta genérico ("Preenche o nome, o telefone e o email") fazia o cliente
 * achar que o nome e o telefone que já tinha escrito tinham sido recusados,
 * quando o que faltava era o email ou a zona (relato da loja, Nov/2026). Aqui
 * cada campo diz o seu próprio problema, e o ecrã leva a pessoa até ele.
 */
import { isEmail } from './checkout-memory';

export type CheckoutField = 'name' | 'phone' | 'email' | 'zone' | 'address';

export type CheckoutValues = {
  name: string;
  phone: string;
  email: string;
  zoneId: string;
  address: string;
  delivery: boolean;
};

export type CheckoutFieldErrors = Partial<Record<CheckoutField, string>>;

/** Pela ordem em que aparecem no ecrã: o primeiro erro é para onde se vai. */
export const CHECKOUT_FIELD_ORDER: readonly CheckoutField[] = ['name', 'phone', 'email', 'zone', 'address'];

export function checkoutFieldErrors(values: CheckoutValues): CheckoutFieldErrors {
  const errors: CheckoutFieldErrors = {};
  if (!values.name.trim()) errors.name = 'Escreve o teu nome.';
  if (!values.phone.trim()) errors.phone = 'Escreve o teu telefone.';
  if (!values.email.trim()) errors.email = 'Falta o email — é para lá que enviamos a confirmação do pedido.';
  else if (!isEmail(values.email)) errors.email = 'Este email parece ter um erro. Confirma, por exemplo nome@gmail.com.';
  if (values.delivery) {
    if (!values.zoneId) errors.zone = 'Escolhe a zona de entrega na lista.';
    if (!values.address.trim()) errors.address = 'Escreve a morada de entrega.';
  }
  return errors;
}

export function firstCheckoutError(errors: CheckoutFieldErrors): CheckoutField | null {
  return CHECKOUT_FIELD_ORDER.find((field) => errors[field]) ?? null;
}

/**
 * O valor que a pessoa vê no campo. O autopreenchimento de alguns telemóveis
 * escreve no campo sem avisar a página; nesse caso o que está no ecrã é que
 * vale, não o estado que ficou vazio.
 */
export function visibleValue(domValue: string | null | undefined, stateValue: string): string {
  return typeof domValue === 'string' && domValue.trim() !== '' ? domValue : stateValue;
}
