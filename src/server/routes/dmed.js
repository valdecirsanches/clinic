// ==================== DMED (Receita Federal) ====================
// Prévia, arquivo de importação do PGD Dmed e planilha de conferência.
// Só o administrador da clínica e o super administrador.
//
// A DMED é entregue pela MATRIZ com as informações de todos os estabelecimentos:
// por isso entram todas as clínicas da mesma operadora com a mesma raiz de CNPJ
// (8 primeiros dígitos) da clínica escolhida.

const express = require('express');
const contaPF = require('../services/contaPessoaFisica');
const router = express.Router();
const { getClinicaDB } = require('../databaseClinica');
const dbGlobal = require('../databaseGlobal');
const dmed = require('../services/dmed');

const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');

function soAdmin(req, res, next) {
  if (!req.usuario || !['admin', 'super_admin'].includes(req.usuario.tipo)) {
    return res.status(403).json({ error: 'Somente o administrador da clínica gera a DMED.' });
  }
  next();
}
router.use(soAdmin);

const todas = (db, sql, params = []) => new Promise((ok, falha) => db.all(sql, params, (e, rows) => e ? falha(e) : ok(rows || [])));

async function colunas(db, tabela) {
  const rows = await todas(db, `SHOW COLUMNS FROM ${tabela}`).catch(() => []);
  return new Set(rows.map((r) => r.Field || r.field || r.name));
}

/** clínicas que entram na declaração (mesma operadora e mesma raiz de CNPJ) */
async function clinicasDaDeclaracao(clinicaId) {
  const clinica = await dbGlobal.prepare('SELECT id, operadoraId, nome, cnpj FROM clinicas WHERE id = ?').get(clinicaId);
  if (!clinica) return { clinica: null, grupo: [] };
  const raiz = soDigitos(clinica.cnpj).slice(0, 8);
  if (raiz.length !== 8) return { clinica, grupo: [clinica] };
  const irmas = await dbGlobal.prepare('SELECT id, operadoraId, nome, cnpj FROM clinicas WHERE operadoraId = ?').all(clinica.operadoraId);
  const grupo = irmas.filter((c) => soDigitos(c.cnpj).slice(0, 8) === raiz);
  return { clinica, grupo: grupo.length ? grupo : [clinica] };
}

/** pacientes e recebimentos pagos do ano de cada clínica do grupo (ids prefixados pela clínica) */
async function carregarDados(grupo, ano, { recibos = true, parcelas = true } = {}) {
  const pacientes = [];
  const recebimentos = [];
  const avisos = [];
  const filtroAno = ['%' + ano + '-%', '%/' + ano + '%'];
  for (const c of grupo) {
    const db = getClinicaDB(c.id);
    const pre = (id) => (id ? `${c.id}:${id}` : null);
    const colsP = await colunas(db, 'pacientes');
    const pedir = ['id', 'nome', 'cpf', 'dataNascimento', 'titularId', 'nomeResponsavel', 'cpfResponsavel'].filter((k) => colsP.has(k));
    const ps = await todas(db, `SELECT ${pedir.join(', ')} FROM pacientes`).catch((e) => {
      avisos.push(`Clínica ${c.nome}: não foi possível ler os pacientes (${e.message}).`);
      return [];
    });
    for (const p of ps) pacientes.push({ ...p, id: pre(p.id), titularId: pre(p.titularId), clinicaNome: c.nome });

    if (recibos) {
      const rs = await todas(db,
      `SELECT id, pacienteId, valor, dataPagamento FROM financeiro WHERE tipo = 'recibo' AND status = 'pago' AND (dataPagamento LIKE ? OR dataPagamento LIKE ?)`, filtroAno).
      catch(() => []);
      for (const r of rs) recebimentos.push({ ...r, pacienteId: pre(r.pacienteId), origem: 'recibo', clinicaNome: c.nome });
    }
    if (parcelas) {
      const rs = await todas(db,
      `SELECT id, pacienteId, valorParcela AS valor, dataPagamento FROM parcelas WHERE status = 'pago' AND (dataPagamento LIKE ? OR dataPagamento LIKE ?)`, filtroAno).
      catch(() => []);
      for (const r of rs) recebimentos.push({ ...r, pacienteId: pre(r.pacienteId), origem: 'parcela', clinicaNome: c.nome });
    }
  }
  return { pacientes, recebimentos, avisos };
}

function lerPedido(origem) {
  const clinicaId = String(origem.clinicaId || '').trim();
  const ano = Number(origem.ano);
  const fontes = {
    recibos: String(origem.recibos ?? 'true') !== 'false',
    parcelas: String(origem.parcelas ?? 'true') !== 'false'
  };
  return { clinicaId, ano, fontes };
}

async function montar(clinicaId, ano, fontes) {
  const { clinica, grupo } = await clinicasDaDeclaracao(clinicaId);
  if (!clinica) {
    const e = new Error('Clínica não encontrada.');
    e.status = 404;
    throw e;
  }
  // Profissional autônomo (CPF) não entrega DMED: os recibos vão pelo Receita Saúde
  if (await contaPF.ehContaPF(clinica.operadoraId)) {
    const e = new Error('Conta de profissional autônomo (CPF): a DMED não se aplica. Os recibos dos pacientes são emitidos pelo Receita Saúde, da Receita Federal.');
    e.status = 400;
    e.code = 'DMED_CONTA_PF';
    throw e;
  }
  const dados = await carregarDados(grupo, ano, fontes);
  const decl = dmed.montarDeclaracao({ ano, pacientes: dados.pacientes, recebimentos: dados.recebimentos });
  // a pendência aponta a clínica e o id do paciente para corrigir
  for (const p of decl.pendencias) {
    const id = String(p.corrigirPacienteId || p.pacienteId || '');
    const [cid, pid] = id.includes(':') ? id.split(':') : ['', id];
    p.clinicaId = cid || null;
    p.pacienteIdLocal = pid || null;
    p.clinicaNome = grupo.find((c) => c.id === cid)?.nome || '';
  }
  return { clinica, grupo, decl, avisos: dados.avisos };
}

router.get('/previa', async (req, res) => {
  const { clinicaId, ano, fontes } = lerPedido(req.query);
  if (!clinicaId) return res.status(400).json({ error: 'Selecione a clínica.' });
  if (!Number.isInteger(ano) || ano < 2010 || ano > new Date().getFullYear()) return res.status(400).json({ error: 'Ano-calendário inválido.' });
  try {
    const { clinica, grupo, decl, avisos } = await montar(clinicaId, ano, fontes);
    const matriz = grupo.find((c) => soDigitos(c.cnpj).slice(8, 12) === '0001') || clinica;
    res.json({
      ano,
      anoReferencia: ano + 1,
      prazo: `último dia útil de fevereiro de ${ano + 1}`,
      fontes,
      clinicas: grupo.map((c) => ({ id: c.id, nome: c.nome, cnpj: soDigitos(c.cnpj) })),
      sugestao: { cnpj: soDigitos(matriz.cnpj), nomeEmpresarial: matriz.nome || '' },
      totais: decl.totais,
      responsaveis: decl.responsaveis,
      pendencias: decl.pendencias,
      avisos
    });
  } catch (e) {
    console.error('🧾 [dmed] prévia:', e);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Não foi possível montar a DMED agora.' });
  }
});

async function gerarResposta(req, res, tipo) {
  const { clinicaId, ano, fontes } = lerPedido(req.body || {});
  if (!clinicaId) return res.status(400).json({ error: 'Selecione a clínica.' });
  if (!Number.isInteger(ano) || ano < 2010 || ano > new Date().getFullYear()) return res.status(400).json({ error: 'Ano-calendário inválido.' });
  try {
    const { decl } = await montar(clinicaId, ano, fontes);
    if (tipo === 'csv') {
      const csv = dmed.gerarConferenciaCsv(decl);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="dmed-${ano}-conferencia.csv"`);
      return res.send(csv);
    }
    const cab = { ...(req.body.cabecalho || {}), anoCalendario: ano };
    const erros = dmed.validarCabecalho(cab);
    if (!decl.responsaveis.length) erros.push(`Nenhum recebimento de pessoa física pago em ${ano} pronto para declarar.`);
    if (erros.length) return res.status(400).json({ error: 'Confira os dados da declaração.', erros });
    const txt = dmed.gerarArquivo(cab, decl);
    console.log(`🧾 [dmed] arquivo ${ano} da clínica ${clinicaId}: ${decl.responsaveis.length} responsáveis, ${decl.pendencias.length} pendências (por ${req.usuario.email})`);
    res.setHeader('Content-Type', 'text/plain; charset=iso-8859-1');
    res.setHeader('Content-Disposition', `attachment; filename="DMED-${soDigitos(cab.cnpj)}-${ano}.txt"`);
    res.setHeader('X-Dmed-Pendencias', String(decl.pendencias.length));
    return res.send(Buffer.from(txt, 'latin1'));
  } catch (e) {
    console.error('🧾 [dmed] geração:', e);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Não foi possível gerar a DMED agora.' });
  }
}

router.post('/arquivo', (req, res) => gerarResposta(req, res, 'txt'));
router.post('/conferencia', (req, res) => gerarResposta(req, res, 'csv'));

module.exports = router;
