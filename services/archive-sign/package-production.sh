#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
dest=$(mktemp -d ../../artifacts/archive-sign/build.XXXXXX)
mkdir -p "$dest/services/archive-sign/"{template,blank} "$dest/firebase/kangsain-functions/functions/src/assets"
cp ../../firebase/kangsain-functions/functions/src/assets/NotoSansKR.ttf "$dest/firebase/kangsain-functions/functions/src/assets/"
cp ../../artifacts/archive-sign/blank/8-{0,1,2}.png "$dest/services/archive-sign/blank/"
mkdir -p "$dest/firebase/kangsain-functions/functions/src/alimtalk"
cp ../../firebase/kangsain-functions/functions/src/alimtalk/instructorSignTerms.json "$dest/firebase/kangsain-functions/functions/src/alimtalk/"
cp ../../artifacts/archive-sign/blank/8-1-31-inline-2.png "$dest/services/archive-sign/blank/"
cp template/{contracts.json,signup-v3.json,banner-v4.png} "$dest/services/archive-sign/template/"
mkdir -p "$dest/scripts/lib"
cp ../../scripts/lib/archive-signup-projection.mjs "$dest/scripts/lib/"
cp {production,practice,firebase,engine,followup,pilot,evidence,instructor-layout,contracts,database,pages}.mjs catalog.json "$dest/services/archive-sign/"
cp package*.json "$dest/"
cat > "$dest/Dockerfile" <<'DOCKER'
FROM node:22-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY --chown=node:node . .
USER node
CMD ["node","services/archive-sign/production.mjs"]
DOCKER
cd "$dest";pwd
