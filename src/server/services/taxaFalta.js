// Taxa por FALTA (paciente não compareceu).
//
// Quando a consulta passa a "faltou" (pela agenda ou pelo robô do WhatsApp) e a
// política de cancelamento da clínica está ativa com "cobrar falta", lança a
// mesma taxa como cobrança pendente no financeiro do paciente (parcelas), grava
// na consulta (aparece no card e no histórico de consultas do cadastro) e avisa
// o paciente pelo WhatsApp — a mensagem também fica no histórico de conversas.
//
// Se a falta for desmarcada (marcaram por engano), a cobrança ainda pendente é
// cancelada. Cobrança já paga não é mexida.

const politica = require('./politicaCancelamento');

const q = (db, metodo, sql, args = []) => new Promise((ok, falha) => {
  db[metodo](sql, args, function (err, linha) {
    if (err) return falha(err);
    ok(metodo === 'run' ? this : linha);
  });
});

function chatIdDoTelefone(telefone) {
  let limpo = String(telefone || '').replace(/\D/g, '');
  if (limpo.length < 10) return null;
  if (!limpo.startsWith('55')) limpo = '55' + limpo;
  return `${limpo}@c.us`;
}

/** Avisa o paciente pelo WhatsApp da clínica (WAHA/Evolution). Nunca lança erro. */
async function avisarPaciente(db, clinicaId, consulta, mensagem) {
  try {
    const shared = require('../routes/whatsapp-shared');
    const pac = consulta.pacienteId ?
    await q(db, 'get', 'SELECT * FROM pacientes WHERE id = ?', [consulta.pacienteId]).catch(() => null) :
    null;
    const chatId = (pac && pac.whatsappChatId && !String(pac.whatsappChatId).includes('@lid') ? pac.whatsappChatId : null) ||
    chatIdDoTelefone(pac && (pac.telefone || pac.celular || pac.whatsapp));
    if (!chatId) {
      console.log(`💸 [falta] Paciente da consulta ${consulta.id} sem telefone — aviso não enviado`);
      return false;
    }
    const cfg = await q(db, 'get', 'SELECT * FROM whatsapp_config WHERE clinicaId = ?', [clinicaId]).catch(() => null);
    if (!cfg || !cfg.serverUrl || !cfg.sessionName) {
      console.log(`💸 [falta] WhatsApp da clínica ${clinicaId} não configurado — aviso não enviado`);
      return false;
    }
    const r = await shared.enviarMensagemRobusta(shared.cleanUrl(cfg.serverUrl), shared.getWahaApiKey(cfg), chatId, mensagem, cfg.sessionName);
    const ok = !(r && r.success === false);
    // sem consultaId: com ele o histórico marcaria "aguardando resposta" e fecharia
    // outros diálogos abertos do paciente (ex.: lembrete de outra consulta)
    await shared.salvarMensagemHistorico(clinicaId, consulta.pacienteId, consulta.pacienteNome || (pac && pac.nome), 'enviada', mensagem, ok ? 'enviada' : 'erro', chatId, null).catch(() => {});
    console.log(`💸 [falta] Aviso da taxa ${ok ? 'enviado' : 'NÃO enviado'} para ${chatId}`);
    return ok;
  } catch (err) {
    console.error(`💸 ⚠️ [falta] Falha ao avisar o paciente: ${err.message}`);
    return false;
  }
}

/**
 * Registra a taxa de falta da consulta (idempotente).
 *   avisar  manda o WhatsApp ao paciente (o robô passa false: ele mesmo responde)
 * → { aplica, valor, cobrancaId, avisado, aval } ou { aplica: false }
 */
async function registrarFalta({ db, clinicaId, consultaId, canal = 'Agenda', avisar = true }) {
  try {
    if (!db || !consultaId) return { aplica: false };
    const pol = await politica.lerPolitica(db);
    await politica.garantirColunas(db);
    const consulta = await q(db, 'get', 'SELECT * FROM consultas WHERE id = ?', [consultaId]);
    if (!consulta) return { aplica: false };
    const aval = politica.avaliarFalta(pol, consulta);
    if (!aval.aplica) return { aplica: false, aval };
    if (consulta.multaCobrancaId) {
      console.log(`💸 [falta] Consulta ${consultaId} já tem cobrança (${consulta.multaCobrancaId}) — nada a fazer`);
      return { aplica: true, jaExistia: true, valor: consulta.multaValor, cobrancaId: consulta.multaCobrancaId, aval };
    }
    const { cobrancaId } = await politica.registrarMulta(db, consulta, aval, { canal });
    const avisado = avisar && cobrancaId ?
    await avisarPaciente(db, clinicaId, consulta, politica.mensagemFalta(consulta, aval, consulta.pacienteNome)) :
    false;
    return { aplica: true, valor: aval.valorMulta, cobrancaId, avisado, aval };
  } catch (err) {
    console.error(`💸 ❌ [falta] Não registrou a taxa de falta da consulta ${consultaId}: ${err.message}`);
    return { aplica: false, erro: err.message };
  }
}

/** A falta foi desmarcada: cancela a cobrança de falta ainda pendente. */
async function desfazerFalta({ db, consultaId }) {
  try {
    await politica.garantirColunas(db);
    const c = await q(db, 'get', 'SELECT multaCobrancaId, taxaCancelamento FROM consultas WHERE id = ?', [consultaId]);
    if (!c || !c.multaCobrancaId || !/^FALTA/.test(String(c.taxaCancelamento || ''))) return false;
    const r = await q(db, 'run', "UPDATE parcelas SET status = 'cancelado' WHERE id = ? AND status = 'pendente'", [c.multaCobrancaId]).catch(() => null);
    await q(db, 'run', 'UPDATE consultas SET taxaCancelamento = NULL, multaValor = NULL, multaCobrancaId = NULL WHERE id = ?', [consultaId]);
    console.log(`💸 [falta] Falta desmarcada na consulta ${consultaId}: cobrança ${c.multaCobrancaId} ${r && r.changes ? 'cancelada' : 'mantida (já paga ou inexistente)'}`);
    return true;
  } catch (err) {
    console.error(`💸 ⚠️ [falta] Falha ao desfazer a taxa de falta da consulta ${consultaId}: ${err.message}`);
    return false;
  }
}

module.exports = { registrarFalta, desfazerFalta, avisarPaciente, chatIdDoTelefone };
