/**
 * DMED — Declaração de Serviços Médicos e de Saúde (Receita Federal).
 *
 * Mostra a prévia do ano (quem pagou, quem foi atendido, pendências), gera o
 * arquivo para importar no PGD Dmed e a planilha de conferência. A entrega é
 * anual, até o último dia útil de fevereiro, pela matriz da clínica.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  DownloadIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  InfoIcon,
  Loader2Icon,
  ReceiptIcon,
  RefreshCwIcon,
  UsersIcon } from
'lucide-react';
import { Card } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Input } from '../components/ui/Input';
import { useAuth } from '../hooks/useAuth';
import { API_BASE_URL } from '../config/api';

interface Beneficiario {
  cpf: string;
  nascimento: string;
  nome: string;
  valor: number;
}
interface Responsavel {
  cpf: string;
  nome: string;
  valorProprio: number;
  beneficiarios: Beneficiario[];
  total: number;
  recebimentos: number;
}
interface Pendencia {
  pacienteNome: string;
  motivo: string;
  valor: number;
  origem?: string;
  clinicaNome?: string;
  data?: string;
}
interface Previa {
  ano: number;
  anoReferencia: number;
  prazo: string;
  clinicas: {id: string;nome: string;cnpj: string;}[];
  sugestao: {cnpj: string;nomeEmpresarial: string;};
  totais: {recebimentos: number;valor: number;valorDeclarado: number;valorPendente: number;porOrigem: Record<string, number>;};
  responsaveis: Responsavel[];
  pendencias: Pendencia[];
  avisos: string[];
}
interface Cabecalho {
  cnpj: string;
  nomeEmpresarial: string;
  cnes: string;
  cpfResponsavelCnpj: string;
  retificadora: boolean;
  numeroRecibo: string;
  respo: {cpf: string;nome: string;ddd: string;telefone: string;email: string;};
}

const CABECALHO_VAZIO: Cabecalho = {
  cnpj: '',
  nomeEmpresarial: '',
  cnes: '',
  cpfResponsavelCnpj: '',
  retificadora: false,
  numeroRecibo: '',
  respo: { cpf: '', nome: '', ddd: '', telefone: '', email: '' }
};

const reais = (centavos: number) =>
(centavos / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const formatarCpf = (c: string) => c.length === 11 ? `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}` : c;
const formatarCnpj = (c: string) =>
c.length === 14 ? `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}` : c;
const formatarNasc = (d: string) => d ? `${d.slice(6, 8)}/${d.slice(4, 6)}/${d.slice(0, 4)}` : '';

function anoPadrao() {
  const hoje = new Date();
  // em novembro e dezembro já dá para conferir o ano corrente; senão, o ano que vence em fevereiro
  return hoje.getMonth() >= 10 ? hoje.getFullYear() : hoje.getFullYear() - 1;
}

const chaveLocal = (clinicaId: string) => `easyclin:dmed:${clinicaId}`;
function lerSalvo(clinicaId: string): Partial<Cabecalho> | null {
  try {
    const t = window.localStorage.getItem(chaveLocal(clinicaId));
    return t ? JSON.parse(t) : null;
  } catch {
    return null;
  }
}
function salvar(clinicaId: string, c: Cabecalho) {
  try {
    // o número do recibo e a marcação de retificadora valem só para aquela entrega
    const { retificadora: _r, numeroRecibo: _n, ...resto } = c;
    window.localStorage.setItem(chaveLocal(clinicaId), JSON.stringify(resto));
  } catch {
    /* navegador sem armazenamento: só não lembra os dados */
  }
}

async function baixar(resposta: Response, nomePadrao: string) {
  const blob = await resposta.blob();
  const disp = resposta.headers.get('content-disposition') || '';
  const nome = /filename="([^"]+)"/.exec(disp)?.[1] || nomePadrao;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Conta de profissional autônomo (CPF): DMED não se aplica — é o Receita Saúde. */
function AvisoReceitaSaude() {
  return (
    <div className="mx-auto max-w-2xl space-y-4 p-6" data-testid="dmed-conta-pf">
      <h1 className="text-2xl font-bold text-gray-900">DMED não se aplica à sua conta</h1>
      <p className="text-gray-700">
        A DMED é entregue por clínicas e consultórios com CNPJ. Como profissional de saúde que atende como pessoa física (CPF),
        a sua obrigação é emitir os recibos dos pacientes pelo <strong>Receita Saúde</strong>, o recibo eletrônico da Receita Federal,
        obrigatório desde janeiro de 2025.
      </p>
      <p className="text-gray-700">
        Os recibos emitidos lá entram sozinhos na declaração pré-preenchida dos pacientes e na sua (Carnê-Leão).
      </p>
      <a
        href="https://www.gov.br/receitafederal/pt-br/assuntos/orientacao-tributaria/auditoria-fiscal/conformidade/perguntas-e-respostas-receita-saude"
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center rounded-lg bg-teal-600 px-4 py-2 text-sm font-medium text-white hover:bg-teal-700">
        
        Orientações do Receita Saúde (Receita Federal)
      </a>
      <p className="text-sm text-gray-500">Se a conta for convertida para CNPJ (em Clínicas), a DMED volta a aparecer aqui.</p>
    </div>);

}

export function DmedPage({ contaPF = false }: {contaPF?: boolean;} = {}) {
  if (contaPF) return <AvisoReceitaSaude />;
  return <DmedGerador />;
}

function DmedGerador() {
  const { sessao } = useAuth();
  const clinicaId = sessao?.clinicaAtual?.id || '';
  const anoMax = new Date().getFullYear();
  const [ano, setAno] = useState(anoPadrao());
  const [fontes, setFontes] = useState({ recibos: true, parcelas: true });
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [cab, setCab] = useState<Cabecalho>(CABECALHO_VAZIO);
  const [gerando, setGerando] = useState<'txt' | 'csv' | null>(null);
  const [errosGeracao, setErrosGeracao] = useState<string[]>([]);
  const [sucesso, setSucesso] = useState<string | null>(null);
  const [abertos, setAbertos] = useState<Set<string>>(new Set());

  const carregar = useCallback(async () => {
    if (!clinicaId) return;
    setCarregando(true);
    setErro(null);
    setSucesso(null);
    try {
      const qs = new URLSearchParams({ clinicaId, ano: String(ano), recibos: String(fontes.recibos), parcelas: String(fontes.parcelas) });
      const r = await fetch(`${API_BASE_URL}/api/dmed/previa?${qs}`, { signal: AbortSignal.timeout(120000) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'Não foi possível montar a DMED.');
      setPrevia(d);
      setCab((atual) => {
        const salvo = lerSalvo(clinicaId) || {};
        return {
          ...CABECALHO_VAZIO,
          ...salvo,
          respo: { ...CABECALHO_VAZIO.respo, ...(salvo.respo || {}) },
          retificadora: atual.retificadora,
          numeroRecibo: atual.numeroRecibo,
          cnpj: salvo.cnpj || d.sugestao?.cnpj || '',
          nomeEmpresarial: salvo.nomeEmpresarial || d.sugestao?.nomeEmpresarial || ''
        };
      });
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível montar a DMED.');
    } finally {
      setCarregando(false);
    }
  }, [clinicaId, ano, fontes]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  const gerar = async (tipo: 'txt' | 'csv') => {
    setGerando(tipo);
    setErrosGeracao([]);
    setSucesso(null);
    try {
      if (tipo === 'txt') salvar(clinicaId, cab);
      const r = await fetch(`${API_BASE_URL}/api/dmed/${tipo === 'txt' ? 'arquivo' : 'conferencia'}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clinicaId, ano, ...fontes, cabecalho: cab }),
        signal: AbortSignal.timeout(120000)
      });
      if (!r.ok) {
        const d = await r.json().catch(() => ({}));
        setErrosGeracao(Array.isArray(d.erros) && d.erros.length ? d.erros : [d.error || 'Não foi possível gerar o arquivo.']);
        return;
      }
      await baixar(r, tipo === 'txt' ? `DMED-${ano}.txt` : `dmed-${ano}-conferencia.csv`);
      const pend = Number(r.headers.get('x-dmed-pendencias') || 0);
      setSucesso(
        tipo === 'txt' ?
        pend ?
        `Arquivo gerado. Atenção: ${pend} recebimento(s) com pendência ficaram de fora; corrija o cadastro e gere de novo antes de entregar.` :
        'Arquivo gerado. Agora importe no PGD Dmed, confira e transmita.' :
        'Planilha de conferência baixada.'
      );
    } catch (e) {
      setErrosGeracao([e instanceof Error ? e.message : 'Não foi possível gerar o arquivo.']);
    } finally {
      setGerando(null);
    }
  };

  const mudarCab = (campo: keyof Cabecalho, valor: string | boolean) => setCab((c) => ({ ...c, [campo]: valor }));
  const mudarRespo = (campo: keyof Cabecalho['respo'], valor: string) => setCab((c) => ({ ...c, respo: { ...c.respo, [campo]: valor } }));

  const anos = useMemo(() => Array.from({ length: 6 }, (_, i) => anoMax - i), [anoMax]);
  const t = previa?.totais;

  return (
    <div className="flex flex-col gap-4 pb-8">
      {/* Cabeçalho */}
      <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
            <ReceiptIcon className="w-7 h-7 text-teal-600" />
            DMED — Declaração de Serviços Médicos e de Saúde
          </h1>
          <p className="text-gray-500 mt-1">
            Declaração anual à Receita Federal dos valores recebidos de pessoas físicas.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor="dmed-ano" className="text-sm text-gray-600">Ano-calendário</label>
          <select
            id="dmed-ano"
            value={ano}
            onChange={(e) => setAno(Number(e.target.value))}
            className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm">

            {anos.map((a) => <option key={a} value={a}>{a}</option>)}
          </select>
          <Button variant="secondary" onClick={carregar} disabled={carregando} className="gap-2">
            <RefreshCwIcon className={`w-4 h-4 ${carregando ? 'animate-spin' : ''}`} />
            Atualizar
          </Button>
        </div>
      </div>

      {/* Explicação */}
      <div className="flex items-start gap-3 rounded-lg border border-blue-200 bg-blue-50 p-4">
        <InfoIcon className="mt-0.5 h-5 w-5 shrink-0 text-blue-600" />
        <div className="text-sm text-blue-900 space-y-1">
          <p>
            <strong>Quem entrega:</strong> a clínica pessoa jurídica (a matriz, por todas as unidades com o mesmo CNPJ).
            Profissional que atende como pessoa física não entrega DMED: emite o recibo no Receita Saúde.
          </p>
          <p>
            <strong>Prazo:</strong> {previa ? `a DMED de ${previa.ano} vence no ${previa.prazo}` : 'último dia útil de fevereiro do ano seguinte'}.
            Entrega fora do prazo ou com erros gera multa.
          </p>
          <p>
            <strong>Como entregar:</strong> confira as pendências, baixe o arquivo, abra o programa PGD Dmed da Receita,
            use <em>Importar</em>, confira e transmita com o certificado digital.
          </p>
        </div>
      </div>

      {erro && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700" role="alert">{erro}</div>}

      {carregando && !previa &&
      <div className="flex items-center gap-2 text-gray-600 p-6"><Loader2Icon className="w-5 h-5 animate-spin" /> Montando a declaração…</div>
      }

      {previa && t &&
      <>
          {/* Totais */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <p className="text-xs text-gray-500">Recebido de pacientes em {previa.ano}</p>
              <p className="text-xl font-semibold text-gray-900">{reais(t.valor)}</p>
              <p className="text-xs text-gray-500">{t.recebimentos} recebimento(s)</p>
            </Card>
            <Card>
              <p className="text-xs text-gray-500">Pronto para declarar</p>
              <p className="text-xl font-semibold text-green-700">{reais(t.valorDeclarado)}</p>
              <p className="text-xs text-gray-500">{previa.responsaveis.length} responsável(is) pelo pagamento</p>
            </Card>
            <Card>
              <p className="text-xs text-gray-500">Com pendência (fora do arquivo)</p>
              <p className={`text-xl font-semibold ${t.valorPendente ? 'text-red-600' : 'text-gray-900'}`}>{reais(t.valorPendente)}</p>
              <p className="text-xs text-gray-500">{previa.pendencias.length} pendência(s)</p>
            </Card>
            <Card>
              <p className="text-xs text-gray-500">Unidades na declaração</p>
              <p className="text-xl font-semibold text-gray-900">{previa.clinicas.length}</p>
              <p className="text-xs text-gray-500 truncate" title={previa.clinicas.map((c) => c.nome).join(', ')}>
                {previa.clinicas.map((c) => c.nome).join(', ')}
              </p>
            </Card>
          </div>

          {/* Fontes */}
          <Card title="O que entra na declaração">
            <div className="flex flex-col sm:flex-row gap-4 text-sm">
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-1" checked={fontes.recibos} onChange={(e) => setFontes((f) => ({ ...f, recibos: e.target.checked }))} />
                <span>
                  <strong>Recibos emitidos</strong> ({reais(t.porOrigem.recibo || 0)})
                  <span className="block text-xs text-gray-500">Recibos do paciente com data de pagamento no ano.</span>
                </span>
              </label>
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-1" checked={fontes.parcelas} onChange={(e) => setFontes((f) => ({ ...f, parcelas: e.target.checked }))} />
                <span>
                  <strong>Boletos e parcelas pagos</strong> ({reais(t.porOrigem.parcela || 0)})
                  <span className="block text-xs text-gray-500">Cobranças marcadas como pagas no ano.</span>
                </span>
              </label>
            </div>
            <p className="mt-3 text-xs text-amber-700">
              Se a clínica também emite recibo para boleto já pago, desmarque uma das opções para o valor não entrar duas vezes.
            </p>
          </Card>

          {/* Pendências */}
          <Card title={`Pendências (${previa.pendencias.length})`}>
            {previa.pendencias.length === 0 ?
          <p className="flex items-center gap-2 text-sm text-green-700">
                <CheckCircle2Icon className="w-4 h-4" /> Nenhuma pendência: todos os recebimentos do ano estão prontos para declarar.
              </p> :

          <>
                <p className="mb-3 flex items-start gap-2 text-sm text-red-700">
                  <AlertTriangleIcon className="mt-0.5 w-4 h-4 shrink-0" />
                  Estes recebimentos ficam fora do arquivo até o cadastro ser corrigido (em Pacientes). Depois clique em Atualizar.
                </p>
                <div className="overflow-x-auto">
                  <table className="min-w-full text-sm">
                    <thead>
                      <tr className="border-b text-left text-xs text-gray-500">
                        <th className="py-2 pr-3">Paciente</th>
                        <th className="py-2 pr-3">O que corrigir</th>
                        <th className="py-2 pr-3">Origem</th>
                        <th className="py-2 pr-3 text-right">Valor</th>
                      </tr>
                    </thead>
                    <tbody>
                      {previa.pendencias.map((p, i) =>
                  <tr key={i} className="border-b last:border-0 align-top">
                          <td className="py-2 pr-3">
                            <span className="font-medium text-gray-900">{p.pacienteNome}</span>
                            {previa.clinicas.length > 1 && p.clinicaNome && <span className="block text-xs text-gray-500">{p.clinicaNome}</span>}
                          </td>
                          <td className="py-2 pr-3 text-gray-700">{p.motivo}</td>
                          <td className="py-2 pr-3 text-gray-500">{p.origem === 'parcela' ? 'Boleto/parcela' : p.origem === 'recibo' ? 'Recibo' : '—'}{p.data ? ` · ${formatarNasc(p.data)}` : ''}</td>
                          <td className="py-2 pr-3 text-right whitespace-nowrap">{reais(p.valor || 0)}</td>
                        </tr>
                  )}
                    </tbody>
                  </table>
                </div>
              </>
          }
          </Card>

          {/* Prévia por responsável */}
          <Card title={`Quem pagou e quem foi atendido (${previa.responsaveis.length})`} noPadding>
            {previa.responsaveis.length === 0 ?
          <p className="p-6 text-sm text-gray-500">Nenhum recebimento de pessoa física pronto para declarar em {previa.ano}.</p> :

          <div className="overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead>
                    <tr className="border-b bg-gray-50 text-left text-xs text-gray-500">
                      <th className="px-4 py-2">Responsável pelo pagamento</th>
                      <th className="px-4 py-2">CPF</th>
                      <th className="px-4 py-2 text-right">Para si</th>
                      <th className="px-4 py-2 text-right">Para outros</th>
                      <th className="px-4 py-2 text-right">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previa.responsaveis.map((r) => {
                  const aberto = abertos.has(r.cpf);
                  return (
                    <FragmentoResponsavel
                      key={r.cpf}
                      r={r}
                      aberto={aberto}
                      alternar={() => setAbertos((s) => {
                        const n = new Set(s);
                        if (n.has(r.cpf)) n.delete(r.cpf);else n.add(r.cpf);
                        return n;
                      })} />);


                })}
                  </tbody>
                </table>
              </div>
          }
          </Card>

          {/* Dados da declaração */}
          <Card title="Dados da declaração">
            <div className="grid gap-4 md:grid-cols-2">
              <Input label="CNPJ da matriz" value={cab.cnpj} onChange={(e) => mudarCab('cnpj', e.target.value)} placeholder="00.000.000/0001-00" />
              <Input label="Razão social (nome empresarial)" value={cab.nomeEmpresarial} onChange={(e) => mudarCab('nomeEmpresarial', e.target.value)} />
              <Input label="CNES (opcional)" value={cab.cnes} onChange={(e) => mudarCab('cnes', e.target.value)} placeholder="7 dígitos" />
              <Input label="CPF do responsável pela empresa perante o CNPJ" value={cab.cpfResponsavelCnpj} onChange={(e) => mudarCab('cpfResponsavelCnpj', e.target.value)} />
            </div>
            {cab.cnpj && previa.sugestao.cnpj && cab.cnpj.replace(/\D/g, '') !== previa.sugestao.cnpj &&
          <p className="mt-2 text-xs text-gray-500">CNPJ cadastrado na clínica: {formatarCnpj(previa.sugestao.cnpj)}</p>
          }

            <h4 className="mt-6 mb-2 text-sm font-semibold text-gray-900">Quem preenche a declaração</h4>
            <div className="grid gap-4 md:grid-cols-3">
              <Input label="CPF" value={cab.respo.cpf} onChange={(e) => mudarRespo('cpf', e.target.value)} />
              <Input label="Nome" value={cab.respo.nome} onChange={(e) => mudarRespo('nome', e.target.value)} />
              <Input label="E-mail (opcional)" value={cab.respo.email} onChange={(e) => mudarRespo('email', e.target.value)} />
              <Input label="DDD" value={cab.respo.ddd} onChange={(e) => mudarRespo('ddd', e.target.value)} placeholder="11" />
              <Input label="Telefone" value={cab.respo.telefone} onChange={(e) => mudarRespo('telefone', e.target.value)} placeholder="99999-9999" />
            </div>

            <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-end">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={cab.retificadora} onChange={(e) => mudarCab('retificadora', e.target.checked)} />
                Declaração retificadora (corrige uma já entregue)
              </label>
              {cab.retificadora &&
            <div className="sm:w-72">
                  <Input label="Nº do recibo da última entrega" value={cab.numeroRecibo} onChange={(e) => mudarCab('numeroRecibo', e.target.value)} placeholder="12 dígitos" />
                </div>
            }
            </div>

            {errosGeracao.length > 0 &&
          <ul className="mt-4 space-y-1 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700" role="alert">
                {errosGeracao.map((e, i) => <li key={i}>• {e}</li>)}
              </ul>
          }
            {sucesso && <p className="mt-4 text-sm text-green-700" role="status">{sucesso}</p>}

            <div className="mt-6 flex flex-wrap gap-2">
              <Button onClick={() => gerar('txt')} disabled={Boolean(gerando) || !previa.responsaveis.length} className="gap-2">
                {gerando === 'txt' ? <Loader2Icon className="w-4 h-4 animate-spin" /> : <FileTextIcon className="w-4 h-4" />}
                Baixar arquivo para o PGD Dmed
              </Button>
              <Button variant="secondary" onClick={() => gerar('csv')} disabled={Boolean(gerando)} className="gap-2">
                {gerando === 'csv' ? <Loader2Icon className="w-4 h-4 animate-spin" /> : <FileSpreadsheetIcon className="w-4 h-4" />}
                Planilha de conferência
              </Button>
            </div>
            <p className="mt-3 flex items-start gap-1.5 text-xs text-gray-500">
              <DownloadIcon className="mt-0.5 w-3.5 h-3.5 shrink-0" />
              Os dados da empresa e de quem preenche ficam guardados neste navegador para o próximo ano. Confira tudo com o seu contador antes de transmitir.
            </p>
          </Card>

          {previa.avisos.length > 0 &&
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
              {previa.avisos.map((a, i) => <p key={i}>{a}</p>)}
            </div>
        }
        </>
      }
    </div>);

}

function FragmentoResponsavel({ r, aberto, alternar }: {r: Responsavel;aberto: boolean;alternar: () => void;}) {
  const paraOutros = r.total - r.valorProprio;
  return (
    <>
      <tr className="border-b hover:bg-gray-50">
        <td className="px-4 py-2">
          <button type="button" onClick={alternar} className="flex items-center gap-2 text-left font-medium text-gray-900" disabled={!r.beneficiarios.length}>
            {r.beneficiarios.length > 0 && <UsersIcon className="w-4 h-4 text-gray-400" />}
            {r.nome}
            {r.beneficiarios.length > 0 && <span className="text-xs font-normal text-teal-700">{aberto ? 'ocultar' : `${r.beneficiarios.length} atendido(s)`}</span>}
          </button>
        </td>
        <td className="px-4 py-2 text-gray-600 whitespace-nowrap">{formatarCpf(r.cpf)}</td>
        <td className="px-4 py-2 text-right whitespace-nowrap">{r.valorProprio ? reais(r.valorProprio) : '—'}</td>
        <td className="px-4 py-2 text-right whitespace-nowrap">{paraOutros ? reais(paraOutros) : '—'}</td>
        <td className="px-4 py-2 text-right font-medium whitespace-nowrap">{reais(r.total)}</td>
      </tr>
      {aberto && r.beneficiarios.map((b, i) =>
      <tr key={i} className="border-b bg-gray-50/60 text-xs">
          <td className="py-1.5 pl-10 pr-4 text-gray-700">↳ {b.nome}</td>
          <td className="px-4 py-1.5 text-gray-500">{b.cpf ? formatarCpf(b.cpf) : `nasc. ${formatarNasc(b.nascimento)}`}</td>
          <td className="px-4 py-1.5" />
          <td className="px-4 py-1.5 text-right">{reais(b.valor)}</td>
          <td className="px-4 py-1.5" />
        </tr>
      )}
    </>);

}
