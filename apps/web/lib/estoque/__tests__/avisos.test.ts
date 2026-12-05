import { describe, expect, it } from 'vitest';

import {
  avisosDoEstoque,
  avisosPorMostrar,
  chaveDoAviso,
  contarAvisos,
  gravarVistos,
  juntarFaltasDoSite,
  lerVistos,
  marcarVistos,
  resumoDosAvisos,
  tituloDoAviso,
  tomDosAvisos,
  vistosQueValem,
} from '../avisos';

const maputo = { storeId: 'loja-maputo', nome: 'Maputo' };

const item = (name: string, qty: number, low_qty = 0, extra: { track?: boolean; active?: boolean } = {}) => ({
  name,
  qty,
  low_qty,
  track: extra.track ?? true,
  active: extra.active ?? true,
});

class Memoria {
  dados = new Map<string, string>();
  getItem(chave: string) {
    return this.dados.get(chave) ?? null;
  }
  setItem(chave: string, valor: string) {
    this.dados.set(chave, valor);
  }
}

describe('avisos de estoque', () => {
  const items = [
    item('Pão de Brioche', 8, 10),
    item('Carne RAW', 0, 500),
    item('Coca-Cola', 40, 12),
    item('Batata', -3),
    item('Queijo', 2, 0),
    item('Molho velho', 0, 0, { active: false }),
    item('Sal', 0, 0, { track: false }),
  ];

  it('acabou (zero ou abaixo) vem antes de a acabar; o inactivo e o não contado não avisam', () => {
    expect(avisosDoEstoque(items, maputo).map((aviso) => [aviso.nome, aviso.nivel])).toEqual([
      ['Batata', 'acabou'],
      ['Carne RAW', 'acabou'],
      ['Pão de Brioche', 'a_acabar'],
    ]);
  });

  it('sem nível definido, o item só avisa quando acaba', () => {
    expect(avisosDoEstoque([item('Queijo', 1, 0)], maputo)).toEqual([]);
    expect(avisosDoEstoque([item('Queijo', 0, 0)], maputo)).toHaveLength(1);
  });

  it('o que o site esconde conta como acabou, sem repetir o que a contagem já diz', () => {
    const avisos = juntarFaltasDoSite(avisosDoEstoque(items, maputo), ['carne raw', 'Pão de Brioche', 'Alface'], maputo);
    expect(avisos.map((aviso) => [aviso.nome, aviso.nivel])).toEqual([
      ['Alface', 'acabou'],
      ['Batata', 'acabou'],
      ['Carne RAW', 'acabou'],
      ['Pão de Brioche', 'acabou'],
    ]);
  });

  it('o pior estado dá a cor e o resumo conta os dois', () => {
    const avisos = avisosDoEstoque(items, maputo);
    expect(tomDosAvisos(avisos)).toBe('acabou');
    expect(tomDosAvisos(avisos.filter((aviso) => aviso.nivel === 'a_acabar'))).toBe('a_acabar');
    expect(tomDosAvisos([])).toBeNull();
    expect(contarAvisos(avisos)).toEqual({ acabou: 2, aAcabar: 1 });
    expect(resumoDosAvisos(avisos)).toBe('2 acabaram · 1 a acabar');
    expect(resumoDosAvisos(avisos.slice(1, 2))).toBe('1 acabou');
  });

  it('o título diz o item quando é um só', () => {
    const avisos = avisosDoEstoque(items, maputo);
    expect(tituloDoAviso(avisos.slice(2))).toBe('Está a acabar: Pão de Brioche');
    expect(tituloDoAviso(avisos.slice(1, 2))).toBe('Acabou: Carne RAW');
    expect(tituloDoAviso(avisos.slice(0, 2))).toBe('Acabaram 2 itens');
    expect(tituloDoAviso(avisos)).toBe('Estoque: 2 acabaram · 1 a acabar');
  });

  it('salta uma vez por item e por estado; passar de a acabar a acabou salta outra vez', () => {
    const aAcabar = avisosDoEstoque([item('Pão de Brioche', 8, 10)], maputo);
    expect(avisosPorMostrar(aAcabar, [])).toHaveLength(1);
    const vistos = marcarVistos([], aAcabar);
    expect(avisosPorMostrar(aAcabar, vistos)).toEqual([]);

    const acabou = avisosDoEstoque([item('Pão de Brioche', 0, 10)], maputo);
    expect(avisosPorMostrar(acabou, vistos)).toHaveLength(1);
  });

  it('o item que voltou a ter estoque esquece o aviso, para avisar da próxima vez', () => {
    const avisos = avisosDoEstoque([item('Pão de Brioche', 8, 10)], maputo);
    const vistos = marcarVistos([], avisos);
    expect(vistosQueValem(avisos, vistos)).toEqual(vistos);
    expect(vistosQueValem([], vistos)).toEqual([]);
  });

  it('a mesma coisa em lojas diferentes são dois avisos', () => {
    const daMatola = avisosDoEstoque([item('Carne RAW', 0)], { storeId: 'loja-matola', nome: 'Matola' });
    const deMaputo = avisosDoEstoque([item('Carne RAW', 0)], maputo);
    expect(chaveDoAviso(daMatola[0])).not.toBe(chaveDoAviso(deMaputo[0]));
  });

  it('guarda os vistos por aparelho e aguenta lixo no armazenamento', () => {
    const memoria = new Memoria();
    expect(lerVistos(memoria, 'pos:maputo')).toEqual([]);
    gravarVistos(memoria, 'pos:maputo', ['a', 'b']);
    expect(lerVistos(memoria, 'pos:maputo')).toEqual(['a', 'b']);
    expect(lerVistos(memoria, 'pos:matola')).toEqual([]);
    memoria.setItem('hs_estoque_avisos_vistos:pos:maputo', '{partido');
    expect(lerVistos(memoria, 'pos:maputo')).toEqual([]);
  });
});
