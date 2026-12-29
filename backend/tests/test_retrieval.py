"""Tests for the local deterministic RAG retrieval engine (SQLite FTS5 + BM25).

Covers:
- Pure FTS5 search: Spanish diacritics folding, stopwords, BM25 + coverage ranking
- Chunking long texts with headings/paragraphs + overlap (returns relevant passage)
- FTS5 syntax safety (quotes, operators, punctuation never crash)
- Entity-relation extraction (FK metadata, exact mentions, [[wikilinks]])
- Setting presets (generic, fantasy, dark_fantasy, cyberpunk)
- End-to-end API route `/api/campaigns/{id}/agents/search`:
  - Auth guard (401 anonymous, 403 player token)
  - Campaign scoping (does not leak another campaign's records)
  - Canon-by-default (PROPOSED events excluded unless include_non_canon=True)
  - Privacy invariant (`player_notes` and `Player.notes` are NEVER indexed)
  - Long DMNotebook chunking + related entity links
"""

from __future__ import annotations

import sys
from pathlib import Path
from uuid import uuid4

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))

from core.agents.retrieval import (
    HL_CLOSE,
    HL_OPEN,
    SearchDoc,
    chunk_text,
    search_docs,
    tokenize_query,
)


def test_tokenize_query_folds_accents_and_drops_stopwords():
    tokens = tokenize_query("¿Quién traicionó a Varek en la cripta?")
    assert tokens == ["traiciono", "varek", "cripta"]


def test_tokenize_query_keeps_stopwords_when_only_tokens():
    assert tokenize_query("la el") == ["la", "el"]


def test_chunk_text_splits_long_markdown_by_heading_and_paragraph():
    sec1 = "# Introducción\n\n" + ("Un reino antiguo de piedra y niebla. " * 25)
    sec2 = "# El Pacto Secreto\n\nMalakor entregó la llave del santuario bajo la torre negra."
    chunks = chunk_text(f"{sec1}\n\n{sec2}", max_chars=400, overlap=80)
    assert len(chunks) >= 3
    assert any("Malakor" in c and "llave del santuario" in c for c in chunks)


def test_chunk_text_splits_single_huge_paragraph_with_overlap():
    huge = " ".join(f"palabra{i}" for i in range(250))
    chunks = chunk_text(huge, max_chars=250, overlap=50)
    assert len(chunks) > 3
    assert all(len(c) <= 250 for c in chunks)


def test_search_docs_diacritics_insensitive_and_coverage_ranked():
    docs = [
        SearchDoc(
            doc_id="npc:1",
            source_type="npc",
            title="Canción del Dragón",
            text="Guardián de la montaña carmesí.",
            status="ALIVE",
            canon=True,
            entity_id="n1",
        ),
        SearchDoc(
            doc_id="notebook:1",
            source_type="notebook",
            title="Apuntes sueltos",
            text="Mencionaron una canción antigua en el mercado.",
            status="DM_PRIVATE",
            canon=True,
            entity_id="nb1",
        ),
        SearchDoc(
            doc_id="event:1",
            source_type="event",
            title="[DISCOVERY]",
            text="El grupo escuchó la canción del dragón carmesí y abrió la puerta.",
            status="CANON",
            canon=True,
            entity_id="e1",
        ),
    ]
    res = search_docs(docs, "cancion dragon carmesi")
    assert res.hits
    top_ids = [h.doc_id for h in res.hits[:2]]
    assert "event:1" in top_ids
    assert "npc:1" in top_ids
    # Safe highlight markers present in snippet
    assert any(HL_OPEN in h.snippet and HL_CLOSE in h.snippet for h in res.hits)
    assert 0.0 < res.hits[0].score <= 1.0


def test_search_docs_handles_fts_special_characters_safely():
    docs = [
        SearchDoc(
            doc_id="doc:1",
            source_type="notebook",
            title="Nota rara",
            text='El contrato dice: "código rojo" (sector-7) *urgente*.',
            status="DM_PRIVATE",
            canon=True,
            entity_id="d1",
        )
    ]
    for bad_query in ['"codigo" OR (NOT *)', ":::---+++", "AND OR NEAR", "???"]:
        res = search_docs(docs, bad_query)
        assert isinstance(res.hits, list)


def test_search_docs_extracts_fk_mentions_and_wikilinks():
    entity_index = {
        "c-aria": {"name": "Aria", "type": "character"},
        "n-varek": {"name": "Varek", "type": "npc"},
        "l-cripta": {"name": "Cripta Negra", "type": "location"},
    }
    docs = [
        SearchDoc(
            doc_id="event:1",
            source_type="event",
            title="[CONFLICT] Sesión 3",
            text="Durante la reunión, Varek reveló el mapa de [[Cripta Negra]] y habló del [[Sello Roto]].",
            status="CANON",
            canon=True,
            entity_id="e1",
            metadata={"actor_id": "c-aria", "location_id": "l-cripta"},
        )
    ]
    res = search_docs(docs, "mapa sello roto", entity_index=entity_index)
    assert len(res.hits) == 1
    rel_names = {r.name for r in res.hits[0].related_entities}
    assert {"Aria", "Varek", "Cripta Negra", "Sello Roto"} <= rel_names
    relations = {r.name: r.relation for r in res.hits[0].related_entities}
    assert relations["Aria"] == "actor"
    assert relations["Cripta Negra"] == "ubicado en"
    assert relations["Varek"] == "mencionado en"
    assert relations["Sello Roto"] == "enlace wiki"


def test_search_docs_respects_setting_preset_language():
    docs = [
        SearchDoc(
            doc_id="quest:1",
            source_type="quest",
            title="Extracción en Torre Arasaka",
            text="Conseguir el shard encriptado antes del amanecer.",
            status="ACTIVE",
            canon=True,
            entity_id="q1",
        )
    ]
    cyber = search_docs(docs, "shard", setting_preset="cyberpunk")
    assert cyber.setting_preset == "cyberpunk"
    assert "Contrato / Misión" in cyber.answer
    assert "Escaneo local" in cyber.answer

    fantasy = search_docs(docs, "shard", setting_preset="fantasy")
    assert "Gesta / Misión" in fantasy.answer
    assert "anales" in fantasy.answer


def test_search_docs_long_notebook_returns_matching_chunk():
    padding = "El clima fue templado y los mercaderes vendieron grano durante días.\n\n" * 30
    target = "En la cámara sellada encontraron el Amuleto de Ceniza junto al diario de Kael."
    docs = [
        SearchDoc(
            doc_id="nb:long",
            source_type="notebook",
            title="Crónica larga",
            text=f"{padding}\n\n{target}\n\n{padding}",
            status="DM_PRIVATE",
            canon=True,
            entity_id="nb1",
        )
    ]
    res = search_docs(docs, "amuleto ceniza kael")
    assert res.total_chunks > 3
    assert len(res.hits) >= 1
    assert "Amuleto" in res.hits[0].snippet or "Kael" in res.hits[0].snippet


@pytest.mark.asyncio
async def test_api_local_search_auth_and_scoping(client, anon_client):
    camp_a = (await client.post("/api/campaigns", json={"name": f"Camp A {uuid4().hex[:6]}"})).json()
    camp_b = (await client.post("/api/campaigns", json={"name": f"Camp B {uuid4().hex[:6]}"})).json()

    # 401 without token
    anon_res = await anon_client.post(
        f"/api/campaigns/{camp_a['id']}/agents/search",
        json={"query": "dragón"},
    )
    assert anon_res.status_code == 401

    # 403 with player token (via invite join)
    invite = camp_a.get("invite_code")
    if invite:
        join = await anon_client.post(
            f"/api/campaigns/invite/{invite}/join",
            json={"name": "Jugador Test"},
        )
        if join.status_code == 200 and join.json().get("token"):
            player_res = await anon_client.post(
                f"/api/campaigns/{camp_a['id']}/agents/search",
                json={"query": "dragón"},
                headers={"Authorization": f"Bearer {join.json()['token']}"},
            )
            assert player_res.status_code == 403

    # 404 for unknown campaign
    missing = await client.post("/api/campaigns/no-such-camp/agents/search", json={"query": "x"})
    assert missing.status_code == 404

    # Seed entities in A and B
    await client.post(
        f"/api/campaigns/{camp_a['id']}/npcs",
        json={"name": "Thorin Escudoroble", "description": "Herrero fiel de la ciudadela."},
    )
    await client.post(
        f"/api/campaigns/{camp_b['id']}/npcs",
        json={"name": "Thorin Fantasma", "description": "Herrero de OTRA campaña."},
    )

    # Character with private player_notes (must NEVER be indexed)
    await client.post(
        f"/api/campaigns/{camp_a['id']}/characters",
        json={
            "name": "Lyra",
            "description": "Maga del círculo plateado.",
            "player_notes": "SECRETO_DEL_JUGADOR_ZXY999",
        },
    )

    # Session + CANON event + PROPOSED event
    sess = (await client.post(
        f"/api/campaigns/{camp_a['id']}/sessions",
        json={"number": 1, "date": "2026-12-01", "title": "Inicio", "raw_notes": "El grupo vio a Thorin Escudoroble en la fragua."},
    )).json()
    ev_canon = (await client.post(
        f"/api/campaigns/{camp_a['id']}/sessions/{sess['id']}/events",
        json={
            "session_id": sess["id"],
            "type": "DISCOVERY",
            "actor_id": "party",
            "description": "Descubrieron la runa solar canonica en la cripta.",
        },
    )).json()
    await client.put(f"/api/events/{ev_canon['id']}/approve")
    await client.post(
        f"/api/campaigns/{camp_a['id']}/sessions/{sess['id']}/events",
        json={
            "session_id": sess["id"],
            "type": "RUMOR",
            "actor_id": "party",
            "description": "Borrador sin aprobar sobre la runa solar secreta.",
        },
    )

    # Notebook with long text + wikilink
    await client.post(
        f"/api/campaigns/{camp_a['id']}/notebooks",
        json={
            "title": "Lore de la fragua",
            "content": "Los antiguos enanos dejaron notas sobre [[Thorin Escudoroble]] y la espada astral.",
            "category": "lore",
        },
    )

    # Scoping: campaign A search must NOT return campaign B NPC
    res_a = (await client.post(
        f"/api/campaigns/{camp_a['id']}/agents/search",
        json={"query": "Thorin herrero", "setting_preset": "fantasy"},
    )).json()
    assert res_a["status"] == "success"
    data_a = res_a["data"]
    titles_a = [h["title"] for h in data_a["hits"]]
    assert "Thorin Escudoroble" in titles_a
    assert "Thorin Fantasma" not in titles_a
    assert data_a["setting_preset"] == "fantasy"

    # Privacy: player_notes NEVER appear in search results
    leak_res = (await client.post(
        f"/api/campaigns/{camp_a['id']}/agents/search",
        json={"query": "SECRETO_DEL_JUGADOR_ZXY999"},
    )).json()
    assert leak_res["data"]["hits"] == []

    # Canon default: PROPOSED event excluded unless include_non_canon=True
    canon_res = (await client.post(
        f"/api/campaigns/{camp_a['id']}/agents/search",
        json={"query": "runa solar"},
    )).json()
    assert any("canonica" in h["snippet"].lower() or "canonica" in h["title"].lower() for h in canon_res["data"]["hits"])
    assert not any("borrador sin aprobar" in h["snippet"].lower() for h in canon_res["data"]["hits"])

    draft_res = (await client.post(
        f"/api/campaigns/{camp_a['id']}/agents/search",
        json={"query": "runa solar borrador", "include_non_canon": True},
    )).json()
    assert any("borrador" in h["snippet"].lower() for h in draft_res["data"]["hits"])
    assert any(not h["canon"] for h in draft_res["data"]["hits"])

    # Wikilink connects notebook to NPC
    nb_res = (await client.post(
        f"/api/campaigns/{camp_a['id']}/agents/search",
        json={"query": "espada astral"},
    )).json()
    assert nb_res["data"]["hits"]
    rel_names = {r["name"] for r in nb_res["data"]["related_entities"]}
    assert "Thorin Escudoroble" in rel_names


def test_search_docs_corrects_transposition_and_spelling_typos():
    docs = [
        SearchDoc(
            doc_id="nb:igantus",
            source_type="notebook",
            title="Igantus",
            text="es un chad",
            status="DM_PRIVATE",
            canon=True,
            entity_id="nb-ig",
        ),
        SearchDoc(
            doc_id="npc:thorin",
            source_type="npc",
            title="Thorin",
            text="Herrero fiel de la montaña.",
            status="ALIVE",
            canon=True,
            entity_id="n-th",
        ),
    ]
    res = search_docs(docs, "Ignatus")
    assert res.hits
    assert res.hits[0].title == "Igantus"
    assert res.corrections
    assert res.corrections[0]["from"] == "ignatus"
    assert res.corrections[0]["display"] == "Igantus"
    assert any("corregido" in r for r in res.hits[0].match_reasons)
    assert "Corrección automática" in res.answer

    res2 = search_docs(docs, "Thornin")
    assert res2.hits
    assert res2.hits[0].title == "Thorin"


def test_search_docs_expands_rpg_concepts_and_stems():
    docs = [
        SearchDoc(
            doc_id="nb:igantus",
            source_type="notebook",
            title="Igantus",
            text="es un chad",
            status="DM_PRIVATE",
            canon=True,
            entity_id="nb-ig",
        ),
        SearchDoc(
            doc_id="event:betrayal",
            source_type="event",
            title="[CONFLICT]",
            text="Hubo una traición en el consejo de la torre.",
            status="CANON",
            canon=True,
            entity_id="ev-b",
        ),
    ]
    syn = search_docs(docs, "¿quién es un tipo groso o crack?")
    assert syn.hits
    assert syn.hits[0].title == "Igantus"
    assert any("concepto:" in r for r in syn.hits[0].match_reasons)
    assert "chad" in syn.expanded_concepts

    stem_res = search_docs(docs, "traicionaron")
    assert stem_res.hits
    assert stem_res.hits[0].doc_id == "event:betrayal"


def test_search_docs_one_hop_graph_expansion_pulls_linked_context():
    entity_index = {
        "l-cripta": {"name": "Cripta Negra", "type": "location"},
    }
    docs = [
        SearchDoc(
            doc_id="nb:igantus",
            source_type="notebook",
            title="Igantus",
            text="Guardó un mapa secreto rumbo a [[Cripta Negra]].",
            status="DM_PRIVATE",
            canon=True,
            entity_id="nb-ig",
        ),
        SearchDoc(
            doc_id="location:l-cripta",
            source_type="location",
            title="Cripta Negra",
            text="Ruinas antiguas infestadas de sombras.",
            status="ACTIVE",
            canon=True,
            entity_id="l-cripta",
        ),
    ]
    res = search_docs(docs, "Igantus", entity_index=entity_index)
    doc_ids = [h.doc_id for h in res.hits]
    assert doc_ids[0] == "nb:igantus"
    assert "location:l-cripta" in doc_ids
    linked_hit = next(h for h in res.hits if h.doc_id == "location:l-cripta")
    assert any("conectado vía" in r for r in linked_hit.match_reasons)


def test_ngram_tfidf_similarities_ranks_closest_text_highest():
    from core.agents.retrieval_fuzzy import ngram_tfidf_similarities

    scores = ngram_tfidf_similarities(
        "ignatus",
        [
            "Igantus es un chad",
            "El mercado vende manzanas frescas",
            "Tormenta de nieve sobre la tundra",
        ],
    )
    assert len(scores) == 3
    assert all(0.0 <= s <= 1.0 for s in scores)
    assert scores[0] > scores[1]
    assert scores[0] > scores[2]


def test_knowledge_graph_shortest_path_and_multi_hop_expansion():
    entity_index = {
        "nb-ig": {"name": "Igantus", "type": "npc"},
        "l-cripta": {"name": "Cripta Negra", "type": "location"},
        "n-kael": {"name": "Kael", "type": "npc"},
    }
    docs = [
        SearchDoc(
            doc_id="npc:nb-ig",
            source_type="npc",
            title="Igantus",
            text="Guerrero legendario.",
            entity_id="nb-ig",
        ),
        SearchDoc(
            doc_id="session:1",
            source_type="session",
            title="Sesión 1: El pacto",
            text="Igantus se encontró con Kael en la taberna.",
            entity_id="s-1",
        ),
        SearchDoc(
            doc_id="session:2",
            source_type="session",
            title="Sesión 2: Descenso",
            text="Kael guió al grupo hacia [[Cripta Negra]].",
            entity_id="s-2",
        ),
        SearchDoc(
            doc_id="location:l-cripta",
            source_type="location",
            title="Cripta Negra",
            text="Tumba antigua sellada.",
            entity_id="l-cripta",
        ),
    ]
    res = search_docs(
        docs,
        "¿qué conecta a Igantus con Cripta Negra?",
        entity_index=entity_index,
        use_neural=False,
    )
    assert res.graph_path is not None
    assert res.graph_path["steps"][0] in ("Igantus", "Cripta Negra")
    assert res.graph_path["steps"][-1] in ("Igantus", "Cripta Negra")
    assert res.graph_stats.get("nodes", 0) >= 4


def test_reciprocal_rank_fusion_combines_rankings():
    from core.agents.retrieval_semantic import reciprocal_rank_fusion

    fused = reciprocal_rank_fusion(([10, 20, 30], 1.0), ([20, 10, 40], 1.0), k=10)
    assert fused[10] == fused[20]
    assert fused[10] > fused[30]
    assert fused[20] > fused[40]


@pytest.mark.asyncio
async def test_api_wiki_import_and_capabilities(client):
    from core.agents.retrieval_semantic import rag_capabilities

    camp = (await client.post("/api/campaigns", json={"name": f"WikiCamp {uuid4().hex[:6]}"})).json()
    caps = (await client.get(f"/api/campaigns/{camp['id']}/agents/search/capabilities")).json()
    assert caps["fts5"] is True
    assert caps["networkx"] is True
    assert caps == rag_capabilities()

    # Import a Markdown wiki file
    md_bytes = "# Ciudad de Aether\n\nMetrópolis flotante gobernada por el [[Consejo Astral]].".encode("utf-8")
    imp = await client.post(
        f"/api/campaigns/{camp['id']}/wiki/import",
        files={"file": ("ciudad_aether.md", md_bytes, "text/markdown")},
        data={"category": "lugares", "setting_preset": "fantasy"},
    )
    assert imp.status_code == 200, imp.text
    page = imp.json()
    assert page["status"] == "REFERENCE"
    assert page["source_name"] == "ciudad_aether.md"

    # Search finds the imported wiki page tagged REFERENCE (canon=False)
    sr = (await client.post(
        f"/api/campaigns/{camp['id']}/agents/search",
        json={"query": "metropolis flotante", "use_neural": False},
    )).json()
    assert sr["status"] == "success"
    wiki_hits = [h for h in sr["data"]["hits"] if h["source_type"] == "wiki"]
    assert wiki_hits
    assert wiki_hits[0]["status"] == "REFERENCE"
    assert wiki_hits[0]["canon"] is False

    # List and delete wiki page
    listed = (await client.get(f"/api/campaigns/{camp['id']}/wiki")).json()
    assert len(listed) == 1
    deleted = await client.delete(f"/api/campaigns/{camp['id']}/wiki/{page['id']}")
    assert deleted.status_code == 200
    assert (await client.get(f"/api/campaigns/{camp['id']}/wiki")).json() == []


