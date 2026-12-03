/**
 * Ditado curto para campos de busca ("Maria da Silva"), igual ao Inno: usa o
 * reconhecimento de voz do próprio navegador (Chrome/Edge), em pt-BR. Não
 * passa pelo servidor nem usa OpenAI/ElevenLabs: funciona em qualquer
 * clínica, com ou sem o assistente, e não tem custo.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { limparTextoBusca } from '../utils/textoBusca';

export { limparTextoBusca };

export type EstadoDitado = 'parado' | 'ouvindo';

const OUTRO_NAVEGADOR = 'Para pesquisar por voz, abra o sistema no Google Chrome ou no Microsoft Edge. ' +
'Em qualquer navegador no Windows: clique na busca e aperte Windows + H.';

function classeReconhecimento(): any {
  if (typeof window === 'undefined') return null;
  const w = window as any;
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

let ehBrave = false;
try {
  (navigator as any).brave?.isBrave?.().then((b: boolean) => {ehBrave = !!b;});
} catch {

  // não é o Brave
}

export function useDitadoBusca(
onTexto: (texto: string) => void,
onAviso?: (msg: string | null) => void)
{
  const [estado, setEstado] = useState<EstadoDitado>('parado');
  const rec = useRef<any>(null);
  const ouviu = useRef(false);
  const onTextoRef = useRef(onTexto);
  onTextoRef.current = onTexto;
  const avisoRef = useRef(onAviso);
  avisoRef.current = onAviso;
  const avisar = (m: string | null) => avisoRef.current?.(m);

  const parar = useCallback(() => {
    const r = rec.current;
    rec.current = null;
    try {
      r?.abort();
    } catch {

      // já parou
    }
    setEstado('parado');
  }, []);

  useEffect(() => () => parar(), [parar]);

  const alternar = useCallback(() => {
    if (rec.current) {parar();avisar(null);return;}
    const Reconhecimento = classeReconhecimento();
    if (!Reconhecimento || ehBrave) {
      avisar((ehBrave ?
      'O Brave não transforma fala em texto. ' :
      'Este navegador não tem reconhecimento de voz. ') + OUTRO_NAVEGADOR);
      return;
    }
    const r = new Reconhecimento();
    r.lang = 'pt-BR';
    r.continuous = false;
    r.interimResults = true;
    r.maxAlternatives = 1;
    ouviu.current = false;

    r.onresult = (ev: any) => {
      let texto = '';
      let final = false;
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        texto += ev.results[i][0].transcript;
        if (ev.results[i].isFinal) final = true;
      }
      const limpo = limparTextoBusca(texto);
      if (!limpo) return;
      ouviu.current = true;
      avisar(`🎙 ${limpo}`);
      if (final) {
        onTextoRef.current(limpo);
        setTimeout(() => avisar(null), 1200);
      }
    };
    r.onerror = (ev: any) => {
      const erro = ev?.error;
      if (erro === 'no-speech' || erro === 'aborted') return;
      parar();
      if (erro === 'not-allowed' || erro === 'service-not-allowed') {
        avisar('O microfone está bloqueado para este site. Clique no cadeado ao lado do endereço, em "Microfone", e escolha "Permitir".');
      } else if (erro === 'network') {
        avisar('O navegador não conseguiu falar com o serviço de reconhecimento de voz. ' + OUTRO_NAVEGADOR);
      } else if (erro === 'audio-capture') {
        avisar('Microfone não encontrado. Confira se ele está ligado e escolhido no computador.');
      }
    };
    r.onend = () => {
      if (rec.current !== r) return; // parado pelo clique ou por erro
      rec.current = null;
      setEstado('parado');
      if (!ouviu.current) avisar('Não ouvi nada. Clique no microfone e fale o nome do paciente.');
    };
    try {
      r.start();
      rec.current = r;
      setEstado('ouvindo');
      avisar('🎙 Fale o nome, o CPF ou o telefone do paciente…');
    } catch {
      parar();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parar]);

  return { disponivel: true, estado, alternar };
}
