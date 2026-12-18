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

  it('desligada ou sem data: nada a fazer', () => {
    expect(pol.avaliarCancelamento({ ...politica, ativa: false }, consulta, em('2026-12-20T13:00:00-03:00')).aplica).toBe(false);
    expect(pol.avaliarCancelamento(politica, { id: 'x', data: '', horario: '' }).aplica).toBe(false);
  });

  it('cancelar DEPOIS do horário da consulta também é fora do prazo (mesma regra), e o aviso fala que o horário passou', () => {
    const a = pol.avaliarCancelamento(politica, consulta, em('2026-12-20T15:00:00-03:00'));
    expect(a.aplica).toBe(true); expect(a.horasRestantes).toBeLessThan(0);
    expect(pol.mensagemAvisoMulta(consulta, a, 'Ana')).toContain('o horário já passou');
    const ph = { ativa: true, tipoPrazo: 'horario', diasAntes: 1, horarioLimite: '16:30', tipoValor: 'fixo', valor: 50 };
    const manha = { id: 'c3', data: '2026-12-18', horario: '08:30', valor: 200 }; // caso real: respondeu "2" às 11:27
    expect(pol.avaliarCancelamento(ph, manha, em('2026-12-18T11:27:00-03:00')).aplica).toBe(true);
    expect(pol.avaliarCancelamento(ph, manha, em('2026-12-17T16:29:00-03:00')).aplica).toBe(false);
  });

  it('normaliza a configuração (valores inválidos e o formato antigo do navegador)', () => {
    expect(pol.normalizar({ prazoHoras: -5, valor: 'abc' })).toMatchObject({ ativa: false, tipoPrazo: 'horas', prazoHoras: 24, tipoValor: 'fixo', valor: 0 });
    expect(pol.normalizar({ prazoHoras: 12, valorTaxa: 30 })).toMatchObject({ ativa: true, prazoHoras: 12, tipoValor: 'fixo', valor: 30 });
    expect(pol.normalizar({ ativa: true, tipoValor: 'percentual', valor: 250 }).valor).toBe(100);
  });
});

describe('prazo por horário ("até 16:00 do dia anterior")', () => {
  const porHorario = { ativa: true, tipoPrazo: 'horario', diasAntes: 1, horarioLimite: '16:00', tipoValor: 'fixo', valor: 50 };
  const segunda = { id: 'c2', data: '2026-12-21', horario: '09:00', valor: 200 };

  it('até 15:59 do dia anterior não tem multa; a partir de 16:01 tem', () => {
    expect(pol.avaliarCancelamento(porHorario, segunda, em('2026-12-20T15:59:00-03:00')).aplica).toBe(false);
    const a = pol.avaliarCancelamento(porHorario, segunda, em('2026-12-20T16:01:00-03:00'));
    expect(a.aplica).toBe(true);
    expect(a.limite).toBe('2026-12-20T19:00:00.000Z');
    expect(a.valorMulta).toBe(50);
  });

  it('vale mesmo faltando mais de 24 horas (consulta à tarde)', () => {
    const tarde = { ...segunda, horario: '18:00' };
    // 20/12 17:00 → faltam 25h, mas já passou das 16:00 do dia anterior
    expect(pol.avaliarCancelamento(porHorario, tarde, em('2026-12-20T17:00:00-03:00')).aplica).toBe(true);
  });

  it('textos: aviso, variável e etiqueta da consulta', () => {
    const a = pol.avaliarCancelamento(porHorario, segunda, em('2026-12-20T18:00:00-03:00'));
    expect(pol.textoPolitica(porHorario)).toBe('Desmarcações depois das 16:00 do dia anterior à consulta estão sujeitas a multa de R$\u00a050,00.');
    expect(pol.mensagemAvisoMulta(segunda, a, 'Ana')).toContain('depois das 16:00 do dia anterior à consulta');
    expect(pol.rotuloTaxa(a)).toBe('FORA DO PRAZO (até 16:00 do dia anterior) - Taxa de cancelamento: R$\u00a050,00');
  });

  it('no próprio dia e com 2 dias de antecedência', () => {
    expect(pol.descricaoPrazo({ ...porHorario, diasAntes: 0, horarioLimite: '07:00' })).toBe('depois das 07:00 do dia da consulta');
    expect(pol.avaliarCancelamento({ ...porHorario, diasAntes: 2 }, segunda, em('2026-12-19T16:30:00-03:00')).aplica).toBe(true);
    expect(pol.avaliarCancelamento({ ...porHorario, diasAntes: 2 }, segunda, em('2026-12-19T15:30:00-03:00')).aplica).toBe(false);
  });

  it('normaliza horário inválido e mantém o padrão por horas', () => {
    expect(pol.normalizar({ tipoPrazo: 'horario', horarioLimite: '25:99', diasAntes: 99 })).toMatchObject({ tipoPrazo: 'horario', horarioLimite: '16:00', diasAntes: 1 });
    expect(pol.normalizar({}).tipoPrazo).toBe('horas');
  });

  it('a tela calcula igual ao servidor', async () => {
    const front = await import('../../utils/regraCancelamento');
    for (const t of ['2026-12-20T15:59:00-03:00', '2026-12-20T16:01:00-03:00', '2026-12-21T08:00:00-03:00']) {
      expect(front.cancelamentoForaDoPrazo(porHorario as any, segunda.data, segunda.horario, em(t)), t).toBe(pol.avaliarCancelamento(porHorario, segunda, em(t)).aplica);
    }
    expect(front.textoPolitica(porHorario as any)).toBe(pol.textoPolitica(porHorario));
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

  it('reconhece o pedido espontâneo de cancelamento (e ignora o resto)', () => {
    for (const t of ['quero cancelar minha consulta', 'Preciso DESMARCAR', 'pode cancelar a consulta de amanhã?', 'cancelamento']) expect(wa.ehPedidoDeCancelamento(t), t).toBe(true);
    for (const t of ['bom dia', 'não', 'qual o endereço?', 'sim']) expect(wa.ehPedidoDeCancelamento(t), t).toBe(false);
  });

  it('entende a resposta do paciente', () => {
    for (const t of ['Sim', 'SIM!', 'pode cancelar', 'cancela mesmo assim', 'sim, pode cancelar']) expect(wa.classificarResposta(t), t).toBe('cancelar');
    for (const t of ['Não', 'nao', 'manter', 'Não quero cancelar', 'vou comparecer']) expect(wa.classificarResposta(t), t).toBe('manter');
    for (const t of ['qual o valor?', 'oi', '']) expect(wa.classificarResposta(t), t).toBeNull();
  });
});

describe('consulta cujo horário já passou', () => {
  const base = { id: 'c1', data: '2026-12-18', horario: '09:00' };
  const ts = (iso: string) => Date.parse(iso);
  it('reconhece horário passado e futuro (horário de Brasília)', () => {
    expect(wa.consultaJaPassou(base, ts('2026-12-18T11:58:00-03:00'))).toBe(true);
    expect(wa.consultaJaPassou(base, ts('2026-12-18T08:59:00-03:00'))).toBe(false);
    expect(wa.consultaJaPassou({ id: 'x', data: '', horario: '' })).toBe(false);
  });
  it('mensagem não oferece cancelar', () => {
    const m = wa.mensagemJaPassou(base, 'VALDECIR SANCHES');
    expect(m).toContain('18/12/2026 às 09:00');
    expect(m).toContain('já passou');
    expect(m).not.toMatch(/SIM|NÃO/);
  });
  it('antesDeCancelar recusa sem cancelar, avisa e encerra o diálogo', async () => {
    const enviadas: string[] = [];
    let encerrou = false;
    const db = { get: (_s: string, _a: unknown[], cb: (e: null, r: unknown) => void) => cb(null, { ...base, data: '2020-01-01' }), run: (_s: string, _a: unknown[], cb: (e: null) => void) => cb(null) };
    const r = await wa.antesDeCancelar({ db, consulta: { id: 'c1' }, nome: 'Ana', enviar: async (m: string) => {enviadas.push(m);}, encerrar: () => {encerrou = true;} });
    expect(r.parar).toBe(true);
    expect(enviadas[0]).toContain('já passou');
    expect(encerrou).toBe(true);
  });
});

describe('taxa por falta (não comparecimento)', () => {
  const pol10 = pol.normalizar({ ativa: true, tipoPrazo: 'horario', diasAntes: 1, horarioLimite: '16:30', tipoValor: 'fixo', valor: 50 });
  const consulta = { id: 'c1', data: '2026-12-18', horario: '09:00', profissional: 'AMANDA', pacienteNome: 'VALDECIR SANCHES' };
  it('cobrar falta vem ligado por padrão e pode ser desligado', () => {
    expect(pol10.cobrarFalta).toBe(true);
    expect(pol.normalizar({ ativa: true, valor: 50, cobrarFalta: false }).cobrarFalta).toBe(false);
  });
  it('avalia a falta com o mesmo valor da política', () => {
    const a = pol.avaliarFalta(pol10, consulta);
    expect(a.aplica).toBe(true);
    expect(a.valorMulta).toBe(50);
    expect(pol.rotuloTaxa(a)).toBe('FALTA - Taxa de falta: R$\u00a050,00');
    expect(pol.avaliarFalta({ ...pol10, cobrarFalta: false }, consulta).aplica).toBe(false);
    expect(pol.avaliarFalta({ ...pol10, ativa: false }, consulta).aplica).toBe(false);
  });
  it('mensagem ao paciente informa a falta e a taxa, sem oferecer cancelar', () => {
    const m = pol.mensagemFalta(consulta, { valorMulta: 50 }, 'VALDECIR SANCHES');
    expect(m).toContain('VALDECIR');
    expect(m).toContain('*falta*');
    expect(m).toContain('18/12/2026 às 09:00');
    expect(m).toContain('R$\u00a050,00');
    expect(m).not.toMatch(/SIM|NÃO/);
  });
});
