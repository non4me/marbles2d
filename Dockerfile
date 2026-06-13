# marbles2d — single image that serves BOTH the Fastify API and the built admin SPA
# from one origin (ADMIN_DIST). core/verifier export TypeScript source, so the
# backend runs via tsx (transpiles core on the fly) and Vite consumes core's source
# directly — no per-package compile step is needed.
#
# Build context = repo root. .dockerignore keeps node_modules/dist/.git out so the
# install is reproducible from the committed lockfile.
FROM node:22-slim

# pnpm via corepack, pinned to the repo's packageManager version.
RUN corepack enable && corepack prepare pnpm@9.15.4 --activate

WORKDIR /app

# Full monorepo (dockerignore trims the heavy/dirty bits), then a frozen install
# so the image matches pnpm-lock.yaml exactly. devDeps (vite, tsx) are required at
# build (vite) AND runtime (tsx), so we do NOT prune them.
COPY . .
RUN pnpm install --frozen-lockfile

# Build the admin SPA against the SAME origin (empty base → relative fetches).
RUN VITE_API_BASE="" pnpm --filter @marbles-race/admin build
# Build the replay player (served at /play; loads a round bundle from the same origin).
RUN pnpm --filter @marbles-race/player build

ENV NODE_ENV=production
ENV ADMIN_DIST=/app/apps/admin/dist
ENV PLAYER_DIST=/app/apps/player/dist
ENV PORT=4318
EXPOSE 4318

# node 22 has global fetch.
HEALTHCHECK --interval=10s --timeout=4s --start-period=20s --retries=12 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4318)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# = tsx src/main.ts → bootstrapPersistent() (PG/Redis/S3 when DATABASE_URL is set).
CMD ["pnpm", "--filter", "@marbles-race/backend", "start"]
