# --- Base Build Stage ---
FROM node:22-alpine AS builder
ARG NODE_ENV=production
ARG BASE_URL
ARG API_BASE_URL
ARG DISCORD_REDIRECT_URI
WORKDIR /app
ENV NODE_ENV=${NODE_ENV}
ENV BASE_URL=${BASE_URL}
ENV API_BASE_URL=${API_BASE_URL}
ENV DISCORD_REDIRECT_URI=${DISCORD_REDIRECT_URI}
ENV VITE_API_BASE_URL=${API_BASE_URL}

RUN apk add --no-cache \
  python3 \
  make \
  g++ \
  pkgconfig \
  cairo-dev \
  pango-dev \
  jpeg-dev \
  giflib-dev \
  librsvg-dev

COPY . .

ENV npm_config_build_from_source=true
RUN npm ci --include=dev

RUN npm install -g @sern/cli
RUN npm run config:build
RUN npm run database:generate
RUN npm run build

# --- API Production Stage ---
FROM node:22-alpine AS api
WORKDIR /app
RUN apk add --no-cache cairo pango jpeg giflib librsvg fontconfig ttf-dejavu
COPY --from=builder /app /app
CMD ["npm", "run", "api:start"]

# --- Bot Production Stage ---
FROM node:22-alpine AS bot
WORKDIR /app
RUN apk add --no-cache tini cairo pango jpeg giflib librsvg fontconfig ttf-dejavu ffmpeg espeak-ng
COPY --from=builder /app /app
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["npm", "run", "bot:start"]

# --- Dashboard Production Stage ---
FROM node:22-alpine AS dash
WORKDIR /app
COPY --from=builder /app/apps/dash/dist /app/dist
RUN npm install -g serve
CMD ["serve", "-s", "/app/dist", "-l", "9500"]

# --- Kick Production Stage ---
FROM node:22-alpine AS kick
WORKDIR /app
RUN apk add --no-cache tini
COPY --from=builder /app /app
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["npm", "run", "start", "-w", "@gatekeeper/kick"]
