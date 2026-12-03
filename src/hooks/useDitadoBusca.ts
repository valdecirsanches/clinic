/**
 * Ditado curto para campos de busca ("Maria da Silva"): grava, para sozinho
 * quando a pessoa termina de falar e devolve o texto transcrito pelo mesmo
 * serviço de voz do assistente (só existe com o assistente ativo na clínica).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { API_BASE_URL } from '../config/api';
import { assistenteApi } from '../utils/assistenteApi';
import { limparTextoBusca } from '../utils/textoBusca';

export { limparTextoBusca };

export type EstadoDitado = 'parado' | 'ouvindo' | 'entendendo';

const MAX_MS = 8000;
const SILENCIO_FIM_MS = 1200; // depois de falar, 1,2 s calado = terminou
const SILENCIO_INICIO_MS = 4000; // não falou nada: desiste
const LIMIAR = 0.02;

function lerSessao(): {clinicaId: string;usuarioId: string;} | null {
  try {
    const s = JSON.parse(localStorage.getItem('sessao') || 'null');
    const clinicaId = s?.clinicaAtual?.id;
    const usuarioId = s?.usuario?.id;
    return clinicaId && usuarioId ? { clinicaId, usuarioId } : null;
  } catch {
    return null;
  }
}

// Uma consulta de ativação por clínica, compartilhada por todos os botões.
const cache = new Map<string, {em: number;p: Promise<boolean>;}>();
if (typeof window !== 'undefined') window.addEventListener('assistente-ativacao', () => cache.clear());

function vozDisponivel(clinicaId: string): Promise<boolean> {
  const c = cache.get(clinicaId);
  if (c && Date.now() - c.em < 5 * 60000) return c.p;
  const p = fetch(`${API_BASE_URL}/api/assistente/ativacao?clinicaId=${encodeURIComponent(clinicaId)}`).
  then((r) => r.ok ? r.json() : null).
  then((d) => Boolean(d?.ativo && d?.voz)).
  catch(() => false);
  cache.set(clinicaId, { em: Date.now(), p });
  return p;
}


function escolherMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  return ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((m) => MediaRecorder.isTypeSupported(m)) || '';
}

function paraBase64(blob: Blob): Promise<string> {
  return new Promise((ok, falha) => {
    const l = new FileReader();
    l.onload = () => ok(String(l.result).split(',')[1] || '');
    l.onerror = () => falha(l.error);
    l.readAsDataURL(blob);
  });
}

export function useDitadoBusca(onTexto: (texto: string) => void, onErro?: (msg: string) => void) {
  const [disponivel, setDisponivel] = useState(false);
  const [estado, setEstado] = useState<EstadoDitado>('parado');
  const parar = useRef<() => void>(() => {});
  const onTextoRef = useRef(onTexto);
  onTextoRef.current = onTexto;
  const onErroRef = useRef(onErro);
  onErroRef.current = onErro;

  useEffect(() => {
    let vivo = true;
    const s = lerSessao();
    const suporta = typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
    if (!s || !suporta) return;
    vozDisponivel(s.clinicaId).then((ok) => vivo && setDisponivel(ok));
    return () => {vivo = false;parar.current();};
  }, []);

  const erro = (msg: string) => onErroRef.current ? onErroRef.current(msg) : console.warn('🎤', msg);

  const alternar = useCallback(async () => {
    if (estado === 'ouvindo') {parar.current();return;}
    if (estado !== 'parado') return;
    const s = lerSessao();
    if (!s) return;
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e: any) {
      erro(e?.name === 'NotAllowedError' ?
      'O microfone está bloqueado. Clique no cadeado da barra de endereço e permita o microfone.' :
      'Nenhum microfone encontrado neste computador.');
      return;
    }
    const mime = escolherMime();
    const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
    const pedacos: Blob[] = [];
    rec.ondataavailable = (ev) => ev.data.size && pedacos.push(ev.data);

    // Detecta o fim da fala pelo volume do microfone
    let audio: AudioContext | null = null;
    let laco = 0;
    try {
      audio = new AudioContext();
      const analisador = audio.createAnalyser();
      analisador.fftSize = 1024;
      audio.createMediaStreamSource(stream).connect(analisador);
      const amostras = new Float32Array(analisador.fftSize);
      const inicio = Date.now();
      let falou = false;
      let ultimaVoz = Date.now();
      const medir = () => {
        analisador.getFloatTimeDomainData(amostras);
        let soma = 0;
        for (const v of amostras) soma += v * v;
        const agora = Date.now();
        if (Math.sqrt(soma / amostras.length) > LIMIAR) {falou = true;ultimaVoz = agora;}
        if (falou && agora - ultimaVoz > SILENCIO_FIM_MS || !falou && agora - inicio > SILENCIO_INICIO_MS) {parar.current();return;}
        laco = requestAnimationFrame(medir);
      };
      laco = requestAnimationFrame(medir);
    } catch {

      // sem AudioContext: para pelo tempo máximo ou no clique
    }
    const limite = window.setTimeout(() => parar.current(), MAX_MS);
    parar.current = () => {
      cancelAnimationFrame(laco);
      clearTimeout(limite);
      if (rec.state !== 'inactive') rec.stop();
    };

    rec.onstop = async () => {
      parar.current = () => {};
      stream.getTracks().forEach((t) => t.stop());
      audio?.close().catch(() => {});
      const tipo = rec.mimeType || mime || 'audio/webm';
      const blob = new Blob(pedacos, { type: tipo });
      if (blob.size < 2000) {setEstado('parado');return;}
      setEstado('entendendo');
      try {
        const { texto } = await assistenteApi.transcrever(s, await paraBase64(blob), tipo, 'busca');
        const limpo = limparTextoBusca(texto);
        if (limpo) onTextoRef.current(limpo);else
        erro('Não entendi o nome. Tente de novo, mais perto do microfone.');
      } catch (e: any) {
        erro(e?.message || 'Não consegui entender o áudio.');
      } finally {
        setEstado('parado');
      }
    };
    rec.start();
    setEstado('ouvindo');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [estado]);

  return { disponivel, estado, alternar };
}
