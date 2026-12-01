'use strict';
/**
 * DMED — Declaração de Serviços Médicos e de Saúde (Receita Federal).
 *
 * Monta a declaração da clínica (pessoa jurídica prestadora de serviço de
 * saúde) a partir dos recebimentos de pessoas físicas no ano-calendário e gera
 * o arquivo de importação do PGD Dmed, no leiaute do ADE Cofis nº 34/2024
 * (PGD Dmed 2025), mantido pelo ADE Cofis nº 27/2025 (PGD Dmed 2026):
 *
 *   Dmed | RESPO | DECPJ (tipo 1) | PSS | { RPPSS [BRPPSS...] }... | FIMDmed
 *
 * Regras gerais do leiaute: todo campo termina com "|"; campo vazio = "||";
 * uma linha por registro; datas AAAAMMDD; CPF/CNPJ só com dígitos; valores com
 * 2 casas decimais, sem ponto nem vírgula e sem zeros à esquerda (até 9 posições).
 *
 * Quem pagou (RPPSS) e quem foi atendido (BRPPSS) vêm do cadastro do paciente:
 *   - dependente (titularId)        → pagou o titular; o paciente é o beneficiário
 *   - com responsável (cpfResponsavel) → pagou o responsável; o paciente é o beneficiário
 *   - senão                          → o próprio paciente pagou, em benefício próprio
 */

const MAX_VALOR_CENTAVOS = 999999999; // 9 posições: 7 inteiras + 2 decimais

const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');

/** CPF com dígitos verificadores válidos */
function cpfValido(v) {
  const c = soDigitos(v);
  if (c.length !== 11 || /^(\d)\1{10}$/.test(c)) return false;
  const dv = (n) => {
    let soma = 0;
    for (let i = 0; i < n; i++) soma += Number(c[i]) * (n + 1 - i);
    const r = (soma * 10) % 11;
    return r === 10 ? 0 : r;
  };
  return dv(9) === Number(c[9]) && dv(10) === Number(c[10]);
}

/** CNPJ com dígitos verificadores válidos */
function cnpjValido(v) {
  const c = soDigitos(v);
  if (c.length !== 14 || /^(\d)\1{13}$/.test(c)) return false;
  const dv = (n) => {
    const pesos = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const soma = pesos.reduce((s, p, i) => s + Number(c[i]) * p, 0);
    const r = soma % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return dv(12) === Number(c[12]) && dv(13) === Number(c[13]);
}

/** "2026-03-05", "2026-03-05T10:00:00Z" ou "05/03/2026" → { ano, data: 'AAAAMMDD' } */
function lerData(v) {
  const s = String(v ?? '').trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return { ano: Number(m[1]), data: `${m[1]}${m[2]}${m[3]}` };
  m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (m) return { ano: Number(m[3]), data: `${m[3]}${m[2]}${m[1]}` };
  return null;
}

/** reais (número ou "1.234,56") → centavos inteiros */
function centavos(v) {
  if (typeof v === 'number') return Math.round(v * 100);
  const s = String(v ?? '').trim();
  if (!s) return 0;
  const n = s.includes(',') ? Number(s.replace(/\./g, '').replace(',', '.')) : Number(s);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

/** texto do campo: sem "|", sem quebras, só caracteres do ISO-8859-1, maiúsculas, até o tamanho */
function texto(v, max) {
  return String(v ?? '')
    .replace(/[|\r\n\t]+/g, ' ')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase()
    .slice(0, max);
}

const valorCampo = (c) => (c > 0 ? String(c) : '');
const reais = (c) => (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Recebimentos do ano → declaração agrupada por quem pagou.
 * @param {object} p
 * @param {number} p.ano  ano-calendário
 * @param {Array}  p.pacientes  [{ id, nome, cpf, dataNascimento, titularId, nomeResponsavel, cpfResponsavel }]
 * @param {Array}  p.recebimentos [{ pacienteId, valor, dataPagamento, origem, id, clinicaNome? }]
 * @returns {{ responsaveis, pendencias, totais }}
 */
function montarDeclaracao({ ano, pacientes, recebimentos }) {
  const porId = new Map((pacientes || []).map((p) => [String(p.id), p]));
  const grupos = new Map(); // cpf do pagador → grupo
  const pendencias = [];
  const totais = { recebimentos: 0, valor: 0, valorDeclarado: 0, valorPendente: 0, valorForaDoAno: 0, porOrigem: {} };

  for (const r of recebimentos || []) {
    const data = lerData(r.dataPagamento);
    const valor = centavos(r.valor);
    if (!data || data.ano !== Number(ano) || valor <= 0) continue;
    totais.recebimentos++;
    totais.valor += valor;
    totais.porOrigem[r.origem || 'outros'] = (totais.porOrigem[r.origem || 'outros'] || 0) + valor;

    const paciente = porId.get(String(r.pacienteId));
    const pend = (motivo, extra = {}) => {
      pendencias.push({ pacienteId: r.pacienteId, pacienteNome: paciente?.nome || '(paciente não encontrado)', motivo, valor, origem: r.origem, recebimentoId: r.id, data: data.data, ...extra });
      totais.valorPendente += valor;
    };
    if (!paciente) {
      pend('Paciente do recebimento não existe mais no cadastro.');
      continue;
    }

    // quem pagou
    let pagador;
    const titular = paciente.titularId ? porId.get(String(paciente.titularId)) : null;
    if (titular) {
      pagador = { cpf: soDigitos(titular.cpf), nome: titular.nome, pacienteId: titular.id, origem: 'titular' };
    } else if (soDigitos(paciente.cpfResponsavel)) {
      pagador = { cpf: soDigitos(paciente.cpfResponsavel), nome: paciente.nomeResponsavel || '', pacienteId: paciente.id, origem: 'responsável' };
    } else {
      pagador = { cpf: soDigitos(paciente.cpf), nome: paciente.nome, pacienteId: paciente.id, origem: 'paciente' };
    }
    if (!cpfValido(pagador.cpf)) {
      pend(pagador.cpf ?
        `CPF de quem pagou (${pagador.origem}) é inválido: ${pagador.cpf}.` :
        `Falta o CPF de quem pagou (${pagador.origem === 'paciente' ? 'o próprio paciente' : pagador.origem}).`,
        { corrigirPacienteId: pagador.pacienteId });
      continue;
    }
    if (!texto(pagador.nome, 60)) {
      pend(`Falta o nome de quem pagou (${pagador.origem}).`, { corrigirPacienteId: pagador.pacienteId });
      continue;
    }

    // quem foi atendido
    const cpfPaciente = soDigitos(paciente.cpf);
    const proprio = cpfPaciente === pagador.cpf;
    let beneficiario = null;
    if (!proprio) {
      const nasc = lerData(paciente.dataNascimento);
      const cpfB = cpfValido(cpfPaciente) ? cpfPaciente : '';
      if (!cpfB && !nasc) {
        pend('O paciente atendido não tem CPF válido nem data de nascimento (a DMED exige um dos dois).', { corrigirPacienteId: paciente.id });
        continue;
      }
      beneficiario = { cpf: cpfB, nascimento: cpfB ? '' : nasc.data, nome: paciente.nome };
    }

    let g = grupos.get(pagador.cpf);
    if (!g) {
      g = { cpf: pagador.cpf, nome: pagador.nome, valorProprio: 0, beneficiarios: new Map(), recebimentos: 0 };
      grupos.set(pagador.cpf, g);
    }
    g.recebimentos++;
    if (proprio) {
      g.valorProprio += valor;
    } else {
      const chave = beneficiario.cpf || `${beneficiario.nascimento}|${texto(beneficiario.nome, 60)}`;
      const b = g.beneficiarios.get(chave) || { ...beneficiario, valor: 0 };
      b.valor += valor;
      g.beneficiarios.set(chave, b);
    }
    totais.valorDeclarado += valor;
  }

  const responsaveis = [...grupos.values()]
    .map((g) => ({
      cpf: g.cpf,
      nome: g.nome,
      valorProprio: g.valorProprio,
      recebimentos: g.recebimentos,
      // ordem do leiaute: por CPF e depois por data de nascimento
      beneficiarios: [...g.beneficiarios.values()].sort((a, b) =>
      (a.cpf ? 0 : 1) - (b.cpf ? 0 : 1) || a.cpf.localeCompare(b.cpf) || a.nascimento.localeCompare(b.nascimento) || a.nome.localeCompare(b.nome)),
      total: g.valorProprio + [...g.beneficiarios.values()].reduce((s, b) => s + b.valor, 0)
    }))
    .sort((a, b) => a.cpf.localeCompare(b.cpf));

  for (const r of responsaveis) {
    if (r.valorProprio > MAX_VALOR_CENTAVOS || r.beneficiarios.some((b) => b.valor > MAX_VALOR_CENTAVOS)) {
      pendencias.push({ pacienteNome: r.nome, motivo: `Valor anual acima do limite do leiaute (R$ 9.999.999,99) para o CPF ${r.cpf}.`, valor: r.total });
    }
  }
  return { responsaveis, pendencias, totais };
}

/** confere os dados do declarante e do responsável pelo preenchimento */
function validarCabecalho(c) {
  const erros = [];
  if (!c || !Number.isInteger(Number(c.anoCalendario))) erros.push('Ano-calendário inválido.');
  if (!cnpjValido(c?.cnpj)) erros.push('CNPJ da clínica inválido (é o da matriz, que declara por todos os estabelecimentos).');
  if (!texto(c?.nomeEmpresarial, 150)) erros.push('Falta a razão social (nome empresarial).');
  if (!cpfValido(c?.cpfResponsavelCnpj)) erros.push('CPF do responsável perante o CNPJ inválido.');
  if (c?.cnes && soDigitos(c.cnes).length !== 7) erros.push('CNES deve ter 7 dígitos (ou fique em branco).');
  const r = c?.respo || {};
  if (!cpfValido(r.cpf)) erros.push('CPF de quem preenche a declaração inválido.');
  if (!texto(r.nome, 60)) erros.push('Falta o nome de quem preenche a declaração.');
  if (soDigitos(r.ddd).length !== 2) erros.push('DDD de quem preenche deve ter 2 dígitos.');
  const tel = soDigitos(r.telefone);
  if (tel.length < 8 || tel.length > 9) erros.push('Telefone de quem preenche deve ter 8 ou 9 dígitos (sem o DDD).');
  if (c?.retificadora && soDigitos(c.numeroRecibo).length !== 12) erros.push('Retificadora: informe o número do recibo da última declaração entregue (12 dígitos).');
  return erros;
}

/**
 * Arquivo de importação do PGD Dmed (texto; use ISO-8859-1 e CRLF ao gravar).
 * @param {object} cab { anoCalendario, anoReferencia?, retificadora, numeroRecibo, cnpj, nomeEmpresarial, cnes, cpfResponsavelCnpj, respo:{cpf,nome,ddd,telefone,ramal,email} }
 * @param {object} decl resultado de montarDeclaracao
 */
function gerarArquivo(cab, decl) {
  const linha = (...campos) => `${campos.map((c) => String(c ?? '')).join('|')}|`;
  const anoCal = Number(cab.anoCalendario);
  const anoRef = Number(cab.anoReferencia) || anoCal + 1; // PGD do ano seguinte
  const r = cab.respo || {};
  const tel = soDigitos(r.telefone);
  const linhas = [
  linha('Dmed', anoRef, anoCal, cab.retificadora ? 'S' : 'N', cab.retificadora ? soDigitos(cab.numeroRecibo) : '', ''),
  linha('RESPO', soDigitos(r.cpf), texto(r.nome, 60), soDigitos(r.ddd), tel, soDigitos(r.ramal).slice(0, 6), '', String(r.email || '').replace(/[|\s]/g, '').slice(0, 50)),
  // tipo 1 = prestador de serviço de saúde; sem registro ANS; situação normal
  linha('DECPJ', soDigitos(cab.cnpj), texto(cab.nomeEmpresarial, 150), 1, '', soDigitos(cab.cnes), soDigitos(cab.cpfResponsavelCnpj), 'N', '', ''),
  linha('PSS')];

  for (const resp of decl.responsaveis) {
    linhas.push(linha('RPPSS', resp.cpf, texto(resp.nome, 60), valorCampo(resp.valorProprio)));
    for (const b of resp.beneficiarios) {
      linhas.push(linha('BRPPSS', b.cpf, b.cpf ? '' : b.nascimento, texto(b.nome, 60), valorCampo(b.valor)));
    }
  }
  linhas.push(linha('FIMDmed'));
  return `${linhas.join('\r\n')}\r\n`;
}

/** planilha de conferência (CSV com ";", para o Excel em português) */
function gerarConferenciaCsv(decl) {
  const cel = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const linhas = [['Responsável pelo pagamento (CPF)', 'Nome', 'Beneficiário (CPF)', 'Nascimento', 'Nome do beneficiário', 'Valor (R$)'].map(cel).join(';')];
  for (const r of decl.responsaveis) {
    if (r.valorProprio > 0) linhas.push([r.cpf, r.nome, r.cpf, '', 'o próprio (benefício próprio)', reais(r.valorProprio)].map(cel).join(';'));
    for (const b of r.beneficiarios) {
      const nasc = b.nascimento ? `${b.nascimento.slice(6, 8)}/${b.nascimento.slice(4, 6)}/${b.nascimento.slice(0, 4)}` : '';
      linhas.push([r.cpf, r.nome, b.cpf, nasc, b.nome, reais(b.valor)].map(cel).join(';'));
    }
  }
  if (decl.pendencias.length) {
    linhas.push('');
    linhas.push([cel('PENDÊNCIAS (fora do arquivo até corrigir)'), cel('Paciente'), cel('Motivo'), cel('Valor (R$)')].join(';'));
    for (const p of decl.pendencias) linhas.push(['', p.pacienteNome, p.motivo, reais(p.valor || 0)].map(cel).join(';'));
  }
  return `﻿${linhas.join('\r\n')}\r\n`;
}

module.exports = { cpfValido, cnpjValido, lerData, centavos, texto, montarDeclaracao, validarCabecalho, gerarArquivo, gerarConferenciaCsv, MAX_VALOR_CENTAVOS };
