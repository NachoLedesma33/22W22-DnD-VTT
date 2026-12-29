"""Tests for per-scene quick notes (`scene_notes`): CRUD + auth + scoping."""

from __future__ import annotations

import sys
from pathlib import Path
from uuid import uuid4

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent))


@pytest.mark.asyncio
async def test_scene_notes_crud_and_scoping(client, anon_client):
    camp = (await client.post("/api/campaigns", json={"name": f"Notas {uuid4().hex[:6]}"})).json()
    other = (await client.post("/api/campaigns", json={"name": f"Otra {uuid4().hex[:6]}"})).json()
    scene = (await client.post(
        f"/api/campaigns/{camp['id']}/scenes",
        json={"name": "Taberna", "description": ""},
    )).json()
    other_scene = (await client.post(
        f"/api/campaigns/{other['id']}/scenes",
        json={"name": "Mazmorra", "description": ""},
    )).json()

    base = f"/api/campaigns/{camp['id']}/scenes/{scene['id']}/notes"

    # 401 anonymous write
    anon = await anon_client.post(base, json={"text": "hola"})
    assert anon.status_code == 401

    # 404: scene of another campaign
    cross = await client.post(
        f"/api/campaigns/{camp['id']}/scenes/{other_scene['id']}/notes",
        json={"text": "secreto"},
    )
    assert cross.status_code == 404

    # Create two notes — la escena soporta más de una
    n1 = (await client.post(base, json={"text": "El tabernero mencionó al mercader"})).json()
    n2 = (await client.post(base, json={"text": "Puerta trasera al norte"})).json()
    assert n1["text"].startswith("El tabernero")
    assert n2["id"] != n1["id"]

    listed = (await client.get(base)).json()
    assert len(listed) == 2
    assert listed[0]["created_at"] <= listed[1]["created_at"]

    # Empty text rejected
    bad = await client.post(base, json={"text": "   "})
    assert bad.status_code in (400, 422)

    # Update
    upd = await client.put(f"{base}/{n1['id']}", json={"text": "Texto corregido"})
    assert upd.status_code == 200
    assert upd.json()["text"] == "Texto corregido"
    assert upd.json()["updated_at"] >= upd.json()["created_at"]

    # Delete + verify gone
    dele = await client.delete(f"{base}/{n1['id']}")
    assert dele.status_code == 200
    listed = (await client.get(base)).json()
    assert [n["id"] for n in listed] == [n2["id"]]

    # 404 on missing note
    missing = await client.delete(f"{base}/{n1['id']}")
    assert missing.status_code == 404
