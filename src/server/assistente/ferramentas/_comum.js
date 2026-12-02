// ==================== FERRAMENTAS — APOIO COMUM ====================
// Período, valores e paciente: o que as ferramentas de consulta repetem.
// Regra de privacidade: o que volta para a IA tem nome, idade e números; CPF,
// telefone, endereço e data de nascimento completa ficam fora.

const { getClinicaDB } = require('../../databaseClinica');
const A = require('../../services/assistenteAgenda');

const DATA = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' };
const PACIENTE = { type: 'string', maxLength: 120, description: 'Nome do paciente como foi dito. Nunca invente.' };
const INICIO = { ...DATA, description: 'Início do período (AAAA-MM-DD). Sem ele: primeiro dia do mês atual.' };
const FIM = { ...DATA, description: 'Fim do período (AAAA-MM-DD), inclusive. Sem ele: hoje.' };

function objeto(properties, required = []) {
  return { type: 'object', properties, required, additionalProperties: false };
}

async function linhas(clinicaId, sql, params = []) {
  const db = getClinicaDB(clinicaId);
  const [rows] = await db.execute(sql, params);
  return rows || [];
}

/** { inicio, fim } em AAAA-MM-DD; padrão: do dia 1º do mês até hoje */
function periodo(args, agora) {
  const hoje = agora.hoje;
  const inicio = args.inicio || `${hoje.slice(0, 8)}01`;
  let fim = args.fim || hoje;
  if (fim < inicio) fim = inicio;
  return { inicio, fim };
}

const dataDe = (v) => A.normalizarData(v instanceof Date ? v : String(v || ''));
const dataBr = (d) => d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '';
const reais = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const arred = (v) => Math.round(Number(v || 0) * 100) / 100;
const noPeriodo = (d, p) => Boolean(d) && d >= p.inicio && d <= p.fim;

function idade(nascimento, hoje) {
  const n = dataDe(nascimento);
  if (!n) return null;
  let anos = Number(hoje.slice(0, 4)) - Number(n.slice(0, 4));
  if (hoje.slice(5) < n.slice(5)) anos--;
  return anos >= 0 && anos < 130 ? anos : null;
}

/**
 * Paciente pelo nome falado: { paciente } quando é um só, { candidatos } quando
 * há vários, { nenhum: true } quando não acha.
 */
async function acharPaciente(clinicaId, nome) {
  const lista = await A.buscarPacientes(clinicaId, nome);
  if (!lista.length) return { nenhum: true };
  const alvo = A.nomeComparavel ? A.nomeComparavel(nome) : String(nome).toLowerCase();
  const exato = lista.filter((p) => (A.nomeComparavel ? A.nomeComparavel(p.nome) : p.nome.toLowerCase()) === alvo);
  if (exato.length === 1) return { paciente: exato[0] };
  if (lista.length === 1) return { paciente: lista[0] };
  return { candidatos: lista.map((p) => p.nome) };
}

const leitura = (fala, dados = null) => ({ tipo: 'conversa', fala, dados });

module.exports = { DATA, PACIENTE, INICIO, FIM, objeto, linhas, periodo, dataDe, dataBr, reais, arred, noPeriodo, idade, acharPaciente, leitura };
