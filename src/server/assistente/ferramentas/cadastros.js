// ==================== FERRAMENTAS — CADASTROS E AJUDA ====================
// Procedimentos e preços, convênios e planos aceitos, dados da clínica e
// "como faço…" no sistema (manual das telas, o mesmo da Ajuda F1). Só leitura.

const dbGlobal = require('../../databaseGlobal');
const { podeAcessarPagina } = require('../permissoes');
const { catalogo } = require('../../ajuda/catalogo');
const A = require('../../services/assistenteAgenda');
const C = require('./_comum');

const TERMO = { type: 'string', maxLength: 120, description: 'Palavra ou nome procurado (opcional: sem ele, lista tudo).' };

function palavrasDe(t) {
  return A.nomeComparavel(t).split(' ').filter((w) => w.length > 2);
}

/** pontua um tópico da ajuda pelas palavras da pergunta */
function pontuar(topico, palavras) {
  const campos = [
  [topico.titulo, 5], [(topico.palavras || []).join(' '), 4], [topico.resumo, 2],
  [(topico.passos || []).join(' '), 1], [(topico.dicas || []).join(' '), 1], [topico.grupo, 1]];

  let total = 0;
  for (const [texto, peso] of campos) {
    const t = A.nomeComparavel(texto || '');
    for (const w of palavras) if (t.includes(w.slice(0, Math.max(4, w.length - 2)))) total += peso;
  }
  return total;
}

module.exports = [
{
  nome: 'ajuda_sistema',
  tipo: 'leitura',
  pagina: '*',
  descricao:
  'Manual do EasyClin: como fazer algo no sistema e onde fica cada função. Use para "como faço...", "onde fica...", ' +
  '"como cadastro/emito/configuro...". Responda só com o que vier daqui; não invente botões nem telas.',
  parametros: C.objeto({ pergunta: { type: 'string', maxLength: 300, description: 'A dúvida, com as palavras principais.' } }, ['pergunta']),
  executar: async (args, ctx) => {
    const palavras = palavrasDe(args.pergunta);
    const topicos = catalogo.topicos.
    filter((t) => !t.id || podeAcessarPagina(ctx.usuario, t.id) || !['configuracoes_globais', 'operadoras', 'sessoes', 'cid10'].includes(t.id)).
    map((t) => ({ t, pontos: pontuar(t, palavras) })).
    filter((x) => x.pontos > 0).
    sort((a, b) => b.pontos - a.pontos).
    slice(0, 3).
    map(({ t }) => ({ tela: t.titulo, grupo: t.grupo, resumo: t.resumo, passos: t.passos || [], dicas: t.dicas || [], acessivelParaEsteUsuario: podeAcessarPagina(ctx.usuario, t.id) }));
    if (!topicos.length) return C.leitura('Não achei isso no manual do sistema.', { topicos: [] });
    return C.leitura(`${topicos[0].tela}: ${topicos[0].resumo}`, { topicos });
  },
  resumoParaIA: (r) => r.dados
},
{
  nome: 'procedimentos_precos',
  tipo: 'leitura',
  pagina: '*',
  disponivel: (u) => podeAcessarPagina(u, 'procedimentos') || podeAcessarPagina(u, 'cobrancas'),
  descricao: 'Procedimentos cadastrados com valor e duração. Use para "quanto custa...", "valor da consulta", "quanto tempo dura...".',
  parametros: C.objeto({ termo: TERMO }),
  executar: async (args, ctx) => {
    const rows = await C.linhas(ctx.clinicaId, 'SELECT nome, tipo, duracao, valor, ativo FROM procedimentos ORDER BY nome').catch(() => []);
    const palavras = args.termo ? palavrasDe(args.termo) : [];
    const lista = rows.
    filter((p) => p.ativo === undefined || p.ativo === null || Number(p.ativo) === 1 || p.ativo === true).
    filter((p) => !palavras.length || palavras.every((w) => A.nomeComparavel(`${p.nome} ${p.tipo || ''}`).includes(w))).
    slice(0, 25).
    map((p) => ({ nome: p.nome, tipo: p.tipo || null, valor: C.arred(p.valor), duracaoMin: Number(p.duracao) || null }));
    const fala = lista.length ? lista.length === 1 ? `${lista[0].nome}: ${C.reais(lista[0].valor)}.` : `${lista.length} procedimento(s) encontrados.` : 'Nenhum procedimento encontrado.';
    return C.leitura(fala, { procedimentos: lista });
  },
  resumoParaIA: (r) => r.dados
},
{
  nome: 'convenios_planos',
  tipo: 'leitura',
  pagina: 'convenios',
  descricao: 'Convênios, planos de saúde e empresas conveniadas cadastrados e ativos. Use para "atende o convênio X?", "quais convênios aceitamos".',
  parametros: C.objeto({ termo: TERMO }),
  executar: async (args, ctx) => {
    const ativo = (x) => x === undefined || x === null || Number(x) === 1 || x === true;
    const [conv, planos, empresas] = await Promise.all([
    C.linhas(ctx.clinicaId, 'SELECT nome, ativo, validadeGuia FROM convenios').catch(() => []),
    C.linhas(ctx.clinicaId, 'SELECT nome, ativo, tipo FROM planos_saude').catch(() => []),
    C.linhas(ctx.clinicaId, 'SELECT nome, ativa, desconto FROM empresas_conveniadas').catch(() => [])]);
    const palavras = args.termo ? palavrasDe(args.termo) : [];
    const casa = (n) => !palavras.length || palavras.some((w) => A.nomeComparavel(n).includes(w));
    const dados = {
      convenios: conv.filter((x) => ativo(x.ativo) && casa(x.nome)).map((x) => x.nome),
      planosDeSaude: planos.filter((x) => ativo(x.ativo) && casa(x.nome)).map((x) => x.nome),
      empresasConveniadas: empresas.filter((x) => ativo(x.ativa) && casa(x.nome)).map((x) => ({ nome: x.nome, desconto: x.desconto || null }))
    };
    const n = dados.convenios.length + dados.planosDeSaude.length + dados.empresasConveniadas.length;
    return C.leitura(n ? `${n} convênio(s)/plano(s) encontrado(s).` : 'Nenhum convênio ou plano encontrado com esse nome.', dados);
  },
  resumoParaIA: (r) => r.dados
},
{
  nome: 'dados_clinica',
  tipo: 'leitura',
  pagina: '*',
  descricao: 'Nome, endereço, telefone e e-mail da clínica. Use para "qual o endereço", "telefone da clínica".',
  parametros: C.objeto({}),
  executar: async (args, ctx) => {
    const c = await dbGlobal.prepare('SELECT nome, logradouro, numero, complemento, bairro, cidade, uf, cep, endereco, telefone, email FROM clinicas WHERE id = ?').get(ctx.clinicaId).catch(() => null);
    if (!c) return C.leitura('Não encontrei os dados da clínica.', null);
    const endereco = c.logradouro ? [c.logradouro, c.numero && `nº ${c.numero}`, c.complemento, c.bairro, c.cidade && `${c.cidade}${c.uf ? `/${c.uf}` : ''}`, c.cep && `CEP ${c.cep}`].filter(Boolean).join(', ') : c.endereco || null;
    const dados = { nome: c.nome, endereco, telefone: c.telefone || null, email: c.email || null };
    return C.leitura(`${dados.nome}${endereco ? `: ${endereco}` : ''}.`, dados);
  },
  resumoParaIA: (r) => r.dados
}];
