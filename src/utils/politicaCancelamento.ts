// Prazo e multa de cancelamento da clínica (a mesma regra do servidor).
import { useCallback, useEffect, useState } from 'react';
import { API_BASE_URL } from '../config/api';

export * from './regraCancelamento';
import { POLITICA_PADRAO, type PoliticaCancelamento } from './regraCancelamento';

const CHAVE_LOCAL = 'agenda_politica_cancelamento'; // versão antiga, só no navegador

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
