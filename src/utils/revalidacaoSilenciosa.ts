/**
 * Recarga automática (a cada X segundos, ao voltar o foco da janela, depois
 * do servidor reiniciar) deve trocar os dados sem a tela piscar: nada de
 * "Carregando…" no lugar da lista, nem de esvaziar a lista se falhar.
 *
 * useRevalidacao/useSmartPolling marcam o trecho síncrono da chamada; quem
 * carrega pergunta emRevalidacao() logo no início (antes do primeiro await).
 */
let profundidade = 0;

export function emRevalidacao(): boolean {
  return profundidade > 0;
}

export function revalidarEmSilencio<T>(fn: () => T): T {
  profundidade++;
  try {
    return fn();
  } finally {
    profundidade--;
  }
}
