import { describe, it, expect } from 'vitest';
import { cpfValido, cnpjValido, mascaraCpf, documentoFormatado, documentoDaClinica } from '../../utils/documentoConta';

describe('documento da conta (CPF/CNPJ)', () => {
  it('valida CPF pelos dígitos verificadores', () => {
    expect(cpfValido('529.982.247-25')).toBe(true);
    expect(cpfValido('52998224724')).toBe(false);
    expect(cpfValido('111.111.111-11')).toBe(false);
    expect(cpfValido('123')).toBe(false);
  });

  it('valida CNPJ pelos dígitos verificadores', () => {
    expect(cnpjValido('11.222.333/0001-81')).toBe(true);
    expect(cnpjValido('11.222.333/0001-80')).toBe(false);
  });

  it('formata e identifica o tipo pelo tamanho', () => {
    expect(mascaraCpf('52998224725')).toBe('529.982.247-25');
    expect(documentoFormatado('52998224725')).toBe('CPF 529.982.247-25');
    expect(documentoFormatado('11222333000181')).toBe('CNPJ 11.222.333/0001-81');
  });

  it('impressos: CNPJ como sempre; conta CPF mostra CPF e conselho', () => {
    expect(documentoDaClinica({ cnpj: '11.222.333/0001-81' })).toBe('CNPJ: 11.222.333/0001-81');
    expect(documentoDaClinica({ cnpj: '', cpfResponsavel: '52998224725', conselho: 'CRM', registroConselho: '12345', ufConselho: 'SP' })).
    toBe('CPF: 529.982.247-25 · CRM 12345/SP');
    expect(documentoDaClinica({ cnpj: null, cpfResponsavel: null })).toBe('');
  });
});
