#!/usr/bin/env node
// Testa o e-mail (SMTP) do server/.env.local e mostra o erro exato, em português.
//   cd server && node scripts/testar-email.js voce@exemplo.com.br
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env.local') });
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const v = require('../services/verificacaoCadastro');

(async () => {
  const destino = process.argv[2];
  console.log(`SMTP: ${process.env.SMTP_HOST || '(SMTP_HOST vazio)'}:${process.env.SMTP_PORT || 587} · usuário ${process.env.SMTP_USER || '(sem usuário)'} · remetente ${process.env.SMTP_FROM || process.env.SMTP_USER || '(vazio)'}`);
  try {
    await v.testarEmail(destino);
    console.log(destino ? `✅ Conectou, autenticou e enviou um e-mail de teste para ${destino}.` : '✅ Conectou e autenticou. Para enviar um teste: node scripts/testar-email.js voce@exemplo.com.br');
    process.exit(0);
  } catch (err) {
    console.error(`❌ ${err.status ? err.message : v.explicarErroSmtp(err)}`);
    process.exit(1);
  }
})();
