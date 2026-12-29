import logging
import os
import sys
from pathlib import Path
from contextlib import asynccontextmanager
from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles


def _load_env_local() -> None:
    env_path = Path(__file__).with_name(".env.local")
    if not env_path.exists():
        return
    for raw in env_path.read_text(encoding="utf-8-sig").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        if not key:
            continue
        os.environ.setdefault(key, value.strip().strip('"').strip("'"))


_load_env_local()

sys.path.insert(0, str(Path(__file__).parent.parent))

from database import init_db
from rate_limit import EXEMPT_PREFIXES, client_key, limiter_from_env
from core.events.bus import get_event_bus
from core.events.handlers import register_default_handlers
from routes import campaigns_router
from character_routes import router as character_router
from ability_routes import router as ability_router
from upload_routes import router as upload_router
from session_routes import router as session_router
from session_log_routes import router as session_log_router
from scene_note_routes import router as scene_note_router
from event_routes import router as event_router
from player_routes import router as player_router
from scene_routes import router as scene_router
from map_marker_routes import router as map_marker_router
from notebook_routes import router as notebook_router
from ai_routes import router as ai_router
from narrative_routes import router as narrative_router
from agent_routes import router as agent_router
from tts_routes import router as tts_router
from world_routes import router as world_router
from memory_routes import router as memory_router
from orchestrator_routes import router as orchestrator_router
from event_bus_routes import router as event_bus_router
from canon_routes import router as canon_router
from auth_routes import router as auth_router
from contact_routes import router as contact_router
from vault_routes import router as vault_router
from dice_routes import dice_router
from combat_routes import router as combat_router
from quest_routes import router as quest_router
from handout_routes import router as handout_router
from calendar_routes import router as calendar_router
from services.assets import ASSETS_DIR, is_private_asset, verify_asset_signature

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
)
logger = logging.getLogger("roleito")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    logger.info("Starting 22W22 API...")
    await init_db()
    register_default_handlers(get_event_bus())
    # La config de IA vieja (provider/remote_base_url/model) se migra a un
    # perfil: lo que el DM ya habia configurado no se pierde.
    try:
        from core.agents.provider import migrate_ai_config

        if migrate_ai_config():
            logger.info("Config de IA migrada a perfiles")
    except Exception as e:  # noqa: BLE001
        logger.warning(f"No se pudo migrar la config de IA: {e}")
    logger.info("Database initialized")
    if os.getenv("ROLEITO_SKIP_RAG_WARMUP") != "1":
        import threading

        def _warm_rag() -> None:
            try:
                from core.agents.retrieval_semantic import warm_models

                warm_models()
                logger.info("Modelos RAG locales listos")
            except Exception as e:  # noqa: BLE001
                logger.warning("Warmup RAG omitido: %s", e)

        threading.Thread(target=_warm_rag, name="rag-warmup", daemon=True).start()
    yield
    logger.info("Shutting down 22W22 API")


app = FastAPI(
    title="22W22 - D&D VTT API",
    description="Persistent AI RPG World Engine — Backend",
    version="0.1.0",
    lifespan=lifespan,
)

CORS_ORIGINS = [
    o.strip()
    for o in os.getenv("CORS_ORIGINS", "http://localhost:5173,http://localhost:5174").split(",")
    if o.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-TTS-Duration-Ms", "X-TTS-Provider"],
)
app.add_middleware(GZipMiddleware, minimum_size=500)


_limiter = limiter_from_env()


@app.middleware("http")
async def rate_limit_public(request: Request, call_next):
    """Frena a los scanners en las rutas publicas (ver `rate_limit.py`).

    Con el playtest remoto el backend queda detras de un tunel: la URL es
    publica. El limite es por IP real y generoso (30 req/s por defecto):
    frena a un scanner sin molestar a la mesa. El DM, que va por loopback,
    nunca se frena.
    """
    path = request.url.path
    if path.startswith("/api/") and not path.startswith(EXEMPT_PREFIXES):
        key, via_proxy = client_key(
            request.headers, request.client.host if request.client else None
        )
        if not _limiter.allow(key, via_proxy=via_proxy):
            return JSONResponse(
                status_code=429,
                content={"detail": "Too many requests"},
                headers={"Retry-After": "1"},
            )
    return await call_next(request)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    """Cabeceras de defensa: evita sniffing de MIME y fuerza HTTPS (HSTS).

    HSTS solo lo honran los navegadores sobre HTTPS (el túnel); en dev sobre
    HTTP el header se ignora, así que es seguro mandarlo siempre.
    """
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault(
        "Strict-Transport-Security", "max-age=31536000; includeSubDomains"
    )
    return response


@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    if isinstance(exc, HTTPException):
        return JSONResponse(
            status_code=exc.status_code,
            content={"detail": exc.detail},
        )
    logger.error(f"Unhandled exception: {exc}", exc_info=True)
    return JSONResponse(
        status_code=500,
        content={"detail": "Internal server error"},
    )


@app.exception_handler(404)
async def not_found_handler(request: Request, exc):
    return JSONResponse(
        status_code=404,
        content={"detail": "Resource not found"},
    )


app.include_router(campaigns_router, prefix="/api")
app.include_router(character_router, prefix="/api")
app.include_router(ability_router, prefix="/api")
app.include_router(upload_router, prefix="/api")
app.include_router(session_router, prefix="/api")
app.include_router(session_log_router, prefix="/api")
app.include_router(scene_note_router, prefix="/api")
app.include_router(event_router, prefix="/api")
app.include_router(player_router, prefix="/api")
app.include_router(scene_router, prefix="/api")
app.include_router(map_marker_router, prefix="/api")
app.include_router(notebook_router, prefix="/api")
app.include_router(ai_router, prefix="/api")
app.include_router(narrative_router, prefix="/api")
app.include_router(agent_router, prefix="/api")
app.include_router(tts_router, prefix="/api")
app.include_router(world_router, prefix="/api")
app.include_router(memory_router, prefix="/api")
app.include_router(orchestrator_router, prefix="/api")
app.include_router(event_bus_router, prefix="/api")
app.include_router(canon_router, prefix="/api")
app.include_router(auth_router, prefix="/api")
app.include_router(contact_router, prefix="/api")
app.include_router(vault_router, prefix="/api")
app.include_router(dice_router, prefix="/api")
app.include_router(combat_router, prefix="/api")
app.include_router(quest_router, prefix="/api")
app.include_router(handout_router, prefix="/api")
app.include_router(calendar_router, prefix="/api")

os.makedirs(ASSETS_DIR, exist_ok=True)
class AssetsStatic(StaticFiles):
    """Assets: revalidar por defecto, cache agresivo para `uploads/<uuid>`.

    `uploads/<uuid>` es inmutable (uuid nuevo por archivo), así que no hay riesgo
    de servir viejo: cache fuerte evita la revalidación (una ida y vuelta por
    asset sobre el túnel). Backgrounds/portraits usan nombre fijo y se
    reemplazan, así que esos revalidan siempre (no-cache + 304).
    """

    def file_response(self, path, *args, **kwargs):
        response = super().file_response(path, *args, **kwargs)
        if f"{os.sep}uploads{os.sep}" in path:
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        else:
            response.headers["Cache-Control"] = "no-cache, must-revalidate"
        response.headers.setdefault("Vary", "Accept-Encoding")
        return response

    async def get_response(self, path: str, scope):
        if is_private_asset(path):
            request = Request(scope)
            if not verify_asset_signature(
                path,
                request.query_params.get("exp"),
                request.query_params.get("sig"),
            ):
                return PlainTextResponse("Invalid asset signature", status_code=403)
        return await super().get_response(path, scope)


app.mount("/api/static", AssetsStatic(directory=ASSETS_DIR), name="static")


@app.get("/health")
async def health():
    return {"status": "ok", "version": "0.1.0"}
