// ==================== ATALHOS SEM IA ====================
// Pedidos simples de navegação ("abra a DMED", "abre novo paciente", "abre as
// configurações do WhatsApp") são resolvidos aqui, na hora, sem chamar a
// OpenAI: ficam instantâneos e funcionam mesmo se a OpenAI estiver lenta ou
// fora do ar. Só casa frase curta e inequívoca; o resto segue para a IA.
// As permissões são as mesmas da ferramenta abrir_tela (menu do usuário).

const acoes = require('./acoes');
const { podeAcessarPagina } = require('./permissoes');
const nav = require('./ferramentas/navegacao');
const IA = require('../services/assistenteOpenAI');

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().
replace(/[^a-z0-9 -]+/g, ' ').replace(/-/g, ' ').replace(/\s+/g, ' ').trim();

const VERBO = /^(?:por favor |pf |ei |oi )?(?:me )?(?:abr(?:e|a|ir|ia)|abre ai|vai (?:para|pra|pro|na|no|em)|va (?:para|pra|pro|na|no|em)|ir (?:para|pra|pro)|leva(?:r)? (?:para|pra|pro)|me leva (?:para|pra|pro)|mostr(?:a|e|ar)|entr(?:a|e|ar) (?:em|na|no)|acess(?:a|e|ar)|quero (?:ver|abrir))\s+(.+)$/;
const ENCHIMENTO = /^(?:(?:a|o|as|os|pra mim|para mim|ai|ali|tela|pagina|janela|aba|menu|de|da|do|das|dos)\s+)+/;
const FIM = /\s+(?:por favor|pra mim|para mim|ai|agora)$/;
const ARTIGO = /^(?:a|o|as|os|um|uma|de|da|do|das|dos)\s+/;

/** "dmed, declaração da Receita Federal" → ['dmed', 'declaracao da receita federal'] */
function frases(texto) {
  return String(texto).split(',').map((p) => norm(p.replace(/\(.*?\)/g, ''))).
  map((p) => p.replace(ARTIGO, '')).filter((p) => p.length >= 3);
}

function indice(mapa, rotulos = {}) {
  const idx = new Map();
  const por = (frase, id) => {
    const atual = idx.get(frase);
    idx.set(frase, atual && atual !== id ? null : id); // null = ambíguo
  };
  for (const [id, apelidos] of Object.entries(mapa)) {
    por(norm(id.replace(/_/g, ' ')), id);
    for (const f of frases(apelidos)) por(f, id);
    if (rotulos[id]) for (const f of frases(rotulos[id])) por(f, id);
  }
  return idx;
}

const TELAS = indice(nav.APELIDOS, IA.ROTULO_TELA);
const SECOES = indice(nav.SECOES_CONFIGURACOES, IA.ROTULO_SECAO);
// "configurações" e "WhatsApp" sozinhos já têm dono certo
TELAS.set('configuracoes', 'configuracoes');
TELAS.set('configuracao', 'configuracoes');

const NOVO_PACIENTE = /^(?:um |o )?(?:(?:novo|nova) (?:paciente|cadastro(?: de paciente)?)|cadastr(?:o|ar) (?:de )?(?:um )?(?:novo )?paciente(?: novo)?|paciente novo)$/;
const CONFIG_SECAO = /^configurac(?:oes|ao)(?: da clinica)? (?:do|da|de|dos|das|para|pra) (.+)$/;
const SECAO_CONFIG = /^(.+?) (?:nas|na|das|da) configurac(?:oes|ao)$/;

function limpar(resto) {
  let r = resto.replace(FIM, '').trim();
  r = r.replace(ENCHIMENTO, '').trim();
  return r;
}

/**
 * Devolve o resultado pronto (mesmo formato das ferramentas) ou null para
 * seguir para a IA.
 */
function atalhoDeNavegacao(texto, usuario) {
  const t = norm(texto);
  if (!t || t.length > 80) return null;
  const m = VERBO.exec(t);
  if (!m) return null;
  const resto = limpar(m[1]);
  if (!resto) return null;

  if (NOVO_PACIENTE.test(resto)) {
    if (!podeAcessarPagina(usuario, 'pacientes')) return null;
    return { acao: 'novo_paciente', resultado: acoes.novoPaciente({ paciente: '' }) };
  }

  const telas = nav.telasDoUsuario(usuario);
  const sec = CONFIG_SECAO.exec(resto) || SECAO_CONFIG.exec(resto);
  if (sec) {
    const secao = SECOES.get(limpar(sec[1]).replace(ARTIGO, ''));
    if (!secao || !telas.includes('configuracoes')) return null;
    return { acao: 'abrir_tela', resultado: acoes.abrirTela({ tela: 'configuracoes', secao }) };
  }

  const tela = TELAS.get(resto) || TELAS.get(resto.replace(ARTIGO, ''));
  if (!tela || !telas.includes(tela)) return null; // não existe/sem acesso: a IA explica
  return { acao: 'abrir_tela', resultado: acoes.abrirTela({ tela }) };
}

// "pesquisar paciente Maria da Silva", "procura a paciente Ana", "busca o
// cadastro do João": só o nome. Frase com outros critérios ("que faltaram
// ontem", "com consulta amanhã") segue para a IA.
const PESQUISA = /^(?:por favor )?(?:me )?(?:pesquis|procur|busc|localiz|ach|encontr)(?:a|ar|e)(?: (?:o|a|os|as|pel[oa]s?|um|uma))? (?:(?:paciente|pacientes|cadastro d[oa]|ficha d[oa])) (.+)$/;
const NAO_E_NOME = /\b(?:que|com|sem|quem|qual|quais|hoje|ontem|amanha|semana|mes|faltou|faltaram|aniversari\w*|devendo|deve|consulta\w*|agendad\w*|atendid\w*|marcad\w*|cadastrad\w*|novo|nova|novos|todos|todas)\b/;

/** Nome a pesquisar, ou null. O texto original preserva acentos e maiúsculas. */
function nomeDaPesquisa(texto) {
  const t = norm(texto);
  if (!t || t.length > 90) return null;
  const m = PESQUISA.exec(t);
  if (!m) return null;
  const nome = m[1].replace(FIM, '').replace(/^(?:chamad[oa]|de nome) /, '').trim();
  if (!nome || nome.split(' ').length > 6 || NAO_E_NOME.test(nome)) return null;
  // devolve o trecho com a grafia que a pessoa usou ("José", não "jose")
  const original = String(texto).replace(/[.!?…]+$/, '').trim();
  const palavras = original.split(/\s+/);
  const n = nome.split(' ').length;
  return palavras.slice(-n).join(' ').replace(/^["“]|["”]$/g, '') || nome;
}

module.exports = { atalhoDeNavegacao, nomeDaPesquisa, norm };
