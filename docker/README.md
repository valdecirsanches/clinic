# EasyClin em Docker (produção)

Dois containers:

| Serviço | O que é | Porta no servidor |
|---|---|---|
| `api` | API Node/Express (`src/server`) | 5171 (a mesma do PM2) |
| `web` | Telas (build do Vite) servidas pelo nginx | 5173 (mude com `WEB_PORT`) |

O **MySQL/MariaDB continua fora do Docker**, no próprio servidor. A API usa a rede do
servidor (`network_mode: host`), então `MYSQL_HOST=localhost` continua valendo e o
Cloudflare/proxy não precisa de nenhuma mudança: as portas são as mesmas de hoje.

## Pré-requisitos

- Docker Engine e Docker Compose **2.24 ou mais novo** (`docker compose version`).
- Os mesmos arquivos de configuração de hoje:
  - `src/.env.local`: variáveis `VITE_*` das telas (obrigatório para o build das telas);
  - `src/server/.env.local`: banco, chaves, SMTP etc. da API.

## Trocar o PM2 pelo Docker (uma vez)

Na pasta do projeto no servidor:

```bash
git pull

# 1. Pastas de arquivos enviados: o container roda como o usuário "node" (uid 1000)
mkdir -p src/server/uploads src/server/downloads
sudo chown -R 1000:1000 src/server/uploads src/server/downloads

# 2. Monta as imagens (alguns minutos na primeira vez)
docker compose build

# 3. Para o que roda hoje nas portas 5171 e 5173
pm2 stop all          # ou só os processos do EasyClin: pm2 stop <nome>
pm2 save

# 4. Sobe os containers
docker compose up -d

# 5. Confere
docker compose ps                         # os dois "healthy" depois de ~1 min
curl -s http://localhost:5171/api/health  # {"status":"ok",...}
```

Abra o sistema no navegador e confira o login, a agenda e o WhatsApp.

## Atualizar para uma versão nova

```bash
git pull
docker compose up -d --build
```

A API recebe o aviso de desligamento e termina as chamadas em andamento antes de
reiniciar. Imagens antigas acumulam espaço: `docker image prune -f` de vez em quando.

## Dia a dia

```bash
docker compose logs -f api        # log da API (equivale ao pm2 logs)
docker compose logs -f web        # log do nginx
docker compose restart api        # reinicia só a API (ex.: mudou o .env.local)
docker compose exec api node scripts/testar-email.js voce@exemplo.com.br
```

Mudou `src/server/.env.local`? Basta `docker compose up -d api` (recria com as variáveis
novas). Mudou `src/.env.local` (`VITE_*`)? Precisa refazer as telas:
`docker compose up -d --build web`.

## Voltar para o PM2 (se precisar)

```bash
docker compose down
pm2 start all
```

Nada se perde: o banco e as pastas `uploads`/`downloads` ficam no servidor.

## Observações

- **Backup em pasta do servidor (`BACKUP_DIR`)**: se o `.env.local` aponta o backup para
  uma pasta, monte essa pasta no serviço `api` no `docker-compose.yml` com o mesmo caminho
  dos dois lados, por exemplo `- /mnt/backups:/mnt/backups`.
- **Porta das telas**: para usar outra porta, crie um arquivo `.env` na raiz do projeto
  com `WEB_PORT=8080` (ou exporte a variável antes do `docker compose up`).
- **Um processo da API**: o container roda um processo só, e o Docker o reinicia se cair.
- **Senhas**: os `.env.local` não entram nas imagens. A API os lê ao iniciar o container;
  as telas os usam só durante o build.
