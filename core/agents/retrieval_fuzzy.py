"""Fuzzy typo correction, stemming, RPG concept expansion, and char n-gram similarity.

100% local, zero external API keys, and uses only stdlib + numpy (already installed).
Provides three complementary recall layers on top of SQLite FTS5:
1. Damerau-Levenshtein typo detection (handles transpositions like Ignatus -> Igantus).
2. Lightweight ES/EN stemming + curated RPG/tabletop concept clusters (synonyms & slang).
3. Character 3-4-gram TF-IDF cosine similarity for partial/morphological context matching.
"""

from __future__ import annotations

import math
import re
import unicodedata
from collections import Counter
from dataclasses import dataclass
from difflib import SequenceMatcher

import numpy as np

try:
    from rapidfuzz import fuzz as _rf_fuzz
    from rapidfuzz.distance import DamerauLevenshtein as _rf_dl

    HAS_RAPIDFUZZ = True
except Exception:  # noqa: BLE001
    _rf_fuzz = None
    _rf_dl = None
    HAS_RAPIDFUZZ = False

# Curated concept clusters for tabletop RPG worlds (generic + fantasy + dark fantasy + cyberpunk).
# All entries are stored folded (lowercase, no diacritics).
CONCEPT_GROUPS: tuple[frozenset[str], ...] = (
    # Traits / slang / reputation
    frozenset({
        "chad", "alfa", "groso", "crack", "capo", "leyenda", "imponente",
        "carismatico", "ganador", "lider", "maquina", "titan", "pro", "idolo",
        "referente", "copado", "epico", "fuerte", "valiente", "heroe", "admirable",
        "genio", "capaz", "boss",
    }),
    frozenset({
        "cobarde", "miedoso", "debil", "patetico", "traicionero", "falso",
        "despreciable", "miserable", "torpe", "inutil",
    }),
    frozenset({
        "inteligente", "listo", "sabio", "astuto", "erudito", "genio", "brillante",
        "estratega", "hacker", "netrunner",
    }),
    frozenset({
        "loco", "demente", "chiflado", "desquiciado", "paranoico", "fanatico",
        "obsesivo", "ciberpsicopata",
    }),
    # Betrayal / deception
    frozenset({
        "traicion", "traidor", "traicionar", "engano", "enganar", "mentira",
        "mentiroso", "trampa", "emboscada", "conspiracion", "doble", "desleal",
        "punyal", "apunalado", "estafa", "corrupto", "sabotaje",
    }),
    # Death / violence / combat
    frozenset({
        "muerte", "muerto", "morir", "matar", "asesino", "asesinato", "asesinar",
        "cadaver", "fallecio", "difunto", "caido", "ejecucion", "ejecutar",
        "sangre", "victima", "exterminio", "funebre",
    }),
    frozenset({
        "pelea", "combate", "batalla", "lucha", "enfrentamiento", "duelo",
        "ataque", "atacar", "guerra", "asalto", "tiroteo", "reyerta", "escaramuza",
    }),
    # Money / loot / rewards
    frozenset({
        "dinero", "oro", "plata", "moneda", "monedas", "botin", "tesoro",
        "recompensa", "pago", "deuda", "credito", "creditos", "eddie", "eddies",
        "fortuna", "riqueza", "soborno", "precio", "costo",
    }),
    # Mystery / secrets / lore
    frozenset({
        "secreto", "misterio", "pista", "enigma", "oculto", "rumor", "sospecha",
        "clave", "archivo", "confidencial", "prohibido", "olvidado", "maldito",
        "profecia", "presagio", "investigacion", "informacion",
    }),
    # Relationships / factions
    frozenset({
        "aliado", "amigo", "companero", "fiel", "leal", "socio", "contacto",
        "fixer", "ayuda", "camarada", "protector", "mentor", "gremio", "hermandad",
    }),
    frozenset({
        "enemigo", "rival", "villano", "antagonista", "hostil", "amenaza",
        "secta", "culto", "banda", "pandilla", "corporacion", "megacorp", "mafia",
        "cartel", "cazador", "sicario",
    }),
    # Locations
    frozenset({
        "taberna", "posada", "bar", "cantina", "refugio", "guarida", "escondite",
        "base", "sede", "bunker",
    }),
    frozenset({
        "ciudad", "pueblo", "aldea", "villa", "reino", "capital", "distrito",
        "sector", "barrio", "metropoli", "urbe", "citadela", "ciudadela",
    }),
    frozenset({
        "cripta", "mazmorra", "calabozo", "catacumba", "tumba", "ruina", "ruinas",
        "templo", "santuario", "torre", "fortaleza", "castillo", "cueva", "subterraneo",
    }),
    # Magic / tech / items
    frozenset({
        "magia", "magico", "hechizo", "conjuro", "arcano", "runa", "ritual",
        "maldicion", "encantamiento", "poder", "pocion", "grimorio", "mana",
        "implante", "cromo", "cyberware", "protocolo", "ice",
    }),
    frozenset({
        "objeto", "arma", "espada", "daga", "arco", "pistola", "rifle",
        "amuleto", "anillo", "reliquia", "artefacto", "llave", "shard", "chip",
        "datapad", "equipo", "armadura",
    }),
    # Quests / plot hooks
    frozenset({
        "mision", "quest", "contrato", "encargo", "objetivo", "tarea", "gesta",
        "trabajo", "extraccion", "rescate", "busqueda", "caza", "plan",
    }),
)

# Precomputed lookup: folded word -> set of sibling concepts.
_CONCEPT_INDEX: dict[str, list[str]] = {}
for _group in CONCEPT_GROUPS:
    _sorted_group = sorted(_group)
    for _word in _sorted_group:
        siblings = [w for w in _sorted_group if w != _word]
        existing = _CONCEPT_INDEX.setdefault(_word, [])
        for s in siblings:
            if s not in existing:
                existing.append(s)

_SPANISH_SUFFIXES = (
    "amientos", "imientos", "amiento", "imiento", "aciones", "iciones",
    "adores", "adoras", "acion", "icion", "mente", "ando", "iendo",
    "aron", "ieron", "aban", "ian", "ador", "adora", "ante", "ente",
    "idad", "edad", "ismo", "ista", "osas", "osos", "osa", "oso",
    "icas", "icos", "ica", "ico", "adas", "ados", "idas", "idos",
    "ada", "ado", "ida", "ido", "es", "s",
)

_TOKEN_RE = re.compile(r"[^\W_]+", re.UNICODE)


def fold_text(text: str) -> str:
    """Lowercase and strip combining diacritics."""
    decomposed = unicodedata.normalize("NFKD", text or "")
    return "".join(ch for ch in decomposed if not unicodedata.combining(ch)).lower()


def stem_token(token: str) -> str:
    """Lightweight, conservative Spanish/English stemmer for recall."""
    t = fold_text(token)
    if len(t) <= 4:
        return t
    for suffix in _SPANISH_SUFFIXES:
        if t.endswith(suffix) and len(t) - len(suffix) >= 3:
            return t[: -len(suffix)]
    return t


def damerau_levenshtein(a: str, b: str, max_dist: int = 3) -> int:
    """Optimal string alignment distance (uses RapidFuzz C++ SIMD when installed)."""
    if a == b:
        return 0
    la, lb = len(a), len(b)
    if abs(la - lb) > max_dist:
        return max_dist + 1
    if HAS_RAPIDFUZZ and _rf_dl is not None:
        dist = int(_rf_dl.distance(a, b, score_cutoff=max_dist))
        return dist if dist <= max_dist else max_dist + 1

    prev2: list[int] | None = None
    prev1 = list(range(lb + 1))

    for i in range(1, la + 1):
        curr = [i] + [0] * lb
        row_min = curr[0]
        ai = a[i - 1]
        for j in range(1, lb + 1):
            bj = b[j - 1]
            cost = 0 if ai == bj else 1
            val = min(
                prev1[j] + 1,        # deletion
                curr[j - 1] + 1,     # insertion
                prev1[j - 1] + cost, # substitution
            )
            if i > 1 and j > 1 and ai == b[j - 2] and a[i - 2] == bj and prev2 is not None:
                val = min(val, prev2[j - 2] + 1)  # transposition
            curr[j] = val
            if val < row_min:
                row_min = val
        if row_min > max_dist:
            return max_dist + 1
        prev2 = prev1
        prev1 = curr

    return prev1[lb]


@dataclass
class VocabEntry:
    folded: str
    display: str
    freq: int = 1
    in_title: bool = False


@dataclass
class TypoCorrection:
    source: str
    target: str
    display: str
    distance: int
    similarity: float


def build_vocabulary(texts: list[tuple[str, bool]]) -> dict[str, VocabEntry]:
    """Build folded vocabulary from `(text, is_title)` pairs."""
    vocab: dict[str, VocabEntry] = {}
    for raw, is_title in texts:
        for tok in _TOKEN_RE.findall(raw or ""):
            if len(tok) < 2:
                continue
            folded = fold_text(tok)
            entry = vocab.get(folded)
            if entry is None:
                vocab[folded] = VocabEntry(
                    folded=folded,
                    display=tok,
                    freq=1,
                    in_title=is_title,
                )
            else:
                entry.freq += 1
                if is_title:
                    entry.in_title = True
                    # Prefer title-cased display form over lowercase body occurrences.
                    if tok[:1].isupper() and not entry.display[:1].isupper():
                        entry.display = tok
    return vocab


def _max_allowed_distance(length: int) -> tuple[int, float]:
    if length <= 2:
        return (0, 1.0)
    if length <= 4:
        return (1, 0.72)
    if length <= 7:
        return (2, 0.68)
    return (2, 0.65)


def find_typo_correction(
    token: str,
    vocab: dict[str, VocabEntry],
) -> TypoCorrection | None:
    """Return best fuzzy correction in `vocab` if `token` is absent or misspelled."""
    folded = fold_text(token)
    if not folded or folded in vocab:
        return None
    # Prefix matches are already handled cleanly by FTS5.
    if any(k.startswith(folded) for k in vocab):
        return None

    max_dist, min_sim = _max_allowed_distance(len(folded))
    if max_dist == 0:
        return None

    best: tuple[float, TypoCorrection] | None = None
    for cand, entry in vocab.items():
        if abs(len(cand) - len(folded)) > max_dist:
            continue
        # For very short words, require same starting letter to curb noise.
        if len(folded) <= 4 and cand[0] != folded[0]:
            continue
        dist = damerau_levenshtein(folded, cand, max_dist=max_dist)
        if dist > max_dist or dist == 0:
            continue
        if HAS_RAPIDFUZZ and _rf_fuzz is not None:
            sim = float(_rf_fuzz.ratio(folded, cand)) / 100.0
        else:
            sim = SequenceMatcher(None, folded, cand).ratio()
        if sim < min_sim:
            continue
        # Favor closer edit distance, title/entity words, and higher frequency.
        rank = (
            sim
            - dist * 0.12
            + (0.12 if entry.in_title else 0.0)
            + min(0.06, math.log1p(entry.freq) * 0.015)
        )
        corr = TypoCorrection(
            source=folded,
            target=cand,
            display=entry.display,
            distance=dist,
            similarity=round(sim, 3),
        )
        if best is None or rank > best[0]:
            best = (rank, corr)

    return best[1] if best is not None else None


def expand_concepts(tokens: list[str], *, max_per_token: int = 8) -> dict[str, list[str]]:
    """Expand query tokens into related RPG concept/synonym terms."""
    expanded: dict[str, list[str]] = {}
    seen_all = set(tokens)
    for tok in tokens:
        folded = fold_text(tok)
        stem = stem_token(folded)
        candidates: list[str] = []
        for key in (folded, stem):
            for sib in _CONCEPT_INDEX.get(key, ()):
                if sib not in seen_all and sib not in candidates:
                    candidates.append(sib)
        # Also catch concept words sharing the exact same stem (>= 4 chars).
        if len(stem) >= 4:
            for word, sibs in _CONCEPT_INDEX.items():
                if word.startswith(stem) and len(word) - len(stem) <= 4:
                    for sib in sibs:
                        if sib not in seen_all and sib not in candidates:
                            candidates.append(sib)
                    if word not in seen_all and word not in candidates:
                        candidates.append(word)
        if candidates:
            picked = candidates[:max_per_token]
            expanded[folded] = picked
            seen_all.update(picked)
    return expanded


def _char_ngrams(text: str, n_min: int = 3, n_max: int = 4) -> Counter[str]:
    cleaned = re.sub(r"\s+", " ", fold_text(text)).strip()
    if not cleaned:
        return Counter()
    padded = f" {cleaned} "
    counts: Counter[str] = Counter()
    length = len(padded)
    for n in range(n_min, n_max + 1):
        if length < n:
            continue
        for i in range(length - n + 1):
            gram = padded[i : i + n]
            if gram.strip():
                counts[gram] += 1
    return counts


def ngram_tfidf_similarities(query: str, documents: list[str]) -> list[float]:
    """Compute TF-IDF cosine similarity over char 3-4-grams using numpy.

    Resilient to typos, inflections, compound words, and partial stems.
    """
    if not query.strip() or not documents:
        return [0.0] * len(documents)

    q_grams = _char_ngrams(query)
    if not q_grams:
        return [0.0] * len(documents)

    # Only build the vector space over n-grams appearing in the query —
    # O(len(docs) * len(query_grams)), blazing fast even on large campaigns.
    terms = list(q_grams.keys())
    term_idx = {g: i for i, g in enumerate(terms)}
    n_docs = len(documents)
    n_terms = len(terms)

    doc_tf = np.zeros((n_docs, n_terms), dtype=np.float32)
    doc_norms_sq = np.zeros(n_docs, dtype=np.float32)
    df = np.zeros(n_terms, dtype=np.float32)

    for di, doc in enumerate(documents):
        counts = _char_ngrams(doc)
        if not counts:
            continue
        # Full doc L2 magnitude approximation using all term counts
        total_sq = sum(float(v) * float(v) for v in counts.values())
        doc_norms_sq[di] = total_sq
        for g, idx in term_idx.items():
            c = counts.get(g, 0)
            if c:
                tf_val = 1.0 + math.log(c)
                doc_tf[di, idx] = tf_val
                df[idx] += 1.0

    # Smooth IDF
    idf = np.log((n_docs + 1.0) / (df + 1.0)) + 1.0
    q_vec = np.array([1.0 + math.log(q_grams[g]) for g in terms], dtype=np.float32) * idf
    q_norm = float(np.linalg.norm(q_vec))
    if q_norm == 0.0:
        return [0.0] * n_docs

    weighted_docs = doc_tf * idf
    dots = weighted_docs @ q_vec
    # Approximate weighted doc norm safely (never less than projected norm).
    proj_norms = np.linalg.norm(weighted_docs, axis=1)
    # Blend raw doc length penalty so tiny matching chunks don't beat focused docs.
    raw_norms = np.sqrt(np.maximum(doc_norms_sq, 1.0))
    denom = q_norm * np.maximum(proj_norms, raw_norms * 0.35)
    sims = np.where(denom > 0.0, dots / denom, 0.0)
    return [round(float(max(0.0, min(1.0, s))), 4) for s in sims]
