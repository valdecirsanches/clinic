// ==================== CONTA DE PROFISSIONAL AUTÔNOMO (CPF) ====================
// Além da conta de empresa (CNPJ, quantas clínicas quiser), o profissional que
// atende como pessoa física pode usar o EasyClin com o próprio CPF. É a mesma
// estrutura de sempre — uma operadora com a sua clínica —, marcada com
// tipoPessoa = 'PF', e com uma regra a mais: UMA clínica só. Quando abrir uma
// empresa, a conta é convertida para CNPJ (sem perder nada) e passa a poder
// ter outras clínicas. O caminho inverso não existe.
//
// O CPF da conta PF também fica em operadoras.cnpj, que é o "documento da
// conta" (NOT NULL UNIQUE): 11 dígitos nunca colidem com um CNPJ (14).

const dbGlobal = require('../databaseGlobal');
const { cpfValido, cnpjValido } = require('./dmed');

const digitos = (v) => String(v || '').replace(/\D/g, '');

/** Tipo da conta ('PF' | 'PJ') e CPF, ou null se a operadora não existir. */
async function dadosDaConta(operadoraId) {
  if (!operadoraId) return null;
  const op = await dbGlobal.prepare('SELECT id, tipoPessoa, cpf, cnpj, nome, razaoSocial FROM operadoras WHERE id = ?').get(String(operadoraId));
  if (!op) return null;
  return { ...op, tipoPessoa: op.tipoPessoa === 'PF' ? 'PF' : 'PJ' };
}

async function ehContaPF(operadoraId) {
  const c = await dadosDaConta(operadoraId);
  return Boolean(c && c.tipoPessoa === 'PF');
}

const MENSAGEM_LIMITE = 'Conta de profissional autônomo (CPF) tem uma clínica só. ' +
'Para cadastrar outras clínicas, converta a conta para empresa (CNPJ) em Clínicas → "Converter para CNPJ".';

/** null = pode criar; objeto = bloqueio (403) */
async function bloqueioNovaClinica(operadoraId) {
  const conta = await dadosDaConta(operadoraId);
  if (!conta || conta.tipoPessoa !== 'PF') return null;
  const r = await dbGlobal.prepare('SELECT COUNT(*) AS total FROM clinicas WHERE operadoraId = ?').get(conta.id);
  if (Number(r && r.total || 0) < 1) return null;
  return { error: MENSAGEM_LIMITE, message: MENSAGEM_LIMITE, code: 'LIMITE_PF' };
}

/** Já existe conta com este CPF (como PF, ou PF que virou empresa)? */
async function contaDoCpf(cpf) {
  const d = digitos(cpf);
  if (d.length !== 11) return null;
  const rows = await dbGlobal.prepare('SELECT id, nome, cnpj, cpf, tipoPessoa FROM operadoras').all();
  return rows.find((o) => digitos(o.cpf) === d || digitos(o.cnpj) === d) || null;
}

/**
 * Converte a conta PF para empresa. A clínica continua a mesma, com todos os
 * dados; passa a ter o CNPJ. Devolve a operadora atualizada.
 */
async function converterParaEmpresa(operadoraId, { cnpj, razaoSocial, nome }) {
  const conta = await dadosDaConta(operadoraId);
  if (!conta) throw Object.assign(new Error('Conta não encontrada.'), { status: 404 });
  if (conta.tipoPessoa !== 'PF') throw Object.assign(new Error('Esta conta já é de empresa (CNPJ).'), { status: 400 });
  const d = digitos(cnpj);
  if (!cnpjValido(d)) throw Object.assign(new Error('CNPJ inválido.'), { status: 400 });
  const razao = String(razaoSocial || '').trim();
  if (!razao) throw Object.assign(new Error('Informe a razão social da empresa.'), { status: 400 });
  const rows = await dbGlobal.prepare('SELECT id, cnpj FROM operadoras').all();
  if (rows.some((o) => o.id !== conta.id && digitos(o.cnpj) === d)) {
    throw Object.assign(new Error('Este CNPJ já tem uma conta no EasyClin.'), { status: 409, code: 'CNPJ_EM_USO' });
  }
  const nomeFinal = String(nome || '').trim() || conta.nome;
  await dbGlobal.prepare("UPDATE operadoras SET tipoPessoa = 'PJ', cnpj = ?, razaoSocial = ?, nome = ? WHERE id = ?").
  run(d, razao, nomeFinal, conta.id);
  // a clínica (única) passa a usar o CNPJ nos documentos e na DMED
  await dbGlobal.prepare("UPDATE clinicas SET cnpj = ? WHERE operadoraId = ? AND (cnpj IS NULL OR cnpj = '')").run(d, conta.id);
  return { ...conta, tipoPessoa: 'PJ', cnpj: d, razaoSocial: razao, nome: nomeFinal };
}

module.exports = { dadosDaConta, ehContaPF, bloqueioNovaClinica, contaDoCpf, converterParaEmpresa, cpfValido, cnpjValido, digitos, MENSAGEM_LIMITE };
