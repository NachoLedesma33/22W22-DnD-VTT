"""Optional neural RAG layer: FastEmbed (ONNX) + sqlite-vec + FlashRank + RRF.

All dependencies here are OPTIONAL (`backend/requirements-rag.txt`) and loaded
lazily with graceful fallback:
- If a package is missing or a model cannot be loaded (e.g. offline first run),
  calls return empty results and the core FTS5 + Fuzzy + Graph engine keeps working.
- Embeddings are persisted in a dedicated sidecar SQLite file (`data/rag_vectors.db`)
  keyed by `(campaign_id, content_hash)` so:
  1. It NEVER contends with live VTT writes in `data/roleito.db`.
  2. Unchanged chunks are embedded once and queried in milliseconds.
"""

from __future__ import annotations

import hashlib
import logging
import os
import sqlite3
import struct
import threading
from pathlib import Path
from typing import Any

logger = logging.getLogger("roleito.rag")

EMBEDDING_MODEL = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
EMBEDDING_DIM = 384
RERANK_MODEL = "ms-marco-MultiBERT-L-12"

_INIT_LOCK = threading.Lock()
_EMBED_LOCK = threading.Lock()
_RERANK_LOCK = threading.Lock()
_EMBEDDER: Any = None
_EMBEDDER_FAILED = False
_RERANKER: Any = None
_RERANKER_FAILED = False


def _vector_db_path() -> Path:
    env = os.environ.get("ROLEITO_RAG_DB_PATH")
    if env:
        return Path(env)
    return Path(__file__).resolve().parents[2] / "data" / "rag_vectors.db"


def _has_module(name: str) -> bool:
    try:
        __import__(name)
        return True
    except Exception:  # noqa: BLE001
        return False


def rag_capabilities() -> dict[str, bool]:
    """Report which optional RAG accelerators are installed in this Python env."""
    return {
        "fts5": True,
        "rapidfuzz": _has_module("rapidfuzz"),
        "sqlite_vec": _has_module("sqlite_vec"),
        "fastembed": _has_module("fastembed"),
        "flashrank": _has_module("flashrank"),
        "networkx": _has_module("networkx"),
        "markitdown": _has_module("markitdown"),
    }


def _get_embedder() -> Any | None:
    global _EMBEDDER, _EMBEDDER_FAILED
    if _EMBEDDER is not None:
        return _EMBEDDER
    if _EMBEDDER_FAILED or os.environ.get("ROLEITO_DISABLE_NEURAL_RAG") == "1":
        return None
    with _INIT_LOCK:
        if _EMBEDDER is not None:
            return _EMBEDDER
        if _EMBEDDER_FAILED:
            return None
        try:
            from fastembed import TextEmbedding

            _EMBEDDER = TextEmbedding(model_name=EMBEDDING_MODEL)
            logger.info("Loaded FastEmbed model: %s", EMBEDDING_MODEL)
        except Exception as e:  # noqa: BLE001
            _EMBEDDER_FAILED = True
            logger.warning("FastEmbed unavailable (falling back to lexical/fuzzy): %s", e)
            return None
    return _EMBEDDER


def _get_reranker() -> Any | None:
    global _RERANKER, _RERANKER_FAILED
    if _RERANKER is not None:
        return _RERANKER
    if _RERANKER_FAILED or os.environ.get("ROLEITO_DISABLE_NEURAL_RAG") == "1":
        return None
    with _INIT_LOCK:
        if _RERANKER is not None:
            return _RERANKER
        if _RERANKER_FAILED:
            return None
        try:
            from flashrank import Ranker

            _RERANKER = Ranker(model_name=RERANK_MODEL)
            logger.info("Loaded FlashRank reranker: %s", RERANK_MODEL)
        except Exception as e:  # noqa: BLE001
            _RERANKER_FAILED = True
            logger.warning("FlashRank unavailable (skipping reranking): %s", e)
            return None
    return _RERANKER


def warm_models() -> None:
    """Load ONNX weights and run one tiny inference off the request path.

    The first FastEmbed / FlashRank call otherwise spends many seconds inside
    the DM's query (session init + a dummy forward). A background warmup at
    process start moves that cost to boot.
    """
    embedder = _get_embedder()
    if embedder is not None:
        try:
            with _EMBED_LOCK:
                list(embedder.embed(["warmup"]))
        except Exception as e:  # noqa: BLE001
            logger.warning("FastEmbed warmup failed: %s", e)
    reranker = _get_reranker()
    if reranker is None:
        return
    try:
        from flashrank import RerankRequest

        with _RERANK_LOCK:
            reranker.rerank(RerankRequest(query="warmup", passages=[
                {"id": 0, "text": "a"},
                {"id": 1, "text": "b"},
            ]))
    except Exception as e:  # noqa: BLE001
        logger.warning("FlashRank warmup failed: %s", e)


def _serialize_f32(vec: Any) -> bytes:
    floats = [float(x) for x in vec]
    return struct.pack(f"{len(floats)}f", *floats)


def _content_hash(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8", errors="ignore")).hexdigest()


def _open_vec_db() -> sqlite3.Connection | None:
    try:
        import sqlite_vec
    except Exception:  # noqa: BLE001
        return None
    path = _vector_db_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), timeout=10.0)
    try:
        conn.enable_load_extension(True)
        sqlite_vec.load(conn)
        conn.enable_load_extension(False)
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS rag_chunks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                campaign_id TEXT NOT NULL,
                content_hash TEXT NOT NULL,
                model TEXT NOT NULL,
                UNIQUE(campaign_id, content_hash, model)
            )
            """
        )
        conn.execute(
            f"""
            CREATE VIRTUAL TABLE IF NOT EXISTS rag_vec USING vec0(
                chunk_id INTEGER PRIMARY KEY,
                embedding float[{EMBEDDING_DIM}] distance_metric=cosine
            )
            """
        )
        return conn
    except Exception as e:  # noqa: BLE001
        logger.warning("sqlite-vec init failed (falling back): %s", e)
        conn.close()
        return None


def vector_search_chunks(
    campaign_id: str,
    query: str,
    chunk_texts: list[str],
    *,
    limit: int = 20,
) -> list[tuple[int, float]]:
    """Embed missing chunks into sidecar `sqlite-vec` DB and return `(chunk_idx, similarity)`."""
    if not campaign_id or not query.strip() or not chunk_texts:
        return []
    embedder = _get_embedder()
    if embedder is None:
        return []
    conn = _open_vec_db()
    if conn is None:
        return []

    try:
        hashes = [_content_hash(t) for t in chunk_texts]
        unique_hashes = list(dict.fromkeys(hashes))

        # Look up already cached embeddings for this campaign & model.
        placeholders = ",".join("?" for _ in unique_hashes)
        rows = conn.execute(
            f"""
            SELECT id, content_hash
            FROM rag_chunks
            WHERE campaign_id = ? AND model = ? AND content_hash IN ({placeholders})
            """,
            [campaign_id, EMBEDDING_MODEL, *unique_hashes],
        ).fetchall()
        hash_to_id = {ch: int(rid) for rid, ch in rows}

        # Embed only new/changed chunks.
        missing_hashes = [h for h in unique_hashes if h not in hash_to_id]
        if missing_hashes:
            hash_to_text: dict[str, str] = {}
            for t, h in zip(chunk_texts, hashes):
                hash_to_text.setdefault(h, t)
            missing_texts = [hash_to_text[h] for h in missing_hashes]
            with _EMBED_LOCK:
                vectors = list(embedder.embed(missing_texts))
            for h, vec in zip(missing_hashes, vectors):
                cur = conn.execute(
                    "INSERT OR IGNORE INTO rag_chunks (campaign_id, content_hash, model) VALUES (?, ?, ?)",
                    (campaign_id, h, EMBEDDING_MODEL),
                )
                row_id = cur.lastrowid
                if not row_id:
                    fetched = conn.execute(
                        "SELECT id FROM rag_chunks WHERE campaign_id = ? AND content_hash = ? AND model = ?",
                        (campaign_id, h, EMBEDDING_MODEL),
                    ).fetchone()
                    row_id = int(fetched[0]) if fetched else 0
                if row_id:
                    conn.execute(
                        "INSERT OR REPLACE INTO rag_vec (chunk_id, embedding) VALUES (?, ?)",
                        (row_id, _serialize_f32(vec)),
                    )
                    hash_to_id[h] = int(row_id)
            conn.commit()

        # Map cached chunk_id -> current chunk indices (handles duplicate text).
        id_to_indices: dict[int, list[int]] = {}
        for idx, h in enumerate(hashes):
            rid = hash_to_id.get(h)
            if rid is not None:
                id_to_indices.setdefault(rid, []).append(idx)

        if not id_to_indices:
            return []

        with _EMBED_LOCK:
            query_vec = next(iter(embedder.embed([query])))
        vec_rows = conn.execute(
            """
            SELECT chunk_id, distance
            FROM rag_vec
            WHERE embedding MATCH ?
            ORDER BY distance ASC
            LIMIT ?
            """,
            (_serialize_f32(query_vec), max(limit * 3, 40)),
        ).fetchall()

        results: list[tuple[int, float]] = []
        seen_idx: set[int] = set()
        for chunk_id, distance in vec_rows:
            indices = id_to_indices.get(int(chunk_id))
            if not indices:
                continue
            # sqlite-vec cosine distance is in [0, 2]; convert to similarity in [0, 1].
            sim = round(max(0.0, min(1.0, 1.0 - float(distance))), 4)
            for idx in indices:
                if idx not in seen_idx:
                    seen_idx.add(idx)
                    results.append((idx, sim))
                    if len(results) >= limit:
                        return results
        return results
    except Exception as e:  # noqa: BLE001
        logger.warning("Vector search failed (falling back): %s", e)
        return []
    finally:
        conn.close()


def rerank_passages(
    query: str,
    passages: list[tuple[int, str]],
) -> dict[int, float]:
    """Rerank `(item_id, text)` candidates with FlashRank cross-encoder.

    Returns `{item_id: score}` in [0, 1], or empty dict if unavailable.
    """
    if not query.strip() or len(passages) < 2:
        return {}
    reranker = _get_reranker()
    if reranker is None:
        return {}
    try:
        from flashrank import RerankRequest

        payload = [{"id": idx, "text": text[:1000]} for idx, text in passages]
        with _RERANK_LOCK:
            ranked = reranker.rerank(RerankRequest(query=query, passages=payload))
        return {int(r["id"]): float(r["score"]) for r in ranked}
    except Exception as e:  # noqa: BLE001
        logger.warning("FlashRank rerank failed (falling back): %s", e)
        return {}


def reciprocal_rank_fusion(
    *rankings: tuple[list[int], float],
    k: int = 60,
) -> dict[int, float]:
    """Fuse multiple ordered ID lists with weights using RRF."""
    scores: dict[int, float] = {}
    for id_list, weight in rankings:
        if weight <= 0.0:
            continue
        for rank, item_id in enumerate(id_list):
            scores[item_id] = scores.get(item_id, 0.0) + weight / (k + rank + 1)
    return scores
