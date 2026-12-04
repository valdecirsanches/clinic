/**
 * Conta de profissional autônomo (CPF) → empresa (CNPJ). A conta, o
 * consultório e todos os dados continuam os mesmos; a partir daí a conta pode
 * ter outras clínicas. Não há caminho de volta (CNPJ → CPF).
 */
import React, { useState } from 'react';
import { CheckCircle2Icon, Loader2Icon } from 'lucide-react';
import { Modal } from './ui/Modal';
import { Button } from './ui/Button';
import { Input } from './ui/Input';
import { API_BASE_URL } from '../config/api';
import { cnpjValido, mascaraCnpj, soDigitos } from '../utils/documentoConta';

export interface DadosConversaoCnpj {
  cnpj: string;
  razaoSocial: string;
  nome: string;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onConverter: (dados: DadosConversaoCnpj) => Promise<void>;
}

export function ConverterContaCnpjModal({ isOpen, onClose, onConverter }: Props) {
  const [cnpj, setCnpj] = useState('');
  const [razaoSocial, setRazaoSocial] = useState('');
  const [nome, setNome] = useState('');
  const [buscando, setBuscando] = useState(false);
  const [daReceita, setDaReceita] = useState(false);
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);

  const cnpjOk = cnpjValido(cnpj);

  const buscar = async (valor: string) => {
    setErro('');
    setDaReceita(false);
    if (!cnpjValido(valor)) {
      setErro('Este CNPJ não é válido. Confira os números.');
      return;
    }
    setBuscando(true);
    try {
      const r = await fetch(`${API_BASE_URL}/api/operadoras/consulta-cnpj/${soDigitos(valor)}`);
      const d = await r.json().catch(() => null);
      if (d?.encontrado) {
        setRazaoSocial(d.razaoSocial || '');
        setNome(d.nomeFantasia || d.razaoSocial || '');
        setDaReceita(true);
      }
    } catch {

      // sem a Receita: a pessoa preenche
    } finally {
      setBuscando(false);
    }
  };

  const converter = async () => {
    if (!cnpjOk || !razaoSocial.trim()) return;
    setSalvando(true);
    setErro('');
    try {
      await onConverter({ cnpj: soDigitos(cnpj), razaoSocial: razaoSocial.trim(), nome: nome.trim() });
      onClose();
    } catch (e: any) {
      setErro(e?.message || 'Não foi possível converter a conta.');
    } finally {
      setSalvando(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={() => !salvando && onClose()}
      title="Converter a conta para empresa (CNPJ)"
      footer={<>
          <Button variant="ghost" onClick={onClose} disabled={salvando}>Cancelar</Button>
          <Button onClick={converter} disabled={!cnpjOk || !razaoSocial.trim() || salvando} data-testid="confirmar-conversao">
            {salvando ? 'Convertendo…' : 'Converter para CNPJ'}
          </Button>
        </>}>
      
      <div className="space-y-4">
        <p className="text-sm text-gray-600">
          O seu consultório, os pacientes, a agenda e tudo o que já está no sistema continuam iguais. Depois da conversão, os documentos passam a sair com o CNPJ e você pode cadastrar outras clínicas.
          A conversão não pode ser desfeita.
        </p>
        <div className="relative">
          <Input
            label="CNPJ da empresa"
            value={cnpj}
            onChange={(e) => {
              const v = mascaraCnpj(e.target.value);
              setCnpj(v);
              if (soDigitos(v).length === 14) buscar(v);else
              setErro('');
            }}
            placeholder="00.000.000/0000-00"
            inputMode="numeric"
            data-testid="conversao-cnpj"
            required />
          
          {buscando && <Loader2Icon className="absolute right-3 top-9 h-5 w-5 animate-spin text-teal-600" />}
        </div>
        {daReceita &&
        <p className="flex items-center gap-2 text-sm text-teal-700">
            <CheckCircle2Icon className="h-4 w-4" /> Dados da Receita Federal preenchidos. É só conferir.
          </p>
        }
        <Input label="Razão social" value={razaoSocial} onChange={(e) => setRazaoSocial(e.target.value)} placeholder="Como está no CNPJ" required data-testid="conversao-razao" />
        <Input label="Nome da empresa (como os pacientes conhecem)" value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Clínica Bem-Estar" />
        {erro && <p role="alert" className="text-sm text-red-600">{erro}</p>}
      </div>
    </Modal>);

}
