import { API_BASE_URL } from '../config/api';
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

/** O pedido não teve resposta: descobre se o servidor está no ar para dizer o motivo certo. */
async function explicarFalha(e: unknown): Promise<string> {
  if (e instanceof DOMException && (e.name === 'TimeoutError' || e.name === 'AbortError')) {
    return 'O assistente demorou demais para responder. Tente de novo em instantes.';
  }
  let noAr = false;
  try {
    const h = await fetch(`${API_BASE_URL}/api/health`, { signal: AbortSignal.timeout(6000) });
    noAr = h.status < 500;
  } catch {
    noAr = false;
  }
  return noAr ?
  'O servidor está no ar, mas este pedido ficou sem resposta (a conexão caiu no meio ou o backend reiniciou). Tente de novo; se continuar, reinicie o backend (pm2 reload all).' :
  'Não consegui falar com o servidor do sistema. Verifique a internet e se o backend está no ar.';
}

async function postar<T>(caminho: string, ctx: Contexto, corpo: object): Promise<T> {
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
    throw new ErroAssistente(await explicarFalha(e));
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