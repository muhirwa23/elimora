# Algojua: one image runs the web app, the background worker and migrations.
FROM node:22-bookworm-slim AS deps
WORKDIR /app
COPY package.json package-lock.json ./
COPY scripts/copy-pdf-worker.cjs ./scripts/
RUN npm ci --legacy-peer-deps --no-audit --no-fund

FROM deps AS build
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npx next build && npm prune --omit=dev --legacy-peer-deps --no-audit --no-fund

FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000
COPY --from=build --chown=node:node /app/package.json /app/package-lock.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/.next ./.next
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/next.config.ts /app/tsconfig.json ./
COPY --from=build --chown=node:node /app/src ./src
COPY --from=build --chown=node:node /app/scripts ./scripts
COPY --from=build --chown=node:node /app/db ./db
# Deterministic SymPy grading engine (python/sympy_engine.py + python/templates.py).
# Install Python 3 and SymPy into a dedicated virtualenv so grading works in production.
COPY --from=build --chown=node:node /app/python ./python
COPY --from=build --chown=node:node /app/requirements.txt ./requirements.txt
USER root
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-venv \
 && rm -rf /var/lib/apt/lists/* \
 && python3 -m venv /opt/sympy \
 && /opt/sympy/bin/pip install --no-cache-dir --disable-pip-version-check -r requirements.txt \
 && /opt/sympy/bin/python -c "import sympy" \
 && chmod -R a+rX /opt/sympy
ENV SYMPY_PYTHON_BIN=/opt/sympy/bin/python
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node_modules/.bin/next", "start", "-p", "3000"]
