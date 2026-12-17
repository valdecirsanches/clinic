# EasyClin

Sistema de gestão para clínicas médicas e odontológicas (agenda, prontuário, Memed,
financeiro, WhatsApp, teleconsulta).

- **Front-end:** React + Vite em `src/` (porta 5173 em desenvolvimento).
- **API:** Node/Express em `src/server/` (porta 5171) com MySQL/MariaDB.

## Rodar em desenvolvimento

Pré-requisitos: Node 22 e um MySQL/MariaDB com um usuário que possa criar bancos.

```bash
npm run instalar          # instala front e API
# crie src/server/.env.local (veja src/.env.example): MYSQL_*, ADMIN_EMAIL, ADMIN_SENHA
npm run server            # API em http://localhost:5171
npm run dev               # em outro terminal: app em http://localhost:5173
```

No primeiro início com banco vazio, o servidor cria só o super administrador
(`ADMIN_EMAIL` / `ADMIN_SENHA`; sem senha definida, gera uma e mostra no log).

## Produção

- Front: `npm run build` e servir `src/dist` (devolvendo `index.html` em qualquer rota).
- API: `node src/server/start-server.js` com PM2/systemd, atrás de HTTPS.
- Variáveis em `src/.env.example` (banco, autenticação, links assinados de arquivos).
- **Docker** (alternativa ao PM2): `docker compose up -d --build` sobe a API (porta 5171) e as
  telas com nginx (porta 5173); o MySQL continua no servidor. Passo a passo em `docker/README.md`.

## DMED (Receita Federal)

Administração › Financeiro › DMED (admin e super admin). `server/services/dmed.js` monta a
declaração (leiaute do PGD Dmed: ADE Cofis 34/2024, mantido pelo ADE Cofis 27/2025) a partir
dos recibos (`financeiro`, tipo `recibo`, status `pago`) e das parcelas pagas (`parcelas`) do
ano, pela data de pagamento. Quem pagou: o titular (dependente com `titularId`), o responsável
(`cpfResponsavel`) ou o próprio paciente. Beneficiário sem CPF vai com a data de nascimento.
Recebimento sem CPF válido de quem pagou fica de fora e aparece como pendência. Entram todas
as clínicas da operadora com a mesma raiz de CNPJ (a matriz declara por todas). Rotas:
`GET /api/dmed/previa`, `POST /api/dmed/arquivo` (TXT ISO-8859-1, CRLF) e
`POST /api/dmed/conferencia` (CSV). Testes: `src/tests/services/dmed.test.ts`.

## WhatsApp: WAHA (WEBJS ou GOWS) ou Evolution API

Três opções por clínica (`whatsapp_config.servidorWhatsapp`):
- `waha` — **WAHA WEBJS** (padrão): `WAHA_URL` ou `WAHA_WEBJS_URL`. O WhatsApp Web num navegador
  dentro do servidor; o mais testado e compatível.
- `waha_gows` — **WAHA GOWS**: `WAHA_GOWS_URL` (chave `WAHA_GOWS_API_KEY` ou `WAHA_API_KEY`).
  Conecta direto, sem navegador: mais leve e rápido.
- `evolution` — **Evolution API**: reserva quando o WAHA estiver com problemas.

Ao trocar, a sessão é preparada no servidor novo (criada se não existir, com o mesmo nome);
no GOWS e na Evolution, a tela também cria sozinha uma sessão que não existe. No WEBJS vale a
regra de antes (não cria automaticamente pela verificação de status).


Cada clínica usa o WAHA (padrão) ou a Evolution API. Quem escolhe é o administrador da
clínica ou o super administrador, em Configurações › Conexão WhatsApp › "Servidor do
WhatsApp" (`GET/POST /api/whatsapp/servidor`). A escolha fica em
`whatsapp_config.servidorWhatsapp` e o endereço do WAHA da clínica continua guardado para
voltar a ele. O servidor da Evolution vem do `.env.local` (`EVOLUTION_URL`,
`EVOLUTION_API_KEY` e, opcional, `EVOLUTION_WEBHOOK_URL`) e a instância tem o nome da sessão
da clínica.

O sistema continua "falando WAHA": o fetch do WhatsApp (`whatsapp-shared.js`) passa por
`server/services/evolution.js`, que manda para a Evolution só os pedidos de sessões de
clínicas que a escolheram e devolve as respostas no formato do WAHA (sessão, QR Code,
envios, número com WhatsApp, foto, LID e mídia). Clínicas no WAHA não mudam nada.

Endereços no `.env.local`, fora da tela: `WAHA_URL` (o endereço do WAHA para todas as
clínicas; o gravado na clínica só vale sem ele) e as URLs do webhook `WAHA_WEBHOOK_URL` /
`EVOLUTION_WEBHOOK_URL` (sem elas: a gravada na clínica ou `https://<esta API>/api/webhook/whatsapp`).
Os servidores próprios do código de acesso (`WAHA_2FA_SERVER_URL`, `CADASTRO_WAHA_SERVER_URL`)
continuam como estão.

Webhook automático: a tela não tem mais o bloco do webhook. Sempre que a sessão é conferida
(`/api/whatsapp/status`) e ao conectar a clínica, o servidor grava no WAHA/Evolution a URL do
`.env.local` se a dele estiver diferente (no máximo uma tentativa a cada 10 minutos por sessão).
Sem `WAHA_WEBHOOK_URL` / `EVOLUTION_WEBHOOK_URL`, nada é alterado e o bloco "Servidor do
WhatsApp" avisa o super administrador e o administrador.

Webhook na Evolution (mesmo critério do Inno): o webhook é
gravado na Evolution com `MESSAGES_UPSERT` e `CONNECTION_UPDATE`, mídia em base64 e
"Webhook by Events" desligado. O evento da Evolution vira o evento `message` do WAHA logo
na entrada de `/api/webhook/whatsapp`; com "Webhook by Events" ligado, o endereço
`/api/webhook/whatsapp/<evento>` (inclusive com barra dupla) também é aceito. Contato
`@lid`: o telefone é procurado nas chaves do evento (remoteJidAlt, senderPn,
participantPn...) e, se não vier, nos contatos da instância.

Códigos da plataforma (login em duas etapas e cadastro): saem pelo WAHA
(`WAHA_2FA_SERVER_URL`, `WAHA_2FA_SESSION`) ou, com `WHATSAPP_2FA_SERVIDOR=evolution`, pela
Evolution (`EVOLUTION_URL` / `EVOLUTION_API_KEY`) na instância `EVOLUTION_2FA_INSTANCIA`
(padrão: `WAHA_2FA_SESSION`). O cadastro segue a mesma escolha ou a sua
(`CADASTRO_WHATSAPP_SERVIDOR`, `CADASTRO_EVOLUTION_INSTANCIA`). Na Evolution o envio vai direto
para a instância, sem depender da sessão de alguma clínica.

Teste: `src/tests/services/evolution.test.ts` (Evolution falsa).

## Testes

`npm test` (vitest, em `src/tests`).
