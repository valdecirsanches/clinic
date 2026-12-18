// Regra de prazo e multa de cancelamento (igual à do servidor), sem dependências.

export interface PoliticaCancelamento {
  ativa: boolean;
  /** 'horas' = X horas antes; 'horario' = até HH:MM de N dia(s) antes */
  tipoPrazo?: 'horas' | 'horario';
  prazoHoras: number;
  diasAntes?: number;
  horarioLimite?: string;
  tipoValor: 'fixo' | 'percentual';
  valor: number;
  /** Falta (não comparecimento) cobra a mesma taxa. Padrão: sim. */
  cobrarFalta?: boolean;
  configurada?: boolean;
}

export const POLITICA_PADRAO: PoliticaCancelamento = { ativa: false, tipoPrazo: 'horas', prazoHoras: 24, diasAntes: 1, horarioLimite: '16:00', tipoValor: 'fixo', valor: 0, cobrarFalta: true };

export const formatarBRL = (v: number) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

export function valorDaMulta(p: PoliticaCancelamento, valorConsulta?: number | null): number {
  if (!p || !p.valor) return 0;
  if (p.tipoValor === 'percentual') return Math.round(Number(valorConsulta || 0) * p.valor) / 100;
  return p.valor;
}

export function descreverMulta(p: PoliticaCancelamento, valorConsulta?: number | null): string {
  const v = valorDaMulta(p, valorConsulta);
  if (p.tipoValor === 'percentual' && p.valor) return v > 0 ? `multa de ${p.valor}% do valor da consulta (${formatarBRL(v)})` : `multa de ${p.valor}% do valor da consulta`;
  return v > 0 ? `multa de ${formatarBRL(v)}` : 'multa';
}

const diasTexto = (n: number) => n === 0 ? 'do dia da consulta' : n === 1 ? 'do dia anterior à consulta' : `de ${n} dias antes da consulta`;

/** "com menos de 24 horas de antecedência" / "depois das 16:00 do dia anterior à consulta" */
export function descricaoPrazo(p: PoliticaCancelamento): string {
  if (p.tipoPrazo === 'horario') return `depois das ${p.horarioLimite || '16:00'} ${diasTexto(p.diasAntes ?? 1)}`;
  return `com menos de ${p.prazoHoras} horas de antecedência`;
}

/** Rótulo curto: "24h" / "até 16:00 do dia anterior" */
export function rotuloPrazo(p: PoliticaCancelamento): string {
  if (p.tipoPrazo === 'horario') {
    const n = p.diasAntes ?? 1;
    return `até ${p.horarioLimite || '16:00'} ${n === 0 ? 'do dia' : n === 1 ? 'do dia anterior' : `de ${n} dias antes`}`;
  }
  return `${p.prazoHoras}h`;
}

export function textoPolitica(p: PoliticaCancelamento): string {
  if (!p.ativa) return '';
  return `Desmarcações ${descricaoPrazo(p)} estão sujeitas a ${descreverMulta(p)}.`;
}

const instante = (data: string, horario: string) => Date.parse(`${String(data).slice(0, 10)}T${String(horario).slice(0, 5)}:00-03:00`);

/** Horas entre o cancelamento e a consulta (horário de Brasília). */
export function horasAntes(data: string, horario: string, canceladoEm: Date | number = Date.now()): number | null {
  const t = instante(data, horario);
  if (!Number.isFinite(t)) return null;
  return (t - (canceladoEm instanceof Date ? canceladoEm.getTime() : canceladoEm)) / 3600000;
}

/**
 * Cancelar neste instante fica fora do prazo? (mesma regra do servidor)
 * null = sem data/horário válidos. Consulta que já passou também conta como fora do prazo.
 */
export function cancelamentoForaDoPrazo(p: PoliticaCancelamento, data: string, horario: string, canceladoEm: number = Date.now()): boolean | null {
  const inst = instante(data, horario);
  if (!Number.isFinite(inst)) return null;
  if (p.tipoPrazo === 'horario') {
    const d = new Date(Date.parse(`${String(data).slice(0, 10)}T12:00:00Z`) - (p.diasAntes ?? 1) * 86400000).toISOString().slice(0, 10);
    const limite = Math.min(Date.parse(`${d}T${p.horarioLimite || '16:00'}:00-03:00`), inst);
    return canceladoEm > limite;
  }
  return (inst - canceladoEm) / 3600000 < p.prazoHoras;
}

