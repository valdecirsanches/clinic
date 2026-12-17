// ==================== MULTA FORA DO PRAZO NO ROBÔ DO WHATSAPP ====================
// Quando o paciente pede para desmarcar com menos antecedência do que a política
// da clínica permite, o robô NÃO cancela de cara: avisa o valor da multa e pede
//   SIM → cancela mesmo assim (multa registrada + cobrança pendente)
//   NÃO → mantém a consulta
// O "aguardando resposta" fica gravado na própria consulta (multaPendenteDesde),
// então funciona mesmo com vários processos do servidor (PM2 em cluster).

const politica = require('./politicaCancelamento');

const VALIDADE_AVISO_MS = 30 * 60 * 1000;

const q = (db, metodo, sql, args = []) => new Promise((ok) => {
  db[metodo](sql, args, function (err, linha) {
    ok(err ? null : metodo === 'run' ? this : linha);
  });
});

const norm = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

const SIM = /^(sim|s|ss|sim sim|pode|pode cancelar|pode sim|cancela|cancelar|cancele|cancela mesmo|cancelar mesmo assim|cancela mesmo assim|sim cancela|sim cancelar|sim pode cancelar|quero cancelar|confirmo|confirmo o cancelamento|ok|okay|beleza|tudo bem)( por favor)?$/;
const NAO = /^(nao|n|nn|no|manter|mantem|mantenha|manter a consulta|mantem a consulta|nao cancela|nao cancelar|nao quero cancelar|nao quero|deixa|deixa marcada|vou manter|vou sim|vou comparecer|desisto|esquece)( por favor)?$/;

/** Classifica a resposta ao aviso: 'cancelar' | 'manter' | null (não é resposta). */
function classificarResposta(texto) {
  const t = norm(texto);
  if (!t) return null;
  if (SIM.test(t)) return 'cancelar';
  if (NAO.test(t)) return 'manter';
  return null;
}

async function avisoPendente(db, consultaId) {
  await politica.garantirColunas(db);
  const l = await q(db, 'get', 'SELECT multaPendenteDesde, multaAvisadaEm, status FROM consultas WHERE id = ?', [consultaId]);
  if (!l || !l.multaPendenteDesde || l.status === 'cancelada') return null;
  const desde = Date.parse(l.multaPendenteDesde);
  if (!Number.isFinite(desde) || Date.now() - desde > VALIDADE_AVISO_MS) return null;
  return { desde: l.multaPendenteDesde, avisadaEm: l.multaAvisadaEm || l.multaPendenteDesde };
}

/** A mensagem do paciente é a resposta (SIM/NÃO) a um aviso de multa desta consulta? */
async function respostaAoAviso(db, consultaId, texto) {
  if (!db || !consultaId) return null;
  const pend = await avisoPendente(db, consultaId);
  if (!pend) return null;
  const r = classificarResposta(texto);
  return r ? { acao: r, avisadaEm: pend.avisadaEm } : null;
}

async function limparPendente(db, consultaId) {
  await q(db, 'run', 'UPDATE consultas SET multaPendenteDesde = NULL WHERE id = ?', [consultaId]);
}

/**
 * Chamado ANTES de cancelar. Se o cancelamento está fora do prazo e o paciente
 * ainda não aceitou a multa, manda o aviso e devolve { parar: true } (quem
 * chamou não cancela agora). Senão devolve { parar: false, aval, avisadaEm }.
 *
 *   enviar(msg)          manda a mensagem ao paciente
 *   salvarPendente(msg)  grava no histórico como "pendente" desta consulta, para
 *                        a próxima resposta do paciente cair nesta consulta
 */
async function antesDeCancelar({ db, consulta, nome, aceita = null, enviar, salvarPendente }) {
  try {
    if (!db || !consulta || !consulta.id) return { parar: false, aval: null };
    const pol = await politica.lerPolitica(db);
    if (!pol.ativa) return { parar: false, aval: null };
    const completa = (await q(db, 'get', 'SELECT * FROM consultas WHERE id = ?', [consulta.id])) || consulta;
    const aval = politica.avaliarCancelamento(pol, completa);
    if (!aval.aplica) return { parar: false, aval: null };
    if (aceita) return { parar: false, aval, avisadaEm: aceita.avisadaEm, consulta: completa };
    // Já avisado há pouco e o paciente insiste em "cancelar"? Vale como aceite.
    const pend = await avisoPendente(db, consulta.id);
    if (pend) return { parar: false, aval, avisadaEm: pend.avisadaEm, consulta: completa };

    const agora = new Date().toISOString();
    await politica.garantirColunas(db);
    await q(db, 'run', 'UPDATE consultas SET multaPendenteDesde = ?, multaAvisadaEm = ? WHERE id = ?', [agora, agora, consulta.id]);
    const msg = politica.mensagemAvisoMulta(completa, aval, nome || completa.pacienteNome);
    if (enviar) await enviar(msg);
    if (salvarPendente) await salvarPendente(msg);
    console.log(`💸 [multa-whatsapp] Aviso de multa enviado (consulta ${consulta.id}, faltam ${aval.horasRestantes.toFixed(1)}h, ${aval.descricaoMulta}) — aguardando SIM/NÃO`);
    return { parar: true, aval };
  } catch (err) {
    console.error(`💸 ⚠️ [multa-whatsapp] Falha ao avaliar a multa (cancelando sem aviso): ${err.message}`);
    return { parar: false, aval: null };
  }
}

/** Depois de cancelar: registra a multa e a cobrança; devolve o trecho para a mensagem. */
async function depoisDeCancelar({ db, consulta, portao, canal = 'WhatsApp' }) {
  if (!portao || !portao.aval || !db || !consulta) return '';
  try {
    await politica.registrarMulta(db, portao.consulta || consulta, portao.aval, { avisadaEm: portao.avisadaEm, canal });
    await limparPendente(db, consulta.id);
    return portao.aval.valorMulta > 0 ?
    `\n\n💸 Como o cancelamento foi feito com menos de ${portao.aval.prazoHoras} horas de antecedência, foi registrada a *multa de ${portao.aval.valorMulta.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}*.` :
    `\n\n💸 Como o cancelamento foi feito com menos de ${portao.aval.prazoHoras} horas de antecedência, está sujeito à taxa de cancelamento da clínica.`;
  } catch (err) {
    console.error(`💸 ❌ [multa-whatsapp] Não registrou a multa da consulta ${consulta.id}: ${err.message}`);
    return '';
  }
}

/** Paciente respondeu NÃO: consulta mantida. */
function mensagemMantida(consulta, nome) {
  const [a, m, d] = String(consulta.data || '').slice(0, 10).split('-');
  const primeiro = String(nome || '').split(' ')[0];
  return `👍 Combinado${primeiro ? `, ${primeiro}` : ''}! Sua consulta de *${d}/${m}/${a} às ${String(consulta.horario).slice(0, 5)}* continua marcada. Até lá!`;
}

module.exports = { antesDeCancelar, depoisDeCancelar, respostaAoAviso, limparPendente, classificarResposta, mensagemMantida, VALIDADE_AVISO_MS };
