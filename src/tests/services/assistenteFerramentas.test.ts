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
