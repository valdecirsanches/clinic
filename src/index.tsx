// ⭐ PRIMEIRO import: no vídeo de demonstração (?demo=1) isola o sistema dos
// dados reais antes de qualquer outra coisa rodar.
import './utils/modoDemo';
// ⭐ Envia o token de login em toda chamada à API (antes de qualquer fetch)
import './utils/instalarAutenticacao';
// Última aparência usada neste navegador, antes da tela aparecer (sem piscar)
import { aplicarTema, lerTemaLocal } from './utils/temas';
aplicarTema(lerTemaLocal());
import React, { useEffect, createElement } from 'react';
// Silence verbose console output in production builds (Phase 1 — performance).
// Keeps console.error so real failures still surface, but no-ops the chatty
// log/info/debug/warn/group/time methods that were costing CPU on every render.
// Development builds (import.meta.env.DEV) are unaffected — full logs remain.
if ((import.meta as any)?.env?.PROD === true && typeof window !== 'undefined') {
  const noop = () => {};
  // eslint-disable-next-line no-console
  console.log = noop;
  // eslint-disable-next-line no-console
  console.info = noop;
  // eslint-disable-next-line no-console
  console.debug = noop;
  // eslint-disable-next-line no-console
  console.warn = noop;
  // eslint-disable-next-line no-console
  console.group = noop;
  // eslint-disable-next-line no-console
  console.groupEnd = noop;
  // eslint-disable-next-line no-console
  console.time = noop;
  // eslint-disable-next-line no-console
  console.timeEnd = noop;
  // eslint-disable-next-line no-console
  console.table = noop;
  // console.error stays active intentionally.
}
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { AvisoNovaVersao } from './components/AvisoNovaVersao';
import { NovidadesDaVersao } from './components/versao/NovidadesDaVersao';
import { AvisoServidorReiniciando } from './components/AvisoServidorReiniciando';
import './index.css';
import { clearWhatsAppCache } from './utils/clearWhatsAppCache';
import { instalarFocoAoCriarNovo } from './utils/focoNovo';
// Expõe função de limpeza globalmente
if (typeof window !== 'undefined') {
  ;
  (window as any).clearWhatsAppCache = clearWhatsAppCache;
}
// ⭐ FIX: Desabilita tradução automática do navegador (Google Translate, Edge, etc.).
// Tradutores reescrevem nós de texto do DOM, e o React, ao reconciliar, lança
// "Failed to execute 'insertBefore' on 'Node'" porque os nós que ele guardou
// internamente não são mais filhos do nó pai esperado. Bloqueando a tradução
// no nível do documento, eliminamos a maior fonte recorrente desse erro.
if (typeof document !== 'undefined') {
  try {
    document.documentElement.setAttribute('translate', 'no');
    document.documentElement.classList.add('notranslate');
    // Meta tag específica do Google Translate
    if (!document.querySelector('meta[name="google"][content="notranslate"]')) {
      const meta = document.createElement('meta');
      meta.setAttribute('name', 'google');
      meta.setAttribute('content', 'notranslate');
      document.head.appendChild(meta);
    }
  } catch {


    // ignore — não bloquear o boot se algo falhar aqui
  }}
// ⭐ Depois de publicar uma versão (npm run build), os arquivos antigos do app
// somem do servidor. Quem estava com a tela aberta, ao abrir algo carregado sob
// demanda (ex.: gerar PDF), recebia "Failed to fetch dynamically imported
// module". Em vez do erro, oferece atualizar para a versão nova.
if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', () => {
    window.dispatchEvent(new CustomEvent('easyclin-verificar-versao'));
  });
}
// "Novo…" em qualquer tela: o cursor já vai para o primeiro campo obrigatório
instalarFocoAoCriarNovo();
const root = ReactDOM.createRoot(document.getElementById('root') as HTMLElement);
// ⭐ FIX requisições duplicadas: o React.StrictMode monta cada componente DUAS
// vezes em desenvolvimento (mount → unmount → mount), fazendo todo useEffect com
// fetch disparar 2x — era a origem das chamadas repetidas (GET /api/pacientes,
// usuários, operadoras) que apareciam em loop no log do servidor. Removendo o
// StrictMode, cada efeito roda uma única vez.
// Aviso "Nova versão disponível" fica fora do App: aparece em qualquer tela.
root.render(
  <>
    <App />
    <AvisoNovaVersao />
    <AvisoServidorReiniciando />
    <NovidadesDaVersao />
  </>
);