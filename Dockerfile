# --- Base Build Stage ---
FROM node:22-bookworm-slim AS builder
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

RUN apt-get update && apt-get install -y --no-install-recommends \
  python3 \
  make \
  g++ \
  pkg-config \
  libcairo2-dev \
  libpango1.0-dev \
  libjpeg-dev \
  libgif-dev \
  librsvg2-dev \
  && rm -rf /var/lib/apt/lists/*

COPY . .

RUN npm ci --include=dev

RUN npm install -g @sern/cli
RUN npm run config:build
RUN npm run database:generate
RUN npm run build

# --- API Production Stage ---
FROM node:22-bookworm-slim AS api
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends \
  libcairo2 \
  libpango-1.0-0 \
  libjpeg62-turbo \
  libgif7 \
  librsvg2-2 \
  fontconfig \
  fonts-dejavu-core \
  && rm -rf /var/lib/apt/lists/*
COPY --from=builder /app /app
CMD ["npm", "run", "api:start"]

# --- Bot Production Stage ---
FROM node:22-bookworm-slim AS bot
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends \
  tini \
  libcairo2 \
  libpango-1.0-0 \
  libjpeg62-turbo \
  libgif7 \
  librsvg2-2 \
  fontconfig \
  fonts-dejavu-core \
  ffmpeg \
  libgomp1 \
  && rm -rf /var/lib/apt/lists/*
COPY --from=builder /app /app
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["npm", "run", "bot:start"]

# --- Dashboard Production Stage ---
FROM node:22-bookworm-slim AS dash
WORKDIR /app
COPY --from=builder /app/apps/dash/dist /app/dist
RUN npm install -g serve
CMD ["serve", "-s", "/app/dist", "-l", "9500"]

# --- Kick Production Stage ---
FROM node:22-bookworm-slim AS kick
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends tini \
  && rm -rf /var/lib/apt/lists/*
COPY --from=builder /app /app
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["npm", "run", "start", "-w", "@gatekeeper/kick"]
