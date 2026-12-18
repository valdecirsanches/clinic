// ==================== POLÍTICA DE CANCELAMENTO (MULTA FORA DO PRAZO) ====================
// Por clínica, guardada no banco da clínica (configuracoes_clinica, chave
// 'politica_cancelamento'), para valer em todos os computadores e no robô do
// WhatsApp. Antes ficava só no navegador de quem configurou (localStorage).
//
//   ativa        liga o aviso de multa no WhatsApp e a cobrança
//   tipoPrazo    'horas'   → desmarcar com pelo menos prazoHoras de antecedência
//                'horario' → desmarcar até horarioLimite de diasAntes dia(s) antes
//                            (ex.: "até as 16:00 do dia anterior à consulta")
//   prazoHoras   antecedência mínima em horas (tipoPrazo 'horas', ex.: 24)
//   diasAntes    0 = no dia da consulta, 1 = dia anterior… (tipoPrazo 'horario')
//   horarioLimite 'HH:MM' (tipoPrazo 'horario', ex.: '16:00')
//   tipoValor    'fixo' (R$) ou 'percentual' (% do valor da consulta)
//   valor        R$ ou %
//
// Remarcar não gera multa; só cancelar. Cancelar DEPOIS do horário da consulta também é fora do prazo (mesma regra). A multa vira uma cobrança pendente
// (parcelas), que a recepção cobra ou cancela (isenta) no financeiro do paciente.

const CHAVE = 'politica_cancelamento';
const PADRAO = Object.freeze({ ativa: false, tipoPrazo: 'horas', prazoHoras: 24, diasAntes: 1, horarioLimite: '16:00', tipoValor: 'fixo', valor: 0, cobrarFalta: true });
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
  const dias = Math.round(Number(b.diasAntes));
  const hm = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(b.horarioLimite || '').trim());
  return {
    ativa: b.ativa === undefined ? Number(b.valorTaxa) > 0 : Boolean(b.ativa),
    tipoPrazo: b.tipoPrazo === 'horario' ? 'horario' : 'horas',
    prazoHoras: Number.isFinite(prazo) && prazo > 0 && prazo <= 720 ? prazo : PADRAO.prazoHoras,
    diasAntes: Number.isFinite(dias) && dias >= 0 && dias <= 30 ? dias : PADRAO.diasAntes,
    horarioLimite: hm ? `${hm[1].padStart(2, '0')}:${hm[2]}` : PADRAO.horarioLimite,
    tipoValor,
    valor: Number.isFinite(valor) && valor > 0 ? Math.min(tipoValor === 'percentual' ? 100 : 100000, Math.round(valor * 100) / 100) : 0,
    // Falta (não comparecimento) cobra a mesma taxa. Ligado por padrão.
    cobrarFalta: b.cobrarFalta === undefined ? true : Boolean(b.cobrarFalta)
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

const diasTexto = (n) => n === 0 ? 'do dia da consulta' : n === 1 ? 'do dia anterior à consulta' : `de ${n} dias antes da consulta`;

/** Trecho para "Cancelamentos ___ têm multa": "com menos de 24 horas de antecedência" / "depois das 16:00 do dia anterior à consulta" */
function descricaoPrazo(pol) {
  if (pol && pol.tipoPrazo === 'horario') return `depois das ${pol.horarioLimite} ${diasTexto(pol.diasAntes)}`;
  return `com menos de ${pol ? pol.prazoHoras : 24} horas de antecedência`;
}

/** Rótulo curto: "24h" / "até 16:00 do dia anterior" */
function rotuloPrazo(pol) {
  if (pol && pol.tipoPrazo === 'horario') {
    const d = pol.diasAntes === 0 ? 'do dia' : pol.diasAntes === 1 ? 'do dia anterior' : `de ${pol.diasAntes} dias antes`;
    return `até ${pol.horarioLimite} ${d}`;
  }
  return `${pol ? pol.prazoHoras : 24}h`;
}

/** "YYYY-MM-DD" menos n dias */
function diasAntesDe(data, n) {
  const t = Date.parse(`${data}T12:00:00Z`) - n * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}

/** Último instante para desmarcar sem multa (horário de Brasília). */
function limiteSemMulta(pol, consulta) {
  const inst = instanteDaConsulta(consulta);
  if (inst == null) return null;
  if (pol.tipoPrazo === 'horario') {
    const data = diasAntesDe(String(consulta.data).slice(0, 10), pol.diasAntes);
    const t = Date.parse(`${data}T${pol.horarioLimite}:00${OFFSET_BRASILIA}`);
    return Number.isFinite(t) ? Math.min(t, inst) : null;
  }
  return inst - pol.prazoHoras * 3600000;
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
  const base = {
    aplica: false, foraDoPrazo: false, horasRestantes: null, valorMulta: 0, descricaoMulta: '',
    prazoHoras: pol && pol.prazoHoras, descricaoPrazo: descricaoPrazo(pol), rotuloPrazo: rotuloPrazo(pol), limite: null
  };
  if (!pol || !pol.ativa || inst == null) return base;
  const horasRestantes = (inst - agora) / 3600000; // negativo = o horário da consulta já passou: vale a mesma regra (o limite é sempre anterior à consulta, então fica fora do prazo)
  const limite = limiteSemMulta(pol, consulta);
  const foraDoPrazo = limite != null && agora > limite;
  return {
    ...base,
    aplica: foraDoPrazo,
    foraDoPrazo,
    horasRestantes,
    limite: limite != null ? new Date(limite).toISOString() : null,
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
  const quando = aval.horasRestantes != null && aval.horasRestantes < 0 ? 'o horário já passou' : `faltam ${falarTempo(aval.horasRestantes)}`;
  return `⚠️ ${nome ? `${nome}, s` : 'S'}ua consulta é em *${dataBR(consulta.data)} às ${String(consulta.horario).slice(0, 5)}* (${quando}).\n\n` +
  `Cancelamentos *${aval.descricaoPrazo}* têm *${aval.descricaoMulta}*.\n\n` +
  'Responda *SIM* para cancelar mesmo assim ou *NÃO* para manter a sua consulta.';
}

/** Texto para a variável {politicaCancelamento} dos lembretes/confirmações. */
function textoPolitica(pol, consulta) {
  if (!pol || !pol.ativa) return '';
  return `Desmarcações ${descricaoPrazo(pol)} estão sujeitas a ${descreverMulta(pol, consulta || {})}.`;
}

/** Texto curto guardado na consulta e mostrado no card ("FORA DO PRAZO …"). */
function rotuloTaxa(aval) {
  if (aval.motivo === 'falta') return aval.valorMulta > 0 ? `FALTA - Taxa de falta: ${brl(aval.valorMulta)}` : 'FALTA - Taxa de falta aplicável';
  const prazo = /^\d+h$/.test(aval.rotuloPrazo || '') ? `de ${aval.rotuloPrazo}` : `(${aval.rotuloPrazo})`;
  return aval.valorMulta > 0 ?
  `FORA DO PRAZO ${prazo} - Taxa de cancelamento: ${brl(aval.valorMulta)}` :
  `FORA DO PRAZO ${prazo} - Taxa de cancelamento aplicável`;
}

// Colunas da multa na tabela consultas. IMPORTANTE: nada de ALTER TABLE a cada
// mensagem — no MySQL o ALTER espera (sem prazo) todas as leituras abertas da
// tabela, e o robô do WhatsApp travava sem responder. Agora: uma verificação
// leve (information_schema) por clínica e processo; ALTER só se faltar coluna.
const COLUNAS_MULTA = [['multaValor', 'DOUBLE'], ['multaAvisadaEm', 'VARCHAR(50)'], ['multaPendenteDesde', 'VARCHAR(50)'], ['multaCobrancaId', 'VARCHAR(191)'], ['taxaCancelamento', 'VARCHAR(120)'],
// metadados do cancelamento gravados pelo robô (webhook.js)
['dataCancelamento', 'VARCHAR(20)'], ['horaCancelamento', 'VARCHAR(10)'], ['canceladoPor', 'VARCHAR(60)'], ['canalCancelamento', 'VARCHAR(40)']];
const colunasGarantidas = new WeakMap(); // db → Promise

async function colunasExistentes(db) {
  const linhas = await new Promise((ok) => db.all(
    "SELECT COLUMN_NAME AS nome FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'consultas'",
    [], (err, rows) => ok(err ? null : rows)));
  if (!linhas) return null; // banco sem information_schema (ex.: SQLite): tenta o ALTER uma vez
  return new Set(linhas.map((l) => l.nome || l.COLUMN_NAME));
}

function garantirColunas(db) {
  if (!db) return Promise.resolve();
  if (colunasGarantidas.has(db)) return colunasGarantidas.get(db);
  const tarefa = (async () => {
    const existentes = await colunasExistentes(db);
    for (const [col, tipo] of COLUNAS_MULTA) {
      if (existentes && existentes.has(col)) continue;
      await p(db, 'run', `ALTER TABLE consultas ADD COLUMN ${col} ${tipo}`).catch(() => {});
      console.log(`💸 [multa] Coluna consultas.${col} criada`);
    }
  })().catch(() => {});
  colunasGarantidas.set(db, tarefa);
  return tarefa;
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
    const obs = aval.motivo === 'falta' ?
    `Taxa por falta (não comparecimento) à consulta de ${dataBR(consulta.data)} às ${String(consulta.horario).slice(0, 5)}` +
    `${consulta.profissional ? ` com ${consulta.profissional}` : ''}. Falta registrada via ${canal}. Para isentar, cancele esta cobrança.` :
    `Multa por cancelamento fora do prazo (${aval.rotuloPrazo}) da consulta de ${dataBR(consulta.data)} às ${String(consulta.horario).slice(0, 5)}` +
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

/** Avaliação da taxa de FALTA (não comparecimento): mesmo valor da política. */
function avaliarFalta(pol, consulta) {
  const aplica = Boolean(pol && pol.ativa && pol.cobrarFalta !== false);
  const valorMulta = aplica ? valorDaMulta(pol, consulta) : 0;
  return { aplica: aplica && valorMulta > 0, motivo: 'falta', valorMulta, descricaoMulta: aplica ? descreverMulta(pol, consulta) : '', rotuloPrazo: 'falta', descricaoPrazo: 'por falta' };
}

/** Mensagem ao paciente avisando a taxa de falta registrada. */
function mensagemFalta(consulta, aval, nomePaciente) {
  const nome = String(nomePaciente || '').split(' ')[0];
  return `⚠️ ${nome ? `${nome}, r` : 'R'}egistramos a sua *falta* à consulta de *${dataBR(consulta.data)} às ${String(consulta.horario).slice(0, 5)}*` +
  `${consulta.profissional ? ` com ${consulta.profissional}` : ''}.\n\n` +
  `Conforme a política da clínica, faltas têm *taxa de ${brl(aval.valorMulta)}*, que foi lançada no seu cadastro.\n\n` +
  'Se você compareceu ou precisa de um novo horário, fale com a clínica.';
}

module.exports = {
  CHAVE, PADRAO, avaliarFalta, mensagemFalta,
  lerPolitica, salvarPolitica, normalizar,
  valorDaMulta, descreverMulta, avaliarCancelamento, instanteDaConsulta, descricaoPrazo, rotuloPrazo, limiteSemMulta,
  mensagemAvisoMulta, textoPolitica, rotuloTaxa, registrarMulta, falarTempo, garantirColunas
};
