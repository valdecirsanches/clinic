/**
 * Assistente: as ferramentas de consulta (pacientes, financeiro, atendimentos,
 * cadastros e manual) respeitam as permissões do menu, e a ajuda do sistema
 * acha a tela certa no manual.
 */
import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const assistente = require('../../server/assistente');

const nomes = (u: any) => assistente.registro.disponiveis(u).map((f: any) => f.nome);
const ctx = (usuario: any) => ({ clinicaId: 'x', profissionais: [], agora: { hoje: '2026-12-02', hora: '10:00' }, usuario });

describe('ferramentas por perfil', () => {
  it('admin recebe as consultas de todos os módulos', () => {
    const n = nomes({ id: 'a', tipo: 'admin' });
    for (const f of ['buscar_pacientes', 'resumo_paciente', 'aniversariantes', 'numeros_pacientes', 'resumo_financeiro',
    'cobrancas_vencidas', 'estatisticas_atendimentos', 'procedimentos_precos', 'convenios_planos', 'dados_clinica', 'ajuda_sistema']) {
      expect(n, f).toContain(f);
    }
  });

  it('recepção com menu restrito não recebe financeiro nem preços', () => {
    const n = nomes({ id: 'r', tipo: 'atendente', permissoesMenu: JSON.stringify(['agenda', 'pacientes']) });
    expect(n).toContain('buscar_pacientes');
    expect(n).toContain('estatisticas_atendimentos');
    expect(n).toContain('ajuda_sistema');
    expect(n).not.toContain('resumo_financeiro');
    expect(n).not.toContain('cobrancas_vencidas');
    expect(n).not.toContain('procedimentos_precos');
    expect(n).not.toContain('convenios_planos');
  });

  it('todas as ferramentas novas são de leitura', () => {
    const leitura = ['buscar_pacientes', 'resumo_paciente', 'aniversariantes', 'numeros_pacientes', 'resumo_financeiro',
    'cobrancas_vencidas', 'estatisticas_atendimentos', 'procedimentos_precos', 'convenios_planos', 'dados_clinica', 'ajuda_sistema'];
    for (const f of leitura) expect(assistente.registro.obter(f).tipo, f).toBe('leitura');
  });
});

describe('ajuda_sistema (manual das telas)', () => {
  const ajuda = assistente.registro.obter('ajuda_sistema');
  const admin = { id: 'a', tipo: 'admin' };

  it('acha a DMED', async () => {
    const r = await ajuda.executar({ pergunta: 'como gero a DMED da receita federal' }, ctx(admin));
    expect(r.dados.topicos[0].tela).toMatch(/DMED/);
    expect(r.dados.topicos[0].passos.length).toBeGreaterThan(0);
  });

  it('pergunta sem relação com o sistema não inventa tela', async () => {
    const r = await ajuda.executar({ pergunta: 'xyzw qwerty' }, ctx(admin));
    expect(r.dados.topicos).toEqual([]);
  });
});

describe('abrir telas pedidas', () => {
  const nav = require('../../server/assistente/ferramentas/navegacao');
  const abrir = () => assistente.registro.obter('abrir_tela');
  const enumTelas = (u: any) => abrir().parametros(u).properties.tela.enum;

  it('admin pode abrir DMED, backup e configurações', () => {
    const e = enumTelas({ id: 'a', tipo: 'admin', permissoesMenu: JSON.stringify(['agenda']) });
    for (const t of ['dmed', 'backup', 'configuracoes', 'agenda']) expect(e, t).toContain(t);
  });

  it('recepção só vê as telas do seu menu', () => {
    const e = enumTelas({ id: 'r', tipo: 'atendente', permissoesMenu: JSON.stringify(['agenda', 'pacientes']) });
    expect(e).toContain('agenda');
    expect(e).not.toContain('dmed');
    expect(e).toContain('configuracoes'); // todo perfil acessa as configurações (como no menu)
    expect(e).not.toContain('backup');
  });

  it('toda tela tem rótulo falado', () => {
    const IA = require('../../server/services/assistenteOpenAI');
    for (const t of Object.keys(nav.APELIDOS)) expect(IA.ROTULO_TELA[t], t).toBeTruthy();
    for (const s of Object.keys(nav.SECOES_CONFIGURACOES)) expect(IA.ROTULO_SECAO[s], s).toBeTruthy();
  });

  it('abre as Configurações já na seção pedida', async () => {
    const r = await abrir().executar({ tela: 'configuracoes', secao: 'whatsapp' }, ctx({ id: 'a', tipo: 'admin' }));
    expect(r.tipo).toBe('navegar_tela');
    expect(r.dados).toMatchObject({ tela: 'configuracoes', secao: 'whatsapp' });
    expect(r.fala).toMatch(/^Abrindo .+, em .+\.$/);
  });

  it('ignora seção em outras telas', async () => {
    const r = await abrir().executar({ tela: 'dmed', secao: 'whatsapp' }, ctx({ id: 'a', tipo: 'admin' }));
    expect(r.dados.secao).toBeUndefined();
    expect(r.dados.tela).toBe('dmed');
  });
});

describe('atalhos sem IA', () => {
  const { atalhoDeNavegacao } = require('../../server/assistente/atalhos');
  const admin = { id: 'a', tipo: 'admin' };
  const recepcao = { id: 'r', tipo: 'atendente', permissoesMenu: JSON.stringify(['agenda', 'pacientes']) };
  const tela = (t: string, u: any = admin) => atalhoDeNavegacao(t, u)?.resultado?.dados;

  it('abre telas e seções pedidas de forma direta', () => {
    expect(tela('abra a DMED')).toMatchObject({ tela: 'dmed' });
    expect(tela('vai para o backup')).toMatchObject({ tela: 'backup' });
    expect(tela('Abre a tela de pacientes')).toMatchObject({ tela: 'pacientes' });
    expect(tela('abre as configurações do WhatsApp')).toMatchObject({ tela: 'configuracoes', secao: 'whatsapp' });
    expect(atalhoDeNavegacao('abra novo paciente', admin).resultado.tipo).toBe('abrir_cadastro');
  });

  it('deixa para a IA o que tem dados ou não é navegação', () => {
    for (const t of ['abre a agenda de amanhã', 'abra o prontuário da Ana', 'quanto recebemos este mês', 'abre a tela xyz']) {
      expect(atalhoDeNavegacao(t, admin), t).toBeNull();
    }
  });

  it('respeita o menu do perfil', () => {
    expect(atalhoDeNavegacao('abra a DMED', recepcao)).toBeNull();
    expect(tela('abre a agenda', recepcao)).toMatchObject({ tela: 'agenda' });
  });

  it('responder não chama a OpenAI no atalho', async () => {
    let chamadas = 0;
    const r = await assistente.responder({ usuario: { ...admin, clinicaId: 'x' }, texto: 'abra a DMED', historico: [], agora: { hoje: '2026-12-02', hora: '10:00' }, contexto: {}, ip: '', chamarModelo: async () => {chamadas++;return {};} });
    expect(chamadas).toBe(0);
    expect(r.tipo).toBe('navegar_tela');
    expect(r.pedido.semIA).toBe(true);
  });
});

describe('pesquisar paciente por voz', () => {
  const { nomeDaPesquisa } = require('../../server/assistente/atalhos');

  it('tira o nome da frase falada, com a grafia original', () => {
    expect(nomeDaPesquisa('pesquisar paciente Maria da Silva')).toBe('Maria da Silva');
    expect(nomeDaPesquisa('Procura a paciente Ana Paula.')).toBe('Ana Paula');
    expect(nomeDaPesquisa('busca o cadastro do José Carlos')).toBe('José Carlos');
    expect(nomeDaPesquisa('pesquisar o paciente chamado João Pedro')).toBe('João Pedro');
  });

  it('frases com outros critérios ficam para a IA', () => {
    for (const t of ['pesquisa pacientes que faltaram ontem', 'buscar paciente', 'achar paciente com consulta amanhã', 'quanto recebemos']) {
      expect(nomeDaPesquisa(t), t).toBeNull();
    }
  });

  it('o ditado da busca limpa o que não é nome', async () => {
    const { limparTextoBusca } = await import('../../utils/textoBusca');
    expect(limparTextoBusca('Maria da Silva.')).toBe('Maria da Silva');
    expect(limparTextoBusca('Pesquisar paciente João Pedro')).toBe('João Pedro');
    expect(limparTextoBusca('123.456.789-00')).toBe('12345678900');
    expect(limparTextoBusca('(85) 99999-1234')).toBe('85999991234');
  });
});
