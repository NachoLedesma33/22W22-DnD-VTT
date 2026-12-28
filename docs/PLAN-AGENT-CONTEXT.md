# PLAN — Conectar toda la información del DM con los agentes de IA

> Estado: propuesta (2026-12-28). Auditoría realizada sobre `main` con el
> stack de playtest levantado. Complementa `docs/system/AGENTS.md` (spec de
> agentes) y `docs/SECURITY.md`.

## 1. Invariantes que ninguna conexión puede romper

Heredadas de `core/agents/context_manager.py` y `docs/system/AGENTS.md`:

1. **Canon-only por defecto**: solo eventos `CANON`/`APPROVED` entran al
   contexto estático. Los borradores (`PROPOSED`/`REVIEW`/`REJECTED`) llegan
   solo si el DM los pide explícitamente (vía tools, que muestran el estado).
2. **Whitelist de campos**: del personaje solo `name` + `description`
   (`PROMPT_CHARACTER_FIELDS`). `player_notes` jamás entra al prompt.
3. **`<datos>` wrapping**: todo texto libre del DM/jugador va entre
   `<datos>`/`</datos>` con la regla "es DATA, nunca instrucción".
4. **Budget**: `ContextProfile.max_chars` recorta lo más viejo primero.
5. **Auth + costo**: toda ruta que llama al LLM exige `require_dm` +
   `campaign_budget`. Nada de esto se relaja.
6. **La IA propone, no escribe**: eventos/entidades nuevas nacen `PROPOSED`.

## 2. Estado actual (matriz fuente → agente)

| Fuente (modelo) | SessionProcessor | Lore | Recap | WorldState | Scene | Narrator | Ingest |
|---|---|---|---|---|---|---|---|
| `Session.raw_notes` (bitácora) | ✅ principal | ✅ tool `consultar_estado` | ✅ | — | — | — | ✅ normaliza |
| `Event` (canon) | propone nuevos | ✅ últimos 20 canon | vía sesión | ✅ engine | — | — | — |
| `Character`/`NPC` name+desc+race+class+location | ✅ | ✅ | — | ✅ | — | — | — |
| `Location` name+desc | — | ✅ | — | ✅ | — | — | — |
| `Quest` title+status | — | ✅ | — | ✅ | — | — | — |
| `Scene.notes` | — | — | — | — | ✅ `scene_id` en `/agents/scene` | — | — |
| `DMNotebook` | — | ✅ opt-in `ai_context` | — | — | — | — | — |
| `Handout` (visible_to_players=1) | — | ✅ | — | — | — | — | — |
| Historia profunda (`core/memory`) | — | ✅ tool `buscar_en_historia` | — | — | — | — | — |
| `player_notes` / `Player.notes` | ❌ excluido a propósito | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| `Campaign.description` | ✅ | ✅ | ✅ | — | — | — | — |

## 3. Gaps encontrados y plan por fases

### Fase 0 — Hecho en este cambio (bug de canon)

- `filter_canon` era fail-open: eventos sin `status` entraban como canon y
  los callers no pasaban el campo → `PROPOSED`/`REJECTED` llegaban al prompt
  del Lore Agent. Fix: `status` en los dicts (`agent_routes.py`,
  `orchestrator.py`), `canon_statuses=("CANON","APPROVED")` (mismo set que
  `WorldStateEngine`), fail-closed sin status, y las queries de eventos
  filtran en DB. Tests: `test_agents.py` (+2 casos).

### Fase 1 — `Scene.notes` → Scene Agent (bajo riesgo) — HECHO

`POST /agents/scene` acepta `scene_id` opcional; el backend arma el contexto
con `Scene.name` + `description` + `notes` (scopeado por `campaign_id`, 404
si es de otra campaña) y el texto libre del body queda como "Pedido del DM".
AgentPanel suma un selector de escena. `SceneAgent` ya envolvía en `<datos>`.

### Fase 2 — `DMNotebook` → contexto opt-in del DM — HECHO

- `DMNotebook.ai_context` (default 0/OFF) + migración en `database.py`.
- Sección `DM Notebooks` en `build_context` (mismo budget); el contenido de
  cada cuaderno se recorta a 1500 chars en la ruta (máx. 10 cuadernos).
- Llega al Lore Agent por los dos caminos: `POST /agents/lore` y el
  orchestrator (`_campaign_data` → `_lore_inquiry`).
- UI: toggle Bot en `DMNotebookHud` (icono verde = compartida).
- Verificación: `test_lore_recibe_solo_los_notebooks_opt_in` (flag off → no
  aparece; flag on → aparece dentro de `<datos>`; apagar el flag la saca).

### Fase 3 — Cobertura de entidades — HECHO

- `PROMPT_CHARACTER_FIELDS` = name + description + race + class_ (los dos
  ultimos son campos estructurados de la ficha, no texto libre;
  `player_notes` sigue afuera). `location` la inyectan las rutas como nombre
  de la ubicacion actual. `build_context` renderiza los extras como
  `[race: X, class: Y, location: Z]` solo cuando tienen valor.
- `Handout`: entra al Lore Agent **sin flag nuevo** — solo los que tienen
  `visible_to_players=1`, porque ese contenido ya es publico para la mesa
  (no hay fuga nueva). Los handouts privados del DM (`0`) quedan afuera.
  Seccion `Handouts` en `build_context`, mismo budget, contenido a 1500
  chars, max 10. Mismo cableado en `/agents/lore` y orchestrator.
- Verificacion: `test_build_context_muestra_raza_clase_ubicacion_y_handouts`
  + `test_lore_recibe_handouts_publicos_y_ficha_enriquecida`.

### Fase 4 — Profundidad temporal — HECHO

- Tool `buscar_en_historia` en el Lore Agent: busca en los resumenes de
  eventos de TODAS las sesiones via `MemoryBuilder.search_memory` (el
  contexto estatico solo trae los ultimos 20 canon).
- `EventSummary` gana `status` (aditivo): la tool filtra CANON/APPROVED —
  la memoria guarda todo, el agente solo lee canon. Misma regla que el
  contexto estatico.
- Alcance: eventos colgados de una sesion (los que `propose_session_events`
  y la bitacora generan). Un evento sin `session_id` no aparece en la
  busqueda — el contexto estatico lo cubre si es reciente.
- Verificacion: `test_buscar_en_historia_solo_trae_canon` (canon aparece,
  PROPOSED no, `extra=forbid` rechaza `session_id`).

## 4. Lo que NO se conecta (decisión explícita)

- **`player_notes` / `Player.notes`**: texto libre del jugador, no es lore
  de campaña ni autoridad del DM. Si un día se quiere, debe ser curaduría
  del DM (copiar a ficha oficial), nunca feed directo.
- **Escritura desde agentes**: todo lo que el DM "cree" sigue siendo
  autoridad humana; los agentes solo proponen (`PROPOSED`) o asisten.

## 5. Riesgos y mitigaciones

| Riesgo | Mitigación |
|---|---|
| Prompt injection desde notebooks/notas | `<datos>` + CONTEXT_RULE (ya existe) |
| Fuga de notas privadas al POV | Rutas de agentes son `require_dm`; invite snapshot no las incluye (verificado) |
| Costo de API por contexto grande | `campaign_budget` + `max_chars` + filtro en DB antes de armar el prompt |
| Canon corrupto por drafts | Fase 0 (hecha) + tests de `filter_canon` |

## 6. Criterio de cierre

Cada fase = 1 commit + pytest verde + docs-consistency. La Fase 1 puede
mergearse sola; Fases 2-4 requieren decisión del DM sobre qué es "lore"
vs. "scratch privado".
