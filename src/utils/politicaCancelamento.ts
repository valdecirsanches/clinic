// Prazo e multa de cancelamento da clínica (a mesma regra do servidor).
import { useCallback, useEffect, useState } from 'react';
import { API_BASE_URL } from '../config/api';

export interface PoliticaCancelamento {
  ativa: boolean;
  prazoHoras: number;
  tipoValor: 'fixo' | 'percentual';
  valor: number;
  configurada?: boolean;
}

export const POLITICA_PADRAO: PoliticaCancelamento = { ativa: false, prazoHoras: 24, tipoValor: 'fixo', valor: 0 };
const CHAVE_LOCAL = 'agenda_politica_cancelamento'; // versão antiga, só no navegador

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

export function textoPolitica(p: PoliticaCancelamento): string {
  if (!p.ativa) return '';
  return `Desmarcações com menos de ${p.prazoHoras} horas de antecedência estão sujeitas a ${descreverMulta(p)}.`;
}

/** Horas entre o cancelamento e a consulta (horário de Brasília). */
export function horasAntes(data: string, horario: string, canceladoEm: Date | number = Date.now()): number | null {
  const t = Date.parse(`${String(data).slice(0, 10)}T${String(horario).slice(0, 5)}:00-03:00`);
  if (!Number.isFinite(t)) return null;
  return (t - (canceladoEm instanceof Date ? canceladoEm.getTime() : canceladoEm)) / 3600000;
}

function lerLocal(): PoliticaCancelamento | null {
  try {
    const raw = localStorage.getItem(CHAVE_LOCAL);
    if (!raw) return null;
    const p = JSON.parse(raw);
    const valor = Number(p.valorTaxa) || 0;
    return { ativa: valor > 0, prazoHoras: Number(p.prazoHoras) || 24, tipoValor: 'fixo', valor };
  } catch {
    return null;
  }
}

/**
 * Política da clínica, lida do servidor. Se a clínica ainda não tem uma e este
 * navegador tem a configuração antiga (localStorage), o administrador a leva
 * para o servidor automaticamente.
 */
export function usePoliticaCancelamento(clinicaId?: string, podeEditar = false) {
  const [politica, setPolitica] = useState<PoliticaCancelamento>(POLITICA_PADRAO);
  const [carregada, setCarregada] = useState(false);

  const salvar = useCallback(async (nova: PoliticaCancelamento) => {
    if (!clinicaId) return null;
    const r = await fetch(`${API_BASE_URL}/api/politica-cancelamento`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clinicaId, ...nova })
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Não foi possível salvar.');
    setPolitica(d);
    try {
      localStorage.removeItem(CHAVE_LOCAL);
    } catch {

      // sem localStorage
    }
    return d as PoliticaCancelamento;
  }, [clinicaId]);

  useEffect(() => {
    if (!clinicaId) return;
    let vivo = true;
    fetch(`${API_BASE_URL}/api/politica-cancelamento?clinicaId=${encodeURIComponent(clinicaId)}`).
    then((r) => r.ok ? r.json() : null).
    then(async (d) => {
      if (!vivo || !d) return;
      const local = lerLocal();
      if (!d.configurada && local && podeEditar) {
        try {
          await salvar(local);
          return;
        } catch {

          // segue com o que veio do servidor
        }
      }
      setPolitica(d);
    }).
    catch(() => {}).
    finally(() => vivo && setCarregada(true));
    return () => {vivo = false;};
  }, [clinicaId, podeEditar, salvar]);

  return { politica, carregada, salvar };
}
