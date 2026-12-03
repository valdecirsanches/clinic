import { API_BASE_URL } from '../config/api';
import { VERSAO_ATUAL } from '../config/version';
import type { ResultadoAssistente } from '../types/assistente';

interface Contexto {
  clinicaId: string;
  usuarioId: string;
}

function agoraLocal() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return {
    hoje: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`,
    hora: `${p(d.getHours())}:${p(d.getMinutes())}`
  };
}

export class ErroAssistente extends Error {
  slots?: string[];
  constructor(mensagem: string, slots?: string[]) {
    super(mensagem);
    this.slots = slots;
  }
}

const TEMPO_MAX_MS = 90000;

interface Teste {ok: boolean;ms: number;erro?: string | null;}
interface Diagnostico {versaoServidor?: string;voz?: string | null;openai?: Teste | null;elevenlabs?: Teste | null;}

/**
 * O pedido não teve resposta: pergunta ao servidor o motivo (versão do
 * backend e se ele alcança a OpenAI/ElevenLabs) para dizer a causa certa.
 */
export async function explicarFalha(e: unknown, segundos = 0, ctx?: Contexto): Promise<string> {
  if (e instanceof DOMException && (e.name === 'TimeoutError' || e.name === 'AbortError')) {
    return 'O assistente demorou demais para responder. Tente de novo em instantes.';
  }
  let d: Diagnostico | null = null;
  try {
    const q = ctx ? `?clinicaId=${encodeURIComponent(ctx.clinicaId)}` : '';
    const r = await fetch(`${API_BASE_URL}/api/assistente/diagnostico${q}`, { signal: AbortSignal.timeout(20000) });
    d = r.ok ? await r.json() : r.status === 404 ? { versaoServidor: 'antiga' } : null;
  } catch {
    d = null;
  }
  if (!d) {
    let noAr = false;
    try {
      noAr = (await fetch(`${API_BASE_URL}/api/health`, { signal: AbortSignal.timeout(6000) })).status < 500;
    } catch {
      noAr = false;
    }
    return noAr ?
    `O servidor está no ar, mas este pedido ficou sem resposta${segundos ? ` (cortado após ${segundos} s)` : ''}. Tente de novo; se continuar, reinicie o backend (pm2 reload all).` :
    'Não consegui falar com o servidor do sistema. Verifique a internet e se o backend está no ar.';
  }
  if (d.versaoServidor && d.versaoServidor !== VERSAO_ATUAL) {
    return `O backend ainda está na versão ${d.versaoServidor} e o app na ${VERSAO_ATUAL}. Atualize o servidor e reinicie (pm2 reload all).`;
  }
  const falhas: string[] = [];
  if (d.openai && !d.openai.ok) falhas.push(`OpenAI: ${d.openai.erro}`);
  if (d.elevenlabs && !d.elevenlabs.ok) falhas.push(`ElevenLabs: ${d.elevenlabs.erro}`);
  if (falhas.length) return `O servidor não está conseguindo usar a IA (${falhas.join('; ')}). Confira a internet/firewall do servidor e as chaves no server/.env.local.`;
  const lentos = [d.openai, d.elevenlabs].filter((t): t is Teste => Boolean(t && t.ms > 5000));
  if (lentos.length) return `O servidor está demorando para falar com a IA (${Math.round(lentos[0].ms / 1000)} s só para conectar). Tente de novo.`;
  return `O servidor e a IA respondem, mas este pedido caiu no caminho${segundos ? ` após ${segundos} s` : ''}: o proxy (nginx/Cloudflare) cortou a conexão ou recusou o pedido. Confira o limite de tamanho (client_max_body_size) e o tempo (proxy_read_timeout) do proxy.`;
}

async function postar<T>(caminho: string, ctx: Contexto, corpo: object): Promise<T> {
  const inicio = Date.now();
  let r: Response;
  try {
    // POST como text/plain: evita o preflight que o proxy não repassa
    r = await fetch(`${API_BASE_URL}/api/assistente${caminho}`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify({ ...ctx, ...agoraLocal(), ...corpo }),
      signal: AbortSignal.timeout(TEMPO_MAX_MS)
    });
  } catch (e) {
    throw new ErroAssistente(await explicarFalha(e, Math.round((Date.now() - inicio) / 1000), ctx));
  }
  const d = await r.json().catch(() => null);
  if (r.status === 404 && !d) {
    throw new ErroAssistente('O servidor ainda não tem o assistente. Publique a versão nova do backend e reinicie.');
  }
  if (!r.ok) throw new ErroAssistente(d?.error || `Erro ${r.status}`, d?.slots);
  return d as T;
}

export const assistenteApi = {
  mensagem: (
  ctx: Contexto,
  texto: string,
  historico: {autor: string;texto: string;}[],
  contexto: {tela?: string;} = {}) =>
  postar<ResultadoAssistente>('/mensagem', ctx, { texto, historico, contexto }),
  transcrever: (ctx: Contexto, audioBase64: string, mime: string, contexto: 'agenda' | 'prontuario' | 'busca' = 'agenda') =>
  postar<{texto: string;}>('/transcrever', ctx, { audioBase64, mime, contexto }),
  prontuario: (
  ctx: Contexto,
  texto: string,
  historico: {autor: string;texto: string;}[],
  etapaAtual: string,
  paciente: string) =>
  postar<ResultadoAssistente>('/prontuario', ctx, { texto, historico, etapaAtual, paciente }),
  falar: (ctx: Contexto, texto: string) => postar<{audioBase64: string;mime: string;}>('/falar', ctx, { texto }),
  marcar: (ctx: Contexto, dados: {pacienteId: string;profissionalId: string;data: string;horario: string;}) =>
  postar<{id: string;paciente: string;profissional: string;rotulo: string;horario: string;}>('/marcar', ctx, dados),
  remarcar: (ctx: Contexto, dados: {consultaId: string;profissionalId: string;data: string;horario: string;}) =>
  postar<{id: string;paciente: string;profissional: string;rotulo: string;horario: string;}>('/remarcar', ctx, dados),
  cancelar: (ctx: Contexto, consultaId: string, motivo: string) =>
  postar<{id: string;motivo: string;}>('/cancelar', ctx, { consultaId, motivo })
};