# Telas do EasyClin (React/Vite) servidas pelo nginx.
# Construída a partir da raiz do repositório:  docker compose build web
# As variáveis VITE_* vêm de src/.env.local, passado como "secret" de build
# (não fica gravado em nenhuma camada da imagem).
ARG NODE_IMAGE=node:22-slim
ARG NGINX_IMAGE=nginx:1.27-alpine

FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY src/package.json src/package-lock.json ./
RUN npm ci --legacy-peer-deps --no-audit --no-fund
COPY src/ ./
RUN --mount=type=secret,id=env_front,target=/app/.env.local,required=false \
    npm run build

FROM ${NGINX_IMAGE}
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1/ >/dev/null || exit 1
