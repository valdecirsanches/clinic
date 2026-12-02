/**
 * "Abrir a tela X já na seção Y" — usado pelo assistente ("abre as
 * configurações do WhatsApp"). Quem navega chama pedirSecao(tela, secao); a
 * tela de destino usa useAbrirSecao(tela, abrir), que pega o pedido mesmo se
 * ela montar depois do aviso (a navegação troca de página e a tela ainda nem
 * existia quando o pedido foi feito).
 */
import { useEffect } from 'react';

const EVENTO = 'easyclin:abrir-secao';
const VALIDADE_MS = 15000;

let pendente: {tela: string;secao: string;em: number;} | null = null;

export function pedirSecao(tela: string, secao: string) {
  pendente = { tela, secao, em: Date.now() };
  window.dispatchEvent(new CustomEvent(EVENTO, { detail: { tela, secao } }));
}

export function useAbrirSecao(tela: string, abrir: (secao: string) => void) {
  useEffect(() => {
    if (pendente && pendente.tela === tela && Date.now() - pendente.em < VALIDADE_MS) {
      const { secao } = pendente;
      pendente = null;
      abrir(secao);
    }
    const ouvir = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (d && d.tela === tela && d.secao) {
        pendente = null;
        abrir(String(d.secao));
      }
    };
    window.addEventListener(EVENTO, ouvir);
    return () => window.removeEventListener(EVENTO, ouvir);
  }, [tela, abrir]);
}
