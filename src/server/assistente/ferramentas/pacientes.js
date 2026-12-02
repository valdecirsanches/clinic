// ==================== FERRAMENTAS — PACIENTES ====================
// Consulta de pacientes: busca, ficha resumida, aniversariantes e números do
// cadastro. Só leitura. O financeiro do paciente só aparece para quem pode
// abrir Cobranças.

const { podeAcessarPagina } = require('../permissoes');
const C = require('./_comum');

async function fichaResumida(args, ctx) {
  const achado = await C.acharPaciente(ctx.clinicaId, args.paciente);
  if (achado.nenhum) return C.leitura(`Não encontrei paciente com o nome ${args.paciente}.`, { encontrado: false });
  if (achado.candidatos) return C.leitura(`Encontrei vários: ${achado.candidatos.join(', ')}. Qual deles?`, { candidatos: achado.candidatos });
  const id = achado.paciente.id;
  const hoje = ctx.agora.hoje;

  const [p] = await C.linhas(ctx.clinicaId,
  'SELECT id, nome, status, dataNascimento, convenio, plano, empresa, dataCadastro, criadoEm, titularId, parentesco, profissionalResponsavel FROM pacientes WHERE id = ?', [id]);
  const consultas = await C.linhas(ctx.clinicaId,
  'SELECT data, horario, status, profissional, procedimentoNome FROM consultas WHERE pacienteId = ? ORDER BY data DESC, horario DESC LIMIT 200', [id]);
  const lista = consultas.map((c) => ({ data: C.dataDe(c.data), horario: String(c.horario || '').slice(0, 5), status: c.status, profissional: c.profissional, procedimento: c.procedimentoNome || null }));
  const passadas = lista.filter((c) => c.data && c.data < hoje && c.status !== 'cancelada');
  const futuras = lista.filter((c) => c.data && c.data >= hoje && c.status !== 'cancelada').reverse();
  const faltas = lista.filter((c) => c.status === 'faltou').length;

  const ficha = {
    nome: p.nome,
    idade: C.idade(p.dataNascimento, hoje),
    situacao: p.status || 'ativo',
    convenio: [p.convenio, p.plano].filter(Boolean).join(' / ') || 'particular',
    empresa: p.empresa || null,
    dependenteDe: p.titularId ? 'sim (dependente de um titular)' : null,
    profissionalResponsavel: p.profissionalResponsavel || null,
    cadastradoEm: C.dataBr(C.dataDe(p.dataCadastro || p.criadoEm)),
    consultasRealizadasOuMarcadas: passadas.length,
    faltas,
    ultimas: passadas.slice(0, 5),
    proximas: futuras.slice(0, 3)
  };

  if (podeAcessarPagina(ctx.usuario, 'cobrancas')) {
    const parcelas = await C.linhas(ctx.clinicaId,
    'SELECT valorParcela, dataVencimento, dataPagamento, status FROM parcelas WHERE pacienteId = ?', [id]).catch(() => []);
    const abertas = parcelas.filter((x) => !['pago', 'cancelado'].includes(String(x.status)));
    const vencidas = abertas.filter((x) => C.dataDe(x.dataVencimento) && C.dataDe(x.dataVencimento) < hoje);
    const recibos = await C.linhas(ctx.clinicaId,
    "SELECT valor, dataPagamento FROM financeiro WHERE pacienteId = ? AND tipo = 'recibo' AND status = 'pago'", [id]).catch(() => []);
    const ano = hoje.slice(0, 4);
    const pagoNoAno = parcelas.filter((x) => x.status === 'pago' && String(C.dataDe(x.dataPagamento)).startsWith(ano)).reduce((s, x) => s + Number(x.valorParcela || 0), 0) +
    recibos.filter((x) => String(C.dataDe(x.dataPagamento)).startsWith(ano)).reduce((s, x) => s + Number(x.valor || 0), 0);
    ficha.financeiro = {
      emAberto: C.arred(abertas.reduce((s, x) => s + Number(x.valorParcela || 0), 0)),
      parcelasEmAberto: abertas.length,
      vencido: C.arred(vencidas.reduce((s, x) => s + Number(x.valorParcela || 0), 0)),
      parcelasVencidas: vencidas.length,
      pagoNoAno: C.arred(pagoNoAno)
    };
  }

  const prox = ficha.proximas[0];
  const fala = `${ficha.nome}${ficha.idade !== null ? `, ${ficha.idade} anos` : ''}, ${ficha.convenio}. ` + (
  prox ? `Próxima consulta em ${C.dataBr(prox.data)} às ${prox.horario} com ${prox.profissional}.` : 'Sem consulta marcada.');
  return C.leitura(fala, { ficha, pacienteId: id });
}

module.exports = [
{
  nome: 'buscar_pacientes',
  tipo: 'leitura',
  pagina: 'pacientes',
  descricao:
  'Procura pacientes no cadastro pelo nome (ou parte dele) e/ou pelo convênio. Use para "tem paciente chamado...", ' +
  '"quais pacientes do convênio X", "quantos pacientes...". Devolve nome, idade, convênio e situação.',
  parametros: C.objeto({
    nome: { type: 'string', maxLength: 120, description: 'Nome ou parte do nome.' },
    convenio: { type: 'string', maxLength: 80, description: 'Nome do convênio ou plano.' },
    limite: { type: 'integer', minimum: 1, maximum: 30, description: 'Quantos listar (padrão 10).' }
  }),
  executar: async (args, ctx) => {
    const filtros = [];
    const params = [];
    for (const w of String(args.nome || '').trim().split(/\s+/).filter((x) => x.length > 1).slice(0, 5)) {
      filtros.push('nome LIKE ?');
      params.push(`%${w}%`);
    }
    if (args.convenio) {
      filtros.push('(convenio LIKE ? OR plano LIKE ?)');
      params.push(`%${args.convenio}%`, `%${args.convenio}%`);
    }
    const onde = `(deletado IS NULL OR deletado = 0)${filtros.length ? ` AND ${filtros.join(' AND ')}` : ''}`;
    const [{ total }] = await C.linhas(ctx.clinicaId, `SELECT COUNT(*) AS total FROM pacientes WHERE ${onde}`, params);
    const rows = await C.linhas(ctx.clinicaId,
    `SELECT nome, dataNascimento, convenio, plano, status FROM pacientes WHERE ${onde} ORDER BY nome LIMIT ${args.limite || 10}`, params);
    const pacientes = rows.map((p) => ({ nome: p.nome, idade: C.idade(p.dataNascimento, ctx.agora.hoje), convenio: [p.convenio, p.plano].filter(Boolean).join(' / ') || 'particular', situacao: p.status || 'ativo' }));
    const fala = Number(total) ? `Encontrei ${total} paciente(s).` : 'Nenhum paciente encontrado com esse filtro.';
    return C.leitura(fala, { total: Number(total), pacientes });
  },
  resumoParaIA: (r) => r.dados
},
{
  nome: 'resumo_paciente',
  tipo: 'leitura',
  pagina: 'pacientes',
  descricao:
  'Ficha resumida de UM paciente: idade, convênio, situação, últimas e próximas consultas, faltas e, para quem vê Cobranças, ' +
  'o financeiro (em aberto, vencido, pago no ano). Use para "me fala do paciente X", "X está devendo?", "quando X veio pela última vez".',
  parametros: C.objeto({ paciente: C.PACIENTE }, ['paciente']),
  executar: fichaResumida,
  resumoParaIA: (r) => r.dados
},
{
  nome: 'aniversariantes',
  tipo: 'leitura',
  pagina: 'pacientes',
  descricao: 'Pacientes que fazem aniversário num período (padrão: hoje). Use para "aniversariantes de hoje/da semana/do mês".',
  parametros: C.objeto({ inicio: C.INICIO, fim: C.FIM }),
  executar: async (args, ctx) => {
    const inicio = args.inicio || ctx.agora.hoje;
    const fim = args.fim || inicio;
    const md = (d) => d.slice(5);
    const rows = await C.linhas(ctx.clinicaId, 'SELECT nome, dataNascimento FROM pacientes WHERE (deletado IS NULL OR deletado = 0) AND dataNascimento IS NOT NULL');
    const dentro = (m) => md(inicio) <= md(fim) ? m >= md(inicio) && m <= md(fim) : m >= md(inicio) || m <= md(fim);
    const lista = rows.
    map((p) => ({ nome: p.nome, nasc: C.dataDe(p.dataNascimento) })).
    filter((p) => p.nasc && dentro(md(p.nasc))).
    map((p) => ({ nome: p.nome, dia: `${p.nasc.slice(8, 10)}/${p.nasc.slice(5, 7)}`, completa: Number(fim.slice(0, 4)) - Number(p.nasc.slice(0, 4)) })).
    sort((a, b) => a.dia.slice(3).localeCompare(b.dia.slice(3)) || a.dia.localeCompare(b.dia));
    const fala = lista.length ? `${lista.length} aniversariante(s) no período.` : 'Nenhum aniversariante no período.';
    return C.leitura(fala, { total: lista.length, aniversariantes: lista.slice(0, 40) });
  },
  resumoParaIA: (r) => r.dados
},
{
  nome: 'numeros_pacientes',
  tipo: 'leitura',
  pagina: 'pacientes',
  descricao: 'Números do cadastro: total de pacientes, novos cadastrados num período (padrão: este mês) e os convênios com mais pacientes.',
  parametros: C.objeto({ inicio: C.INICIO, fim: C.FIM }),
  executar: async (args, ctx) => {
    const p = C.periodo(args, ctx.agora);
    const rows = await C.linhas(ctx.clinicaId, 'SELECT convenio, plano, status, dataCadastro, criadoEm FROM pacientes WHERE (deletado IS NULL OR deletado = 0)');
    const novos = rows.filter((x) => C.noPeriodo(C.dataDe(x.dataCadastro || x.criadoEm), p)).length;
    const porConvenio = {};
    for (const x of rows) {
      const k = x.convenio || x.plano || 'particular';
      porConvenio[k] = (porConvenio[k] || 0) + 1;
    }
    const top = Object.entries(porConvenio).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([convenio, qtd]) => ({ convenio, qtd }));
    const inativos = rows.filter((x) => x.status && !['ativo', 'Ativo'].includes(x.status)).length;
    return C.leitura(`${rows.length} pacientes cadastrados; ${novos} novo(s) de ${C.dataBr(p.inicio)} a ${C.dataBr(p.fim)}.`,
    { total: rows.length, inativos, novosNoPeriodo: novos, periodo: p, porConvenio: top });
  },
  resumoParaIA: (r) => r.dados
}];
