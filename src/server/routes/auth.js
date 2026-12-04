// ==================== ROTAS DE AUTENTICAÇÃO ====================
// Senhas: conferidas por hash (services/senhas.js). Nunca voltam ao navegador.
// Duas etapas: usuário com `doisFatores = 1` recebe um código no WhatsApp
// antes de entrar (services/doisFatores.js).

const express = require('express');
const contaPF = require('../services/contaPessoaFisica');
const router = express.Router();
const dbGlobal = require('../databaseGlobal');
const senhas = require('../services/senhas');
const doisFatores = require('../services/doisFatores');
const autenticacao = require('../services/autenticacao');
const verificacaoCadastro = require('../services/verificacaoCadastro');

// ==================== LIMITE DE TENTATIVAS ====================
// 10 senhas erradas por e-mail (ou 30 por IP) em 15 minutos bloqueiam novas
// tentativas por 15 minutos. Fica em memória: reiniciar o servidor zera.
const JANELA_MS = 15 * 60 * 1000;
const falhas = new Map(); // chave -> { n, desde }
function ipDe(req) {
  return String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim();
}
function bloqueado(chave, limite) {
  const f = falhas.get(chave);
  if (!f) return false;
  if (Date.now() - f.desde > JANELA_MS) {falhas.delete(chave);return false;}
  return f.n >= limite;
}
function registrarFalha(chave) {
  const f = falhas.get(chave);
  if (!f || Date.now() - f.desde > JANELA_MS) falhas.set(chave, { n: 1, desde: Date.now() });else
  f.n++;
  if (falhas.size > 20000) falhas.delete(falhas.keys().next().value);
}

// Converte as senhas antigas em texto puro logo depois de o servidor subir
setTimeout(() => {
  senhas.criptografarExistentes(dbGlobal).catch((err) =>
  console.error('🔐 ⚠️ Conversão das senhas para hash não concluída:', err.message)
  );
}, 8000).unref();

// ⭐ Alerta no log quando alguém ainda usa as senhas de exemplo das versões
// antigas (admin123 / 123456). Instalações antigas nasceram com elas.
setTimeout(async () => {
  try {
    const rows = await dbGlobal.prepare('SELECT email, tipo, senha FROM usuarios WHERE ativo = 1').all();
    const fracas = [];
    for (const r of rows) {
      for (const tentativa of ['admin123', '123456']) {
        if (r.senha && (await senhas.conferir(tentativa, r.senha))) {
          fracas.push(`${r.email} (${r.tipo})`);
          break;
        }
      }
    }
    if (fracas.length) {
      console.warn('🔐 ⚠️ ============ SENHAS DE EXEMPLO EM USO ============');
      fracas.forEach((f) => console.warn(`🔐 ⚠️ ${f} ainda usa admin123/123456 — troque já.`));
      console.warn('🔐 ⚠️ ==================================================');
    }
  } catch (err) {
    console.error('🔐 ⚠️ Verificação de senhas de exemplo:', err.message);
  }
}, 15000).unref();

/** Monta a resposta de login (sem a senha) com operadora e clínica preferidas */
async function respostaLogin(row, req, res) {
  let permissoesMenu = [];
  if (row.permissoesMenu) {
    try {
      permissoesMenu = JSON.parse(row.permissoesMenu);
    } catch (e) {
      console.error('   - Erro ao parsear permissoesMenu:', e);
    }
  }

  // prontuarioTotal: libera todas as operações do prontuário para usuários
  // que não são médicos/dentistas (coluna TINYINT → boolean).
  const usuario = {
    ...row,
    ativo: Boolean(row.ativo),
    prontuarioTotal: Boolean(row.prontuarioTotal),
    doisFatores: Boolean(row.doisFatores),
    permissoesMenu
  };
  delete usuario.senha;

  const operadoraIdParaBuscar = row.operadoraPadraoId || row.operadoraId;
  const clinicaIdParaBuscar = row.clinicaPadraoId || row.clinicaId;

  let operadora = null;
  if (operadoraIdParaBuscar) {
    try {
      const op = await dbGlobal.prepare('SELECT * FROM operadoras WHERE id = ?').get(operadoraIdParaBuscar);
      if (op) operadora = { ...op, ativa: Boolean(op.ativa) };
    } catch (e) {
      console.warn('⚠️ Erro ao buscar operadora:', e.message);
    }
  }

  let clinica = null;
  if (clinicaIdParaBuscar) {
    try {
      const cl = await dbGlobal.prepare('SELECT * FROM clinicas WHERE id = ?').get(clinicaIdParaBuscar);
      if (cl) clinica = { ...cl, ativa: Boolean(cl.ativa) };
    } catch (e) {
      console.warn('⚠️ Erro ao buscar clínica:', e.message);
    }
  }

  console.log(`✅ Login bem-sucedido: ${usuario.email} (${usuario.tipo}) · clínica: ${clinica?.nome || 'nenhuma'}`);
  const token = await autenticacao.emitirToken(row.id, req);
  autenticacao.definirCookie(req, res, token);
  return {
    usuario,
    clinicaAtual: clinica,
    operadoraSelecionada: operadora,
    token
  };
}

// POST /api/auth/login — e-mail + senha (e, se ativado, inicia as duas etapas)
router.post('/login', async (req, res) => {
  const email = String(req.body?.email || '').trim();
  const senha = String(req.body?.senha || '');
  console.log('🔐 POST /api/auth/login - Tentativa de login:', email);

  if (!email || !senha) return res.status(400).json({ error: 'Informe e-mail e senha.' });

  const chaveEmail = `email:${email.toLowerCase()}`;
  const chaveIp = `ip:${ipDe(req)}`;
  if (bloqueado(chaveEmail, 10) || bloqueado(chaveIp, 30)) {
    return res.status(429).json({ error: 'Muitas tentativas de login. Aguarde 15 minutos e tente novamente.' });
  }

  try {
    const row = await dbGlobal.prepare('SELECT * FROM usuarios WHERE email = ? AND ativo = 1').get(email);
    if (!row || !(await senhas.conferir(senha, row.senha))) {
      console.log('❌ Login falhou: credenciais inválidas para', email);
      registrarFalha(chaveEmail);
      registrarFalha(chaveIp);
      return res.status(401).json({ error: 'Credenciais inválidas' });
    }
    falhas.delete(chaveEmail);

    // Senha antiga em texto puro: converte para hash agora
    if (!senhas.ehHash(row.senha)) {
      try {
        await dbGlobal.prepare('UPDATE usuarios SET senha = ? WHERE id = ?').run(await senhas.gerarHash(senha), row.id);
      } catch (err) {
        console.error('🔐 ⚠️ Senha não convertida no login:', err.message);
      }
    }

    if (Number(row.doisFatores) === 1) {
      try {
        const desafio = await doisFatores.criarDesafio(row);
        return res.json({ requer2fa: true, desafio });
      } catch (err) {
        console.error('🔐 ❌ [2FA]', err.message);
        return res.status(err.status || 422).json({ error: err.message });
      }
    }

    res.json(await respostaLogin(row, req, res));
  } catch (err) {
    console.error('❌ Erro no login:', err);
    res.status(500).json({ error: err.message });
  }
});

// POST /api/auth/login/verificar — confere o código recebido no WhatsApp
router.post('/login/verificar', async (req, res) => {
  try {
    const usuarioId = await doisFatores.verificar(req.body?.desafioId, req.body?.codigo);
    const row = await dbGlobal.prepare('SELECT * FROM usuarios WHERE id = ? AND ativo = 1').get(usuarioId);
    if (!row) return res.status(401).json({ error: 'Usuário inativo ou removido.' });
    res.json(await respostaLogin(row, req, res));
  } catch (err) {
    if (!err.status) console.error('🔐 ❌ [2FA] Verificação:', err);
    res.status(err.status || 500).json({ error: err.message });
  }
});

// POST /api/auth/login/reenviar — manda um código novo
router.post('/login/reenviar', async (req, res) => {
  try {
    res.json(await doisFatores.reenviar(req.body?.desafioId));
  } catch (err) {
    if (!err.status) console.error('🔐 ❌ [2FA] Reenvio:', err);
    res.status(err.status || 500).json({ error: err.message });
  }
});

// GET /api/auth/me — confere o token e devolve o usuário dele
router.get('/me', async (req, res) => {
  if (!req.usuario) return res.status(401).json({ error: 'Sessão não encontrada', codigo: 'NAO_AUTENTICADO' });
  try {
    const row = await dbGlobal.prepare('SELECT * FROM usuarios WHERE id = ? AND ativo = 1').get(req.usuario.id);
    if (!row) return res.status(401).json({ error: 'Usuário inativo ou removido.', codigo: 'NAO_AUTENTICADO' });
    let permissoesMenu = [];
    try {permissoesMenu = row.permissoesMenu ? JSON.parse(row.permissoesMenu) : [];} catch (e) {}
    const usuario = { ...row, ativo: true, prontuarioTotal: Boolean(row.prontuarioTotal), doisFatores: Boolean(row.doisFatores), permissoesMenu };
    delete usuario.senha;
    res.json({ usuario });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/auth/cookie — renova o cookie usado por <img>, links e downloads
// (sessões abertas antes desta versão só tinham o token no navegador).
router.post('/cookie', (req, res) => {
  if (!req.usuario || !req.authToken) return res.status(401).json({ error: 'Sessão não encontrada', codigo: 'NAO_AUTENTICADO' });
  autenticacao.definirCookie(req, res, req.authToken);
  res.json({ ok: true });
});

// POST /api/auth/logout — invalida o token desta sessão
router.post('/logout', async (req, res) => {
  try {
    const token = autenticacao.tokenDaRequisicao(req);
    if (token) await autenticacao.revogarToken(token);
  } catch (err) {
    console.error('🔐 ⚠️ Logout:', err.message);
  }
  autenticacao.definirCookie(req, res, null);
  res.json({ ok: true });
});

// ==================== CRIAÇÃO DE CONTA (tela de login) ====================
// Antes a tela de login baixava a lista de TODAS as operadoras e usuários para
// decidir o cadastro, e criava o admin chamando /api/usuarios sem login. Agora
// o servidor decide: CNPJ novo → cria a operadora e o administrador; CNPJ que
// já existe e ainda não tem usuários → cria só o administrador; CNPJ com
// usuários → recusa (o acesso deve ser pedido ao administrador).
const somenteDigitos = (v) => String(v || '').replace(/\D/g, '');

async function operadoraPorCnpj(cnpj) {
  const digitos = somenteDigitos(cnpj);
  if (digitos.length !== 14) return null;
  const rows = await dbGlobal.prepare('SELECT id, nome, razaoSocial, cnpj FROM operadoras').all();
  return rows.find((o) => somenteDigitos(o.cnpj) === digitos) || null;
}

async function totalUsuarios(operadoraId) {
  const r = await dbGlobal.prepare('SELECT COUNT(*) AS total FROM usuarios WHERE operadoraId = ?').get(operadoraId);
  return Number(r && r.total || 0);
}

// Dados públicos da Receita (BrasilAPI) para preencher o cadastro sozinho.
// Nunca impede o cadastro: sem resposta em 6 s, a pessoa digita.
async function dadosDaReceita(cnpj) {
  try {
    const controle = new AbortController();
    const timer = setTimeout(() => controle.abort(), 6000);
    const r = await fetch(`https://brasilapi.com.br/api/cnpj/v1/${somenteDigitos(cnpj)}`, {
      headers: { Accept: 'application/json' },
      signal: controle.signal
    });
    clearTimeout(timer);
    if (!r.ok) return null;
    const d = await r.json();
    const tel = somenteDigitos(d.ddd_telefone_1);
    return {
      razaoSocial: d.razao_social || '',
      nomeFantasia: d.nome_fantasia || '',
      telefone: tel.length >= 10 ? `(${tel.slice(0, 2)}) ${tel.slice(2, tel.length - 4)}-${tel.slice(-4)}` : '',
      email: String(d.email || '').toLowerCase(),
      cidade: d.municipio || '',
      uf: d.uf || '',
      situacao: d.descricao_situacao_cadastral || '',
      endereco: [d.logradouro, d.numero, d.complemento, d.bairro, d.municipio ? `${d.municipio}/${d.uf}` : d.uf, d.cep ? `CEP: ${d.cep}` : null].filter(Boolean).join(', ')
    };
  } catch {
    return null;
  }
}

// GET /api/auth/cadastro/cpf/:cpf — conta de profissional autônomo (CPF):
// confere o CPF e se ele já tem conta (sem consulta à Receita).
router.get('/cadastro/cpf/:cpf', async (req, res) => {
  try {
    const cpf = somenteDigitos(req.params.cpf);
    if (!contaPF.cpfValido(cpf)) return res.status(400).json({ error: 'CPF inválido' });
    const op = await contaPF.contaDoCpf(cpf);
    if (!op) return res.json({ existe: false });
    const temUsuarios = (await totalUsuarios(op.id)) > 0;
    res.json({ existe: true, temUsuarios, operadora: temUsuarios ? null : { id: op.id, nome: op.nome } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/auth/cadastro/cnpj/:cnpj
router.get('/cadastro/cnpj/:cnpj', async (req, res) => {
  try {
    if (somenteDigitos(req.params.cnpj).length !== 14) return res.status(400).json({ error: 'CNPJ inválido' });
    const op = await operadoraPorCnpj(req.params.cnpj);
    if (!op) return res.json({ existe: false, receita: await dadosDaReceita(req.params.cnpj) });
    const temUsuarios = (await totalUsuarios(op.id)) > 0;
    res.json({ existe: true, temUsuarios, operadora: temUsuarios ? null : { id: op.id, nome: op.nome, razaoSocial: op.razaoSocial, cnpj: op.cnpj } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/auth/cadastro/config — quais confirmações a tela deve pedir
router.get('/cadastro/config', (req, res) => {
  res.json(verificacaoCadastro.configuracao());
});

// POST /api/auth/cadastro/codigo { canal: 'email'|'celular', destino, id?, preferido? }
// Envia (ou reenvia, com `id`) o código de confirmação.
router.post('/cadastro/codigo', async (req, res) => {
  const chaveIp = `cadastro-codigo:${ipDe(req)}`;
  if (bloqueado(chaveIp, 20)) return res.status(429).json({ error: 'Muitos códigos pedidos a partir deste endereço. Tente de novo em alguns minutos.' });
  try {
    const { canal, destino, id, preferido } = req.body || {};
    const r = await verificacaoCadastro.enviarCodigo({ canal, destino, id, preferido, ip: ipDe(req) });
    registrarFalha(chaveIp); // conta envios (não é falha): limita abuso por IP
    res.json(r);
  } catch (err) {
    if (!err.status) console.error('❌ [cadastro/codigo]', err);
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Não foi possível enviar o código agora.', codigo: err.codigo });
  }
});

// POST /api/auth/cadastro/confirmar { id, codigo } → { comprovante }
router.post('/cadastro/confirmar', async (req, res) => {
  const chaveIp = `cadastro-confirmar:${ipDe(req)}`;
  if (bloqueado(chaveIp, 30)) return res.status(429).json({ error: 'Muitas tentativas. Aguarde alguns minutos.' });
  try {
    const { id, codigo } = req.body || {};
    res.json(await verificacaoCadastro.confirmarCodigo({ id, codigo }));
  } catch (err) {
    if (err.status === 401) registrarFalha(chaveIp);
    if (!err.status) console.error('❌ [cadastro/confirmar]', err);
    res.status(err.status || 500).json({ error: err.status ? err.message : 'Não foi possível conferir o código agora.' });
  }
});

// POST /api/auth/cadastro { operadora: {nome, cnpj, razaoSocial, ...} | null, cnpj, usuario: {nome, email, senha} }
router.post('/cadastro', async (req, res) => {
  const chaveIp = `cadastro:${ipDe(req)}`;
  if (bloqueado(chaveIp, 10)) return res.status(429).json({ error: 'Muitos cadastros a partir deste endereço. Tente mais tarde.' });
  try {
    const { operadora, usuario } = req.body || {};
    // Conta de profissional autônomo: documento = CPF, uma clínica só
    const pf = (operadora && operadora.tipoPessoa === 'PF') || req.body?.tipoPessoa === 'PF';
    const cpf = pf ? somenteDigitos((operadora && operadora.cpf) || req.body?.cpf) : null;
    let cnpj = pf ? cpf : (operadora && operadora.cnpj) || req.body?.cnpj;
    if (!cnpj && req.body?.operadoraExistenteId) {
      const existente = await dbGlobal.prepare('SELECT cnpj FROM operadoras WHERE id = ?').get(String(req.body.operadoraExistenteId));
      cnpj = existente && existente.cnpj;
    }
    const nome = String(usuario?.nome || '').trim();
    const email = String(usuario?.email || '').trim();
    const senha = String(usuario?.senha || '');
    if (!nome || !email || !senha) return res.status(400).json({ error: 'Informe nome, e-mail e senha.' });
    if (senha.length < 8) return res.status(400).json({ error: 'A senha precisa ter pelo menos 8 caracteres.' });
    if (pf) {
      if (!contaPF.cpfValido(cpf)) return res.status(400).json({ error: 'CPF inválido' });
    } else if (somenteDigitos(cnpj).length !== 14) return res.status(400).json({ error: 'CNPJ inválido' });
    if (await dbGlobal.prepare('SELECT id FROM usuarios WHERE LOWER(email) = LOWER(?)').get(email)) {
      return res.status(409).json({ error: `O e-mail "${email}" já está cadastrado.`, code: 'EMAIL_DUPLICADO' });
    }

    // E-mail e celular confirmados por código (services/verificacaoCadastro)
    let confEmail, confCelular;
    try {
      confEmail = await verificacaoCadastro.exigirComprovante('email', email, req.body?.comprovanteEmail);
      confCelular = await verificacaoCadastro.exigirComprovante('celular', usuario?.celular || usuario?.telefone, req.body?.comprovanteCelular);
    } catch (e) {
      return res.status(e.status || 400).json({ error: e.message, code: e.codigo });
    }

    let op = pf ? await contaPF.contaDoCpf(cpf) : await operadoraPorCnpj(cnpj);
    if (op) {
      if ((await totalUsuarios(op.id)) > 0) {
        return res.status(409).json({ error: 'Esta operadora já possui usuários cadastrados. Entre em contato com o administrador para solicitar acesso.' });
      }
    } else {
      // PF: o "nome da conta" é o do consultório (ou o do profissional) e a
      // razão social é o nome completo do profissional
      if (pf && operadora) {
        operadora.razaoSocial = String(operadora.razaoSocial || nome).trim();
        operadora.nome = String(operadora.nome || '').trim() || operadora.razaoSocial;
      }
      if (!operadora || !String(operadora.nome || '').trim() || !String(operadora.razaoSocial || '').trim()) {
        return res.status(400).json({ error: pf ? 'Preencha os seus dados.' : 'Preencha os dados da operadora.' });
      }
      const id = `op${Date.now()}`;
      await dbGlobal.prepare(
        `INSERT INTO operadoras (id, nome, cnpj, razaoSocial, telefone, email, endereco, ativa, criadoEm, tipoPessoa, cpf)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
      ).run(id, String(operadora.nome).trim(), String(cnpj).trim(), String(operadora.razaoSocial).trim(),
      operadora.telefone || null, operadora.email || null, operadora.endereco || null, new Date().toISOString().split('T')[0],
      pf ? 'PF' : 'PJ', pf ? cpf : null);
      op = { id };
    }

    const usuarioId = `u${Date.now()}`;
    const celular = confCelular.destino ? `(${confCelular.destino.slice(2, 4)}) ${confCelular.destino.slice(4, -4)}-${confCelular.destino.slice(-4)}` : null;
    const agoraIso = new Date().toISOString();
    await dbGlobal.prepare(
      `INSERT INTO usuarios (id, nome, email, senha, tipo, operadoraId, clinicaId, ativo, criadoEm, telefone, emailConfirmadoEm, celularConfirmadoEm)
       VALUES (?, ?, ?, ?, 'admin', ?, NULL, 1, ?, ?, ?, ?)`
    ).run(usuarioId, nome, confEmail.destino || email, await senhas.prepararParaGravar(senha.trim()), op.id, agoraIso.split('T')[0],
    celular, confEmail.confirmado ? agoraIso : null, confCelular.confirmado ? agoraIso : null);
    await verificacaoCadastro.consumir([confEmail.pedidoId, confCelular.pedidoId]);
    registrarFalha(chaveIp);
    autenticacao.esquecerClinicas();
    console.log(`✅ [cadastro] Conta criada: ${email} (admin) na operadora ${op.id}`);
    res.json({ ok: true, operadoraId: op.id, usuarioId, tipoPessoa: pf ? 'PF' : 'PJ' });
  } catch (err) {
    console.error('❌ [cadastro]', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
