// ==================== MULTA FORA DO PRAZO NO ROBÔ DO WHATSAPP ====================
// Quando o paciente pede para desmarcar com menos antecedência do que a política
// da clínica permite, o robô NÃO cancela de cara: avisa o valor da multa e pede
//   SIM → cancela mesmo assim (multa registrada + cobrança pendente)
//   NÃO → mantém a consulta
// O "aguardando resposta" fica gravado na própria consulta (multaPendenteDesde),
// então funciona mesmo com vários processos do servidor (PM2 em cluster).

const politica = require('./politicaCancelamento');

const VALIDADE_AVISO_MS = 30 * 60 * 1000;
const PRAZO_MS = 5000;

// A multa nunca pode deixar o robô sem responder: se o banco demorar (tabela
// travada, conexão lenta), segue sem ela e registra no log.
function comPrazo(promessa, padrao, rotulo) {
  let t;
  return Promise.race([
  Promise.resolve(promessa).catch((err) => {
    console.error(`💸 ⚠️ [multa-whatsapp] ${rotulo}: ${err.message} — seguindo sem a multa`);
    return padrao;
  }),
  new Promise((ok) => {t = setTimeout(() => {console.error(`💸 ⚠️ [multa-whatsapp] ${rotulo}: sem resposta do banco em ${PRAZO_MS / 1000}s — seguindo sem a multa`);ok(padrao);}, PRAZO_MS);})]
  ).finally(() => clearTimeout(t));
}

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
async function respostaAoAvisoSemPrazo(db, consultaId, texto) {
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
/** Paciente pediu para cancelar uma consulta cujo horário já passou. */
function mensagemJaPassou(consulta, nome) {
  const [a, m, d] = String(consulta.data || '').slice(0, 10).split('-');
  const primeiro = String(nome || '').split(' ')[0];
  return `⏰ ${primeiro ? `${primeiro}, o` : 'O'} horário da sua consulta de *${d}/${m}/${a} às ${String(consulta.horario || '').slice(0, 5)}* já passou, então ela não pode mais ser cancelada por aqui.\n\nSe precisar de um novo horário, fale com a clínica que a gente remarca para você. 😉`;
}

const STATUS_ATENDIDA = ['realizada', 'finalizada', 'atendida', 'em_atendimento', 'compareceu', 'concluida', 'concluída'];
function compareceu(c) {
  return Boolean(c.horaChegada || c.statusAtendimento) || STATUS_ATENDIDA.includes(String(c.status || '').toLowerCase());
}

function consultaJaPassou(consulta, agora = Date.now()) {
  const inicio = politica.instanteDaConsulta(consulta);
  return inicio != null && !Number.isNaN(Number(inicio)) && Number(inicio) <= agora;
}

async function antesDeCancelarSemPrazo({ db, consulta, nome, aceita = null, enviar, salvarPendente, encerrar }) {
  try {
    if (!db || !consulta || !consulta.id) return { parar: false, aval: null };
    const completa = (await q(db, 'get', 'SELECT * FROM consultas WHERE id = ?', [consulta.id])) || consulta;
    // Horário já passou: não há o que cancelar — avisa e encerra o diálogo.
    if (consultaJaPassou(completa)) {
      if (completa.multaPendenteDesde) await limparPendente(db, consulta.id).catch(() => {});
      const nomeP = nome || completa.pacienteNome;
      let msg = mensagemJaPassou(completa, nomeP);
      // Não compareceu (sem chegada/atendimento registrado): é FALTA — marca e
      // lança a taxa da política, avisando o paciente na mesma resposta.
      if (!compareceu(completa)) {
        if (completa.status !== 'faltou') {
          await q(db, 'run', "UPDATE consultas SET status = 'faltou' WHERE id = ?", [consulta.id]).catch(() => {});
        }
        const r = await require('./taxaFalta').registrarFalta({ db, consultaId: consulta.id, canal: 'WhatsApp', avisar: false });
        if (r.aplica) msg = politica.mensagemFalta(completa, { valorMulta: r.valor || (r.aval && r.aval.valorMulta) }, nomeP);
      }
      if (enviar) await enviar(msg);
      if (encerrar) await Promise.resolve(encerrar()).catch(() => {});
      console.log(`⏰ [multa-whatsapp] Pedido de cancelamento da consulta ${consulta.id} (${completa.data} ${completa.horario}) recusado: o horário já passou`);
      return { parar: true, aval: null, jaPassou: true };
    }
    const pol = await politica.lerPolitica(db);
    if (!pol.ativa) return { parar: false, aval: null };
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
    console.log(`💸 [multa-whatsapp] Aviso de multa enviado (consulta ${consulta.id}, horas restantes ${aval.horasRestantes.toFixed(1)}, ${aval.descricaoMulta}) — aguardando SIM/NÃO`);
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
    `\n\n💸 Como o cancelamento foi feito ${portao.aval.descricaoPrazo}, foi registrada a *multa de ${portao.aval.valorMulta.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}*.` :
    `\n\n💸 Como o cancelamento foi feito ${portao.aval.descricaoPrazo}, está sujeito à taxa de cancelamento da clínica.`;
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

const respostaAoAviso = (db, consultaId, texto) => comPrazo(respostaAoAvisoSemPrazo(db, consultaId, texto), null, 'resposta ao aviso');
const antesDeCancelar = (args) => comPrazo(antesDeCancelarSemPrazo(args), { parar: false, aval: null }, 'aviso antes de cancelar');

// ==================== PEDIDO ESPONTÂNEO DE CANCELAMENTO ====================
// Paciente escreve "quero cancelar minha consulta" sem estar respondendo a um
// lembrete. Antes o robô ignorava (sem diálogo aberto não cancela nada, para
// não haver cancelamento por engano). Agora ele abre o diálogo e PERGUNTA —
// nada é cancelado sem o SIM:
//   fora do prazo  → aviso da multa + SIM/NÃO
//   dentro do prazo → "Quer cancelar a consulta de …? SIM/NÃO"
// A resposta cai no mesmo caminho do aviso de multa (consulta marcada com
// multaPendenteDesde = "cancelamento aguardando SIM/NÃO").

const PEDE_CANCELAR = /\b(cancel\w*|desmarc\w*)\b/;

function ehPedidoDeCancelamento(texto) {
  const t = norm(texto);
  return t.length <= 120 && PEDE_CANCELAR.test(t);
}

function hojeEHoraBrasilia() {
  const agora = new Date();
  return {
    data: agora.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }),
    hora: agora.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hour12: false })
  };
}

/** Próxima consulta futura (ainda não passou) do paciente. */
async function proximaConsulta(db, pacienteId) {
  const { data, hora } = hojeEHoraBrasilia();
  return q(db, 'get',
  `SELECT * FROM consultas
      WHERE pacienteId = ? AND status NOT IN ('cancelada', 'realizada', 'finalizada', 'atendida', 'faltou', 'em_atendimento')
        AND (data > ? OR (data = ? AND horario >= ?))
      ORDER BY data ASC, horario ASC LIMIT 1`,
  [pacienteId, data, data, hora]);
}

/**
 * Trata o pedido espontâneo. Devolve true se respondeu (quem chamou encerra).
 *   enviar(msg), salvarPendente(msg, consultaId)
 */
async function pedidoEspontaneoSemPrazo({ db, pacienteId, nome, texto, enviar, salvarPendente }) {
  try {
    if (!db || !pacienteId || String(pacienteId).startsWith('tel_') || !ehPedidoDeCancelamento(texto)) return false;
    const consulta = await proximaConsulta(db, pacienteId);
    if (!consulta) {
      if (enviar) await enviar(`Não encontrei nenhuma consulta marcada para você${nome ? `, ${String(nome).split(' ')[0]}` : ''}. Se precisar, fale com a recepção da clínica.`);
      console.log(`💸 [cancelamento-espontaneo] Paciente ${pacienteId} pediu para cancelar, mas não tem consulta futura`);
      return true;
    }
    await politica.garantirColunas(db);
    const agora = new Date().toISOString();
    const pol = await politica.lerPolitica(db);
    const aval = politica.avaliarCancelamento(pol, consulta);
    let msg;
    if (aval.aplica) {
      await q(db, 'run', 'UPDATE consultas SET multaPendenteDesde = ?, multaAvisadaEm = ? WHERE id = ?', [agora, agora, consulta.id]);
      msg = politica.mensagemAvisoMulta(consulta, aval, nome || consulta.pacienteNome);
    } else {
      await q(db, 'run', 'UPDATE consultas SET multaPendenteDesde = ? WHERE id = ?', [agora, consulta.id]);
      const [a, m, d] = String(consulta.data).slice(0, 10).split('-');
      const primeiro = String(nome || consulta.pacienteNome || '').split(' ')[0];
      msg = `${primeiro ? `${primeiro}, v` : 'V'}ocê quer cancelar a sua consulta de *${d}/${m}/${a} às ${String(consulta.horario).slice(0, 5)}*` +
      `${consulta.profissional ? ` com ${consulta.profissional}` : ''}?\n\nResponda *SIM* para cancelar ou *NÃO* para manter a consulta.`;
    }
    if (enviar) await enviar(msg);
    if (salvarPendente) await salvarPendente(msg, consulta.id);
    console.log(`💸 [cancelamento-espontaneo] Consulta ${consulta.id}: ${aval.aplica ? `fora do prazo (${aval.descricaoMulta})` : 'dentro do prazo'} — aguardando SIM/NÃO`);
    return true;
  } catch (err) {
    console.error(`💸 ⚠️ [cancelamento-espontaneo] ${err.message}`);
    return false;
  }
}

const pedidoEspontaneo = (args) => comPrazo(pedidoEspontaneoSemPrazo(args), false, 'pedido de cancelamento');

module.exports = { consultaJaPassou, mensagemJaPassou, pedidoEspontaneo, ehPedidoDeCancelamento, antesDeCancelar, depoisDeCancelar, respostaAoAviso, limparPendente, classificarResposta, mensagemMantida, VALIDADE_AVISO_MS };
