# Etapa 1: compilar el frontend
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# Mismo origen: el frontend llama a /api/v1 y Caddy lo reenvía al backend.
RUN npm run build

# Etapa 2: Caddy sirve los archivos y hace de proxy
FROM caddy:2-alpine
COPY --from=build /app/dist /srv
COPY Caddyfile /etc/caddy/Caddyfile
