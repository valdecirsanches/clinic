/**
 * Configurações › Cancelamento e multa: prazo para o paciente desmarcar sem
 * multa e o valor da multa (R$ fixo ou % da consulta). Vale para a Agenda e
 * para o robô do WhatsApp, que avisa o paciente e pede SIM/NÃO antes de
 * cancelar fora do prazo. A multa vira uma cobrança pendente no financeiro
 * do paciente, que a recepção pode cancelar (isentar).
 */
import React, { useEffect, useState } from 'react';
import { Button } from './ui/Button';
import { POLITICA_PADRAO, textoPolitica, usePoliticaCancelamento, type PoliticaCancelamento } from '../utils/politicaCancelamento';

interface Props {
  clinicaId: string;
  podeEditar: boolean;
  onSucesso: (titulo: string, msg?: string) => void;
  onErro: (titulo: string, msg?: string) => void;
}

export function PoliticaCancelamentoConfig({ clinicaId, podeEditar, onSucesso: success, onErro: error }: Props) {
  const { politica, carregada, salvar } = usePoliticaCancelamento(clinicaId, podeEditar);
  const [form, setForm] = useState<PoliticaCancelamento>(POLITICA_PADRAO);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    if (carregada) setForm(politica);
  }, [carregada, politica]);

  const mudou = JSON.stringify({ ...form, configurada: undefined }) !== JSON.stringify({ ...politica, configurada: undefined });

  const gravar = async () => {
    if (form.ativa && form.valor <= 0) {
      error('Informe o valor da multa', form.tipoValor === 'percentual' ? 'Use um percentual maior que zero.' : 'Use um valor em reais maior que zero.');
      return;
    }
    setSalvando(true);
    try {
      await salvar(form);
      success('Política salva', form.ativa ? 'O robô do WhatsApp já avisa o paciente sobre a multa.' : 'Multa por cancelamento desligada.');
    } catch (e: any) {
      error('Não foi possível salvar', e?.message || '');
    } finally {
      setSalvando(false);
    }
  };

  const campo = 'w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-teal-500 disabled:bg-gray-50';
  const previa = textoPolitica({ ...form, ativa: true });

  return (
    <div className="space-y-4 px-6 py-5 border-t border-gray-100" data-testid="politica-cancelamento">
      <label className="flex items-start gap-3">
        <input type="checkbox" className="mt-1 h-4 w-4" checked={form.ativa} disabled={!podeEditar} onChange={(e) => setForm({ ...form, ativa: e.target.checked })} data-testid="politica-ativa" />
        <span>
          <span className="font-medium text-gray-900">Cobrar multa quando o paciente desmarcar fora do prazo</span>
          <span className="block text-sm text-gray-500">
            Pelo WhatsApp, o robô avisa o valor e pede <strong>SIM</strong> para cancelar mesmo assim ou <strong>NÃO</strong> para manter a consulta.
            Remarcar não gera multa.
          </span>
        </span>
      </label>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="sm:col-span-3">
          <span className="mb-1 block text-sm font-medium text-gray-700">Prazo para desmarcar sem multa</span>
          <div role="radiogroup" aria-label="Tipo de prazo" className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className={`flex items-center gap-2 rounded-lg border p-3 text-sm ${form.tipoPrazo !== 'horario' ? 'border-teal-500 bg-teal-50' : 'border-gray-200'}`}>
              <input type="radio" name="tipo-prazo" checked={form.tipoPrazo !== 'horario'} disabled={!podeEditar} onChange={() => setForm({ ...form, tipoPrazo: 'horas' })} />
              <span className="flex flex-wrap items-center gap-2">
                Até
                <input id="politica-prazo" type="number" min={1} max={720} className="w-20 rounded border border-gray-300 px-2 py-1" disabled={!podeEditar || form.tipoPrazo === 'horario'} value={form.prazoHoras}
                onChange={(e) => setForm({ ...form, prazoHoras: Math.max(1, Math.min(720, Number(e.target.value) || 1)) })} aria-label="Horas de antecedência" />
                horas antes da consulta
              </span>
            </label>
            <label className={`flex items-center gap-2 rounded-lg border p-3 text-sm ${form.tipoPrazo === 'horario' ? 'border-teal-500 bg-teal-50' : 'border-gray-200'}`} data-testid="prazo-horario">
              <input type="radio" name="tipo-prazo" checked={form.tipoPrazo === 'horario'} disabled={!podeEditar} onChange={() => setForm({ ...form, tipoPrazo: 'horario' })} />
              <span className="flex flex-wrap items-center gap-2">
                Até as
                <input type="time" className="rounded border border-gray-300 px-2 py-1" disabled={!podeEditar || form.tipoPrazo !== 'horario'} value={form.horarioLimite || '16:00'}
                onChange={(e) => setForm({ ...form, horarioLimite: e.target.value || '16:00' })} aria-label="Horário limite" data-testid="horario-limite" />
                <select className="rounded border border-gray-300 px-2 py-1" disabled={!podeEditar || form.tipoPrazo !== 'horario'} value={form.diasAntes ?? 1}
                onChange={(e) => setForm({ ...form, diasAntes: Number(e.target.value) })} aria-label="Dia limite">
                  <option value={0}>do dia da consulta</option>
                  <option value={1}>do dia anterior</option>
                  <option value={2}>de 2 dias antes</option>
                  <option value={3}>de 3 dias antes</option>
                </select>
              </span>
            </label>
          </div>
        </div>
        <div>
          <label htmlFor="politica-tipo" className="mb-1 block text-sm font-medium text-gray-700">Tipo da multa</label>
          <select id="politica-tipo" className={campo} disabled={!podeEditar} value={form.tipoValor} onChange={(e) => setForm({ ...form, tipoValor: e.target.value as 'fixo' | 'percentual' })}>
            <option value="fixo">Valor fixo (R$)</option>
            <option value="percentual">Percentual do valor da consulta (%)</option>
          </select>
        </div>
        <div>
          <label htmlFor="politica-valor" className="mb-1 block text-sm font-medium text-gray-700">{form.tipoValor === 'percentual' ? 'Percentual (%)' : 'Valor (R$)'}</label>
          <input id="politica-valor" type="number" min={0} step={form.tipoValor === 'percentual' ? 1 : 0.01} max={form.tipoValor === 'percentual' ? 100 : undefined}
          className={campo} disabled={!podeEditar} value={form.valor}
          onChange={(e) => setForm({ ...form, valor: Math.max(0, Number(e.target.value) || 0) })} data-testid="politica-valor" />
        </div>
      </div>

      <label className="flex items-start gap-3">
        <input type="checkbox" className="mt-1 h-4 w-4" checked={form.cobrarFalta !== false} disabled={!podeEditar}
        onChange={(e) => setForm({ ...form, cobrarFalta: e.target.checked })} data-testid="politica-cobrar-falta" />
        <span className="text-sm text-gray-700">
          <span className="font-medium text-gray-800">Cobrar a mesma taxa quando o paciente faltar</span>
          <span className="block text-xs text-gray-500">
            Ao marcar a consulta como <strong>Faltou</strong> (ou quando o paciente pede para cancelar pelo WhatsApp depois do horário), a taxa é lançada no financeiro dele
            e ele recebe um aviso pelo WhatsApp. Se a falta for desmarcada, a cobrança pendente é cancelada.
          </span>
        </span>
      </label>

      <div className="rounded-lg border border-teal-100 bg-teal-50/60 p-3 text-sm text-gray-700">
        <p><strong>Como o paciente vê:</strong> {previa}</p>
        <p className="mt-1 text-xs text-gray-500">
          Use a variável <code className="rounded bg-white px-1">{'{politicaCancelamento}'}</code> na mensagem de lembrete ou confirmação para avisar antes.
          A multa fora do prazo vira uma cobrança pendente no financeiro do paciente; para isentar, é só cancelar essa cobrança.
        </p>
      </div>

      {podeEditar ?
      <div className="flex justify-end">
          <Button onClick={gravar} disabled={!mudou || salvando} data-testid="politica-salvar">{salvando ? 'Salvando…' : 'Salvar política'}</Button>
        </div> :

      <p className="text-xs text-gray-500">Somente o administrador da clínica altera o prazo e a multa.</p>
      }
    </div>);

}
