// ==================== POLÍTICA DE CANCELAMENTO (MULTA FORA DO PRAZO) ====================
// Por clínica, guardada no banco da clínica (configuracoes_clinica, chave
// 'politica_cancelamento'), para valer em todos os computadores e no robô do
// WhatsApp. Antes ficava só no navegador de quem configurou (localStorage).
//
//   ativa        liga o aviso de multa no WhatsApp e a cobrança
//   prazoHoras   antecedência mínima para desmarcar sem multa (ex.: 24)
//   tipoValor    'fixo' (R$) ou 'percentual' (% do valor da consulta)
//   valor        R$ ou %
//
// Remarcar não gera multa; só cancelar. A multa vira uma cobrança pendente
// (parcelas), que a recepção cobra ou cancela (isenta) no financeiro do paciente.

const CHAVE = 'politica_cancelamento';
const PADRAO = Object.freeze({ ativa: false, prazoHoras: 24, tipoValor: 'fixo', valor: 0 });
const OFFSET_BRASILIA = '-03:00'; // sem horário de verão desde 2019

const p = (db, metodo, sql, args = []) => new Promise((ok, falha) => {
  db[metodo](sql, args, function (err, linha) {
    if (err) return falha(err);
    ok(metodo === 'run' ? this : linha);
  });
});

function normalizar(bruta) {
  const b = bruta && typeof bruta === 'object' ? bruta : {};
  const prazo = Math.round(Number(b.prazoHoras));
  const valor = Number(String(b.valor ?? b.valorTaxa ?? 0).replace(',', '.'));
  const tipoValor = b.tipoValor === 'percentual' ? 'percentual' : 'fixo';
  return {
    ativa: b.ativa === undefined ? Number(b.valorTaxa) > 0 : Boolean(b.ativa),
    prazoHoras: Number.isFinite(prazo) && prazo > 0 && prazo <= 720 ? prazo : PADRAO.prazoHoras,
    tipoValor,
    valor: Number.isFinite(valor) && valor > 0 ? Math.min(tipoValor === 'percentual' ? 100 : 100000, Math.round(valor * 100) / 100) : 0
  };
}

async function lerPolitica(db) {
  try {
    const linha = await p(db, 'get', 'SELECT valor FROM configuracoes_clinica WHERE chave = ?', [CHAVE]);
    if (!linha) return { ...PADRAO, configurada: false };
    return { ...normalizar(JSON.parse(linha.valor)), configurada: true };
  } catch {
    return { ...PADRAO, configurada: false };
  }
}

async function salvarPolitica(db, bruta) {
  const pol = normalizar(bruta);
  const agora = new Date().toISOString();
  const json = JSON.stringify(pol);
  const r = await p(db, 'run', 'UPDATE configuracoes_clinica SET valor = ?, atualizadoEm = ? WHERE chave = ?', [json, agora, CHAVE]);
  if (!r || !r.changes) {
    await p(db, 'run', 'INSERT INTO configuracoes_clinica (id, chave, valor, atualizadoEm) VALUES (?, ?, ?, ?)', [`cfg_${CHAVE}`, CHAVE, json, agora]).
    catch(() => p(db, 'run', 'UPDATE configuracoes_clinica SET valor = ?, atualizadoEm = ? WHERE chave = ?', [json, agora, CHAVE]));
  }
  return { ...pol, configurada: true };
}

const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

/** Valor da multa para esta consulta (percentual usa o valor da consulta). */
function valorDaMulta(pol, consulta) {
  if (!pol || !pol.valor) return 0;
  if (pol.tipoValor === 'percentual') return Math.round(Number(consulta && consulta.valor || 0) * pol.valor) / 100;
  return pol.valor;
}

/** "multa de R$ 50,00" / "multa de 50% do valor da consulta (R$ 100,00)" / "multa" */
function descreverMulta(pol, consulta) {
  const v = valorDaMulta(pol, consulta);
  if (pol.tipoValor === 'percentual' && pol.valor) {
    return v > 0 ? `multa de ${pol.valor}% do valor da consulta (${brl(v)})` : `multa de ${pol.valor}% do valor da consulta`;
  }
  return v > 0 ? `multa de ${brl(v)}` : 'multa';
}

/** Data/hora da consulta como instante (horário de Brasília). */
function instanteDaConsulta(consulta) {
  const data = String(consulta && consulta.data || '').slice(0, 10);
  const hora = String(consulta && consulta.horario || '00:00').slice(0, 5);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || !/^\d{2}:\d{2}$/.test(hora)) return null;
  const t = Date.parse(`${data}T${hora}:00${OFFSET_BRASILIA}`);
  return Number.isFinite(t) ? t : null;
}

/**
 * Avalia o cancelamento AGORA: está fora do prazo? quanto custa?
 * → { aplica, foraDoPrazo, horasRestantes, valorMulta, descricaoMulta, prazoHoras }
 */
function avaliarCancelamento(pol, consulta, agora = Date.now()) {
  const inst = instanteDaConsulta(consulta);
  const base = { aplica: false, foraDoPrazo: false, horasRestantes: null, valorMulta: 0, descricaoMulta: '', prazoHoras: pol && pol.prazoHoras };
  if (!pol || !pol.ativa || inst == null) return base;
  const horasRestantes = (inst - agora) / 3600000;
  if (horasRestantes < 0) return { ...base, horasRestantes }; // já passou: é falta, não desmarcação
  const foraDoPrazo = horasRestantes < pol.prazoHoras;
  return {
    ...base,
    aplica: foraDoPrazo,
    foraDoPrazo,
    horasRestantes,
    valorMulta: foraDoPrazo ? valorDaMulta(pol, consulta) : 0,
    descricaoMulta: foraDoPrazo ? descreverMulta(pol, consulta) : ''
  };
}

function falarTempo(horas) {
  if (horas < 1) {
    const min = Math.max(1, Math.round(horas * 60));
    return `${min} minuto${min === 1 ? '' : 's'}`;
  }
  const h = Math.max(1, Math.round(horas));
  return `cerca de ${h} hora${h === 1 ? '' : 's'}`;
}

const dataBR = (d) => {
  const [a, m, dd] = String(d || '').slice(0, 10).split('-');
  return a && m && dd ? `${dd}/${m}/${a}` : String(d || '');
};

/** Mensagem do robô pedindo SIM/NÃO antes de cancelar fora do prazo. */
function mensagemAvisoMulta(consulta, aval, nomePaciente) {
  const nome = String(nomePaciente || '').split(' ')[0];
  return `⚠️ ${nome ? `${nome}, s` : 'S'}ua consulta é em *${dataBR(consulta.data)} às ${String(consulta.horario).slice(0, 5)}* (faltam ${falarTempo(aval.horasRestantes)}).\n\n` +
  `Cancelamentos com menos de *${aval.prazoHoras} horas* de antecedência têm *${aval.descricaoMulta}*.\n\n` +
  'Responda *SIM* para cancelar mesmo assim ou *NÃO* para manter a sua consulta.';
}

/** Texto para a variável {politicaCancelamento} dos lembretes/confirmações. */
function textoPolitica(pol, consulta) {
  if (!pol || !pol.ativa) return '';
  return `Desmarcações com menos de ${pol.prazoHoras} horas de antecedência estão sujeitas a ${descreverMulta(pol, consulta || {})}.`;
}

/** Texto curto guardado na consulta e mostrado no card ("FORA DO PRAZO …"). */
function rotuloTaxa(aval) {
  return aval.valorMulta > 0 ?
  `FORA DO PRAZO de ${aval.prazoHoras}h - Taxa de cancelamento: ${brl(aval.valorMulta)}` :
  `FORA DO PRAZO de ${aval.prazoHoras}h - Taxa de cancelamento aplicável`;
}

async function garantirColunas(db) {
  for (const [col, tipo] of [['multaValor', 'DOUBLE'], ['multaAvisadaEm', 'VARCHAR(50)'], ['multaPendenteDesde', 'VARCHAR(50)'], ['multaCobrancaId', 'VARCHAR(191)'], ['taxaCancelamento', 'VARCHAR(120)']]) {
    await p(db, 'run', `ALTER TABLE consultas ADD COLUMN ${col} ${tipo}`).catch(() => {});
  }
}

/**
 * Registra a multa na consulta cancelada e cria a cobrança pendente (parcela).
 * Idempotente: se a consulta já tem cobrança, não cria outra.
 */
async function registrarMulta(db, consulta, aval, { avisadaEm, canal = 'WhatsApp' } = {}) {
  await garantirColunas(db);
  const atual = await p(db, 'get', 'SELECT multaCobrancaId FROM consultas WHERE id = ?', [consulta.id]).catch(() => null);
  let cobrancaId = atual && atual.multaCobrancaId || null;
  if (!cobrancaId && aval.valorMulta > 0 && consulta.pacienteId) {
    try {
      const garantir = require('../routes/parcelas').garantirTabelaParcelas;
      if (garantir) await garantir(db);
    } catch {

      // tabela já existe na clínica
    }
    cobrancaId = `parc_multa_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const agoraIso = new Date().toISOString();
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    const obs = `Multa por cancelamento fora do prazo (${aval.prazoHoras}h) da consulta de ${dataBR(consulta.data)} às ${String(consulta.horario).slice(0, 5)}` +
    `${consulta.profissional ? ` com ${consulta.profissional}` : ''}. Cancelada pelo paciente via ${canal}` +
    `${avisadaEm ? `; aviso da multa enviado e aceito em ${new Date(avisadaEm).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}` : ''}. ` +
    'Para isentar, cancele esta cobrança.';
    await p(db, 'run',
    `INSERT INTO parcelas (id, pacienteId, profissionalId, numeroParcela, valorParcela, dataVencimento, status, observacoes, criadoEm, dataEmissao)
       VALUES (?, ?, ?, 1, ?, ?, 'pendente', ?, ?, ?)`,
    [cobrancaId, consulta.pacienteId, consulta.profissionalId || null, aval.valorMulta, hoje, obs, agoraIso, agoraIso]).
    catch((err) => {
      console.error(`💸 ❌ [multa] Não criou a cobrança da consulta ${consulta.id}: ${err.message}`);
      cobrancaId = null;
    });
  }
  await p(db, 'run', 'UPDATE consultas SET taxaCancelamento = ?, multaValor = ?, multaAvisadaEm = ?, multaCobrancaId = ? WHERE id = ?',
  [rotuloTaxa(aval), aval.valorMulta || 0, avisadaEm || null, cobrancaId, consulta.id]).
  catch((err) => console.error(`💸 ❌ [multa] Não registrou na consulta ${consulta.id}: ${err.message}`));
  console.log(`💸 [multa] Consulta ${consulta.id}: ${rotuloTaxa(aval)}${cobrancaId ? ` · cobrança ${cobrancaId}` : ''}`);
  return { cobrancaId, rotulo: rotuloTaxa(aval) };
}

module.exports = {
  CHAVE, PADRAO,
  lerPolitica, salvarPolitica, normalizar,
  valorDaMulta, descreverMulta, avaliarCancelamento, instanteDaConsulta,
  mensagemAvisoMulta, textoPolitica, rotuloTaxa, registrarMulta, falarTempo, garantirColunas
};
