// ==================== FERRAMENTAS — ATENDIMENTOS ====================
// Números da agenda num período: consultas por status, faltas, por
// profissional e por procedimento, e o valor das consultas (só para quem vê
// Cobranças). Só leitura.

const { podeAcessarPagina } = require('../permissoes');
const A = require('../../services/assistenteAgenda');
const C = require('./_comum');

module.exports = [
{
  nome: 'estatisticas_atendimentos',
  tipo: 'leitura',
  pagina: 'agenda',
  descricao:
  'Números das consultas num período (padrão: do dia 1º do mês até hoje), de todos ou de um profissional: total, por status ' +
  '(agendada, confirmada, realizada, faltou, cancelada), taxa de faltas, por profissional e por procedimento. ' +
  'Use para "quantos atendimentos fizemos", "quantas faltas", "quem atendeu mais", "procedimento mais feito".',
  parametros: C.objeto({
    inicio: C.INICIO,
    fim: C.FIM,
    profissional: { type: 'string', maxLength: 120, description: 'Nome do profissional, se a pergunta for de um só.' }
  }),
  executar: async (args, ctx) => {
    const p = C.periodo(args, ctx.agora);
    let profissionalId = null;
    let profissionalNome = null;
    if (args.profissional) {
      const r = A.resolverProfissional(ctx.profissionais, args.profissional);
      if (!r || !r.profissional) {
        const nomes = (r && r.candidatos && r.candidatos.length ? r.candidatos : ctx.profissionais).map((x) => x.nome);
        return C.leitura(`Não identifiquei o profissional ${args.profissional}. Profissionais: ${nomes.join(', ')}.`, { profissionais: nomes });
      }
      profissionalId = r.profissional.id;
      profissionalNome = r.profissional.nome;
    }
    const params = [`${p.inicio} 00:00:00`, `${p.fim} 23:59:59`];
    let sql = `SELECT status, profissional, profissionalId, procedimentoNome, valor, pacienteId, tipoAgendamento
               FROM consultas WHERE data BETWEEN ? AND ?`;
    if (profissionalId) {
      sql += ' AND profissionalId = ?';
      params.push(profissionalId);
    }
    const rows = (await C.linhas(ctx.clinicaId, sql, params)).filter((c) => {
      const pid = String(c.pacienteId || '').toLowerCase();
      return pid && !['disponivel', 'livre', 'bloqueado', 'removido'].includes(pid); // mesma regra da agenda
    });
    const conta = (lista, chave) => {
      const m = {};
      for (const c of lista) {
        const k = chave(c) || 'não informado';
        m[k] = (m[k] || 0) + 1;
      }
      return Object.fromEntries(Object.entries(m).sort((a, b) => b[1] - a[1]));
    };
    const naoCanceladas = rows.filter((c) => c.status !== 'cancelada');
    const faltas = rows.filter((c) => c.status === 'faltou').length;
    const realizadas = rows.filter((c) => c.status === 'realizada').length;
    const dados = {
      periodo: { inicio: C.dataBr(p.inicio), fim: C.dataBr(p.fim) },
      profissional: profissionalNome,
      totalMarcadas: naoCanceladas.length,
      porStatus: conta(rows, (c) => c.status),
      realizadas,
      faltas,
      taxaDeFaltas: naoCanceladas.length ? `${Math.round(faltas / naoCanceladas.length * 100)}%` : '0%',
      pacientesDiferentes: new Set(naoCanceladas.map((c) => c.pacienteId)).size,
      porProfissional: profissionalId ? undefined : conta(naoCanceladas, (c) => c.profissional),
      porProcedimento: Object.fromEntries(Object.entries(conta(naoCanceladas, (c) => c.procedimentoNome)).slice(0, 8))
    };
    if (podeAcessarPagina(ctx.usuario, 'cobrancas')) {
      dados.valorDasConsultasRealizadas = C.arred(rows.filter((c) => c.status === 'realizada').reduce((s, c) => s + Number(c.valor || 0), 0));
    }
    const quem = profissionalNome ? ` de ${profissionalNome}` : '';
    return C.leitura(`De ${dados.periodo.inicio} a ${dados.periodo.fim}${quem}: ${dados.totalMarcadas} consultas, ${realizadas} realizadas e ${faltas} faltas.`, dados);
  },
  resumoParaIA: (r) => r.dados
}];
