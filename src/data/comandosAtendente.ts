export interface ComandoAtendente {
  /** O que a recepção fala. */
  frase: string;
  resultado: string;
  /** Sem nomes de exemplo: pode ser enviado direto. Com nomes: vai para a caixa, para trocar. */
  direto?: boolean;
}

export interface GrupoComandos {
  titulo: string;
  comandos: ComandoAtendente[];
}

export const comandosAtendente: GrupoComandos[] = [
{
  titulo: 'Pacientes',
  comandos: [
  { frase: 'Abrir o cadastro da Maria Silva', resultado: 'Abre a ficha do paciente para editar' },
  { frase: 'Qual o telefone do João Pereira?', resultado: 'Mostra telefone, nascimento e próxima consulta' },
  { frase: 'Cadastrar paciente novo', resultado: 'Abre o cadastro em branco', direto: true },
  { frase: 'Abrir o prontuário da Fernanda Lima', resultado: 'Abre o histórico clínico do paciente' }]

},
{
  titulo: 'Marcar, remarcar e cancelar',
  comandos: [
  { frase: 'Marcar Maria Silva com a Dra. Aline quinta às 9', resultado: 'Encontra o horário e pede confirmação' },
  { frase: 'Encaixar o Carlos Souza amanhã de manhã com o Dr. José', resultado: 'Mostra os horários livres da manhã' },
  { frase: 'Remarcar a consulta da Ana Costa para sexta às 14h', resultado: 'Move a consulta e libera o horário antigo' },
  { frase: 'Desmarcar a consulta do Pedro Alves de terça', resultado: 'Cancela com motivo, após confirmação' }]

},
{
  titulo: 'Agenda e horários',
  comandos: [
  { frase: 'Como está o dia hoje?', resultado: 'Total, confirmados e próximo paciente de cada profissional', direto: true },
  { frase: 'Como está a agenda de amanhã?', resultado: 'O mesmo resumo para outro dia', direto: true },
  { frase: 'Quem tem vaga amanhã à tarde?', resultado: 'Horários livres de todos os profissionais', direto: true },
  { frase: 'Abrir a agenda da Dra. Aline na próxima segunda', resultado: 'Vai direto para a data e o profissional' },
  { frase: 'Quando é a próxima consulta da Beatriz Rocha?', resultado: 'Data, horário e profissional' }]

},
{
  titulo: 'Perguntas sobre a clínica',
  comandos: [
  { frase: 'Quanto recebemos este mês?', resultado: 'Recebido, por forma de pagamento, vencido e a receber', direto: true },
  { frase: 'Quem está com boleto atrasado?', resultado: 'Pacientes com parcela vencida, do maior valor ao menor', direto: true },
  { frase: 'Quantas consultas e faltas tivemos no mês passado?', resultado: 'Totais por status, por profissional e por procedimento', direto: true },
  { frase: 'Me fala da paciente Maria Silva', resultado: 'Idade, convênio, últimas e próximas consultas e o que está em aberto' },
  { frase: 'Quais os aniversariantes da semana?', resultado: 'Nome e dia de cada um', direto: true },
  { frase: 'Quanto custa a limpeza?', resultado: 'Valor e duração do procedimento', direto: true },
  { frase: 'Atendemos o convênio Unimed?', resultado: 'Convênios, planos e empresas conveniadas ativos', direto: true },
  { frase: 'Como emito a DMED?', resultado: 'Explica o passo a passo, pelo manual das telas', direto: true }]

},
{
  titulo: 'Ir para uma tela',
  comandos: [
  { frase: 'Abrir a fila de atendimento', resultado: 'Pacientes que chegaram', direto: true },
  { frase: 'Abrir as mensagens do WhatsApp', resultado: 'Conversas com pacientes', direto: true },
  { frase: 'Abrir cobranças', resultado: 'Parcelas e pagamentos', direto: true },
  { frase: 'Abrir as configurações do WhatsApp', resultado: 'Abre Configurações já na parte do WhatsApp', direto: true },
  { frase: 'Pesquisar paciente Maria da Silva', resultado: 'Mostra os pacientes com esse nome, com Cadastro, Marcar e Prontuário', direto: true },
  { frase: 'Abrir a DMED', resultado: 'Declaração da Receita (administradores)', direto: true },
  { frase: 'Abrir convênios', resultado: 'Também: planos de saúde, procedimentos, ponto, backup e qualquer tela do seu menu', direto: true }]

}];