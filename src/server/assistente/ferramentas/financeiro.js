// ==================== FERRAMENTAS — FINANCEIRO ====================
// Recebido, a receber e vencido (recibos e parcelas/boletos), e a lista de quem
// está com parcela vencida. Só leitura; só para quem pode abrir Cobranças.

const C = require('./_comum');

async function carregar(ctx) {
  const parcelas = await C.linhas(ctx.clinicaId,
  `SELECT p.pacienteId, p.valorParcela, p.dataVencimento, p.dataPagamento, p.status, p.formaPagamento, pa.nome AS pacienteNome
     FROM parcelas p LEFT JOIN pacientes pa ON pa.id = p.pacienteId`).catch(() => []);
  const recibos = await C.linhas(ctx.clinicaId,
  "SELECT valor, dataPagamento, formaPagamento FROM financeiro WHERE tipo = 'recibo' AND status = 'pago'").catch(() => []);
  return { parcelas, recibos };
}

const aberta = (x) => !['pago', 'cancelado'].includes(String(x.status));

module.exports = [
{
  nome: 'resumo_financeiro',
  tipo: 'leitura',
  pagina: 'cobrancas',
  descricao:
  'Resumo do financeiro num período (padrão: do dia 1º do mês até hoje): quanto foi recebido (recibos e boletos/parcelas pagos), ' +
  'por forma de pagamento, quanto vence no período, quanto está vencido e não pago. Use para "quanto recebemos este mês", ' +
  '"faturamento de outubro", "quanto temos a receber", "inadimplência".',
  parametros: C.objeto({ inicio: C.INICIO, fim: C.FIM }),
  executar: async (args, ctx) => {
    const p = C.periodo(args, ctx.agora);
    const hoje = ctx.agora.hoje;
    const { parcelas, recibos } = await carregar(ctx);
    const pagas = parcelas.filter((x) => x.status === 'pago' && C.noPeriodo(C.dataDe(x.dataPagamento), p));
    const rec = recibos.filter((x) => C.noPeriodo(C.dataDe(x.dataPagamento), p));
    const porForma = {};
    for (const x of pagas) porForma[x.formaPagamento || 'não informado'] = (porForma[x.formaPagamento || 'não informado'] || 0) + Number(x.valorParcela || 0);
    for (const x of rec) porForma[x.formaPagamento || 'não informado'] = (porForma[x.formaPagamento || 'não informado'] || 0) + Number(x.valor || 0);
    const recebidoParcelas = pagas.reduce((s, x) => s + Number(x.valorParcela || 0), 0);
    const recebidoRecibos = rec.reduce((s, x) => s + Number(x.valor || 0), 0);
    const vencemNoPeriodo = parcelas.filter((x) => aberta(x) && C.noPeriodo(C.dataDe(x.dataVencimento), p));
    const vencidas = parcelas.filter((x) => aberta(x) && C.dataDe(x.dataVencimento) && C.dataDe(x.dataVencimento) < hoje);
    const aVencer = parcelas.filter((x) => aberta(x) && C.dataDe(x.dataVencimento) >= hoje);
    const soma = (l) => C.arred(l.reduce((s, x) => s + Number(x.valorParcela || 0), 0));
    const dados = {
      periodo: { inicio: C.dataBr(p.inicio), fim: C.dataBr(p.fim) },
      recebido: C.arred(recebidoParcelas + recebidoRecibos),
      recebidoEmBoletosParcelas: C.arred(recebidoParcelas),
      recebidoEmRecibos: C.arred(recebidoRecibos),
      porFormaDePagamento: Object.fromEntries(Object.entries(porForma).map(([k, v]) => [k, C.arred(v)])),
      emAbertoComVencimentoNoPeriodo: soma(vencemNoPeriodo),
      vencidoNaoPagoHoje: soma(vencidas),
      parcelasVencidas: vencidas.length,
      pacientesComParcelaVencida: new Set(vencidas.map((x) => x.pacienteId)).size,
      aVencerDeHojeEmDiante: soma(aVencer),
      observacao: 'Recibo emitido para boleto já pago pode aparecer nas duas origens.'
    };
    return C.leitura(`Recebido de ${dados.periodo.inicio} a ${dados.periodo.fim}: ${C.reais(dados.recebido)}. Vencido sem pagamento: ${C.reais(dados.vencidoNaoPagoHoje)}.`, dados);
  },
  resumoParaIA: (r) => r.dados
},
{
  nome: 'cobrancas_vencidas',
  tipo: 'leitura',
  pagina: 'cobrancas',
  descricao: 'Lista os pacientes com parcelas/boletos vencidos e não pagos, do maior valor para o menor. Use para "quem está devendo", "inadimplentes", "boletos atrasados".',
  parametros: C.objeto({ limite: { type: 'integer', minimum: 1, maximum: 30, description: 'Quantos listar (padrão 10).' } }),
  executar: async (args, ctx) => {
    const hoje = ctx.agora.hoje;
    const { parcelas } = await carregar(ctx);
    const porPaciente = new Map();
    for (const x of parcelas) {
      const venc = C.dataDe(x.dataVencimento);
      if (!aberta(x) || !venc || venc >= hoje) continue;
      const k = String(x.pacienteId);
      const g = porPaciente.get(k) || { paciente: x.pacienteNome || 'Paciente', valor: 0, parcelas: 0, maisAntiga: venc };
      g.valor += Number(x.valorParcela || 0);
      g.parcelas++;
      if (venc < g.maisAntiga) g.maisAntiga = venc;
      porPaciente.set(k, g);
    }
    const todos = [...porPaciente.values()].sort((a, b) => b.valor - a.valor);
    const dias = (d) => Math.round((new Date(`${hoje}T12:00:00`) - new Date(`${d}T12:00:00`)) / 86400000);
    const lista = todos.slice(0, args.limite || 10).map((g) => ({ paciente: g.paciente, valor: C.arred(g.valor), parcelas: g.parcelas, diasDeAtraso: dias(g.maisAntiga) }));
    const total = C.arred(todos.reduce((s, g) => s + g.valor, 0));
    const fala = todos.length ? `${todos.length} paciente(s) com parcela vencida, total ${C.reais(total)}.` : 'Nenhuma parcela vencida.';
    return C.leitura(fala, { pacientes: todos.length, total, lista });
  },
  resumoParaIA: (r) => r.dados
}];
