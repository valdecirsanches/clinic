// /api/politica-cancelamento — prazo e multa de cancelamento da clínica.
// Ler: qualquer usuário da clínica (agenda, assistente). Alterar: administrador.
const express = require('express');
const { getClinicaDB } = require('../databaseClinica');
const politica = require('../services/politicaCancelamento');

const router = express.Router();

router.get('/', async (req, res) => {
  const clinicaId = req.query.clinicaId;
  if (!clinicaId) return res.status(400).json({ error: 'clinicaId é obrigatório' });
  try {
    const pol = await politica.lerPolitica(getClinicaDB(clinicaId));
    res.json({ ...pol, texto: politica.textoPolitica(pol) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/', async (req, res) => {
  const { clinicaId } = req.body || {};
  if (!clinicaId) return res.status(400).json({ error: 'clinicaId é obrigatório' });
  if (req.usuario && !['admin', 'super_admin'].includes(req.usuario.tipo)) {
    return res.status(403).json({ error: 'Somente o administrador da clínica altera o prazo e a multa de cancelamento.' });
  }
  try {
    const pol = await politica.salvarPolitica(getClinicaDB(clinicaId), req.body);
    console.log(`💸 [politica-cancelamento] ${clinicaId}: ${JSON.stringify(pol)} (por ${req.usuario ? req.usuario.nome || req.usuario.id : '?'})`);
    res.json({ ...pol, texto: politica.textoPolitica(pol) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/politica-cancelamento/multa — cancelamento feito na Agenda (recepção):
// o servidor confere o prazo com a política da clínica e, se estiver fora do
// prazo, registra a multa na consulta e cria a cobrança pendente.
//   { clinicaId, consultaId, canceladoEm? (ISO; padrão: agora) }
router.post('/multa', async (req, res) => {
  const { clinicaId, consultaId, canceladoEm } = req.body || {};
  if (!clinicaId || !consultaId) return res.status(400).json({ error: 'clinicaId e consultaId são obrigatórios' });
  try {
    const db = getClinicaDB(clinicaId);
    const pol = await politica.lerPolitica(db);
    const consulta = await new Promise((ok, falha) => db.get('SELECT * FROM consultas WHERE id = ?', [consultaId], (e, l) => e ? falha(e) : ok(l)));
    if (!consulta) return res.status(404).json({ error: 'Consulta não encontrada' });
    const instante = canceladoEm ? Date.parse(canceladoEm) : Date.now();
    const aval = politica.avaliarCancelamento(pol, consulta, Number.isFinite(instante) ? instante : Date.now());
    if (!aval.aplica) return res.json({ aplica: false, foraDoPrazo: aval.foraDoPrazo });
    const r = await politica.registrarMulta(db, consulta, aval, { canal: 'Agenda (recepção)' });
    res.json({ aplica: true, valorMulta: aval.valorMulta, rotulo: r.rotulo, cobrancaId: r.cobrancaId });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
