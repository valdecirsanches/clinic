// CPF/CNPJ da conta: validação e máscara (a conta de profissional autônomo usa CPF).

export const soDigitos = (v: string | null | undefined) => String(v || '').replace(/\D/g, '');

export function cpfValido(v: string | null | undefined): boolean {
  const d = soDigitos(v);
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return false;
  const dv = (n: number) => {
    let soma = 0;
    for (let i = 0; i < n; i++) soma += Number(d[i]) * (n + 1 - i);
    const r = soma * 10 % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
}

export function cnpjValido(v: string | null | undefined): boolean {
  const d = soDigitos(v);
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false;
  const calc = (n: number) => {
    const pesos = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const soma = pesos.reduce((s, p, i) => s + Number(d[i]) * p, 0);
    const r = soma % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return calc(12) === Number(d[12]) && calc(13) === Number(d[13]);
}

export function mascaraCpf(v: string) {
  const d = soDigitos(v).slice(0, 11);
  return d.replace(/^(\d{3})(\d)/, '$1.$2').replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d{1,2})$/, '.$1-$2');
}

export function mascaraCnpj(v: string) {
  const d = soDigitos(v).slice(0, 14);
  return d.replace(/^(\d{2})(\d)/, '$1.$2').replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d)/, '.$1/$2').replace(/(\d{4})(\d)/, '$1-$2');
}

/** "CPF 123.456.789-09" ou "CNPJ 12.345.678/0001-90" conforme o tamanho */
export function documentoFormatado(v: string | null | undefined): string {
  const d = soDigitos(v);
  if (d.length === 11) return `CPF ${mascaraCpf(d)}`;
  if (d.length === 14) return `CNPJ ${mascaraCnpj(d)}`;
  return v ? String(v) : '';
}

/**
 * Documento da clínica para impressos: "CNPJ: …" (como sempre) ou, na conta
 * de profissional autônomo, "CPF: … · CRM 12345/SP".
 */
export function documentoDaClinica(c: {cnpj?: string | null;cpfResponsavel?: string | null;conselho?: string | null;registroConselho?: string | null;ufConselho?: string | null;} | null | undefined): string {
  if (!c) return '';
  if (c.cnpj && soDigitos(c.cnpj)) return `CNPJ: ${c.cnpj}`;
  if (!c.cpfResponsavel) return '';
  const registro = c.conselho && c.registroConselho ? ` · ${c.conselho} ${c.registroConselho}${c.ufConselho ? `/${c.ufConselho}` : ''}` : '';
  return `CPF: ${mascaraCpf(c.cpfResponsavel)}${registro}`;
}
