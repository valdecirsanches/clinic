/**
 * Ao clicar em "Novo…"/"Nova…" (ou "+ Novo", "Adicionar…"; nunca um botão que salva), o cursor vai para o
 * primeiro campo obrigatório do formulário que abriu — em qualquer tela.
 *
 * Funciona sozinho para o app inteiro (instalado uma vez em main.tsx):
 *  - um clique num botão "Novo" é visto antes do React (fase de captura), e
 *    guardamos quais modais/formulários já estavam visíveis;
 *  - quando aparece um modal/formulário novo (ou um que estava escondido), o
 *    foco vai para o primeiro campo obrigatório dele: atributo required,
 *    aria-required ou rótulo com "*". Sem nenhum marcado, o primeiro campo.
 *  - se o formulário carrega dados antes de mostrar os campos, esperamos;
 *    se a pessoa começar a digitar ou clicar em outro lugar, não mexemos.
 *
 * Exceções na marcação: data-foco-novo="nao" num botão desliga; data-foco-novo
 * num botão com outro texto liga; data-foco-novo="primeiro" num campo o escolhe.
 */

const TEXTO_NOVO = /^(\+\s*)?(nov[oa]s?|adicionar)(\s|$)/i;
const CONTEINERES = '[role="dialog"], [aria-modal="true"], .fixed.inset-0, form';
const CAMPOS = 'input, select, textarea, [contenteditable="true"]';
const TIPOS_IGNORADOS = new Set(['hidden', 'checkbox', 'radio', 'file', 'button', 'submit', 'reset', 'image', 'color', 'range']);
const ESPERA_MAX_MS = 3000;

export function ehBotaoNovo(el: Element | null): HTMLElement | null {
  const botao = el?.closest?.('button, [role="button"], a') as HTMLElement | null;
  if (!botao) return null;
  const marca = botao.getAttribute('data-foco-novo');
  if (marca === 'nao') return null;
  if (marca !== null) return botao;
  // botão que envia/salva o formulário não é "abrir um novo"
  if (botao.tagName === 'BUTTON' && (botao as HTMLButtonElement).type === 'submit' && (botao as HTMLButtonElement).form) return null;
  const texto = (botao.textContent || botao.getAttribute('aria-label') || botao.title || '').replace(/\s+/g, ' ').trim();
  return TEXTO_NOVO.test(texto) ? botao : null;
}

function visivel(el: Element): boolean {
  const h = el as HTMLElement;
  if (!h.isConnected || h.closest('[hidden], [aria-hidden="true"]')) return false;
  if (h.getClientRects().length === 0) return false;
  const st = getComputedStyle(h);
  return st.visibility !== 'hidden' && st.display !== 'none';
}

function campoUtilizavel(el: Element): el is HTMLElement {
  const h = el as HTMLInputElement;
  if (h.isContentEditable) return visivel(h);
  if (h.disabled || h.readOnly) return false;
  if (h.tagName === 'INPUT' && TIPOS_IGNORADOS.has((h.type || 'text').toLowerCase())) return false;
  if (h.tabIndex < 0) return false;
  return visivel(h);
}

function textoDoRotulo(campo: HTMLElement): string {
  const partes: string[] = [];
  const id = campo.id;
  if (id) {
    const lbl = document.querySelector(`label[for="${CSS.escape(id)}"]`);
    if (lbl) partes.push(lbl.textContent || '');
  }
  const envolve = campo.closest('label');
  if (envolve) partes.push(envolve.textContent || '');
  const rotuladoPor = campo.getAttribute('aria-labelledby');
  if (rotuladoPor) for (const r of rotuladoPor.split(/\s+/)) partes.push(document.getElementById(r)?.textContent || '');
  if (!partes.length) {
    // Padrão do app: <div><label>Nome *</label><div><input/></div></div> —
    // o rótulo é o label mais próximo subindo poucos níveis, antes do campo.
    let no: HTMLElement | null = campo.parentElement;
    for (let i = 0; no && i < 4; i++, no = no.parentElement) {
      const lbls = Array.from(no.querySelectorAll(':scope > label, :scope > div > label'));
      const antes = lbls.filter((l) => l.compareDocumentPosition(campo) & Node.DOCUMENT_POSITION_FOLLOWING);
      if (antes.length) {partes.push(antes[antes.length - 1].textContent || '');break;}
      if (no.querySelectorAll(CAMPOS).length > 1) break; // já é um grupo com outros campos
    }
  }
  return partes.join(' ');
}

export function ehObrigatorio(campo: HTMLElement): boolean {
  if ((campo as HTMLInputElement).required || campo.getAttribute('aria-required') === 'true') return true;
  return /\*/.test(textoDoRotulo(campo));
}

/** O campo que deve receber o foco dentro do formulário (ou null se ainda não há campos). */
export function primeiroCampo(conteiner: ParentNode): HTMLElement | null {
  const campos = Array.from(conteiner.querySelectorAll(CAMPOS)).filter(campoUtilizavel);
  if (!campos.length) return null;
  return campos.find((c) => c.getAttribute('data-foco-novo') === 'primeiro') ||
  campos.find(ehObrigatorio) ||
  campos[0];
}

function conteineresVisiveis(): Element[] {
  return Array.from(document.querySelectorAll(CONTEINERES)).filter((c) => visivel(c) && !c.closest('.swal2-container'));
}

function camposVisiveis(): HTMLElement[] {
  return Array.from(document.querySelectorAll(CAMPOS)).filter(campoUtilizavel).filter((c) => !c.closest('.swal2-container'));
}

function focar(campo: HTMLElement) {
  if (document.activeElement === campo) return;
  campo.focus({ preventScroll: true });
  campo.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
}

let instalado = false;

export function instalarFocoAoCriarNovo() {
  if (instalado || typeof window === 'undefined') return;
  instalado = true;
  let cancelar: (() => void) | null = null;

  window.addEventListener('click', (ev) => {
    const botao = ehBotaoNovo(ev.target as Element);
    if (!botao) return;
    cancelar?.();
    const antes = new Set(conteineresVisiveis());
    const camposAntes = new Set(camposVisiveis());
    const inicio = Date.now();
    let feito = false;
    let tempo: ReturnType<typeof setTimeout> | undefined;

    const tentar = () => {
      if (feito) return;
      // pega o modal/formulário mais interno que apareceu agora e tem campos
      const novos = conteineresVisiveis().filter((c) => !antes.has(c)).reverse();
      for (const c of novos) {
        const campo = primeiroCampo(c);
        if (campo) {feito = true;focar(campo);parar();return;}
      }
      // sem modal/formulário novo: campos que surgiram dentro do formulário
      // aberto (ex.: "Novo Dependente", "Nova Data" no prontuário)
      if (!novos.length) {
        const surgiram = camposVisiveis().filter((c) => !camposAntes.has(c));
        const campo = surgiram.find((c) => c.getAttribute('data-foco-novo') === 'primeiro') || surgiram.find(ehObrigatorio) || surgiram[0];
        if (campo) {feito = true;focar(campo);parar();return;}
      }
      if (Date.now() - inicio > ESPERA_MAX_MS) parar();
    };
    const agendar = () => {clearTimeout(tempo);tempo = setTimeout(tentar, 60);};
    const obs = new MutationObserver(agendar);
    obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'disabled'] });
    const desistir = (e: Event) => {
      // a pessoa já está digitando/clicando em outra coisa: não rouba o foco
      if (e.type === 'keydown' || e.target !== botao && !botao.contains(e.target as Node)) parar();
    };
    window.addEventListener('keydown', desistir, true);
    window.addEventListener('pointerdown', desistir, true);
    const limite = setTimeout(() => {tentar();parar();}, ESPERA_MAX_MS + 100);
    function parar() {
      feito = true;
      obs.disconnect();
      clearTimeout(tempo);
      clearTimeout(limite);
      window.removeEventListener('keydown', desistir, true);
      window.removeEventListener('pointerdown', desistir, true);
      if (cancelar === parar) cancelar = null;
    }
    cancelar = parar;
    agendar();
  }, true);
}
