"""Local hybrid RAG retrieval engine:
SQLite FTS5 (BM25) + RapidFuzz + RPG Concepts + Char N-gram TF-IDF
+ optional FastEmbed (ONNX) + sqlite-vec + RRF + FlashRank Reranker
+ NetworkX multi-hop knowledge graph & shortest-path reasoning.

100% local, zero external API keys, and graceful degradation when optional
packages from `backend/requirements-rag.txt` are absent.

Architecture invariants preserved from `AGENTS.md` / `PLAN-AGENT-CONTEXT.md`:
- `player_notes` and `Player.notes` are NEVER indexed.
- Only `CANON` / `APPROVED` events are indexed by default (`include_non_canon=False`).
- External/imported `WikiPage` entries stay `REFERENCE` (`canon=False`) — never
  confused with campaign canon (`docs/SETTING-INGESTION.md`).
- Every query is scoped to a single `campaign_id`.
- Output is purely deterministic (no hallucinated lore; every hit cites its source
  and explains why it matched via `match_reasons`).
"""

from __future__ import annotations

import re
import sqlite3
import time
from dataclasses import dataclass, field
from typing import Any

from core.agents.retrieval_fuzzy import (
    build_vocabulary,
    expand_concepts,
    find_typo_correction,
    fold_text,
    ngram_tfidf_similarities,
    stem_token,
)
from core.agents.retrieval_graph import CampaignKnowledgeGraph, GraphPath
from core.agents.retrieval_semantic import (
    rag_capabilities,
    reciprocal_rank_fusion,
    rerank_passages,
    vector_search_chunks,
)

CHUNK_SIZE = 700
CHUNK_OVERLAP = 120
DEFAULT_LIMIT = 8
MAX_LIMIT = 20
MAX_GRAPH_HOPS = 3
MIN_NGRAM_SIM = 0.18
MIN_VEC_SIM = 0.28
# Un match SOLO vectorial (cero evidencia léxica) exige más: los embeddings
# densos dan ~0.3-0.5 incluso entre textos sin relación.
MIN_VEC_ONLY_SIM = 0.55
RERANK_POOL = 6
# Margen para no pagar embedding + cross-encoder cuando el texto ya gana solo.
LEXICAL_MARGIN = 1.45

HL_OPEN = "[[hl]]"
HL_CLOSE = "[[/hl]]"

CANON_STATUSES = ("CANON", "APPROVED")

_STOPWORDS = frozenset({
    # Spanish
    "a", "al", "algo", "algun", "alguna", "algunos", "ante", "aqui", "como",
    "con", "cual", "cuales", "cuando", "de", "del", "donde", "e", "el", "ella",
    "ellas", "ellos", "en", "entre", "era", "es", "esa", "ese", "eso", "esta",
    "estan", "este", "esto", "fue", "ha", "habia", "han", "hasta", "hay",
    "la", "las", "le", "les", "lo", "los", "mas", "me", "mi", "mis", "mu",
    "muy", "no", "nos", "o", "para", "pero", "por", "porque", "que", "quien",
    "quienes", "se", "si", "sin", "sobre", "son", "su", "sus", "tambien",
    "te", "ti", "tipo", "todo", "todos", "tu", "un", "una", "unas", "uno",
    "unos", "y", "ya", "hacia", "desde", "eran", "conecta", "une", "relacion",
    # English
    "a", "an", "and", "are", "as", "at", "be", "by", "did", "do", "does",
    "for", "from", "has", "have", "in", "is", "it", "of", "on", "or", "the",
    "to", "was", "were", "what", "when", "where", "which", "who", "why", "with",
})

_TOKEN_RE = re.compile(r"[^\W_]+", re.UNICODE)
_WIKILINK_RE = re.compile(r"\[\[([^\[\]|]+)(?:\|[^\[\]]+)?\]\]")
_HEADING_SPLIT_RE = re.compile(r"(?m)^(?=#{1,6}\s+)")

SETTING_PRESETS: dict[str, dict[str, Any]] = {
    "generic": {
        "label": "Genérico",
        "found_header": "Encontré {n} fuente(s) relevante(s) en la campaña:",
        "empty": "No encontré coincidencias en los registros indexados de la campaña.",
        "source_labels": {
            "campaign": "Campaña",
            "character": "Personaje",
            "npc": "NPC",
            "location": "Lugar",
            "quest": "Misión",
            "event": "Evento",
            "session": "Sesión",
            "session_log": "Bitácora",
            "notebook": "Cuaderno DM",
            "handout": "Documento",
            "scene": "Escena",
            "scene_note": "Nota de escena",
            "wiki": "Wiki",
        },
    },
    "fantasy": {
        "label": "Fantasía",
        "found_header": "En los anales de la campaña hallé {n} crónica(s) relevante(s):",
        "empty": "Los archivos no guardan registro sobre esa consulta todavía.",
        "source_labels": {
            "campaign": "Crónica",
            "character": "Héroe",
            "npc": "PNJ",
            "location": "Comarca / Lugar",
            "quest": "Gesta / Misión",
            "event": "Suceso",
            "session": "Sesión",
            "session_log": "Bitácora",
            "notebook": "Grimorio del DM",
            "handout": "Pergamino",
            "scene": "Escena",
            "scene_note": "Nota de escena",
            "wiki": "Códice / Wiki",
        },
    },
    "dark_fantasy": {
        "label": "Fantasía oscura",
        "found_header": "Entre las cenizas y registros hallé {n} rastro(s):",
        "empty": "Ningún vestigio en las crónicas menciona eso… por ahora.",
        "source_labels": {
            "campaign": "Crónica",
            "character": "Superviviente",
            "npc": "Figura",
            "location": "Dominio / Lugar",
            "quest": "Juramento / Misión",
            "event": "Presagio / Evento",
            "session": "Sesión",
            "session_log": "Bitácora",
            "notebook": "Apuntes oscuros",
            "handout": "Reliquia escrita",
            "scene": "Escena",
            "scene_note": "Nota de escena",
            "wiki": "Tomo / Wiki",
        },
    },
    "cyberpunk": {
        "label": "Cyberpunk",
        "found_header": "Escaneo local completado — {n} registro(s) encontrado(s):",
        "empty": "Sin coincidencias en la red local de la campaña.",
        "source_labels": {
            "campaign": "Archivo central",
            "character": "Runner / PJ",
            "npc": "Contacto / NPC",
            "location": "Sector / Locación",
            "quest": "Contrato / Misión",
            "event": "Incidente",
            "session": "Bitácora",
            "session_log": "Entrada de bitácora",
            "notebook": "Nota encriptada DM",
            "handout": "Datapad / Handout",
            "scene": "Escena",
            "scene_note": "Nota de escena",
            "wiki": "NetWiki",
        },
    },
}


def resolve_setting_preset(name: str | None) -> str:
    if name and name in SETTING_PRESETS:
        return name
    return "generic"


@dataclass
class SearchDoc:
    """One logical campaign source before chunking."""

    doc_id: str
    source_type: str
    title: str
    text: str
    status: str = "CANON"
    canon: bool = True
    entity_id: str = ""
    metadata: dict[str, str] = field(default_factory=dict)


@dataclass
class RelatedEntity:
    """A campaign entity linked by FK, text mention, or [[wikilink]]."""

    id: str
    name: str
    type: str
    relation: str


@dataclass
class SearchHit:
    doc_id: str
    source_type: str
    title: str
    snippet: str
    score: float
    status: str
    canon: bool
    entity_id: str
    chunk_index: int
    metadata: dict[str, str] = field(default_factory=dict)
    related_entities: list[RelatedEntity] = field(default_factory=list)
    match_reasons: list[str] = field(default_factory=list)


@dataclass
class RetrievalResult:
    query: str
    tokens: list[str]
    hits: list[SearchHit]
    related_entities: list[RelatedEntity]
    answer: str
    total_docs: int
    total_chunks: int
    elapsed_ms: int
    setting_preset: str
    timings: dict[str, Any] = field(default_factory=dict)
    corrections: list[dict[str, str]] = field(default_factory=list)
    expanded_concepts: list[str] = field(default_factory=list)
    graph_path: dict[str, Any] | None = None
    graph_stats: dict[str, int] = field(default_factory=dict)
    capabilities: dict[str, bool] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "query": self.query,
            "tokens": self.tokens,
            "corrections": self.corrections,
            "expanded_concepts": self.expanded_concepts,
            "graph_path": self.graph_path,
            "graph_stats": self.graph_stats,
            "capabilities": self.capabilities,
            "hits": [
                {
                    "doc_id": h.doc_id,
                    "source_type": h.source_type,
                    "title": h.title,
                    "snippet": h.snippet,
                    "score": h.score,
                    "status": h.status,
                    "canon": h.canon,
                    "entity_id": h.entity_id,
                    "chunk_index": h.chunk_index,
                    "metadata": h.metadata,
                    "match_reasons": h.match_reasons,
                    "related_entities": [
                        {
                            "id": r.id,
                            "name": r.name,
                            "type": r.type,
                            "relation": r.relation,
                        }
                        for r in h.related_entities
                    ],
                }
                for h in self.hits
            ],
            "related_entities": [
                {
                    "id": r.id,
                    "name": r.name,
                    "type": r.type,
                    "relation": r.relation,
                }
                for r in self.related_entities
            ],
            "answer": self.answer,
            "total_docs": self.total_docs,
            "total_chunks": self.total_chunks,
            "elapsed_ms": self.elapsed_ms,
            "setting_preset": self.setting_preset,
            "timings": self.timings,
        }


def tokenize_query(raw_query: str) -> list[str]:
    """Extract normalized alphanumeric tokens, dropping stopwords when others exist."""
    all_tokens = [fold_text(t) for t in _TOKEN_RE.findall(raw_query or "")]
    all_tokens = [t for t in all_tokens if len(t) >= 2]
    if not all_tokens:
        return []
    meaningful = [t for t in all_tokens if t not in _STOPWORDS]
    chosen = meaningful if meaningful else all_tokens
    seen: set[str] = set()
    out: list[str] = []
    for tok in chosen:
        if tok not in seen:
            seen.add(tok)
            out.append(tok)
    return out[:12]


def _build_fts_match(tokens: list[str]) -> str:
    """Safe FTS5 prefix OR expression. Every token is strictly alphanumeric."""
    parts: list[str] = []
    seen: set[str] = set()
    for tok in tokens:
        clean = tok.replace('"', "").strip()
        if len(clean) >= 2 and clean not in seen:
            seen.add(clean)
            parts.append(f'"{clean}"*')
    return " OR ".join(parts)


def chunk_text(text: str, max_chars: int = CHUNK_SIZE, overlap: int = CHUNK_OVERLAP) -> list[str]:
    """Split long text on markdown headings and blank lines, with overlap fallback."""
    cleaned = (text or "").replace("\r\n", "\n").replace("\r", "\n").strip()
    if not cleaned:
        return []
    if len(cleaned) <= max_chars:
        return [cleaned]

    sections = [s.strip() for s in _HEADING_SPLIT_RE.split(cleaned) if s.strip()]
    paragraphs: list[str] = []
    for section in sections:
        for para in re.split(r"\n{2,}", section):
            p = para.strip()
            if p:
                paragraphs.append(p)

    chunks: list[str] = []
    current = ""

    for para in paragraphs:
        if len(para) > max_chars:
            if current:
                chunks.append(current)
                current = ""
            start = 0
            step = max(1, max_chars - overlap)
            while start < len(para):
                end = min(len(para), start + max_chars)
                if end < len(para):
                    space_idx = para.rfind(" ", start + step // 2, end)
                    if space_idx > start:
                        end = space_idx
                piece = para[start:end].strip()
                if piece:
                    chunks.append(piece)
                if end >= len(para):
                    break
                start = max(start + 1, end - overlap)
            continue

        candidate = f"{current}\n\n{para}" if current else para
        if len(candidate) <= max_chars:
            current = candidate
        else:
            if current:
                chunks.append(current)
            current = para

    if current:
        chunks.append(current)
    return chunks


def _extract_related_entities(
    *,
    title: str,
    text: str,
    metadata: dict[str, str],
    entity_id: str,
    entity_index: dict[str, dict[str, str]] | None,
) -> list[RelatedEntity]:
    """Find related entities via FK metadata, [[wikilinks]], and name mentions."""
    if not entity_index:
        return []

    found: dict[tuple[str, str], RelatedEntity] = {}

    def _add(eid: str, name: str, etype: str, relation: str) -> None:
        if not name or (eid and eid == entity_id):
            return
        key = (etype, eid or fold_text(name))
        if key not in found:
            found[key] = RelatedEntity(id=eid, name=name, type=etype, relation=relation)

    for meta_key, relation in (
        ("actor_id", "actor"),
        ("target_id", "objetivo"),
        ("location_id", "ubicado en"),
    ):
        ref_id = metadata.get(meta_key, "")
        if ref_id and ref_id in entity_index:
            info = entity_index[ref_id]
            _add(ref_id, info["name"], info["type"], relation)

    haystack = f"{title}\n{text}"
    haystack_folded = fold_text(haystack)

    by_folded_name = {
        fold_text(info["name"]): (eid, info)
        for eid, info in entity_index.items()
        if len((info.get("name") or "").strip()) >= 2
    }
    for m in _WIKILINK_RE.finditer(haystack):
        link_name = m.group(1).strip()
        folded_link = fold_text(link_name)
        if folded_link in by_folded_name:
            eid, info = by_folded_name[folded_link]
            _add(eid, info["name"], info["type"], "enlace wiki")
        elif link_name:
            _add("", link_name, "wiki", "enlace wiki")

    for eid, info in entity_index.items():
        if eid == entity_id:
            continue
        name = (info.get("name") or "").strip()
        if len(name) < 3:
            continue
        folded_name = fold_text(name)
        if folded_name in haystack_folded:
            if re.search(rf"(?<!\w){re.escape(folded_name)}(?!\w)", haystack_folded):
                _add(eid, name, info["type"], "mencionado en")

    return list(found.values())[:10]


def _highlight_terms_in_text(text: str, terms: list[str], max_len: int = 240) -> str:
    """Safely add `[[hl]]...[[/hl]]` around matching words in a plain text excerpt."""
    snippet = text.strip()
    if len(snippet) > max_len:
        folded = fold_text(snippet)
        first_pos = -1
        for t in terms:
            pos = folded.find(t)
            if pos >= 0 and (first_pos == -1 or pos < first_pos):
                first_pos = pos
        if first_pos > 40:
            start = max(0, first_pos - 60)
            snippet = "…" + snippet[start : start + max_len].strip()
        else:
            snippet = snippet[:max_len].strip()
        if len(text.strip()) > max_len:
            snippet += "…"

    clean_terms = sorted({t for t in terms if len(t) >= 2}, key=len, reverse=True)
    if not clean_terms:
        return snippet

    folded_snip = fold_text(snippet)
    spans: list[tuple[int, int]] = []
    if len(folded_snip) == len(snippet):
        for term in clean_terms:
            for m in re.finditer(rf"(?<!\w){re.escape(term)}\w*", folded_snip):
                s, e = m.start(), m.end()
                if not any(s < oe and e > os for os, oe in spans):
                    spans.append((s, e))
        if spans:
            spans.sort()
            out: list[str] = []
            cursor = 0
            for s, e in spans:
                out.append(snippet[cursor:s])
                out.append(f"{HL_OPEN}{snippet[s:e]}{HL_CLOSE}")
                cursor = e
            out.append(snippet[cursor:])
            return "".join(out)
    return snippet


def _format_answer(
    hits: list[SearchHit],
    setting_preset: str,
    related_entities: list[RelatedEntity],
    corrections: list[dict[str, str]],
    graph_path: GraphPath | None,
) -> str:
    preset = SETTING_PRESETS[setting_preset]
    if not hits and not graph_path:
        return preset["empty"]

    source_labels = preset["source_labels"]
    lines: list[str] = []
    if corrections:
        corr_str = ", ".join(f"«{c['from']}» → «{c['display']}»" for c in corrections[:3])
        lines.append(f"Corrección automática: {corr_str}.")
    if graph_path is not None:
        chain = " → ".join(graph_path.steps)
        lines.append(f"Conexión encontrada: {chain}.")
    if hits:
        lines.append(preset["found_header"].format(n=len(hits)))

    for hit in hits[:5]:
        label = source_labels.get(hit.source_type, hit.source_type)
        status_note = "" if hit.canon else f" [{hit.status}]"
        clean_snippet = hit.snippet.replace(HL_OPEN, "").replace(HL_CLOSE, "").strip()
        if len(clean_snippet) > 180:
            clean_snippet = clean_snippet[:177].rstrip() + "..."
        lines.append(f"• {label} — {hit.title}{status_note}: {clean_snippet}")

    if related_entities:
        names = ", ".join(e.name for e in related_entities[:6])
        lines.append(f"Conexiones detectadas: {names}.")
    return "\n".join(lines)


def lexical_path_is_enough(
    scored: list[tuple[float, int, str, list[str]]],
    exact_by_row: dict[int, int],
    token_count: int,
) -> bool:
    """True when the top lexical hit already answers the query.

    Neural search (FastEmbed + FlashRank) is several seconds on CPU, mostly
    model load and the cross-encoder. An exact or near-exact chronicle hit
    does not get better by waiting for it. Paraphrases (few exact tokens, or
    a tight race between two hits) still take the neural path.
    """
    if not scored or token_count <= 0:
        return False
    top_score, row_idx, _snip, _reasons = scored[0]
    exact = exact_by_row.get(row_idx, 0)
    needed = token_count if token_count == 1 else token_count - 1
    if exact < needed or top_score <= 0:
        return False
    if len(scored) == 1:
        return True
    second = scored[1][0]
    return second <= 0 or top_score >= second * LEXICAL_MARGIN


def search_docs(
    docs: list[SearchDoc],
    query: str,
    *,
    entity_index: dict[str, dict[str, str]] | None = None,
    limit: int = DEFAULT_LIMIT,
    setting_preset: str | None = None,
    campaign_id: str = "",
    use_neural: bool = True,
) -> RetrievalResult:
    """Hybrid local RAG pipeline: FTS5 + RapidFuzz + Concepts + N-gram + Vector/RRF + Rerank + NetworkX."""
    t0 = time.perf_counter()
    preset_key = resolve_setting_preset(setting_preset)
    clamped_limit = max(1, min(int(limit or DEFAULT_LIMIT), MAX_LIMIT))
    tokens = tokenize_query(query)
    caps = rag_capabilities()

    if not tokens or not docs:
        elapsed = int((time.perf_counter() - t0) * 1000)
        return RetrievalResult(
            query=query,
            tokens=tokens,
            hits=[],
            related_entities=[],
            answer=SETTING_PRESETS[preset_key]["empty"] if tokens else "Escribí una consulta para buscar en tu campaña.",
            total_docs=len(docs),
            total_chunks=0,
            elapsed_ms=elapsed,
            setting_preset=preset_key,
            capabilities=caps,
        )

    chunk_rows: list[tuple[int, SearchDoc, int, str]] = []
    vocab_inputs: list[tuple[str, bool]] = []
    for doc in docs:
        if doc.title:
            vocab_inputs.append((doc.title, True))
        pieces = chunk_text(doc.text)
        if not pieces and doc.title:
            pieces = [doc.title]
        for idx, piece in enumerate(pieces):
            chunk_rows.append((len(chunk_rows), doc, idx, piece))
            vocab_inputs.append((piece, False))

    if entity_index:
        for info in entity_index.values():
            if info.get("name"):
                vocab_inputs.append((info["name"], True))

    if not chunk_rows:
        elapsed = int((time.perf_counter() - t0) * 1000)
        return RetrievalResult(
            query=query,
            tokens=tokens,
            hits=[],
            related_entities=[],
            answer=SETTING_PRESETS[preset_key]["empty"],
            total_docs=len(docs),
            total_chunks=0,
            elapsed_ms=elapsed,
            setting_preset=preset_key,
            capabilities=caps,
        )

    # Layer 1: Typo correction (Damerau-Levenshtein / RapidFuzz).
    vocab = build_vocabulary(vocab_inputs)
    corrections: list[dict[str, str]] = []
    corrected_map: dict[str, str] = {}
    effective_tokens: list[str] = []
    for tok in tokens:
        corr = find_typo_correction(tok, vocab)
        if corr is not None:
            corrections.append({
                "from": corr.source,
                "to": corr.target,
                "display": corr.display,
            })
            corrected_map[corr.target] = corr.source
            effective_tokens.append(corr.target)
        else:
            effective_tokens.append(tok)

    # Layer 2: Lightweight stemming + RPG concept/synonym expansion.
    stems = [stem_token(tok) for tok in effective_tokens if len(stem_token(tok)) >= 4]
    concept_map = expand_concepts(effective_tokens)
    concept_terms: list[str] = []
    concept_origin: dict[str, str] = {}
    for origin_tok, sibs in concept_map.items():
        for s in sibs:
            if s not in concept_origin:
                concept_origin[s] = origin_tok
                concept_terms.append(s)

    # Layer 3: SQLite FTS5 BM25 over original + corrected + stems + concepts.
    fts_terms = list(dict.fromkeys([*effective_tokens, *stems, *concept_terms]))
    fts_bm25: dict[int, float] = {}
    fts_snippets: dict[int, str] = {}
    fts_order: list[int] = []

    conn = sqlite3.connect(":memory:")
    try:
        conn.execute(
            """
            CREATE VIRTUAL TABLE search_fts USING fts5(
                row_idx UNINDEXED,
                title,
                body,
                source_type UNINDEXED,
                tokenize='unicode61 remove_diacritics 2'
            )
            """
        )
        conn.executemany(
            "INSERT INTO search_fts (row_idx, title, body, source_type) VALUES (?, ?, ?, ?)",
            [
                (row_idx, doc.title, piece, doc.source_type)
                for row_idx, doc, _chunk_idx, piece in chunk_rows
            ],
        )

        match_expr = _build_fts_match(fts_terms)
        if match_expr:
            raw_rows = conn.execute(
                f"""
                SELECT
                    row_idx,
                    bm25(search_fts, 0.0, 4.0, 1.0, 0.0) AS rank,
                    snippet(search_fts, 2, '{HL_OPEN}', '{HL_CLOSE}', '…', 28) AS snip
                FROM search_fts
                WHERE search_fts MATCH ?
                ORDER BY rank
                LIMIT ?
                """,
                (match_expr, max(clamped_limit * 8, 40)),
            ).fetchall()
            for row_idx, bm25_rank, snip in raw_rows:
                idx = int(row_idx)
                fts_bm25[idx] = max(0.0, -float(bm25_rank or 0.0))
                fts_order.append(idx)
                if snip:
                    fts_snippets[idx] = str(snip)
    finally:
        conn.close()

    # Layer 4: Char 3-4-gram TF-IDF cosine similarity (numpy).
    ngram_query = " ".join(effective_tokens)
    chunk_texts = [f"{doc.title}\n{piece}" for _r, doc, _c, piece in chunk_rows]
    ngram_sims = ngram_tfidf_similarities(ngram_query, chunk_texts)
    ngram_order = [
        idx
        for idx, sim in sorted(enumerate(ngram_sims), key=lambda p: p[1], reverse=True)
        if sim >= MIN_NGRAM_SIM
    ][: max(clamped_limit * 4, 24)]

    highlight_terms = list(dict.fromkeys([*effective_tokens, *concept_terms]))

    def _assemble(
        vec_scores: dict[int, float],
        vec_order: list[int],
    ) -> tuple[list[tuple[float, int, str, list[str]]], dict[int, int], set[str]]:
        rrf_scores = reciprocal_rank_fusion(
            (fts_order, 1.0),
            (vec_order, 1.05 if vec_order else 0.0),
            (ngram_order, 0.45),
            k=40,
        )
        assembled: list[tuple[float, int, str, list[str]]] = []
        exact_by_row: dict[int, int] = {}
        concepts_used: set[str] = set()
        candidate_indices = set(fts_bm25.keys()) | set(vec_scores.keys()) | set(ngram_order)
        for row_idx in candidate_indices:
            _r, doc, _cidx, piece = chunk_rows[row_idx]
            bm25_pos = fts_bm25.get(row_idx, 0.0)
            ngram_sim = ngram_sims[row_idx]
            vec_sim = vec_scores.get(row_idx, 0.0)

            folded_title = fold_text(doc.title)
            folded_full = fold_text(f"{doc.title} {piece}")

            exact_hits = 0
            fuzzy_hits = 0
            stem_hits = 0
            concept_hits = 0
            reasons: list[str] = []

            for orig_tok, eff_tok in zip(tokens, effective_tokens):
                if eff_tok in folded_full:
                    if eff_tok in corrected_map:
                        fuzzy_hits += 1
                        display = next((c["display"] for c in corrections if c["to"] == eff_tok), eff_tok)
                        reasons.append(f"corregido: {orig_tok} → {display}")
                    else:
                        exact_hits += 1
                else:
                    st = stem_token(eff_tok)
                    if len(st) >= 4 and st in folded_full:
                        stem_hits += 1
                        reasons.append(f"raíz: {orig_tok}")

            for cterm in concept_terms:
                if re.search(rf"(?<!\w){re.escape(cterm)}(?!\w)", folded_full):
                    concept_hits += 1
                    concepts_used.add(cterm)
                    origin = concept_origin[cterm]
                    reason = f"concepto: {origin} ≈ {cterm}"
                    if reason not in reasons:
                        reasons.append(reason)

            if vec_sim >= MIN_VEC_SIM:
                reasons.append(f"semántico: {int(round(vec_sim * 100))}%")

            has_lexical = (
                exact_hits > 0 or fuzzy_hits > 0 or stem_hits > 0
                or concept_hits > 0 or bm25_pos > 0
            )
            if not has_lexical:
                # Sin ancla léxica solo pasan matches semánticos fuertes o
                # similitud n-gram; la vec tibia sola es ruido (ver MIN_VEC_ONLY_SIM).
                if vec_sim >= MIN_VEC_ONLY_SIM:
                    pass
                elif ngram_sim >= MIN_NGRAM_SIM:
                    reasons.append(f"similitud: {int(round(ngram_sim * 100))}%")
                else:
                    continue
            elif exact_hits > 0 and not reasons:
                reasons.append("exacto")

            weighted_cov = (
                exact_hits * 1.0
                + fuzzy_hits * 0.9
                + stem_hits * 0.7
                + min(concept_hits, 2) * 0.45
            ) / max(1, len(tokens))

            canon_bonus = 0.06 if doc.canon else 0.0
            title_bonus = 0.18 if any(t in folded_title for t in effective_tokens) else 0.0
            rrf_bonus = rrf_scores.get(row_idx, 0.0) * 18.0
            lexical_score = (bm25_pos + 0.6) * (0.35 + 0.65 * weighted_cov) if bm25_pos > 0 else weighted_cov * 0.9
            combined = rrf_bonus + lexical_score + vec_sim * 1.15 + ngram_sim * 0.5 + canon_bonus + title_bonus

            snip = fts_snippets.get(row_idx)
            if not snip or HL_OPEN not in snip:
                snip = _highlight_terms_in_text(piece, highlight_terms)

            exact_by_row[row_idx] = exact_hits
            assembled.append((combined, row_idx, snip, reasons[:4]))

        assembled.sort(key=lambda item: item[0], reverse=True)
        return assembled, exact_by_row, concepts_used

    t_lex = time.perf_counter()
    scored, exact_by_row, matched_concepts_used = _assemble({}, [])
    lexical_ms = int((time.perf_counter() - t_lex) * 1000)
    vector_ms = 0
    rerank_ms = 0
    ran_vector = False
    ran_rerank = False
    token_count = len(effective_tokens)
    lexical_enough = lexical_path_is_enough(scored, exact_by_row, token_count)

    # Layers 5–6: neural only when the chronicle text does not already win.
    # Embedding + FlashRank on CPU is the multi-second part of a query.
    if use_neural and campaign_id and not lexical_enough:
        vec_scores: dict[int, float] = {}
        vec_order: list[int] = []
        if caps.get("fastembed") and caps.get("sqlite_vec"):
            t_vec = time.perf_counter()
            vec_hits = vector_search_chunks(
                campaign_id,
                query,
                chunk_texts,
                limit=max(clamped_limit * 4, 24),
            )
            vector_ms = int((time.perf_counter() - t_vec) * 1000)
            ran_vector = True
            for idx, sim in vec_hits:
                if sim >= MIN_VEC_SIM:
                    vec_scores[idx] = sim
                    vec_order.append(idx)
            if vec_scores:
                scored, exact_by_row, matched_concepts_used = _assemble(vec_scores, vec_order)

        if (
            caps.get("flashrank")
            and len(scored) >= 2
            and not lexical_path_is_enough(scored, exact_by_row, token_count)
        ):
            t_rr = time.perf_counter()
            top_pool = scored[:RERANK_POOL]
            passages = [(row_idx, chunk_texts[row_idx]) for _score, row_idx, _s, _r in top_pool]
            rerank_map = rerank_passages(query, passages)
            rerank_ms = int((time.perf_counter() - t_rr) * 1000)
            ran_rerank = True
            if rerank_map:
                reranked_pool: list[tuple[float, int, str, list[str]]] = []
                for base_score, row_idx, snip, reasons in top_pool:
                    rr = rerank_map.get(row_idx)
                    if rr is not None:
                        new_score = base_score * 0.45 + rr * 2.5
                        new_reasons = list(reasons)
                        tag = f"rerank: {int(round(rr * 100))}%"
                        if tag not in new_reasons:
                            new_reasons.append(tag)
                        reranked_pool.append((new_score, row_idx, snip, new_reasons[:4]))
                    else:
                        reranked_pool.append((base_score, row_idx, snip, reasons))
                reranked_pool.sort(key=lambda item: item[0], reverse=True)
                scored = reranked_pool + scored[RERANK_POOL:]

    if ran_rerank:
        search_path = "rerank"
    elif ran_vector:
        search_path = "semantico"
    else:
        search_path = "lexico"
    timings = {
        "lexical_ms": lexical_ms,
        "vector_ms": vector_ms,
        "rerank_ms": rerank_ms,
        "path": search_path,
    }

    top_score = scored[0][0] if scored else 1.0

    hits: list[SearchHit] = []
    per_doc_count: dict[str, int] = {}
    agg_related: dict[tuple[str, str], RelatedEntity] = {}
    included_doc_ids: set[str] = set()

    for combined, row_idx, snip, reasons in scored:
        _r, doc, chunk_idx, piece = chunk_rows[row_idx]
        count = per_doc_count.get(doc.doc_id, 0)
        if count >= 2:
            continue
        per_doc_count[doc.doc_id] = count + 1
        included_doc_ids.add(doc.doc_id)

        rel = _extract_related_entities(
            title=doc.title,
            text=piece,
            metadata=doc.metadata,
            entity_id=doc.entity_id,
            entity_index=entity_index,
        )
        for entity in rel:
            key = (entity.type, entity.id or fold_text(entity.name))
            if key not in agg_related:
                agg_related[key] = entity

        norm_score = round(min(1.0, combined / top_score), 3) if top_score > 0 else 0.5
        hits.append(
            SearchHit(
                doc_id=doc.doc_id,
                source_type=doc.source_type,
                title=doc.title,
                snippet=snip.strip() or piece[:220],
                score=norm_score,
                status=doc.status,
                canon=doc.canon,
                entity_id=doc.entity_id,
                chunk_index=chunk_idx,
                metadata=doc.metadata,
                related_entities=rel,
                match_reasons=reasons,
            )
        )
        if len(hits) >= clamped_limit:
            break

    # Layer 7: NetworkX multi-hop knowledge graph (shortest path + BFS context expansion).
    kg = CampaignKnowledgeGraph(docs, entity_index)
    graph_stats = kg.stats()
    graph_path = kg.find_shortest_path(" ".join([query, *(c["display"] for c in corrections)]))
    graph_path_dict = (
        {
            "from": graph_path.from_name,
            "to": graph_path.to_name,
            "steps": graph_path.steps,
            "relations": graph_path.relations,
        }
        if graph_path is not None
        else None
    )

    if hits and len(hits) < clamped_limit:
        expansions = kg.expand_from_docs(
            [h.doc_id for h in hits[:3]],
            exclude_doc_ids=included_doc_ids,
            max_hops=2,
            limit=min(MAX_GRAPH_HOPS, clamped_limit - len(hits)),
        )
        for exp in expansions:
            doc = kg.docs_by_id.get(exp.doc_id)
            if doc is None:
                continue
            included_doc_ids.add(doc.doc_id)
            rel = _extract_related_entities(
                title=doc.title,
                text=doc.text,
                metadata=doc.metadata,
                entity_id=doc.entity_id,
                entity_index=entity_index,
            )
            for entity in rel:
                key = (entity.type, entity.id or fold_text(entity.name))
                if key not in agg_related:
                    agg_related[key] = entity

            hop_label = f"conectado vía {exp.via_entity}" + (f" ({exp.hops} saltos)" if exp.hops > 1 else "")
            hits.append(
                SearchHit(
                    doc_id=doc.doc_id,
                    source_type=doc.source_type,
                    title=doc.title,
                    snippet=_highlight_terms_in_text(doc.text or doc.title, [fold_text(exp.via_entity)]),
                    score=round(max(0.2, (hits[-1].score if hits else 0.5) * (0.68 / exp.hops)), 3),
                    status=doc.status,
                    canon=doc.canon,
                    entity_id=doc.entity_id,
                    chunk_index=0,
                    metadata=doc.metadata,
                    related_entities=rel,
                    match_reasons=[hop_label],
                )
            )

    related_list = list(agg_related.values())[:12]
    elapsed = int((time.perf_counter() - t0) * 1000)
    return RetrievalResult(
        query=query,
        tokens=tokens,
        hits=hits,
        related_entities=related_list,
        answer=_format_answer(hits, preset_key, related_list, corrections, graph_path),
        total_docs=len(docs),
        total_chunks=len(chunk_rows),
        elapsed_ms=elapsed,
        setting_preset=preset_key,
        timings=timings,
        corrections=corrections,
        expanded_concepts=sorted(matched_concepts_used)[:8],
        graph_path=graph_path_dict,
        graph_stats=graph_stats,
        capabilities=caps,
    )


async def collect_campaign_docs(
    db: Any,
    campaign_id: str,
    *,
    include_non_canon: bool = False,
) -> tuple[list[SearchDoc], dict[str, dict[str, str]]]:
    """Load campaign rows strictly scoped to `campaign_id` into SearchDocs.

    Invariants:
    - `player_notes` and `Player.notes` are NEVER read.
    - Events default to `CANON`/`APPROVED` only unless `include_non_canon=True`.
    - `WikiPage` entries are tagged `REFERENCE` (`canon=False`).
    """
    from sqlalchemy import select
    from backend.models import (
        Campaign,
        Character,
        DMNotebook,
        Event,
        Handout,
        Location,
        NPC,
        Quest,
        Scene,
        SceneNote,
        Session,
        SessionLogEntry,
        WikiPage,
    )

    campaign = (await db.execute(
        select(Campaign).where(Campaign.id == campaign_id)
    )).scalar_one_or_none()
    if not campaign:
        return [], {}

    chars = (await db.execute(
        select(Character).where(Character.campaign_id == campaign_id)
    )).scalars().all()
    npcs = (await db.execute(
        select(NPC).where(NPC.campaign_id == campaign_id)
    )).scalars().all()
    locs = (await db.execute(
        select(Location).where(Location.campaign_id == campaign_id)
    )).scalars().all()
    quests = (await db.execute(
        select(Quest).where(Quest.campaign_id == campaign_id)
    )).scalars().all()
    sessions = (await db.execute(
        select(Session).where(Session.campaign_id == campaign_id).order_by(Session.number.desc())
    )).scalars().all()
    events_query = select(Event).where(Event.campaign_id == campaign_id)
    if not include_non_canon:
        events_query = events_query.where(Event.status.in_(CANON_STATUSES))
    events = (await db.execute(events_query.order_by(Event.id.desc()))).scalars().all()
    notebooks = (await db.execute(
        select(DMNotebook).where(DMNotebook.campaign_id == campaign_id)
    )).scalars().all()
    handouts = (await db.execute(
        select(Handout).where(Handout.campaign_id == campaign_id)
    )).scalars().all()
    scenes = (await db.execute(
        select(Scene).where(Scene.campaign_id == campaign_id)
    )).scalars().all()
    scene_notes = (await db.execute(
        select(SceneNote)
        .join(Scene, SceneNote.scene_id == Scene.id)
        .where(Scene.campaign_id == campaign_id)
        .order_by(SceneNote.created_at)
    )).scalars().all()

    wiki_pages = (await db.execute(
        select(WikiPage).where(WikiPage.campaign_id == campaign_id)
    )).scalars().all()

    # Cargar entradas de bitácora de todas las sesiones
    session_ids = [s.id for s in sessions]
    log_entries: list[SessionLogEntry] = []
    if session_ids:
        log_entries = (await db.execute(
            select(SessionLogEntry)
            .where(SessionLogEntry.session_id.in_(session_ids))
            .order_by(SessionLogEntry.created_at)
        )).scalars().all()

    entity_index: dict[str, dict[str, str]] = {}
    for c in chars:
        entity_index[c.id] = {"name": c.name, "type": "character"}
    for n in npcs:
        entity_index[n.id] = {"name": n.name, "type": "npc"}
    for loc in locs:
        entity_index[loc.id] = {"name": loc.name, "type": "location"}
    for q in quests:
        entity_index[q.id] = {"name": q.title, "type": "quest"}
    for wp in wiki_pages:
        entity_index[wp.id] = {"name": wp.title, "type": "wiki"}

    sess_number = {s.id: s.number for s in sessions}
    loc_name = {l.id: l.name for l in locs}

    docs: list[SearchDoc] = []

    if campaign.description:
        docs.append(SearchDoc(
            doc_id=f"campaign:{campaign.id}",
            source_type="campaign",
            title=campaign.name,
            text=campaign.description,
            status="CANON",
            canon=True,
            entity_id=campaign.id,
        ))

    for c in chars:
        parts = [c.description or ""]
        meta_line = ", ".join(
            f"{label}: {val}"
            for label, val in (
                ("Raza", c.race),
                ("Clase", c.class_),
                ("Estado", c.status),
                ("Ubicación", loc_name.get(c.current_location_id or "", "")),
            )
            if val
        )
        if meta_line:
            parts.append(meta_line)
        docs.append(SearchDoc(
            doc_id=f"character:{c.id}",
            source_type="character",
            title=c.name,
            text="\n".join(p for p in parts if p).strip(),
            status=(c.status or "alive").upper(),
            canon=True,
            entity_id=c.id,
            metadata={"location_id": c.current_location_id or ""},
        ))

    for n in npcs:
        parts = [n.description or ""]
        meta_line = ", ".join(
            f"{label}: {val}"
            for label, val in (
                ("Estado", n.status),
                ("Ubicación", loc_name.get(n.current_location_id or "", "")),
            )
            if val
        )
        if meta_line:
            parts.append(meta_line)
        docs.append(SearchDoc(
            doc_id=f"npc:{n.id}",
            source_type="npc",
            title=n.name,
            text="\n".join(p for p in parts if p).strip(),
            status=(n.status or "alive").upper(),
            canon=True,
            entity_id=n.id,
            metadata={"location_id": n.current_location_id or ""},
        ))

    for loc in locs:
        docs.append(SearchDoc(
            doc_id=f"location:{loc.id}",
            source_type="location",
            title=loc.name,
            text="\n".join(p for p in (loc.description or "", f"Tipo: {loc.type}" if loc.type else "") if p),
            status=(loc.status or "ACTIVE").upper(),
            canon=True,
            entity_id=loc.id,
        ))

    for q in quests:
        docs.append(SearchDoc(
            doc_id=f"quest:{q.id}",
            source_type="quest",
            title=q.title,
            text="\n".join(p for p in (q.description or "", f"Recompensa: {q.reward}" if q.reward else "") if p),
            status=(q.status or "active").upper(),
            canon=(q.status or "").lower() != "draft",
            entity_id=q.id,
        ))

    for s in sessions:
        body_parts = []
        if s.summary:
            body_parts.append(f"Resumen: {s.summary}")
        if s.raw_notes:
            body_parts.append(s.raw_notes)
        body = "\n\n".join(body_parts).strip()
        if not body and not s.title:
            continue
        docs.append(SearchDoc(
            doc_id=f"session:{s.id}",
            source_type="session",
            title=f"Sesión {s.number}" + (f": {s.title}" if s.title else ""),
            text=body or s.title,
            status=(s.status or "DRAFT").upper(),
            canon=(s.status or "").upper() != "DRAFT",
            entity_id=s.id,
            metadata={"session_number": str(s.number), "date": s.date or ""},
        ))

    # Indexar entradas de bitácora como documentos individuales
    log_by_session: dict[str, list[SessionLogEntry]] = {}
    for entry in log_entries:
        log_by_session.setdefault(entry.session_id, []).append(entry)

    for entry in log_entries:
        sess = next((s for s in sessions if s.id == entry.session_id), None)
        if not sess:
            continue
        session_label = f"Sesión {sess.number}" + (f": {sess.title}" if sess.title else "")
        category_label = {
            "note": "Nota",
            "event": "Evento",
            "decision": "Decisión",
            "combat": "Combate",
            "roleplay": "Interpretación",
        }.get(entry.category, "Nota")
        
        docs.append(SearchDoc(
            doc_id=f"session_log:{entry.id}",
            source_type="session_log",
            title=f"[{category_label}] {session_label}",
            text=entry.text,
            status="CANON",
            canon=True,
            entity_id=entry.id,
            metadata={
                "session_id": entry.session_id,
                "session_number": str(sess.number),
                "category": entry.category,
                "importance": str(entry.importance),
                "created_at": entry.created_at.isoformat() if entry.created_at else "",
            },
        ))

    for ev in events:
        status_upper = (ev.status or "PROPOSED").upper()
        is_canon = status_upper in CANON_STATUSES
        snum = sess_number.get(ev.session_id, "")
        title = f"[{ev.type}]" + (f" Sesión {snum}" if snum else "")
        docs.append(SearchDoc(
            doc_id=f"event:{ev.id}",
            source_type="event",
            title=title,
            text=ev.description or "",
            status=status_upper,
            canon=is_canon,
            entity_id=ev.id,
            metadata={
                "actor_id": ev.actor_id or "",
                "target_id": ev.target_id or "",
                "location_id": ev.location_id or "",
                "session_number": str(snum) if snum else "",
            },
        ))

    for nb in notebooks:
        if not (nb.title or nb.content):
            continue
        docs.append(SearchDoc(
            doc_id=f"notebook:{nb.id}",
            source_type="notebook",
            title=nb.title,
            text=nb.content or "",
            status="AI_CONTEXT" if nb.ai_context else "DM_PRIVATE",
            canon=True,
            entity_id=nb.id,
            metadata={"category": nb.category or "notes", "ai_context": str(bool(nb.ai_context)).lower()},
        ))

    for ho in handouts:
        if not (ho.title or ho.content):
            continue
        docs.append(SearchDoc(
            doc_id=f"handout:{ho.id}",
            source_type="handout",
            title=ho.title,
            text=ho.content or "",
            status="PUBLIC" if ho.visible_to_players else "DM_ONLY",
            canon=True,
            entity_id=ho.id,
            metadata={"visible_to_players": str(bool(ho.visible_to_players)).lower()},
        ))

    for sc in scenes:
        body = "\n\n".join(p for p in (sc.description or "", sc.notes or "") if p).strip()
        if not body and not sc.name:
            continue
        docs.append(SearchDoc(
            doc_id=f"scene:{sc.id}",
            source_type="scene",
            title=sc.name,
            text=body or sc.name,
            status=(sc.status or "inactive").upper(),
            canon=True,
            entity_id=sc.id,
        ))

    scene_by_id = {s.id: s for s in scenes}
    for note in scene_notes:
        sc = scene_by_id.get(note.scene_id)
        if not sc:
            continue
        scene_label = sc.name or "Escena"
        docs.append(SearchDoc(
            doc_id=f"scene_note:{note.id}",
            source_type="scene_note",
            title=f"Nota — {scene_label}",
            text=note.text,
            status="CANON",
            canon=True,
            entity_id=note.id,
            metadata={
                "scene_id": note.scene_id,
                "created_at": note.created_at.isoformat() if note.created_at else "",
            },
        ))

    for wp in wiki_pages:
        if not (wp.title or wp.content):
            continue
        docs.append(SearchDoc(
            doc_id=f"wiki:{wp.id}",
            source_type="wiki",
            title=wp.title,
            text=wp.content or "",
            status=(wp.status or "REFERENCE").upper(),
            canon=(wp.status or "").upper() == "CANON_REF",
            entity_id=wp.id,
            metadata={
                "category": wp.category or "lore",
                "source_name": wp.source_name or "manual",
                "setting_preset": wp.setting_preset or "generic",
            },
        ))

    return docs, entity_index


async def search_campaign(
    db: Any,
    campaign_id: str,
    query: str,
    *,
    limit: int = DEFAULT_LIMIT,
    include_non_canon: bool = False,
    setting_preset: str | None = None,
    use_neural: bool = True,
) -> RetrievalResult:
    """End-to-end local hybrid search across a campaign's records (zero LLM calls)."""
    docs, entity_index = await collect_campaign_docs(
        db,
        campaign_id,
        include_non_canon=include_non_canon,
    )
    return search_docs(
        docs,
        query,
        entity_index=entity_index,
        limit=limit,
        setting_preset=setting_preset,
        campaign_id=campaign_id,
        use_neural=use_neural,
    )
