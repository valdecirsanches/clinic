// ==================== FERRAMENTAS — NAVEGAÇÃO ====================
// Abrir telas, a agenda de um dia, o cadastro ou o prontuário de um paciente.
// Só abre o que o usuário já poderia abrir pelo menu.

const acoes = require('../acoes');
const { podeAcessarPagina } = require('../permissoes');

// Como as pessoas chamam cada tela (vai na descrição para a IA).
const APELIDOS = {
  dashboard: 'painel, início, tela inicial',
  agenda: 'agenda',
  fila_atendimento: 'fila, fila de chegada, sala de espera, recepção',
  pacientes: 'pacientes, lista de pacientes',
  prontuarios: 'prontuários (lista)',
  mensagens: 'mensagens, WhatsApp, conversas',
  whatsapp_meta: 'WhatsApp oficial',
  cobrancas: 'cobranças, financeiro, parcelas, pagamentos',
  convenios: 'convênios',
  planos_saude: 'planos de saúde',
  empresas_conveniadas: 'empresas conveniadas',
  procedimentos: 'procedimentos, tabela de preços',
  especialidades: 'especialidades',
  medicamentos: 'medicamentos',
  usuarios: 'usuários, equipe, profissionais (cadastro)',
  ponto: 'ponto, frequência, bater ponto',
  auditoria: 'auditoria',
  configuracoes: 'configurações da clínica (seções: veja "secao")',
  assinatura: 'minha assinatura, fatura do sistema',
  agenda_profissional: 'minha agenda, agenda do profissional, agenda do doutor',
  dmed: 'DMED, declaração da Receita Federal, declaração de serviços médicos',
  ponto_facial: 'kiosk de ponto, ponto facial, reconhecimento facial',
  backup: 'backup, cópia de segurança',
  clinicas: 'clínicas, unidades, cadastro da clínica',
  memed_profissionais: 'Memed, receita digital dos profissionais',
  dossie: 'dossiê de configuração',
  importacao: 'importação de dados, importar pacientes',
  planos: 'planos do sistema',
  cid10: 'CID-10, tabela de doenças',
  sessoes: 'sessões ativas, quem está logado',
  operadoras: 'operadoras',
  configuracoes_globais: 'configurações globais da plataforma',
  assinatura_gestao: 'gestão de assinaturas das clínicas',
  video_demo: 'vídeo de demonstração'
};

// Seções da tela Configurações que podem ser abertas direto (id: como chamam).
// ⚠️ Os ids são os mesmos de sectionsExpanded em src/pages/ConfiguracoesPage.tsx.
const SECOES_CONFIGURACOES = {
  cancelamento: 'cancelamento, multa, multa de cancelamento, prazo para desmarcar, taxa de cancelamento, política de cancelamento',
  whatsapp: 'conexão do WhatsApp, sessão, QR Code, servidor do WhatsApp, webhook',
  whatsappMeta: 'WhatsApp oficial da Meta',
  sms: 'SMS',
  mensagens: 'mensagem de confirmação/lembrete, texto do lembrete, antecedência',
  menuAjuda: 'menu de ajuda do WhatsApp, robô',
  printserver: 'impressora, PrintServer',
  biometria: 'leitor biométrico, digital',
  bancos: 'configurações bancárias, boleto, banco, Pix',
  examesGratuitos: 'exames de rotina',
  avaliacao: 'aba avaliação do prontuário',
  aniversario: 'felicitação de aniversário',
  procedimentos: 'procedimentos no prontuário, procedimentos restritos',
  migracoes: 'migrações de banco de dados'
};

/** Telas que este usuário pode abrir (o id da tela é o id da página do menu). */
function telasDoUsuario(usuario) {
  return Object.keys(APELIDOS).filter((id) => podeAcessarPagina(usuario, id));
}

const PACIENTE = { type: 'string', maxLength: 120, description: 'Nome do paciente como foi dito.' };

function objeto(properties, required = []) {
  return { type: 'object', properties, required, additionalProperties: false };
}

module.exports = [
{
  nome: 'abrir_tela',
  tipo: 'navegacao',
  pagina: '*',
  disponivel: (usuario) => telasDoUsuario(usuario).length > 0,
  descricao:
  'Abre uma tela do sistema que o usuário pediu ("abre", "vai para", "mostra a tela de"). Para a agenda com data ou ' +
  'profissional use abrir_agenda; para um paciente, abrir_paciente ou abrir_prontuario. Nas Configurações, use "secao" ' +
  'quando pedirem uma parte (WhatsApp, impressora, banco...). Se a tela pedida não estiver na lista, ela não existe ' +
  'ou o perfil não tem acesso: diga isso.',
  parametros: (usuario) => {
    const telas = telasDoUsuario(usuario);
    return objeto(
      {
        tela: {
          type: 'string',
          enum: telas,
          description: `Tela (id: como chamam): ${telas.map((id) => `${id}: ${APELIDOS[id]}`).join('; ')}.`
        },
        secao: {
          type: 'string',
          enum: Object.keys(SECOES_CONFIGURACOES),
          description: `Só com tela "configuracoes": abre já nesta seção (id: como chamam): ${Object.entries(SECOES_CONFIGURACOES).map(([id, n]) => `${id}: ${n}`).join('; ')}.`
        }
      },
      ['tela']
    );
  },
  executar: (args) => acoes.abrirTela({ ...args, secao: args.tela === 'configuracoes' ? args.secao : undefined })
},
{
  nome: 'abrir_agenda',
  tipo: 'navegacao',
  pagina: 'agenda',
  descricao: 'Abre a agenda num dia e/ou de um profissional.',
  parametros: objeto({
    profissional: { type: 'string', maxLength: 120 },
    data: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'AAAA-MM-DD' }
  }),
  executar: (args, ctx) => acoes.abrirAgenda(args, ctx)
},
{
  nome: 'abrir_paciente',
  tipo: 'navegacao',
  pagina: 'pacientes',
  descricao: 'Abre o cadastro (ficha, dados, telefone, endereço) de um paciente.',
  parametros: objeto({ paciente: PACIENTE }, ['paciente']),
  executar: (args, ctx) => acoes.abrirPaciente(args, ctx, 'cadastro')
},
{
  nome: 'abrir_prontuario',
  tipo: 'navegacao',
  pagina: 'prontuario_atendimento',
  descricao: 'Abre o prontuário (histórico, atendimento) de um paciente. Use também para "atender X".',
  parametros: objeto({ paciente: PACIENTE }, ['paciente']),
  executar: (args, ctx) => acoes.abrirPaciente(args, ctx, 'prontuario')
},
{
  nome: 'novo_paciente',
  tipo: 'navegacao',
  pagina: 'pacientes',
  descricao: 'Abre o formulário de cadastro de paciente novo (já com o nome, se foi dito).',
  parametros: objeto({ paciente: PACIENTE }),
  executar: (args) => acoes.novoPaciente(args)
}];


module.exports.telasDoUsuario = telasDoUsuario;
module.exports.APELIDOS = APELIDOS;
module.exports.SECOES_CONFIGURACOES = SECOES_CONFIGURACOES;
