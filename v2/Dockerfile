# The built server of v2, with what the operational scripts need: "node scripts/migrate.ts",
# backup.ts, restore.ts, rehearse-migrations.ts, production-roles.ts and people.ts run inside it,
# and so does "node scripts/job.ts COMMAND", which is all of them for a host that runs the image as jobs.
# Builds for linux/arm64 and linux/amd64. Every setting comes from the environment when the
# container starts (docs/production-settings.md); none is in the image.
#
#   docker build --build-arg APP_COMMIT=$(git rev-parse HEAD) -t ekakeibo-v2 v2
#
# Tested by "pnpm test:image" (scripts/test-image.ts).

FROM node:24-bookworm-slim AS base
# Two levels deep: backup.ts refuses to write a dump into the folder above v2, as in the repository.
WORKDIR /srv/ekakeibo/v2
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

FROM base AS build
RUN pnpm install --frozen-lockfile --ignore-scripts
COPY . .
# The commit that /api/health names: scripts/build-server.ts reads APP_COMMIT.
ARG APP_COMMIT=unknown
RUN APP_COMMIT=$APP_COMMIT pnpm build

FROM base AS packages
RUN pnpm install --prod --frozen-lockfile --ignore-scripts

FROM node:24-bookworm-slim
# pg_dump and psql for the backup, restore and rehearsal scripts, from the PostgreSQL project's own
# packages. pg_dump must be at least as new as the server: 18 also dumps a server of 17.
ARG POSTGRES_CLIENT_VERSION=18
# The PostgreSQL server itself, only for "node scripts/job.ts rehearse": it starts one inside the
# container for the length of a rehearsal, so that the copy of the books is never loaded on the
# production host. The version that production runs (docs/postgresql-17.md). No cluster is made
# when the package is installed, and nothing starts it otherwise.
ARG POSTGRES_SERVER_VERSION=17
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl \
  && install -d /usr/share/postgresql-common/pgdg \
  && curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc \
  && echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
  && apt-get update \
  && apt-get install -y --no-install-recommends postgresql-common \
  && sed -ri 's/#(create_main_cluster) .*$/\1 = false/' /etc/postgresql-common/createcluster.conf \
  && apt-get install -y --no-install-recommends postgresql-client-${POSTGRES_CLIENT_VERSION} postgresql-${POSTGRES_SERVER_VERSION} \
  && apt-get purge -y curl \
  && apt-get autoremove -y \
  && rm -rf /var/lib/apt/lists/*
# pg_dump and psql of the client version come first; initdb and pg_ctl are found by this name.
ENV PATH=/usr/lib/postgresql/${POSTGRES_CLIENT_VERSION}/bin:$PATH \
  POSTGRES_SERVER_BIN=/usr/lib/postgresql/${POSTGRES_SERVER_VERSION}/bin

WORKDIR /srv/ekakeibo/v2
COPY --from=packages /srv/ekakeibo/v2/node_modules ./node_modules
COPY --from=build /srv/ekakeibo/v2/build ./build
# The scripts run as TypeScript, and import from server/, which imports from app/data/.
COPY package.json ./
COPY scripts ./scripts
COPY server ./server
COPY app/data ./app/data
COPY migrations ./migrations

ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000
EXPOSE 3000
USER node
CMD ["node", "build/server/main.js"]
