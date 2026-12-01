/**
 * DMED (server/services/dmed.js): quem pagou, quem foi atendido, pendências e
 * o arquivo no leiaute do PGD Dmed.
 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const dmed = require('../../server/services/dmed');

// CPFs válidos (gerados para teste)
const CPF_ANA = '52998224725';
const CPF_JOAO = '11144477735';
const CPF_MAE = '39053344705';
const CNPJ = '11222333000181';

const pacientes = [
{ id: 'ana', nome: 'Ana Souza', cpf: '529.982.247-25', dataNascimento: '1980-05-10' },
{ id: 'filho', nome: 'Pedro Souza', cpf: '', dataNascimento: '2015-08-20', titularId: 'ana' },
{ id: 'joao', nome: 'João Lima', cpf: CPF_JOAO, dataNascimento: '1975-01-02' },
{ id: 'bebe', nome: 'Bia Costa', cpf: '', dataNascimento: '2024-02-01', nomeResponsavel: 'Carla Costa', cpfResponsavel: CPF_MAE },
{ id: 'semcpf', nome: 'Sem Documento', cpf: '', dataNascimento: '' },
{ id: 'cpfruim', nome: 'Cpf Errado', cpf: '12345678900', dataNascimento: '1990-01-01' }];


const recebimentos = [
{ id: 'r1', pacienteId: 'ana', valor: 150, dataPagamento: '2026-03-10', origem: 'recibo' },
{ id: 'r2', pacienteId: 'ana', valor: 49.9, dataPagamento: '2026-04-01', origem: 'parcela' },
{ id: 'r3', pacienteId: 'filho', valor: 200, dataPagamento: '10/06/2026', origem: 'recibo' },
{ id: 'r4', pacienteId: 'joao', valor: 1000, dataPagamento: '2026-12-31T22:00:00Z', origem: 'parcela' },
{ id: 'r5', pacienteId: 'bebe', valor: 80, dataPagamento: '2026-07-07', origem: 'recibo' },
{ id: 'r6', pacienteId: 'semcpf', valor: 60, dataPagamento: '2026-01-15', origem: 'recibo' },
{ id: 'r7', pacienteId: 'cpfruim', valor: 70, dataPagamento: '2026-01-16', origem: 'recibo' },
{ id: 'r8', pacienteId: 'ana', valor: 999, dataPagamento: '2025-12-31', origem: 'recibo' }, // outro ano
{ id: 'r9', pacienteId: 'sumiu', valor: 10, dataPagamento: '2026-02-02', origem: 'recibo' }];


describe('validações de documento', () => {
  it('CPF e CNPJ com dígitos verificadores', () => {
    expect(dmed.cpfValido('529.982.247-25')).toBe(true);
    expect(dmed.cpfValido('12345678900')).toBe(false);
    expect(dmed.cpfValido('11111111111')).toBe(false);
    expect(dmed.cnpjValido(CNPJ)).toBe(true);
    expect(dmed.cnpjValido('11222333000180')).toBe(false);
  });

  it('datas e valores', () => {
    expect(dmed.lerData('2026-03-05')).toEqual({ ano: 2026, data: '20260305' });
    expect(dmed.lerData('05/03/2026')).toEqual({ ano: 2026, data: '20260305' });
    expect(dmed.lerData('')).toBeNull();
    expect(dmed.centavos(49.9)).toBe(4990);
    expect(dmed.centavos('1.234,56')).toBe(123456);
    expect(dmed.texto('ação | teste\n😀', 60)).toBe('AÇÃO TESTE');
  });
});

describe('montarDeclaracao', () => {
  const d = dmed.montarDeclaracao({ ano: 2026, pacientes, recebimentos });

  it('agrupa por quem pagou, em ordem de CPF', () => {
    expect(d.responsaveis.map((r) => r.cpf)).toEqual([CPF_JOAO, CPF_MAE, CPF_ANA].sort());
  });

  it('paciente que paga por si: benefício próprio, somando recibo e parcela', () => {
    const ana = d.responsaveis.find((r) => r.cpf === CPF_ANA);
    expect(ana.valorProprio).toBe(19990);
    const joao = d.responsaveis.find((r) => r.cpf === CPF_JOAO);
    expect(joao.valorProprio).toBe(100000);
    expect(joao.beneficiarios).toEqual([]);
  });

  it('dependente sem CPF: pago pelo titular, beneficiário com data de nascimento', () => {
    const ana = d.responsaveis.find((r) => r.cpf === CPF_ANA);
    expect(ana.beneficiarios).toEqual([{ cpf: '', nascimento: '20150820', nome: 'Pedro Souza', valor: 20000 }]);
  });

  it('paciente com responsável: pago pelo responsável', () => {
    const mae = d.responsaveis.find((r) => r.cpf === CPF_MAE);
    expect(mae.nome).toBe('Carla Costa');
    expect(mae.valorProprio).toBe(0);
    expect(mae.beneficiarios[0]).toMatchObject({ nome: 'Bia Costa', nascimento: '20240201', valor: 8000 });
  });

  it('pendências: sem CPF, CPF inválido e paciente apagado ficam fora e são explicadas', () => {
    const motivos = d.pendencias.map((p) => `${p.pacienteNome}: ${p.motivo}`);
    expect(motivos.some((m) => m.startsWith('Sem Documento') && /Falta o CPF/.test(m))).toBe(true);
    expect(motivos.some((m) => m.startsWith('Cpf Errado') && /inválido/.test(m))).toBe(true);
    expect(motivos.some((m) => /não existe mais/.test(m))).toBe(true);
    expect(d.totais.valorPendente).toBe(6000 + 7000 + 1000);
  });

  it('outro ano não entra; totais batem', () => {
    expect(d.totais.recebimentos).toBe(8);
    expect(d.totais.valorDeclarado + d.totais.valorPendente).toBe(d.totais.valor);
    expect(d.totais.porOrigem).toEqual({ recibo: 15000 + 20000 + 8000 + 6000 + 7000 + 1000, parcela: 4990 + 100000 });
  });
});

describe('gerarArquivo (leiaute do PGD Dmed)', () => {
  const d = dmed.montarDeclaracao({ ano: 2026, pacientes, recebimentos });
  const cab = {
    anoCalendario: 2026, cnpj: '11.222.333/0001-81', nomeEmpresarial: 'Clínica Exemplo Ltda', cnes: '1234567',
    cpfResponsavelCnpj: CPF_ANA, respo: { cpf: CPF_JOAO, nome: 'João Lima', ddd: '11', telefone: '98888-7777', email: 'joao@ex.com' }
  };

  it('cabeçalho válido não tem erros; com erros, explica cada um', () => {
    expect(dmed.validarCabecalho(cab)).toEqual([]);
    const erros = dmed.validarCabecalho({ ...cab, cnpj: '123', respo: { ...cab.respo, ddd: '1' }, retificadora: true });
    expect(erros.join(' ')).toMatch(/CNPJ/);
    expect(erros.join(' ')).toMatch(/DDD/);
    expect(erros.join(' ')).toMatch(/recibo/);
  });

  it('estrutura: Dmed, RESPO, DECPJ, PSS, RPPSS/BRPPSS, FIMDmed; tudo terminado em "|" e CRLF', () => {
    const txt = dmed.gerarArquivo(cab, d);
    const linhas = txt.split('\r\n').filter(Boolean);
    expect(txt.endsWith('\r\n')).toBe(true);
    expect(linhas.every((l) => l.endsWith('|'))).toBe(true);
    expect(linhas[0]).toBe('Dmed|2027|2026|N|||');
    expect(linhas[1]).toBe(`RESPO|${CPF_JOAO}|JOÃO LIMA|11|988887777|||joao@ex.com|`);
    expect(linhas[2]).toBe(`DECPJ|${CNPJ}|CLÍNICA EXEMPLO LTDA|1||1234567|${CPF_ANA}|N|||`);
    expect(linhas[3]).toBe('PSS|');
    expect(linhas.at(-1)).toBe('FIMDmed|');
    const corpo = linhas.slice(4, -1);
    expect(corpo).toEqual([
    `RPPSS|${CPF_JOAO}|JOÃO LIMA|100000|`,
    `RPPSS|${CPF_MAE}|CARLA COSTA||`,
    'BRPPSS||20240201|BIA COSTA|8000|',
    `RPPSS|${CPF_ANA}|ANA SOUZA|19990|`,
    'BRPPSS||20150820|PEDRO SOUZA|20000|']);

  });

  it('retificadora leva o número do recibo', () => {
    const txt = dmed.gerarArquivo({ ...cab, retificadora: true, numeroRecibo: '1234.5678.9012' }, d);
    expect(txt.split('\r\n')[0]).toBe('Dmed|2027|2026|S|123456789012||');
  });

  it('planilha de conferência traz os valores e as pendências', () => {
    const csv = dmed.gerarConferenciaCsv(d);
    expect(csv).toMatch(/"o próprio \(benefício próprio\)";"1\.000,00"/);
    expect(csv).toMatch(/PENDÊNCIAS/);
  });
});
