// Texto falado → termo de busca de paciente (sem dependências: testável no Node).

/** "Pesquisar paciente Maria da Silva." → "Maria da Silva"; CPF/telefone falado → só dígitos */
export function limparTextoBusca(bruto: string): string {
  let t = String(bruto || '').replace(/[.!?…]+$/g, '').replace(/\s+/g, ' ').trim();
  t = t.replace(/^(?:(?:pesquis|procur|busc)(?:ar|a|e)\s+)?(?:(?:o|a|os|as|pel[oa])\s+)?(?:paciente|pacientes)\s+/i, '').
  replace(/^(?:pesquis|procur|busc)(?:ar|a|e)\s+(?:(?:o|a|pel[oa])\s+)?/i, '');
  if (/^[\d\s.\-()/]+$/.test(t)) return t.replace(/\D/g, '');
  return t.replace(/^["“]|["”]$/g, '').trim();
}
