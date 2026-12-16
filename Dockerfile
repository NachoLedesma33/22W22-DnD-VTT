# syntax=docker/dockerfile:1
#
# 22W22 (Roleito) — imagen base para hostear TODO con docker compose.
#
# Dos targets desde el mismo Dockerfile:
#   - api : FastAPI + uvicorn (backend/), con core/ al lado para `sys.path`.
#   - web : nginx sirviendo el build de apps/dm y proxeando /api (incluye WS).
#
# Por qué no un serverless: el juego necesita proceso largo (WebSocket con
# heartbeat), SQLite y `data/assets` escribibles. Ver
# docs/engineering/PLAN-PLAYTEST-REMOTO.md y memory.md (2026-12-11).
#
# Volumen persistente = /app/data (roleito.db + assets + asset_signing.key).
# Ese es el ÚNICO estado que hay que conservar entre deploys.

# ─────────────────────────── backend ───────────────────────────
FROM python:3.12-slim AS api

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PIP_NO_CACHE_DIR=1

# libglib2.0-0 / libgomp1: que opencv-python-headless, scipy y scikit-image
# importen sin explotar en slim (no traen libGL porque es headless).
RUN apt-get update \
    && apt-get install -y --no-install-recommends libglib2.0-0 libgomp1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Deps primero (cache de capas).
COPY backend/requirements.txt /app/backend/requirements.txt
RUN pip install --no-cache-dir -r /app/backend/requirements.txt

# Code: backend/ corre desde /app/backend; core/ queda en /app para que
# `sys.path.insert(0, repo_root)` de main.py lo importe.
COPY backend /app/backend
COPY core /app/core
COPY infrastructure /app/infrastructure

WORKDIR /app/backend
EXPOSE 8000

# --proxy-headers: detrás de nginx hay que leer X-Forwarded-For (rate limit
# por IP real, ver rate_limit.py). --ws websockets: uvicorn[standard] ya lo trae.
CMD ["uvicorn", "main:app", \
     "--host", "0.0.0.0", "--port", "8000", \
     "--proxy-headers", "--forwarded-allow-ips=*", "--ws", "websockets"]

# ─────────────────────────── frontend (build) ───────────────────────────
FROM node:22-bookworm-slim AS web-build

WORKDIR /app

# .dockerignore excluye node_modules/dist, así que esto es liviano.
COPY . .
# workspace apps/dm; tsc + vite build → /app/apps/dm/dist
RUN npm ci && npm run build:prod

# ─────────────────────────── frontend (serve) ───────────────────────────
FROM nginx:1.27-alpine AS web

# El build de vite ya trae .gz/.br por archivo (vite-plugin-compression2);
# `gzip_static on` los reusa sin recomprimir.
COPY --from=web-build /app/apps/dm/dist /usr/share/nginx/html

# Reemplaza el server default (puerto 80) por: SPA + proxy /api con upgrade WS.
RUN cat > /etc/nginx/conf.d/default.conf <<'EOF'
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

server {
    listen 80;
    server_name _;
    root /usr/share/nginx/html;
    index index.html;

    # Subidas (mapas/GLB/audio) pasan por /api; igual que el limite app-side.
    client_max_body_size 100m;

    gzip on;
    gzip_static on;
    gzip_min_length 1024;
    gzip_types text/css application/javascript application/json image/svg+xml application/wasm;

    # API + WebSocket (POV /api/ws/invite/*, DM /api/ws/campaigns/*).
    location /api/ {
        proxy_pass http://backend:8000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 3600s;
        proxy_send_timeout 3600s;
        proxy_buffering off;
    }

    location = /health {
        proxy_pass http://backend:8000/health;
    }

    # SPA (react-router): cualquier ruta cae a index.html.
    location / {
        try_files $uri $uri/ /index.html;
    }
}
EOF

EXPOSE 80
