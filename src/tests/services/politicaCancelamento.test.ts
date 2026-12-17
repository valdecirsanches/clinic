/**
 * Multa por cancelamento fora do prazo: regra da política, mensagens do robô
 * e leitura das respostas SIM/NÃO do paciente.
 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const pol = require('../../server/services/politicaCancelamento');
const wa = require('../../server/services/multaWhatsapp');

const politica = { ativa: true, prazoHoras: 24, tipoValor: 'fixo', valor: 50 };
// Consulta em 20/12/2026 às 14:00 (Brasília) = 17:00 UTC
const consulta = { id: 'c1', data: '2026-12-20', horario: '14:00', valor: 200 };
const em = (iso: string) => Date.parse(iso);

describe('avaliarCancelamento', () => {
  it('dentro do prazo: sem multa', () => {
    const a = pol.avaliarCancelamento(politica, consulta, em('2026-12-19T10:00:00-03:00')); // 28h antes
    expect(a.aplica).toBe(false);
    expect(a.foraDoPrazo).toBe(false);
  });

  it('fora do prazo: multa fixa', () => {
    const a = pol.avaliarCancelamento(politica, consulta, em('2026-12-20T11:00:00-03:00')); // 3h antes
    expect(a.aplica).toBe(true);
    expect(Math.round(a.horasRestantes)).toBe(3);
    expect(a.valorMulta).toBe(50);
    expect(a.descricaoMulta).toBe('multa de R$\u00a050,00');
  });

  it('usa o horário de Brasília, mesmo com o servidor em UTC', () => {
    // 23:30 de 19/12 em Brasília = 02:30 UTC de 20/12; faltam 14h30
    const a = pol.avaliarCancelamento(politica, consulta, em('2026-12-20T02:30:00Z'));
    expect(a.horasRestantes).toBeCloseTo(14.5, 5);
  });

  it('percentual do valor da consulta', () => {
    const a = pol.avaliarCancelamento({ ...politica, tipoValor: 'percentual', valor: 30 }, consulta, em('2026-12-20T12:00:00-03:00'));
    expect(a.valorMulta).toBe(60);
    expect(a.descricaoMulta).toContain('30% do valor da consulta');
  });

  it('desligada, consulta já passada ou sem data: nada a fazer', () => {
    expect(pol.avaliarCancelamento({ ...politica, ativa: false }, consulta, em('2026-12-20T13:00:00-03:00')).aplica).toBe(false);
    expect(pol.avaliarCancelamento(politica, consulta, em('2026-12-20T15:00:00-03:00')).aplica).toBe(false);
    expect(pol.avaliarCancelamento(politica, { id: 'x', data: '', horario: '' }).aplica).toBe(false);
  });

  it('normaliza a configuração (valores inválidos e o formato antigo do navegador)', () => {
    expect(pol.normalizar({ prazoHoras: -5, valor: 'abc' })).toEqual({ ativa: false, prazoHoras: 24, tipoValor: 'fixo', valor: 0 });
    expect(pol.normalizar({ prazoHoras: 12, valorTaxa: 30 })).toEqual({ ativa: true, prazoHoras: 12, tipoValor: 'fixo', valor: 30 });
    expect(pol.normalizar({ ativa: true, tipoValor: 'percentual', valor: 250 }).valor).toBe(100);
  });
});

describe('mensagens do robô', () => {
  it('aviso com data, tempo restante, multa e SIM/NÃO', () => {
    const a = pol.avaliarCancelamento(politica, consulta, em('2026-12-20T11:00:00-03:00'));
    const msg = pol.mensagemAvisoMulta(consulta, a, 'Maria da Silva');
    expect(msg).toContain('Maria');
    expect(msg).toContain('20/12/2026 às 14:00');
    expect(msg).toContain('faltam cerca de 3 horas');
    expect(msg).toContain('24 horas');
    expect(msg).toContain('R$');
    expect(msg).toMatch(/SIM.*NÃO/s);
  });

  it('arredonda o tempo que falta (2h50 → cerca de 3 horas)', () => {
    expect(pol.falarTempo(2.84)).toBe('cerca de 3 horas');
    expect(pol.falarTempo(0.5)).toBe('30 minutos');
  });

  it('variável {politicaCancelamento}', () => {
    expect(pol.textoPolitica(politica)).toBe('Desmarcações com menos de 24 horas de antecedência estão sujeitas a multa de R$\u00a050,00.');
    expect(pol.textoPolitica({ ...politica, ativa: false })).toBe('');
  });

  it('entende a resposta do paciente', () => {
    for (const t of ['Sim', 'SIM!', 'pode cancelar', 'cancela mesmo assim', 'sim, pode cancelar']) expect(wa.classificarResposta(t), t).toBe('cancelar');
    for (const t of ['Não', 'nao', 'manter', 'Não quero cancelar', 'vou comparecer']) expect(wa.classificarResposta(t), t).toBe('manter');
    for (const t of ['qual o valor?', 'oi', '']) expect(wa.classificarResposta(t), t).toBeNull();
  });
});
