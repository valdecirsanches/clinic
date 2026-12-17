# API do EasyClin (Node/Express, porta 5171).
# Construída a partir da raiz do repositório:  docker compose build api
ARG NODE_IMAGE=node:22-slim
FROM ${NODE_IMAGE}

ENV NODE_ENV=production \
    TZ=America/Sao_Paulo \
    PORT=5171

WORKDIR /app/server

# Dependências primeiro: só reinstalam quando o package-lock muda
COPY src/server/package.json src/server/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

COPY src/server/ ./
# O servidor lê o histórico de versões (versão em uso, aviso de versão nova)
COPY src/config/historicoVersoes.json /app/config/historicoVersoes.json

# Pastas gravadas pelo app (montadas como volume no docker-compose)
RUN (id node >/dev/null 2>&1 || useradd -m node) \
 && mkdir -p uploads downloads \
 && chown -R node:node /app
USER node

EXPOSE 5171
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||5171)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Um processo por container; o Docker reinicia se cair (restart: unless-stopped).
CMD ["node", "start-server.js"]
