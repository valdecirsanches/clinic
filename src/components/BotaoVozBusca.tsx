/**
 * Microfone dentro de um campo de busca de paciente: a pessoa clica, fala o
 * nome (ou CPF/telefone) e a busca é preenchida — o campo reage como se ela
 * tivesse digitado. Só aparece com o assistente ativo e com voz configurada.
 *
 * Uso: dentro do mesmo <div className="relative"> do campo, com o campo
 * deixando espaço à direita (pr-10). Sem `onTexto`, preenche o <input> vizinho.
 */
import React, { useEffect, useRef, useState } from 'react';
import { MicIcon, Loader2 } from 'lucide-react';
import { useDitadoBusca } from '../hooks/useDitadoBusca';

interface BotaoVozBuscaProps {
  onTexto?: (texto: string) => void;
  className?: string;
}

/** Escreve no input como o teclado faria: o onChange do React dispara. */
export function preencherCampo(input: HTMLInputElement, texto: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter ? setter.call(input, texto) : input.value = texto;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.focus();
  try {
    input.setSelectionRange(texto.length, texto.length);
  } catch {

    // type="search"/"email" não aceitam seleção: tudo bem
  }
}

export function BotaoVozBusca({ onTexto, className = 'absolute right-2 top-1/2 -translate-y-1/2' }: BotaoVozBuscaProps) {
  const ref = useRef<HTMLButtonElement>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  const entregar = (texto: string) => {
    if (onTexto) {onTexto(texto);return;}
    const caixa = ref.current?.parentElement;
    const input = caixa?.querySelector('input:not([type=hidden]):not([type=checkbox])') as HTMLInputElement | null;
    if (input) preencherCampo(input, texto);
  };
  const { disponivel, estado, alternar } = useDitadoBusca(entregar, setAviso);

  useEffect(() => {
    if (!aviso) return;
    const t = setTimeout(() => setAviso(null), 4500);
    return () => clearTimeout(t);
  }, [aviso]);

  if (!disponivel) return null;
  const ouvindo = estado === 'ouvindo';
  const titulo = ouvindo ? 'Ouvindo… fale o nome do paciente (clique para parar)' : estado === 'entendendo' ? 'Entendendo…' : 'Pesquisar por voz: clique e fale o nome do paciente';

  return (
    <>
      <button
        ref={ref}
        type="button"
        data-foco-novo="nao"
        onMouseDown={(e) => e.preventDefault()}
        onClick={alternar}
        disabled={estado === 'entendendo'}
        title={titulo}
        aria-label={titulo}
        className={`${className} z-10 flex h-8 w-8 items-center justify-center rounded-full transition-colors ${
        ouvindo ? 'bg-red-500 text-white animate-pulse' : 'text-gray-400 hover:bg-teal-50 hover:text-teal-600'}`
        }>

        {estado === 'entendendo' ? <Loader2 className="h-4 w-4 animate-spin" /> : <MicIcon className="h-4 w-4" />}
      </button>
      {aviso &&
      <div role="alert" className="absolute right-0 top-full z-50 mt-1 max-w-xs rounded-lg bg-gray-900 px-3 py-2 text-xs text-white shadow-lg">
          {aviso}
        </div>
      }
    </>);

}
