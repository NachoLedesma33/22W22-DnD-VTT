# IMPLEMENTATION-STATUS.md

> Living document tracking implementation progress across all 22W22 systems.
>
> Update this file as work progresses.

---

# 1. Status Legend

| Status | Meaning |
|--------|---------|
| **Implemented** | Code exists and works |
| **In Progress** | Active development |
| **Planned** | Designed in docs, not coded |
| **Stub** | Minimal placeholder code |
| **Not Started** | No code, no design |

---

# 2. Core Systems Status

## Scene Graph
Reference: `SCENE-GRAPH.md` (29,606 bytes)

| Item | Status | Notes |
|------|--------|-------|
| Item System | Implemented | `ItemRenderer.tsx` |
| Layer System | Partial | z-index parcial en overlays |
| zIndex Management | Partial | Orden por capas en SceneRenderer |
| Attachments | Planned | Parent-child relationships defined |
| Shape Rendering | Implemented | Canvas overlays (fog, walls, lights) |
| Event System Integration | Implemented | Scene events via bus (`core/events/`) |

## Map Analysis
Reference: `MAP-ANALYSIS.md` (20,382 bytes)

| Item | Status | Notes |
|------|--------|-------|
| Image Ingestion | Implemented | Upload BG + grid-snap drag/drop |
| Grid Detection | Partial | Grilla auto detectada (`detect-grid`: celda, origen y confianza en px) y propuesta al DM en unidades; la grilla sigue siendo manual si no se detecta |
| Feature Detection | Implemented | Auto CV+IA con propuesta revisada por el DM (`detect-walls`, en una escena o en todas por lote); la propuesta sobrevive al reload (`pendingReview` en el item) |
| Semantic Interpretation | Partial | Las salas detectadas llegan al grafo como items `room` y se dibujan en el canvas (solo para el DM, no bloquean); el nombre es el que dio el detector (semántico si fue IA, "Room N" si fue CV) |
| DM Authoring Tools | Implemented | WallDrawer, fog tools, markers, lights |

## Fog of War
Reference: `FOG-AND-VISIBILITY.md` (15,433 bytes)

| Item | Status | Notes |
|------|--------|-------|
| Static Fog | Implemented | `FogOverlay.tsx` + `core/scene/fogMask.ts` |
| Dynamic Fog | Implemented | Brush/rect updates (`FogBrushCanvas`, `FogRectCanvas`) |
| LoS Raycasting | Implemented | `core/scene/wall-collision.ts` + raycast (specs verdes) |
| GPU Masking | Implemented | Mask canvas + overlay en `SceneRenderer.tsx` |
| DM Fog Tools | Implemented | Brush, fill, reveal, hide en dashboard |
| Player Visibility | Implemented | Per-player fog vía snapshot push por WebSocket (fallback polling si WS cae) |

## Walls & Line of Sight
Reference: `WALLS-AND-LINE-OF-SIGHT.md` (21,246 bytes)

| Item | Status | Notes |
|------|--------|-------|
| Wall Entities | Implemented | `WallDrawer.tsx` + `WallDrawerCanvas` |
| Door System | Implemented | `WallContextMenu.tsx` (open/close/locked) |
| LoS Raycasting | Implemented | `core/scene/wall-collision.ts` + rays |
| Visibility Mask | Implemented | Hybrid shadow geometry (HYBRID-SHADOW-GEOMETRY.md, canon) |
| Visión por token → jugador | Implemented | Plan completo (pasos 1-6): transporte (join serializa vision_type/range), mask de luz, composición `sin_obstruccion AND (luz OR ve_en_oscuridad)`, worker+render (máscara de alpha), 3 modos de niebla (cubrir/secreto/revelar), memoria de lo explorado opt-in por escena (RLE en localStorage). 2026-10-19: sentidos especiales (blindsight/tremorsense/truesight) revelan terreno sin luz y detectan criaturas a rango (`lib/playerSense.ts`, fantasma detectado vía `sensedIds`). El jugador ve menos que antes, correctamente. **N3 HECHO 2026-10-22**: el jugador publica su mascara de percepcion (empaquetada a 1 bit por celda, base64) y el DM la consulta (`scene_reveals`, POST publico por invite code + GET del DM): el DM ve a un jugador **sin luz** solo si esta en lo revelado. Toggle en la toolbar del DM (`roleito:dm:seeHiddenPlayers`) para verlos igual. `engineering/PLAN-VISION-PERCEPCION.md` |
| Movement Pathfinding | Planned | A* on walkable grid |

## Lighting System
Reference: `LIGHTING-SYSTEM.md` (28,550 bytes)

| Item | Status | Notes |
|------|--------|-------|
| Light Sources | Implemented | `LightPlaceCanvas.tsx` + `core/scene/light.ts` |
| Light Propagation | Implemented | `core/scene/light.ts` (glow/falloff) |
| Wall Occlusion | Implemented | `core/scene/lightOcclusion.ts` |
| DM Lighting Tools | Implemented | Placement canvas + `/api/.../light-requests` |
| Light Presets | Partial | Torch/daylight presets parciales |

## Asset System
Reference: `ASSET-SYSTEM.md` (19,374 bytes)

| Item | Status | Notes |
|------|--------|-------|
| Asset Manifest | Partial | `data/assets/` + `tts_config.json` |
| Asset Loading | Implemented | Serving vía `/api/static` (imgs, audio, 3D) |
| Asset Browser | Implemented | Drag-drop de recursos al mapa (item imagen) |
| Sub-escenas / mapas de bolsillo | In Progress | Los assets `mode='map'` soportan superficie caminable, posición fija tras guardarse como mapa (el DM puede editar escala/rotación), foco persistido, cámara centrada solo al cambiar el mapa enfocado, iluminación/clima local y movimiento de fichas fuera del mapa base pero dentro de superficies rotadas. El tope de escala de assets coincide con el mapa base (300 en 2D, 1000 en GLB/GLTF); DM puede duplicar fichas y recursos, y los room skins envuelven el mapa base y sus submapas. Pendientes: vinculación automática de herramientas, niebla local y jerarquía multilayer completa (`docs/superpowers/specs/2026-12-26-sub-scenes-design.md`). |
| Assets de imagen: superficie/orientación/escala | Implemented | `ImageMetadata` gana `mode` (`asset`/`map`), `orientation` (vertical/horizontal), `scaleX`/`scaleY`, `surfaceHeight`, `aspect`. `ImageSprite` los renderiza (billboard vertical u horizontal tumbado, escala no uniforme, drag propio vía `__startItemDrag` en `DragController`, aspect cacheado con `onItemAspect`). En `mode:'map'` el plano es superficie caminable: `lib/surfaceHeight.ts` (`imageWorldSize` + `surfaceHeightAt` con contención rotada) eleva tokens y assets encima; quick-edit doble-click expone modo/orientación/ancho/alto/altura/rotación. `getRoomSkin` aplica `BACKGROUND_SCALE_BOOST` ×10 a todos los fondos salvo `a-forest-3-with-a-road-at-night-for-game` (re-deriva `floorOffset`/`offsetX/Z`/`roomRadius` para mantener el piso a `mapAnchor.y`). Visual-only: niebla/LOS/colisiones sin cambios |
| AI Generation | Planned | Prompt-based asset creation |

## 3D Rendering
Reference: `2D-TO-3D.md` (34,685 bytes), `3D-RENDERER.md` (118 bytes)

| Item | Status | Notes |
|------|--------|-------|
| 2D to 3D Mapping | Implemented | `SceneRenderer.tsx` levanta escena desde mapa 2D |
| Camera Systems | Implemented | Movimiento camara en SceneRenderer/PlayerView |
| Character Models | Implemented | `TokenSprite.tsx` + `TokenModel.tsx` + glow |
| Environment | Implemented | BG, items, walls, fog en escena 3D |
| Fog in 3D | Implemented | Overlay de niebla sobre escena (SceneRenderer) |
| Weather/FX atmosphere | Implemented | `Scene.weather` (7 variantes: rain/rainDrizzle/rainStorm, snow/snowBlizzard, fog/fogDense) + `Scene.weather_intensity` (0.25×–4×) — partículas three.js en WeatherFX.tsx + filtro tint (SceneRenderer), switcher agrupado por tipo + slider en DmDashboard, sync a PlayerView vía snapshot+WS |
| Ability VFX particles | Implemented | Evolución visual de las 36 habilidades (`fire`, `ice`, `lightning`, `heal`, `void`, `flamethrower`, `thunder`, `meteor`, `frostnova`, `poison`, `holy`, `shadow`, `arcane`, `arrow`, `arrowrain`, `throwingknife`, `javelin`, `slash`, `cleave`, `gunshot`, `burstfire`, `punch`, `slam`, `chainlightning`, `icespear`, `hail`, `earthquake`, `vines`, `bleed`, `toxiccloud`, `sonicwave`, `forcepush`, `gravityfield`, `barrier`, `lifedrain`, `hex`). Renderer `VfxBurst.tsx` con `THREE.Points` + `ShaderMaterial` propio, 9 sprites procedurales, cintas glow/core para rayos, anillo/roca por efecto, modos `recoil`/`impactFrom`, `siphon` (drenaje) y `chain` (rayo en cadena), audio procedural por habilidad vía `lib/vfxSound.ts` (36 recetas, sin assets nuevos). `lib/vfxParticles.ts` aporta tipos, recetas, seeds, `MELEE_VFX` y `vfxEmitterPose`; `sampleVfx` queda solo para specs. Lunge melee visual sin WS: token queda a 0.9 del objetivo hasta que el WS lo mueva. Contrato y flujo DM→WS→jugador congelados; guardrail e2e `tests/e2e/vfx.spec.ts` (VFX1–VFX3). Detalle en `docs/system/VFX.md` |

> Nota: el render 3D vive DENTRO de `apps/dm` (decisión AGENTS.md). `apps/renderer` queda placeholder intencional.

---

# 3. Frontend Status

## DM Dashboard (`apps/dm/`)

### Pages (Implemented)
| Page | Status | Path |
|------|--------|------|
| Campaign List | Implemented | `pages/CampaignList.tsx` |
| Campaign Form | Implemented | `pages/CampaignForm.tsx` |
| Campaign Detail | Implemented | `pages/CampaignDetail.tsx` |
| Character List | Implemented | `pages/CharacterList.tsx` |
| Character Form | Implemented | `pages/CharacterForm.tsx` |
| Character Detail | Implemented | `pages/CharacterDetail.tsx` |
| Session List | Implemented | `pages/SessionList.tsx` |
| Session Form | Implemented | `pages/SessionForm.tsx` |
| Session Detail | Implemented | `pages/SessionDetail.tsx` |
| Event List | Implemented | `pages/EventList.tsx` |
| Event Detail | Implemented | `pages/EventDetail.tsx` |
| NPC List | Implemented | `pages/NPCList.tsx` |
| NPC Form | Implemented | `pages/NPCForm.tsx` |
| NPC Detail | Implemented | `pages/NPCDetail.tsx` |
| Scene List | Implemented | `pages/SceneList.tsx` |
| Scene Detail | Implemented | `pages/SceneDetail.tsx` |
| Map List | Implemented | `pages/MapList.tsx` |
| Player List | Implemented | `pages/PlayerList.tsx` |
| Player View | Implemented | `pages/PlayerView.tsx`. **Perf de arranque (2026-12-27)**: invite `GET /campaigns/invite/{code}?pick=<charId>` embebe `picked_character` (ficha completa vía `apply_vida_response`) → el POV se ahorra el GET `/characters/{id}` inicial y el de cada revisión; el preload LCP del retrato dispara desde `player_characters` del snapshot (antes de `fetchMyChar`); `InitiativeDiceTray` vive en módulo propio (`components/InitiativeDiceTray.tsx`) para que `DiceRoller` sea lazy de verdad en el POV; preview de producción comprime wasm/glb/gltf/bin y cachea estáticos públicos `/draco` `/room` `/frames` `/ui` 1 h (`vite.config.ts`, `index.html` sigue `no-cache`). **Red lenta (2026-12-27)**: `lib/netQuality.ts` detecta `navigator.connection` (saveData / effectiveType 2g-3g / downlink < 1.5 Mbps) → en red lenta el warm-fetch del room skin baja a `priority: 'low'` para no competir con JS/mapa/retratos; **todos los assets se descargan y renderizan igual** (nada queda a mitad), solo cambia el orden. Si la red mejora, la prioridad sube a `'high'`. **Assets 3D comprimidos (2026-12-27)**: los 23 `room/*/scene.glb` pasaron por `@gltf-transform/cli` (resize ≤4096px + webp q90 + draco) — `public/room/` bajó de ~516MB a ~81MB (skybox-anime-sky 39→0.9MB, sample-pack 262→37.6MB, nebulae 19-27→0.4-3.4MB); pipeline documentado en `.opencode/skills/roleito-bg-models/SKILL.md` |
| World State View | Implemented | `pages/WorldStateView.tsx` |
| Memory View | Implemented | `pages/MemoryView.tsx` |
| Narrative Engine | Implemented | `pages/NarrativeEngine.tsx` |
| TTS Panel | Implemented | `pages/TTSPanel.tsx` |
| Agent Panel | Implemented | `pages/AgentPanel.tsx` |
| Asset List | Implemented | `pages/AssetList.tsx` |
| DM Dashboard | Implemented | `pages/DmDashboard.tsx` |

### Marcos de personaje (2026-11-20)

| Item | Status | Notes |
|------|--------|-------|
| Catálogo visual base | Implemented | `CharacterForm.tsx` + `public/frames/catalog.json` (5 marcos propios) |
| Persistencia | Implemented | `frame` + `visual_config_json.frame` versionado (`cd9ef18`, `c9978ce`) |
| Ajuste del marco | Implemented | Escala/X/Y con preview en vivo (`c9978ce`) |
| Ajuste del marco en tablero | Implemented | Doble clic en token 2D → `visual_config_json.frame.scale`; oculto en 3D (`6a508d9`, `f5ba4d6`) |
| Ajuste del retrato | Planned | Sin controles independientes de escala/X/Y |
| Marcos propios animados | Implemented | Assets `category='frames'`, PNG/JPG/WebP/GIF/MP4/WebM; `<img>`/`<video>` en 2D |
| Tablero 3D | Implemented | `DmDashboard` resuelve `assetId` → URL; vídeo se omite para no romper `TokenSprite` (`f7ed952`) |
| Verificación POV/permisos | Planned | No cubierta por esta entrega |
| Asset referenciado | Planned | El delete de assets no impide borrar un marco en uso |

Plan y criterios: `PLAN_EDITOR_MARCOS_PERSONAJES_ROLEITO.md`.

### Components (Implemented)
| Component | Status | Path |
|-----------|--------|------|
| Layout | Implemented | `components/Layout.tsx` |
| TopBar | Implemented | `components/TopBar.tsx` |
| Scene Renderer | Implemented | `components/SceneRenderer.tsx` |
| Map Viewer | Implemented | `components/MapViewer.tsx` |
| Character Sheet | Implemented | `components/CharacterSheet.tsx` |
| Initiative Tracker | Implemented | `components/InitiativeTracker.tsx`: selección de área con Ctrl/Cmd + arrastre (cámara fija, solo fichas, sin assets ni fuentes repetidas), tiradas físicas 3D d6 para DM/jugadores y grupales (tandas de hasta 15), duplicados con PV/PM independientes, d6 validado en API, desempate por orden de tirada, turno inicial por resultado, orden manual y marcador de turno activo |
| Dice Roller | Implemented | `components/DiceRoller.tsx` |
| Token Sprite | Implemented | `components/TokenSprite.tsx` |
| Token Model | Implemented | `components/TokenModel.tsx` |
| DM Notebook HUD | Implemented | `components/DMNotebookHud.tsx` |
| Scene Notes HUD | Implemented | `components/SceneNotesHud.tsx` |
| Session Log HUD | Implemented | `components/SessionLogHud.tsx` |
| Quick Actions HUD | Implemented | `components/QuickActionsHud.tsx` |
| Scene Settings HUD | Implemented | `components/SceneSettingsHud.tsx` |
| HUD Panel | Implemented | `components/HudPanel.tsx` |
| DMAssistant | Implemented | `components/DMAssistant.tsx` |
| Context Menu | Implemented | `components/ContextMenu.tsx` |
| Vida Display | Implemented | `components/VidaDisplay.tsx` |
| Vida Inputs | Implemented | `components/VidaInputs.tsx` |
| Recap Panel | Implemented | `components/RecapPanel.tsx` |
| Toast Container | Implemented | `components/ToastContainer.tsx` |
| Pin Login | Implemented | `components/PinLogin.tsx` |
| Minimized Bar | Implemented | `components/MinimizedBar.tsx` |
| AI Settings Panel | Implemented | `components/AISettingsPanel.tsx` |

### Components (Not Yet Built)
| Component | Status | Notes |
|-----------|--------|-------|
| Fog Tools Panel | Not Started | DM fog brush/reveal |
| Wall Tools Panel | Not Started | Wall drawing/editing |
| Lighting Tools Panel | Not Started | Light source placement |
| Asset Browser | Implemented | Drag-drop asset picker |
| Player HUD | Not Started | Player-side controls |

### Infrastructure
| Item | Status | Path |
|------|--------|------|
| Vite Config | Implemented | `vite.config.ts` |
| Tailwind | Implemented | `tailwind.config.js` |
| TypeScript | Implemented | `tsconfig.json` |
| API Client | Implemented | `src/lib/api.ts` |
| Auth Context | Implemented | `src/contexts/AuthContext.tsx` |
| App Entry | Implemented | `src/App.tsx` |
| Main Entry | Implemented | `src/main.tsx` |
| CSS | Implemented | `src/index.css` |

## Player View (`apps/player/`)
| Item | Status | Notes |
|------|--------|-------|
| Basic View | Stub | `.gitkeep` only |

## 3D Renderer (`apps/renderer/`)
| Item | Status | Notes |
|------|--------|-------|
| Basic View | Stub | `.gitkeep` only |

---

# 4. Backend Status

## FastAPI Server (`backend/`)

### Setup
| Item | Status | Path |
|------|--------|------|
| FastAPI App | Implemented | `main.py` |
| CORS | Implemented | `main.py` |
| Static Files | Implemented | `main.py` |
| Database Init | Implemented | `database.py` |
| SQLAlchemy Models | Implemented | `models.py` |
| Pydantic Schemas | Implemented | `schemas.py` |

### Routes (Implemented)
| Route | Status | Path |
|-------|--------|------|
| Campaign CRUD | Implemented | `routes.py` |
| Character CRUD | Implemented | `character_routes.py` |
| Ability Catalog | Implemented | `character_routes.py`, `GET /campaigns/{id}/abilities` |
| Ability Icon | Implemented | `character_routes.py`, `PUT/DELETE /abilities/{id}/icon`, `POST /abilities/{id}/icon` |
| Ability Delete | Implemented | `character_routes.py`, `DELETE /campaigns/{id}/abilities/{aid}` |
| Base Ability Pack | Implemented | `base_abilities.py`, seed en `create_campaign` / `init_db` |
| Session CRUD | Implemented | `session_routes.py` |
| Event CRUD | Implemented | `event_routes.py` |
| Player Management | Implemented | `player_routes.py` |
| Scene Management | Implemented | `scene_routes.py` |
| Map Markers | Implemented | `map_marker_routes.py` |
| Notebook | Implemented | `notebook_routes.py` |
| AI Integration | Implemented | `ai_routes.py` |
| Narrative | Implemented | `narrative_routes.py` |
| Agent System | Implemented | `agent_routes.py` (8 agentes con endpoint) + panel de agentes en la UI |
| TTS | Implemented | `tts_routes.py` |
| World State | Implemented | `world_routes.py` |
| Memory | Implemented | `memory_routes.py` |
| Orchestrator | Implemented | `orchestrator_routes.py` |
| Event Bus | Implemented | `event_bus_routes.py` |
| Canon | Implemented | `canon_routes.py` |
| Auth | Implemented | `auth_routes.py` |
| Vault | Implemented | `vault_routes.py` |
| Dice | Implemented | `dice_routes.py` |

### Database Models (Implemented)
| Model | Status | Notes |
|-------|--------|-------|
| Campaign | Implemented | Full fields, relationships |
| Session | Implemented | Number, date, status |
| Character | Implemented | Stats, inventory, spells |
| NPC | Implemented | Similar to Character |
| Ability | Implemented | Catálogo de campaña (antes `spells_json` blob), con `icon` |
| CharacterAbility | Implemented | PK compuesta `entity_type`/`entity_id`/`ability_id` |
| Event | Implemented | Type, narrative, outcomes |
| Scene | Implemented | Map reference, atmosphere |
| Map | Implemented | Image, grid settings |
| MapMarker | Implemented | Position, type, visibility |
| DiceRoll | Implemented | Formula, result, owner |
| MemoryEntry | Implemented | Tiered memory system |
| WorldState | Implemented | Active state snapshot |
| NotebookEntry | Implemented | DM notes |
| Recap | Implemented | Session summaries |
| Player | Implemented | Auth, role, PIN |

### Infrastructure
| Item | Status | Notes |
|------|--------|-------|
| Event Bus | Implemented | `core/events/bus.py` |
| Event Handlers | Implemented | `core/events/handlers.py` |
| World Engine | Implemented | `core/world/engine.py` |
| World Models | Implemented | `core/world/models.py` |
| Domain Types | Implemented | `core/domain/types.ts` |
| AI Provider | Implemented | `infrastructure/ai/` |
| TTS Provider | Implemented | `infrastructure/tts/` |
| Search | Implemented | `infrastructure/search/` |
| Storage | Implemented | `infrastructure/storage/` |

---

# 5. Documentation Status

| Document | Status | Bytes | Notes |
|----------|--------|-------|-------|
| CONTEXT.md | Implemented | 15,152 | Project context |
| PRODUCT.md | Implemented | 1,964 | Product vision |
| DOMAIN.md | Implemented | 21,746 | Domain model |
| ARCHITECTURE.md | Implemented | 30,328 | System architecture |
| DATABASE.md | Implemented | 21,311 | SQLite schema |
| EVENT-SYSTEM.md | Implemented | 22,431 | Event pipeline |
| SCENE-GRAPH.md | Implemented | 29,606 | Scene graph design |
| MAP-ANALYSIS.md | Implemented | 20,382 | Map ingestion design (AI, mejora futura) |
| HYBRID-SHADOW-GEOMETRY.md | Implemented | - | Hybrid manual+IA walls/vision/fog (canon) |
| FOG-AND-VISIBILITY.md | Implemented | 15,433 | Fog of war design |
| WALLS-AND-LINE-OF-SIGHT.md | Implemented | 21,246 | Walls/LoS design |
| LIGHTING-SYSTEM.md | Implemented | 28,550 | Lighting design |
| ASSET-SYSTEM.md | Implemented | 19,374 | Asset management design |
| 2D-TO-3D.md | Implemented | 34,685 | 2D to 3D conversion |
| OWLBEAR-REFERENCE.md | Implemented | 11,965 | Owlbear rodeo reference |
| DM-DASHBOARD-VTT.md | Implemented | 18,230 | VTT UI design |
| CONTEXT-SYSTEM.md | Implemented | 31,857 | Context hierarchy |
| SESSION-SYSTEM.md | Implemented | 34,042 | Session management |
| WORLD-STATE.md | Implemented | 34,025 | World state design |
| SECURITY.md | Implemented | 22,713 | Security model |
| TESTING.md | Implemented | 26,779 | Test strategy |
| PERFORMANCE.md | Implemented | 23,816 | Performance targets |
| INGESTION-AND-LORE.md | Implemented | 31,602 | Lore ingestion |
| DATA-MODEL.md | Implemented | 25,637 | Data model |
| DATA-DIRECTORY.md | Implemented | 25,501 | Data directory layout |
| AGENTS.md | Implemented | 23,098 | Agent specification |
| AGENTS-SYSTEM.md | Implemented | 26,021 | Agent system design |
| DM-CONTROLLER.md | Implemented | 27,942 | DM control design |
| DM-SUPER-ADMIN.md | Implemented | 17,449 | DM admin design |
| DICE-SYSTEM.md | Implemented | 11,957 | Dice rolling |
| CHARACTER-STATS.md | Implemented | 7,590 | Character statistics |
| CHARACTER-PERSISTENCE.md | Implemented | 9,331 | Character storage |
| CAMERA-SYSTEM.md | Implemented | 10,652 | Camera controls |
| ENVIRONMENT-SPEC.md | Implemented | 17,436 | Environment design |
| PLAYER-VIEW.md | Implemented | 8,624 | Player client design |
| ROADMAP.md | Implemented | 22,082 | Development roadmap |
| MVP-PLAN.md | Implemented | 40,501 | MVP plan |
| E2E-TEST-PLAN.md | Implemented | 14,271 | End-to-end test plan |
| FIX-PLAN.md | Implemented | 25,759 | Known fixes |
| SETTING-INGESTION.md | Implemented | 22,268 | Setting import |
| DM-NOTEBOOK.md | Implemented | 13,599 | Notebook feature |
| SESSION-MANAGEMENT.md | Implemented | 10,115 | Session lifecycle |
| PLAN-TOKENS-TABLERO.md | Implemented | 10,842 | Token/board plan |
| PLAN-UI-RESPONSIVE.md | Implemented | 7,330 | Responsive UI plan |
| FOG-OF-WAR.md | Implemented | 10,836 | Fog of war (alt) |
| IMPLEMENTATION-STATUS.md | This File | - | Living status doc |
| AI-3D-ENVIRONMENTS.md | Implemented | 4,570 | AI 3D environments |
| README.md | Implemented | 2,162 | Project readme |
| 3D-RENDERER.md | Stub | 118 | Placeholder |
| ARCHITECTURE.md | Needs Update | 30,328 | Lags behind decisions |

---

# 6. Phase Roadmap Status

Reference: `ROADMAP.md` (22,082 bytes)

| Phase | Name | Status | Notes |
|-------|------|--------|-------|
| 0 | Foundation | Implemented | Project structure, config, DB init |
| 1 | Campaign Core | Implemented | CRUD + export + import roundtrip (remap de refs) |
| 2 | Character System | Partially | Models + UI exist, relationships incomplete |
| 3 | Session System | Partially | Models + UI exist, session flow partial |
| 4 | DM Control | Implemented | Dashboard VTT: status, iniciativa, transiciones, recap, notas, dados, TTS |
| 5 | Scene System | Implemented | `scene_routes` + SceneRenderer + escena auto-creada al subir BG |
| 6 | Renderer | Implemented | R3F dentro de apps/dm (SceneRenderer/PlayerView); apps/renderer placeholder |
| 7 | 2D to 3D | Implemented | Escena 3D desde mapa 2D: walls, items, fog, glow |
| 8 | Narrative Engine | Partial | Routes exist, AI integration basic |
| 9 | Event Pipeline | Partial | Event bus exists, extraction partial |
| 10 | Recap System | Implemented | Generación por IA + el recap queda guardado en la sesión (`sessions.ai_recap_json`) y sobrevive a recargar |
| 11 | Memory System | Implemented | `memory_routes` + tiers + 10 tests e2e |
| 12 | AI Agents | Partial | 8 agentes reales en `core/agents/` (orchestrator, context manager, ingestion, session processor, lore, world state, recap, scene) + 8 endpoints; `process-session` deja los eventos PROPOSED en la DB; falta que lore/narrate/recap persistan y el wiring del flujo |
| 13 | DM Voice Input | Not Started | No code |
| 14 | Voice Recap | Implemented | TTS completo: `tts_routes`, panel UI, 10 tests e2e |
| 15 | Atmosphere System | Not Started | No code |
| 16 | Media System | Implemented | Audio ambience completo: `Scene.audio_path` (upload/player DM y jugador) + **ambient mixer por escena** (Fase audio 0–6, CC0/LFS): canal `ambience`, selector medieval/sci-fi/combat/suspense/campaign, capas combat+suspense con ducking, sincronizado DM→jugador vía `settings_json.audio`. **Pistas subidas por el usuario (2026-11-18)**: input `audio/*` en `AudioSettingsMenu`, catálogo local IndexedDB + publicación al servidor (`POST/DELETE /campaigns/{id}/audio/tracks`), `settings_json.audio.custom_tracks`, `AmbientMixer.playCustom`; la pista publicada suena en el jugador con prioridad sobre la escena. Handouts implementado completo (backend + panel DM + panel jugador) |
| 17 | LAN Mode | Partial | **Seguridad HECHO 2026-10-21**: la superficie de la campaña pide rol DM (partes 1 y 2). Las **escrituras** son del DM (401 sin token, 403 con token de jugador): personajes y NPCs, misiones, cuaderno, documentos, relojes, sesiones, subidas, marcadores, bus de eventos, TTS, escenas, habilidades, players/maps/assets y la campaña misma (crear, editar, borrar, importar, bulk, invite-code). Las **lecturas** siguen abiertas (el lore ya era legible sin token) y el jugador conserva su superficie: usar habilidad, tirar dados, pedir luz, mover el token y **escribir sus propias notas** (el `PUT` del personaje acepta `player_notes` sin token; cualquier otro campo, 403). Tests: `test_la_superficie_de_la_campana_es_del_dm` (36 rutas) + `test_el_jugador_solo_puede_escribir_sus_notas`. **Invite LAN HECHO**: el menú de invitación muestra los links que el DM puede compartir —el de esta máquina y los de la red local, que reporta el backend (`GET /api/network/ips`, solo DM)—: con `localhost` el link copiado no le servía a nadie de la mesa. **Script LAN HECHO**: `npm run dev:lan` (vite `--host 0.0.0.0`): con `npm run dev` vite escucha solo en localhost y el link con la IP de la LAN no lo alcanzaba nadie. El backend no se expone: el trafico del jugador entra por el proxy del frontend (que ademas tiene `ws: true`, para el WebSocket del POV). **Playtest remoto HECHO (P0 + el link fijo de P1)**: `npm run build:prod` + `npm run serve:prod` (el `vite preview` con el mismo proxy que el dev server) + `npm run playtest` (un comando: build, backend, frontend de produccion y el recordatorio del tunel). Para remoto nunca el dev server: vite manda cientos de modulos sin bundlear. **Link fijo HECHO**: la ruta `/join` (`apps/dm/src/pages/JoinRedirect.tsx`) + `GET /api/campaigns/active-invite` resuelven la campaña **abierta al público**, que el DM abre con el interruptor del menú de invitación (`PUT /api/campaigns/{id}/public-join`, solo DM, y **una sola partida abierta a la vez**). El link de Discord es siempre `https://<dominio>/join`: el host no cambia, el código sí. **Watchdog del WS HECHO**: el WS del DM reconectaba con un intervalo fijo de 1 s y el del jugador atado al poll (cada 2 s para siempre) → una red inestable martillaba el túnel. Ahora los dos usan el mismo backoff (1 s, 2 s, 4 s, 8 s, tope 15 s; `apps/dm/src/lib/wsBackoff.ts`) y el dashboard del DM muestra el estado de la conexión ("En vivo" / "Reconectando..."). **Cache de assets HECHO**: `/api/static` responde `Cache-Control: no-cache` (el nombre del archivo no cambia al re-subir, así que un cache largo serviría la versión vieja; con `no-cache` el ETag da un 304 sin volver a bajar el archivo). **Rate limit HECHO**: token bucket por IP real en las rutas `/api/*` (30 req/s, ráfaga 60; `ROLEITO_RATE_LIMIT_RPS` / `_BURST`) → un scanner se frena con 429 y el DM (loopback sin proxy) nunca se frena. Plan: `docs/engineering/PLAN-PLAYTEST-REMOTO.md`. **Sin dominio, todo gratis HECHO**: `npm run playtest` levanta tambien el tunel y copia la URL al portapapeles (`scripts/tunnel.mjs`). Tres opciones, medidas con el juego andando: **Tailscale Funnel** (gratis, URL **fija** → el link `/join` no cambia nunca, cuenta gratis), **Cloudflare quick tunnel** (gratis, sin cuenta, el WS del POV pasa ✓, URL efimera) y **tunnelmole** (`npx`, cero instalacion, pero **no** proxea el WebSocket → el POV cae al sondeo). El menu de invitacion avisa cuando el host es efimero ✓. **Bug encontrado y arreglado**: el host check de Vite (5.4+) respondia **403** a los hostnames del tunel → el jugador no veia la pantalla; `apps/dm/vite.config.ts` ahora permite los hosts de los tuneles (`allowedHosts` ✓). Falta (del lado del DM): probarlo con dos maquinas en ciudades distintas |
| 18 | Multiplayer Sync | Not Started | No code |
| 19 | Immersive Features | Not Started | No code |
| 20 | Advanced 3D | Not Started | No code |

---

# 7. Key Observations

## Plan de modularización: EJECUTADO POR COMPLETO (2026-10-16/17)

La directiva de ingeniería obligatoria (`ROLEITO_GUIA_MODULARIZACION_ARQUITECTURA.md`) se ejecutó con su plan de fases (`engineering/DIAGNOSTICO-Y-PLAN-MODULARIZACION.md`): **las 11 fases (0 a 10) cerradas**, cada una como un commit con CI verde. Antes de arrancar la siguiente fase había que tener la anterior commiteada y verde; se respetó.

| Fase | Qué hizo | Resultado medido |
|---|---|---|
| 0 | `staticUrl` unificada | 8 copias → 1 (`lib/staticUrl.ts`) |
| 1 | Tipos duplicados contra `api.ts` | `MyChar`/`PlayerToken`/`Spell`/`InventoryItem`/`Session` eliminado |
| 9 | Limpieza de `.gitkeep` huérfanos | `core/scenes/` (plural) y 6 `.gitkeep` fuera |
| 2 | `DmDashboard` por dominios de presentación | `DmDock`, `DmCommandPalette`, `DmContextMenus`, `useToastQueue`; **3830 → ~3100 líneas** |
| 2-bis | `useAnchoredMenu` unifica el shell de los 4 menús | un solo mecanismo de posicionamiento y cierre |
| 3 | `DmDashboard` → hooks | `useSceneGraph`, `useWallDetection`, `usePortals`, `sceneWorld` |
| 4 | `PlayerView` → hooks + componentes | `usePlayerSync` + `PlayerPanels`; **1930 → ~1600 líneas** |
| 5 | `SceneRenderer` recibe cálculos + fix de oclusores | ya no importa `buildOccluders`/`extractFogRegions` |
| 6 | `character_routes.py` por dominio | **821 → 273 líneas**; + `ability_routes.py`, `upload_routes.py`, `services/` |
| 7 | Helpers de assets a `services/assets.py` | `ASSETS_DIR` con **una sola definición** (5 copias → 1) |
| 8 | Conflicto `wall_detection` | módulo muerto **borrado** (era inalcanzable, no duplicado) |
| 10 | Tests de hooks y componentes | vitest 133 → **166** |

**Bugs reales que el plan destapó** (los tres estaban en producción, ninguno era hipotético):

1. **Las puertas no bloqueaban luz** (`lightOcclusion.ts:46`): el oclusor de una puerta se empujaba con los puntos normalizados sin convertir a coordenadas de mundo, así que caía en 0..1 pegado al origen. Fix `732de02`.
2. **El import de campaña nunca copiaba los assets al destino**: los bytes se escribían en la carpeta de la campaña **origen** y las columnas apuntaban ahí, así que borrar el origen rompía la campaña importada. Lo tapaba un test verde por el motivo equivocado (comparaba el prefijo del path, no la reescritura de campaña). Fix `9c15682`.
3. **Los menús anclados no cerraban al click afuera** (`useAnchoredMenu`): el selector se armaba con `closest('...')` embebido y después se pasaba a `target.closest(selector)` → `SyntaxError` en cada click. Escape sí cerraba, por eso nadie lo notaba. Fix `13e1b87`.

**Deuda que el plan dejó abierta** (todo anotado en la sección 6 del plan): **TODA CERRADA** (2026-10-20) — visión por token (`engineering/PLAN-VISION-PERCEPCION.md`, transporte en `51b790c`), cap de 8 MB en export/import (el cap sigue, pero al importar de esta máquina el asset que no viajó se copia a la campaña destino), `__init__.py` faltantes en `core/{canon,events,memory,world}`, `HudPanel` sin test unitario (`components/HudPanel.spec.tsx`, jsdom) y el append redundante de `detect-walls` (el endpoint ya no escribe: devuelve la propuesta y el frontend guarda el grafo al aprobar).

**Al planificar la visión apareció algo más grande que el bug anotado**: la niebla manual del DM **no le oculta nada a los jugadores**. `FogOverlay` pinta por `zIndex` ascendente y toda la visión del jugador va a `zIndex: 1000` contra el `0` de la niebla del DM, así que la visión la perfora siempre. Los e2e de niebla (`F2`/`F3`/`F4`) verifican que el dato viaje, no que bloquee. Está dentro del plan de percepción, que reemplaza la composición por una máscara única calculada en el worker.

**Verificación**: lint 0 errores · typecheck limpio · vitest 166 · pytest 93 · e2e verde en todos los specs tocados. 22 commits, todos con CI verde.

## Strengths
- Extensive documentation covering all major systems
- Backend has solid CRUD for all core entities
- DM dashboard has comprehensive page structure
- Event bus architecture is in place
- Database migrations system works
- AI/TTS infrastructure decoupled

## Gaps
- Import/export **completo**: cubre entidades core + VTT + assets binarios (base64 ≤8MB, refs re-absolutizadas) + `asset_rows` (metadatos de Asset) + dice_rolls + combats + combat_combatants + quests + campaign_calendars + progress_clocks, con remap de IDs (scene/char/npc/combat)
- Refs internos de `items_json` **remapeados**: `metadata.attachedTo` (luz → scene_characters) y portales/zonas (refs intra-escena, sin remap necesario) tras import
- Real-time sync (WebSocket) **implementado**: `/api/ws/invite/{code}` (room por campaña) empuja revisión tras mutaciones player-visible (scene sync/items/characters/move, character/npc PUT); PlayerView escucha push con fallback de polling 16ms solo si el WS no conecta. DM dashboard sigue polling 100ms (no cubierto)
- `apps/player` / `apps/renderer` placeholders (vista jugador vive en apps/dm por decisión AGENTS.md)
- AI agents: los 8 agentes del MVP **existen y son código real** (`core/agents/`), no stubs, y los 8 tienen endpoint HTTP (`/agents/ingest`, `/agents/world-state`, `/agents/scene` incluidos) con tabs en el panel de agentes de la UI. `process-session` **propone los eventos de la sesión en la DB** con `status = PROPOSED` (el DM los aprueba con `PUT /events/{id}`), como hace `/narrative/parse`, y normaliza las notas con Ingestion antes de procesarlas. El orchestrator **recibe la DB y arma el contexto de la campaña** (personajes, NPCs, lugares, misiones y los últimos eventos) para sus sub-agentes, y su `full_pipeline` es **el flujo del producto** (`docs/AGENTS.md` §104): sesión → world state → recap (el recap continua el de la sesión anterior). El pipeline **deja los eventos PROPOSED por el mismo camino** que `/agents/process-session` (`core/agents/proposals.py`) y el panel tiene el botón "Procesar y resumir" que lo corre. El recap **queda guardado en la sesión** (`sessions.ai_recap_json`). Lo que falta: las rutas de lore/narrate/recap no exponen el pipeline. El recap del `full_pipeline` **ya se persiste** en la sesion (`sessions.ai_recap_json`, mismo formato que `/agents/recap`): antes el boton "Procesar y resumir" lo generaba y lo perdiа, y el jugador no lo veia nunca. Lore y narrate **no persisten a propósito**: son consulta y generación, no estado (el recap sí es estado y ya se guarda). **Contexto DM→IA (2026-12-28, `docs/PLAN-AGENT-CONTEXT.md`, fases 0-4 hechas)**: canon estricto (solo CANON/APPROVED, fail-closed), `Scene.notes` llega al Scene Agent via `scene_id`, `DMNotebook.ai_context` opt-in alimenta al Lore, ficha con race/class/location + handouts visibles al jugador, y tool `buscar_en_historia` sobre `core/memory` (solo canon). `player_notes`/notas del jugador nunca entran.
- **RAG local de campaña (2026-12-29)**: búsqueda híbrida 100% local y sin API key en `core/agents/retrieval*.py` — FTS5/BM25 + RapidFuzz (corrección de typos tipo Ignatus→Igantus) + stemming + conceptos RPG + n-gram TF-IDF + sqlite-vec/FastEmbed + RRF + FlashRank + grafo NetworkX (camino más corto y expansión 1-hop). Endpoint `POST /campaigns/{id}/agents/search` (`require_dm`) + `GET .../search/capabilities`; deps opcionales en `backend/requirements-rag.txt` con degradación elegante y warmup en thread al boot (`ROLEITO_SKIP_RAG_WARMUP=1` lo apaga, lo usan los tests). Invariantes: `player_notes`/`Player.notes` nunca se indexan, eventos solo CANON/APPROVED salvo `include_non_canon`, matches puramente vectoriales sin ancla léxica exigen similitud ≥0.55 (`MIN_VEC_ONLY_SIM`, los embeddings densos dan ~0.3-0.5 aun sin relación). Modelo `SessionLogEntry` + CRUD `/campaigns/{id}/sessions/{sid}/log` (bitácora timestamped por sesión, indexada como `session_log`) y `WikiPage` + CRUD/import `/campaigns/{id}/wiki` (markdown/txt/html/docx/pdf vía markitdown, siempre `REFERENCE` — nunca canon). UI: `DMAssistant` con modo Local/IA + presets de setting + badges de capabilities + import de wiki; `SessionLogHud` (selector de sesión, categorías, importancia, editar/borrar con `ConfirmModal`); `SceneNotesHud` reescrito (editar/guardar/cancelar, historial de versiones en sesión, limpiar con `ConfirmModal`). Tests: `backend/tests/test_retrieval.py` (17) cubre auth/scoping/privacy/canon/chunking/typos/conceptos/grafo/wiki-import.
`SceneNotesHud` pasó de textarea único a **múltiples notas timestamped por escena**: modelo `SceneNote` + CRUD `/campaigns/{cid}/scenes/{sid}/notes` (`scene_note_routes.py`, escrituras con `require_dm`, scoping por campaña), indexadas en el RAG como `scene_note` vía `collect_campaign_docs`, y el HUD lista/crea/edita/borra entradas (borrado con `ConfirmModal`). `DMNotebookHud` ganó buscador (título+contenido), preview de contenido en la lista y borrado con `ConfirmModal` en vez de `confirm()` nativo (spec NB7 actualizado: el modal muestra el título de la nota, los locators usan `notebook-title`/`confirm-modal-confirm`). **VFX en submapas**: `ScaledVfx` ahora recibe `renderItems` y eleva el efecto con `surfaceHeightAt(from/to)` igual que los tokens — antes el VFX se dibujaba a altura de suelo y quedaba oculto detrás del submapa elevado. Tests: `test_scene_notes.py` (CRUD + scoping + auth), e2e `notebook.spec.ts` 8/8 y `vfx.spec.ts` 4/4.
- Grid auto-detection (Hough) diseñado, no implementado — grid manual + snap
- Audio ambience (Fase 16) **implementada**: `Scene.audio_path` con UI en SceneDetail (upload/quitar + player) y reproducción loop por escena activa en PlayerView (toggle 🔊/🔇, arranca tras gesto, swap automático al cambiar escena; broadcast WS incluido).
- **Ambient mixer por escena (audio Fases 0–6, 2026-11-18) implementado**: canal `ambience` nuevo (`audioSettings.ts`, default 0.6, efectivo `master * ambience`) independiente de `weather`/`dice`; `AmbientMixer` Web Audio (gain ramps, sin crossfade engine, patrón `vfxSound.ts`) con escenas `medieval`/`sci-fi`/`combat`/`suspense`/`campaign`. DM elige escena en `DmDashboard` (selector `ambient-scene`) y la publica en `settings_json.audio` (sin cambio de schema backend); el jugador la sigue en `PlayerView` fuera del poll 16ms y silencia sin sesión activa (join/personaje/WS). Combat y suspenso llevan capa `ambience` + `stinger`; los stingers bajan la música loop a ×0.3 y la restauran en `onended`. Registry `AMBIENT_TRACKS` con 480 assets CC0 (Kenney/Tallbeard/OpenGameArt) servidos por `/api/static/audio/...`, versionados con **Git LFS** (`.gitattributes` ya trae `*.ogg`/`*.wav`); `desktop.ini` excluido. Gate legal y atribución: `docs/audio/CREDITS.md`. Contrato, catálogo de licencias y cierre de fases: `docs/audio/AMBIENT-AUDIO-PLAN.md`. Unit: `ambientAudio.spec.ts` (11) + `audioSettings.spec.ts` (10) + `AudioSettingsMenu.spec.tsx`; suite 357/357. e2e no corrido localmente (webServer chocaría con los puertos 5173/8000 del usuario); CI corre la suite completa.
- **Pistas subidas por el usuario (2026-11-18) implementadas**: `AudioSettingsMenu` con input `audio/*` + lista elegir/publicar/quitar; catálogo local por usuario en IndexedDB (`customAudio.ts`, blobs + nombres) y publicación opcional al servidor (`POST/DELETE /campaigns/{id}/audio/tracks`, whitelist de extensión, archivos en `data/assets/<campaign>/audio/tracks/` servidos por `/api/static/`). Metadatos en `campaign.settings_json.audio.custom_tracks` —sin cambio de schema—, normalizados en `audioSettings.ts` (solo `src` con prefijo `/api/static/`). `AmbientMixer.playCustom` detiene loops de escena y toca la pista elegida; en el jugador una pista publicada tiene prioridad sobre la escena. Detalle y commits en `docs/audio/AMBIENT-AUDIO-PLAN.md` §9.
- Weather/FX atmosphere (Fase 15, parcial) **implementada**: `Scene.weather` (7 variantes sobre 3 componentes — lluvia Points 16-24 u/s, nieve Points, niebla Planes con textura radial; tint CSS por clima; las variantes son multiplicadores, ver la entrada de abajo) — switcher "Clima" en DmDashboard (junto a lighting), render en SceneRenderer (DM + PlayerView + SceneDetail), entra en revision/snapshot → broadcast WS; migraciones `scenes.weather` + `scenes.weather_intensity` en database.py. OJO: la lluvia pasó de LineSegments a Points porque con cámara casi cenital un segmento vertical de 1px se escorza y "flota"
- Intensidad de clima **implementada**: `Scene.weather_intensity` (Float, default 1.0, 0.25×–4×) con slider en el dashboard DM (debounce 250ms, feedback inmediato en `setActiveScene`); escala lluvia, nieve y niebla con el mismo `clampWeatherIntensity`; buffers de partículas alocados para el peor caso (intensidad máxima × variante más densa) porque `setDrawRange` solo recorta. Persiste por escena y llega al jugador vía snapshot
- Real-time sync (WebSocket) **implementado**: `/api/ws/invite/{code}` (room por campaña) empuja revisión tras mutaciones player-visible (scene sync/items/characters/move/PUT scene, character/npc PUT); `/api/ws/campaigns/{id}` para el dashboard DM (mata el polling 100ms). PlayerView escucha push con fallback de polling 16ms solo si el WS no conecta. Sin auth en el WS DM (mismo modelo que el WS de invite); solo emite el hash sha1 de 16 chars de `compute_player_revision`
- `ContextMenu` tiene `data-testid="context-menu"` — el locator por clase `div.fixed.z-50` quedó ambiguo cuando los dropdowns de clima y lighting pasaron a `position: fixed` (aparecen antes en el DOM)
- **Fuego colocable implementado**: `LightMetadata.fx: 'flame' | 'embers'` + `fxRadius` (fracción del alto del mapa). El DM lo elige en el toolbar de "Luz (colocar)" — chips `—` / 🔥 / ✨ y un slider de radio que solo aparece con fuego. El render es el MISMO `FireParticles` del status `burning` de un personaje, replicado N veces en un círculo que el DM posiciona con clic. Tres uniforms propios para poder ajustarlo sin tocar el personaje ardiendo: `uSway` (apertura lateral), `uThickness` (grosor del punto) y `uScale` (que arrastra alto y tamaño a la vez, por eso los otros dos existen). `withLight={false}` porque estas luces ya traen su propio PointLight. Renderiza en `SceneRenderer` y no en `ItemRenderer` (evita ciclo de imports). Tests: e2e `E-l5` (roundtrip de `fx`/`fxRadius`) y `E-l6` (el DM elige 🔥 y el item colocado lo guarda); unit en `light.spec.ts` de que el default del radio cae dentro del rango del slider
- **Variantes de clima implementadas**: `WEATHER_META` pasó de 3 entradas a 7 (`rain`/`rainDrizzle`/`rainStorm`, `snow`/`snowBlizzard`, `fog`/`fogDense`). Las 3 ids viejas quedan con multiplicadores 1 porque hay escenas guardadas con esos strings. Las variantes no son shaders nuevos: cada familia tiene un `kind` y tres multiplicadores (`speed`/`density`/`grain`) sobre el mismo componente. OJO: en niebla `density` es opacidad y `grain` es tamaño de blob, no cantidad de partículas — por eso se llama `density` y no `count`. El menú agrupa por tipo con encabezados, NO con submenús anidados: un submenú real sería `hover()` y en táctil no abre (prioridad 4 del roadmap). Tests: e2e `W5` (los tres encabezados, tres variantes de familias distintas que persisten con su propio id, y `rain` viejo sigue funcionando)
- **Bug corregido (variantes)**: `N_RAIN_MAX`/`N_SNOW_MAX` se alocaban solo para `N × WEATHER_INTENSITY_MAX` y no por la densidad de la variante, así que el `Math.min` se comía el multiplicador en silencio — la ventisca a 4× pedía 1920 partículas contra un tope de 1280 y perdía un tercio de la diferencia sin avisar. Ahora el tope lleva `MAX_VARIANT_DENSITY` (2.4) adentro. **Tensión conocida**: si se agrega una variante con densidad > 2.4, o se sube `MAX_VARIANT_DENSITY`, el buffer queda corto y el recorte vuelve a ser silencioso. El bucle de `useFrame` itera en JS, no en la GPU: el peor caso es ~5000 partículas por frame.
- Fase 15 cerrada: nieve fina (`snowFlurry`, espejo `rainDrizzle`) + filtros ya cubiertos (tint por preset, filtros audio, multiplicadores, slider intensidad); voice input DM con dictado (fase 13 slice) y media (16) siguen verdes
- Handouts **fase 1 implementada** (entrega): tabla `handouts` (title, content, `image_path` absoluto bajo `data/assets/{cid}/handouts/{hid}`, `visible_to_players`), `backend/handout_routes.py` (CRUD + upload/clear de imagen, cada mutación con `broadcast_revision`), `api.handouts` y panel DM `HandoutPanel.tsx` (botón 🗂, crear/editar, 👁 visibilidad, subir/quitar imagen, borrar)
- Handouts **fase 2 implementada** (lectura): `PlayerHandoutPanel.tsx` en `PlayerView` (botón 🗂, cards colapsables, texto con `whitespace-pre-wrap` e imagen servida por `/api/static` con URL firmada), recarga al abrir + `⟳ Recargar` + refetch cuando el DM muta. Para que el push sirva, `compute_player_revision` (`backend/routes.py`) ahora incluye los handouts en el hash: sin eso el WS empujaba una revisión idéntica y el panel nunca se enteraba. e2e `H4` (lee visible, no ve el oculto, imagen) y `H5` (aparece sin recargar)
- Lección e2e: el dashboard DM tiene **2** `input[type=file]` (fondo + handouts), así que un selector `input[type=file]` es ambiguo — anclar por `data-testid`
- Bug corregido: `DELETE /api/campaigns/{id}` (y `bulk-delete`) solo borraba las tablas viejas — quests, handouts, combats+combatantes, calendario, relojes, player_fog y light_requests quedaban **huérfanos** en la base. Ahora los purga (test `test_delete_campaign_purges_children`), y después también `abilities` + `character_abilities` (ver la entry de abajo)
- **Catálogo de habilidades implementado (C1)**: `spells_json` era un blob JSON por ficha — la misma habilidad duplicada en cada personaje, sin FK para colgarle icono ni efecto, y sin manera de que dos personajes sepan la misma. Ahora `abilities` es el catálogo de campaña y `character_abilities` (PK compuesta `entity_type`/`entity_id`/`ability_id`, mismo patrón que `SceneCharacter`) dice quién sabe qué. El backfill corre en cada arranque y **solo vacía la fila vieja si dejó al menos un enlace**: una fila que falle se reintenta sola en el próximo arranque y, sobre todo, lo que el DM borre después no resucita (el mecanismo es que `spells_json` queda `'[]'` una vez migrado). La respuesta y el PUT **conservan el nombre `spells_json`**, así que `PlayerView` no cambió y `CharacterSheet` solo ganó la sección "Catálogo de la campaña" con botón para aprender. `owners` (cuántas fichas la saben) alimenta el aviso de que editarla la cambia en todos los que la conocen — esa es la única sorpresa real de pasar de blob por ficha a catálogo compartido. Tests: `test_spells_es_un_catalogo_compartido`, `test_backfill_de_spells_json_legacy`, el extended de `test_delete_campaign_purges_children` y e2e `CS9`. Todavía no hay evento `ability_used` (C4)
- **Iconos de habilidades (C2)**: `Ability.icon` guarda **o** un slug de la paleta (`apps/dm/src/lib/abilityIcons.ts`, 26 emoji con etiqueta en español) **o** la ruta absoluta de una imagen subida — el mismo convenio que `Character.portrait_path`—; la migración `abilities.icon` corre en cada arranque. Las dos vías convergen en la misma fila: la paleta va por `PUT/DELETE /campaigns/{id}/abilities/{aid}/icon[/{slug}]` cuando la fila ya existe en el catálogo, y viaja en el propio `spells_json` cuando la habilidad está en la ficha, que es lo que hace que un conjuro recién agregado cree su fila con el icono sin pasar por un 404. La subida (`POST .../icon`) escribe en `data/assets/{cid}/abilities/{aid}/icon.<ext>` y **borra el archivo anterior antes de escribir**, así que cambiar de extensión no deja la vieja — cosa que sí hace el retrato, que fija `portrait{ext}`. `_replace_spells` (hoy `services.vida.replace_spells`) solo toca `icon` si la clave viene en el payload: un escritor que no la manda no apaga lo que ya estaba. Render: `abilityIconView` devuelve glyph, url o **null**, y null cae a la inicial del nombre — sirve para el vacío, para un path roto y para un slug que una versión futura de la paleta saque. Sin test de subida en pytest: `backend/tests/conftest.py` aísla la DB pero no `data/assets`, y escribir assets desde pytest es justo lo que esa regla evita (el e2e tampoco sube: solo paleta). Tests: `test_icono_viaja_con_el_catalogo`, e2e `CS10`
- **Borrado de habilidades**: `DELETE /campaigns/{id}/abilities/{aid}` saca la fila del catálogo **y** a todas las fichas que la saben, porque no hay forma de quitarla de una sola ficha por esa vía — eso es la `x` de la fila de la ficha, que solo desaparece el enlace y deja la fila (huérfana, visible después en el catálogo hasta que alguien la borre con 🗑). Enlaces primero y fila después, **mismo orden que el purge de campaña**, y el archivo del icono se va con la fila solo si vive bajo `data/assets` (lo creamos nosotros). La confirmación es un **modal centrado** — un portal a `document.body`, porque `HudPanel` tiene `backdrop-filter` y eso convierte al panel en containing block: un `fixed inset-0` adentro quedaría atrapado en la caja de la ficha — y no un `confirm()` del navegador. Su aviso distingue tres casos y los tres son reales porque la fila solo aparece cuando **esta** ficha no la sabe, o sea que `owners` son siempre fichas ajenas: 0 = huérfana y aviso genérico, 1 = "La sabe 1 ficha: le desaparece", >1 = "La saben N fichas: desaparece de todas". El caso `owners === 1` lo descubrió el e2e: el test esperaba "2 fichas" con una sola ficha que la sabía y el mensaje salía genérico, o sea que el DM no se enteraba de que le iban a borrar el conjuro a otro. Cancelar cierra el modal sin tocar nada, y el e2e lo prueba antes de confirmar. Tests: `test_delete_ability_borra_catalogo_y_enlaces`, e2e `CS11`
- **Botón "Usar" de habilidades (C3)**: la pestaña Hechizos de `PlayerView` ganó un botón `Usar` por habilidad que descuenta `cost_pm` de `current_pm` por el mismo PUT de ficha que ya usaban las notas — el back no se tocó, el efecto observable de esta etapa es la ficha del jugador. La barra `StatBar` de PM ahora se muestra también en esa pestaña (antes solo vivía en Stats), así que el descuento se ve sin cambiar de pestaña, y la respuesta del PUT es la que refresca `myChar`. Dos guardas: `disabled` cuando `cost_pm > pm` (el click ni llega al back) y `usingSpellId` contra doble click mientras viaja el PUT; `Number.isFinite(cost)` frena un costo mal formado antes de escribir un `current_pm` NaN. El evento `ability_used` hacia el World State todavía no existe: es C4. Tests: e2e `PV12` (8→5→2 con dos clics, el tercero queda deshabilitado, y `current_pm == 2` leído del back, no del DOM)
- **Evento `ability_used` (C4)**: usar una habilidad ya existe como dato, no solo como PM descontado. `POST /campaigns/{cid}/abilities/{aid}/use` recibe `{character_id}` y en **una sola transacción** valida que la ficha exista (404), que la sepa (`character_abilities`; 400 "no sabe"), que alcancen los PM (400 "PM insuficientes"), descuenta `current_pm` y crea el `Event`. El evento nace **CANON** (EVENT-SYSTEM.md §57, auto-canon de bajo impacto — un hechizo no es lore y no debería frenarse en la cola de review del DM), cuelga de `campaign.current_session_id` y `core/world/engine.py::_apply_event` aprendió a aplicarlo: `_touch_entity` deja a la ficha activa y el id entra en `applied_events` (el append es previo al dispatch, así que el evento se aplica aunque la rama no exista — la rama le da semántica). **Tensión conocida**: `Event.session_id` es NOT NULL — sin sesión activa la transacción gasta PM igual y la respuesta trae `event_id: null`, o sea que el uso queda sin rastro hasta que el DM abra una sesión. El frontend pasó del PUT directo de PM (C3 lo hacía por el mismo PUT de las notas) al endpoint: PM y evento salen de la misma transacción, o los dos o ninguno. Tests: `test_use_ability_gasta_pm_y_deja_evento_canon_en_world_state` corre el motor **directo** y no `GET /world-state` (ese endpoint guarda un snapshot en `data/snapshots` y en pytest eso ensucia el repo); `test_use_ability_valida_pm_aprendizaje_y_existencia` (PM corto, ficha que no la sabe, habilidad/ficha de otra campaña); PV12 extendido arranca una sesión y verifica que los dos clics dejen 2 eventos `ability_used` CANON con el `actor_id` y la sesión correctos
- **Pack base de habilidades (F1)**: catálogo estático de 36 entradas en `backend/base_abilities.py`, una por tipo de `VfxType` (`fire`, `flamethrower`, `ice`, ...), con clave lógica `base-*`, nombre, descripción, nivel, coste PM, icono y `vfx_type`. `seed_base_abilities(db, campaign_id)` inserta solo las filas que faltan (idempotente por `vfx_type` dentro de la campaña); corre al crear campaña y en `init_db` para las campañas ya existentes. El `id` de la fila lo genera la DB: `abilities.id` es PK global, así que un id fijo `base-fire` chocaría en la segunda campaña (test `test_vfx_type_viaja_en_catalogo_y_en_ficha` lo reprodujo con `UNIQUE constraint failed`). `ROLEITO_SKIP_SEEDS=1` lo salta, igual que los DMs/campañas demo, para no ensuciar pytest. Test: `test_pack_base_de_habilidades` (36 filas, nombres y `vfx_type`, re-seed = 0). El disparo automático del VFX se cerró en F3/F4 y el botón «Agregar pack base» para campañas viejas en F5
- **F2 — `vfx_type` en el catálogo (F2)**: columna nueva en `abilities` (migración `ALTER TABLE ... ADD COLUMN vfx_type TEXT`, nullable) y campo opcional en `api.Spell`. `spell_payload` lo devuelve y `replace_spells` lo respeta **solo si la clave viene en el payload**: una ficha vieja que guarda nombre/coste no le borra el efecto a la fila compartida. El seed del pack base lo escribe; los hechizos creados a mano siguen en `null` hasta que el DM elija efecto. Tests: `test_vfx_type_viaja_en_catalogo_y_en_ficha` (PRAGMA de columna, payload en `GET /abilities`, persistencia al guardar la ficha). Gates: lint 0 errores/52 warnings, typecheck limpio, vitest 358/358, pytest 193/193
- **F3 — VFX automático al usar habilidad (F3)**: `POST /campaigns/{cid}/abilities/{aid}/use` acepta `from_pos`/`to_pos` opcionales y, si `Ability.vfx_type` no es null, emite por WS el **mismo** mensaje `{"type":"vfx", ...}` que el panel del DM (`routes.py:place_vfx`). No se inventó un formato nuevo: `usePlayerSync` y el listener de `DmDashboard` ya lo renderizan en jugador y DM, con el filtro de eco local para no duplicar. `PlayerView` manda la posición del token propio (`wasdTargetRef` o `data.characters`); sin posición el back cae a `[0, 0.6, 0]`. Las habilidades sin `vfx_type` siguen gastando PM y dejando `ability_used` sin efecto visual. Tests: `test_usar_habilidad_emite_vfx_por_ws` (RED→GREEN; filtra los `revision` que `broadcast_revision` emite por el mismo manager). Gates: pytest 194/194, lint 0/52, typecheck limpio, vitest 358/358, e2e `player-view.spec.ts` 17/17
- **F4 — e2e del camino VFX y specs adaptadas al pack base (F4)**: `VFX4` en `tests/e2e/vfx.spec.ts` entra al POV con `base-fire` enseñada, cliquea «Usar» y afirma por WS `{"type":"vfx","vfx_type":"fire","from":[1,0.6,2],"to":[1,0.6,2]}`; además afirma **cero** POST a `/invite/{code}/vfx`, o sea que la paleta manual no se dispara. F1 hace que cada campaña nueva nazca con 36 habilidades: CS7/CS9/CS10/CS11 de `character-sheet` reventaban por `strict mode` y por contar el catálogo como si estuviera vacío. Se ajustaron para identificar la fila propia por `id` o por `5 PM`, sin tocar el comportamiento del catálogo compartido. Gate real: e2e full **298 passed / 1 skipped** (12.8 min), `vfx` 4/4, `character-sheet` 12/12
- **F5 — pack base para campañas viejas y export/import de habilidades (F5)**: `POST /campaigns/{cid}/abilities/base-pack` reutiliza `seed_base_abilities` (idempotente por `vfx_type`) y devuelve `{"added": N}`; la ficha ganó el botón «Agregar pack base» al lado de «+ Agregar conjuro», que recarga el catálogo compartido. El bundle de export/import ahora incluye `abilities` (con `vfx_type`, `icon`, `audio_path`) y `character_abilities`: el import genera **ids nuevos** para las habilidades (`abilities.id` es PK global, reutilizar el id de origen chocaría) y reescribe los enlaces con el `id_map` de personajes/NPCs y el mapa de habilidades. Sin esto, una campaña exportada perdía las 36 habilidades base, los conjuros aprendidos y el efecto visual. Tests: `test_agregar_pack_base_a_campana_vieja` (36 → 0 re-seed), `test_export_import_preserva_abilities_y_quien_las_sabe` (id nuevo, `vfx_type` e icono intactos, enlace reescrito), e2e `CS12` (vacía el catálogo por API, cliquea el botón y ve 36 filas). Gates: pytest 196/196, lint 0/52, typecheck limpio, vitest 358/358, e2e `character-sheet` CS12 1/1, e2e full **299 passed / 1 skipped** (13.1 min)
- **S4 — paths de assets confinados en import**: `asset_rel()` buscaba `data/assets` en cualquier posición y devolvía el resto con `..` incluido; `asset_abs()` hacía `os.path.join` sin validar, así que un bundle con `"path": "data/assets/../../x"` escribía fuera de `data/assets` y podía dejar columnas apuntando afuera. Ahora la forma relativa es canónica (prefijo como segmento completo, sin `..`, no absoluto POSIX), `asset_abs()` chequea `commonpath` contra `realpath(ASSETS_DIR)` y `rewrite_campaign_prefix()` valida entrada y salida. El import ignora el asset inválido (`except ValueError: continue`) en vez de 500 o escribir afuera. Tests RED→GREEN: `backend/tests/test_asset_paths.py` (9 tests, incluido el import con traversal). Gates: pytest 222/222, lint 0/52, typecheck limpio, vitest 358/358, e2e `C11`/`C13` verificado, docs consistency OK
- **Contacto — endpoint publico `POST /api/contact`**: formulario sin PIN con nombre/email/asunto/mensaje obligatorios, consentimiento sin pre-marcar, honeypot, 3 envios por IP/hora y `ROLEITO_CONTACT_MAX_PER_HOUR`. Guarda en `contact_messages` con ticket `ROL-...` y poda sola a los 90 dias (30 si `answered_at`). SMTP TLS es opcional: `ROLEITO_CONTACT_SMTP_ENABLED=1` + `ROLEITO_CONTACT_EMAIL`/`ROLEITO_SMTP_*` en `.env` (nunca en git); sin SMTP el ticket sigue probando el guardado. Tests RED→GREEN: `backend/tests/test_contact.py` (7). UI en `/contact` con avisos de conservación/destinatario/derechos, consentimiento sin pre-marcar, honeypot y modal con ticket tras el commit (sin acuse por correo); e2e `C01`-`C03`. Revision legal de abogado pendiente antes de publicar
- **Navegacion publica**: el footer deja los `href="#"` muertos: `Novedades`, `Documentación`, `Guía del DM`, `Preguntas frecuentes`, `Discord`, `Blog` y `Contacto` ahora son rutas reales (las cinco primeras con pantalla "En preparación"). La navbar de la landing gana Guía/FAQ/Contacto y el logo se corre a la derecha sin romper el responsive. "Ajustes" sigue en el dashboard: son preferencias locales de la consola, no del sitio publico
- **Guía del DM**: ruta publica `/guide` con manual en es/en: flujo de campaña, mesa VTT, canon aprobado, IA copiloto, seguridad real (PIN, 24 h, lockout, invitaciones 12 h, assets confinados) y límites (backup local, IA probabilística, revisión legal pendiente). No es dictamen legal; enlaza al formulario de contacto
- **Avisos legales y NOTICE**: `LegalPage` único con `kind` para `/terms`, `/privacy`, `/ai-notice`, `/content-notice` y `/credits`, textos es/en bajo `legal.*` y etiqueta visible de borrador con revisión legal pendiente. `NOTICE` se genera desde `docs/audio/CREDITS.md` y las dependencias reales; no inventa licencias. Footer y navbar pública enlazan las rutas. Publicación queda supeditada a abogado
- **Consentimiento versionado**: `CONSENT_VERSION = "2026-11-27"` se muestra en `/contact` y el backend valida `Literal["2026-11-27"]` en el payload e2e `C01`. Queda register de qué versión se aceptó; el texto legal definitivo aún requiere revisión
- **Derechos de datos del DM**: `GET /api/auth/me/export` devuelve perfil, sesiones y campañas reutilizando `export_campaign`; `DELETE /api/auth/me` pide `{"confirmation":"DELETE"}`, borra perfil y sus sesiones y deja las campañas compartidas intactas. Tests RED→GREEN: `backend/tests/test_dm_data_rights.py` (4). UI en Ajustes → Tus datos con descarga JSON y confirmación; `AuthContext` limpia token, perfil local y sesión. e2e `L1`–`L2` valida el JSON descargado, 401 en ambos tokens del DM borrado y campaña accesible. Gates: pytest 242/242, lint 0 errores/52 warnings, typecheck limpio, vitest 358/358, e2e `data-rights` 2/2
- **S3 — hardening de WebSocket**: `/ws/invite/{code}` y `/ws/campaigns/{campaign_id}` aceptaban cualquier `Origin` y loopaban `receive_text()` sin límite. Ahora `is_ws_origin_allowed()` valida el `Origin` del handshake contra `CORS_ORIGINS` o el mismo `Host` (caso túnel) y cierra con `1008` antes de registrar la sala; los clientes sin `Origin` (scripts) siguen entrando. `drain_ws()` descarta los frames con techo de 64 KB/mensaje (`1009`) y 200 frames/s (`1008`), y limpia la sala en `finally` (antes solo se limpiaba si `receive_text()` lanzaba `WebSocketDisconnect`). Tests RED→GREEN: `backend/tests/test_ws_security.py` (11 tests). Gates: pytest 213/213, lint 0/52, typecheck limpio, vitest 358/358, e2e `player-view` verificado, docs consistency OK
- **S2 — invite como credencial (rotación/expiración/revocación)**: `POST /campaigns/{id}/invite-code` ya rotaba el código; ahora además escribe `settings_json.invite_expires_at` (12 h por defecto, `ROLEITO_INVITE_TTL_HOURS`). `find_invite_campaign()` centraliza la validación en las 7 rutas públicas `/invite/{code}` (join, revision, reveals, assets, vfx, marker, WS) y `active-invite` también la aplica: código sin expiración (legacy) o vencido da 404 / cierre WS `4404`. `DELETE /campaigns/{id}/invite-code` (solo DM) revoca el código, quita la expiración y cierra `public_join`, así que el link fijo `/join` deja de resolver. Tests RED→GREEN: `test_rotar_invite_invalida_el_codigo_anterior`, `test_invite_expirado_no_abre_la_campana`, `test_codigo_legacy_sin_expiracion_no_abre_la_campana`, `test_revocar_invite_cierra_tambien_el_link_fijo`. Gates: pytest 202/202, lint 0/52, typecheck limpio, vitest 358/358, e2e `intro-lobby` 3/3, docs consistency OK
- **S5 — cierre masivo de sesiones**: `DELETE /api/auth/sessions` (solo DM) borra todas las sesiones de ese DM, incluida la que llama, y devuelve el número eliminado; no toca las de otros perfiles. `invalidate_all_dm_sessions()` pasa a devolver `rowcount`. UI: botón en Ajustes → Seguridad con confirmación; al confirmar se cierra la pestaña actual y vuelve a la landing. Tests RED→GREEN: `backend/tests/test_auth_sessions_bulk.py` (2). e2e `S5` con dos tokens: ambos quedan en 401 y el de otro DM sobrevive
- **S6 — URLs firmadas para assets privados**: los handouts antes se servían por `/api/static/<path>` sin control: cualquiera con el path veía la imagen, y el `<img>` del jugador no puede mandar `Bearer`. `services/assets.py` firma `path+exp` con HMAC-SHA256 (TTL 1 h) y expone `image_url` en `HandoutOut`; `AssetsStatic.get_response()` devuelve 403 si falta firma, está vencida o no coincide. El path firmado incluye el id de campaña, así que no sirve para otro documento. `HandoutPanel` y `PlayerHandoutPanel` usan `image_url` en vez de `staticUrl(image_path)`. Secreto en `ROLEITO_ASSET_SIGNING_SECRET` (o clave local en `data/asset_signing.key`, ignore). Tests RED→GREEN: `backend/tests/test_asset_urls.py` (4: sin firma, válida, expirada, path absoluto Windows) y `backend/tests/test_handout_signed_urls.py` (1). e2e `H2`/`H4` exigen `exp`/`sig` en el `src` **y** `naturalWidth > 0` (el `src` solo no prueba que la imagen cargue)
- **S7 — auditoría de dependencias no bloqueante**: job `audit` en `.github/workflows/e2e.yml` (`continue-on-error: true`) corre `npm audit --json` y `pip-audit --format json`, sube ambos como artifact `dependency-audit` con `if: always()`. No entra en `needs` de `test`: CI sigue verde con la deuda conocida (npm 6 high / 3 critical) y el reporte queda descargable. `checkout` sin `lfs: true`
- **S1 — lockout de PIN por IP real**: `register` y `login` usaban `request.client.host` como clave del lockout; detrás del proxy del frontend/Tailscale todos los visitantes llegan desde `127.0.0.1`, así que 5 intentos fallidos de uno bloqueaban el login a toda la mesa (y al DM). Ahora usan `client_key(request.headers, request.client.host)` de `rate_limit.py`: `CF-Connecting-IP`, si no `X-Forwarded-For`, si no el socket. El estado sigue en memoria (5 intentos / 5 min, se limpia solo); queda persistirlo y sumar la clave por perfil DM. Tests RED→GREEN: `test_lockout_por_ip_real_no_cierra_el_login_a_otro_visitante` y `test_cf_connecting_ip_gana_a_xff_en_el_lockout`. Gates: pytest 198/198, lint 0/52, typecheck limpio, vitest 358/358, e2e `login` 3/3, docs consistency OK
- **Quests live-sync** (mismo patrón que handouts, mismo bug de fondo): las quests no entraban en el hash de `compute_player_revision` y `quest_routes.py` no llamaba `broadcast_revision` en ninguna mutación → el WS empujaba una revisión idéntica, `applyRevision` salía por el early-return y el `PlayerQuestPanel` del jugador quedaba congelado hasta que tocaba ⟳. Ahora las quests entran en el hash, create/update/delete avisan por WS, y `PlayerQuestPanel` recibe `revision` y refetchea (`PlayerView` comparte una sola señal `panelRevision` entre quests y handouts). Tests: `test_quest_mutations_change_revision` (pytest) y e2e `Q3` (el DM crea y completa una misión por API; el jugador la ve aparecer y pasar a Archivo sin recargar)

- **Testing hygiene**: `backend/database.py` leía la **base de dev**: cada `pytest` dejaba ~21 campañas, escenas y personajes de prueba en la lista del usuario. Ahora `DB_PATH` sale de `ROLEITO_DB_PATH` y `init_db()` respeta `ROLEITO_SKIP_SEEDS`; `backend/tests/conftest.py` los setea antes de que se importe `database`, así que pytest corre contra una base propia en `%TEMP%` (48 tests, base de dev intacta). El skip de seeds también corta la copia de fondos y retratos a `data/assets/{cid}/`
- `scripts/purge_e2e_junk.py` concentra la purga de e2e (la que estaba embebida en `tests/global-teardown.ts`, que ahora la invoca). **Regla dura: nada se borra si no sabemos que lo creó un test.** Fuentes: el **registro** `%TEMP%/roleito-e2e-ids.txt`, que escribe `tests/fixtures/campaign-fixture.ts` con cada id de campaña/DM que crea (es lo único que sobrevive al borrado por API del fixture); filas presentes con nombre `E2E %` o `created_at >= --since`; y carpetas `data/assets/{uuid}/` huérfanas **solo** si su id está en el registro. `--report` inventaría la base partida en `[test]` / `[no test]` con conteos y tamaño
- Orden de borrado: los "hijos de hijos" (`character_abilities`, `scene_characters`, `combat_combatants`, `player_fog`, `map_markers`, `dm_notebook_versions`) van **primero**, mientras sus padres todavía existen; si borrás `scenes` antes, el subquery no matchea y quedan huérfanos. Verificar siempre con `PRAGMA foreign_key_check` (vacío = sano)
- **Iniciativa: duplicados distinguibles + turno visible en el POV (2026-12-28)**: duplicar una ficha y agregarla desde el mapa ahora crea un combatiente propio **por token**: `combat_combatants.scene_char_id` (columna nueva, migración idempotente en `database.py`, reforzada por `schemas.py`/`api.ts`) ata cada entrada a su `scene_characters.id`, y el dedupe de "Seleccionar en mapa" (`InitiativeTracker.mapSelection`) es por `scene_char_id` (no por `entity_type:entity_id`), así que vincular el mismo personaje N veces desde tokens distintos ya no se toma como "ya está". Los nombres de copia se generan como `Nombre-2`, `Nombre-3`... (`instance_name = f"{entity.name}-{len(instances)+1}"` en `add_combatants`; la primera instancia queda sin sufijo, = `Nombre`). El turno se empuja a **todos los POV** por WS (`combat_turn`, helpers `_broadcast_turn`/`_ready_turn_combatant` con el mismo criterio "listo" del tracker: todos tiraron iniciativa y sin `pending_roll`; broadcast al agregar, tirar, reordenar, avanzar, quitar y terminar combate), `usePlayerSync` lo maneja y `PlayerView` (a) remarca el token en turno en el mapa (`SceneRenderer` matchea por `sceneCharId`, con fallback por `entityId`/tipo) y (b) muestra un banner persistente "¡Es tu turno!" cuando el combatiente es del personaje del jugador. Tests: pytest `test_combat_duplicate_instances_keep_independent_stats`/`test_duplicated_character_has_separate_pending_rolls`, e2e `I9` (nombres `-N`) e `I13` (marcador + banner en el POV)

## Documentation Drift
- **Resuelto 2026-10-21**: `ARCHITECTURE.md` reescrito en su parte de IA (el contrato por mensajes, los 4 adapters, los perfiles con `key_ref`, el perimetro de seguridad, el presupuesto vs. la monetizacion y la auditoria) y en las rutas de agente (las reales: `/campaigns/:id/agents/*` y `/orchestrator/:id/execute`).
- **Resuelto**: la superposicion de los dos docs de niebla. `FOG-OF-WAR.md` es el *control del DM* sobre el entorno; `FOG-AND-VISIBILITY.md` es la *implementacion* (estatica + dinamica, LoS, GPU masking, endpoints). Cada uno lo dice arriba y manda al otro.
- **No era drift**: los docs viejos (`3D-RENDERER.md`, `CANON.md`, `MEMORY.md`, `AI-AGENTS.md`, `SCENE-ENGINE.md`, `RECAP-ENGINE.md`, `DM-CONTROL-DECK.md`, `NARRATIVE.md`) son **punteros deliberados** a los docs consolidados: cada uno dice donde esta el contenido. `docs/README.md` los lista como punteros (no como stubs a arreglar) y `FIX-PLAN.md` quedo marcado como ejecutado (era la auditoria de 2026-10, ya aplicada).

---

# 8. Recommended Implementation Order

Based on dependency analysis and documentation completeness:

| Priority | System | Rationale |
|----------|--------|-----------|
| 1 | Mobile pass | HECHO: D-pad táctil, diálogos bottom-sheet, acciones lobby visibles sin hover |
| 2 | Filtros de clima por debajo del preset | HECHO: `snowFlurry` cierra fase 15 (filtros ya estaban: tint, audio, multiplicadores, slider) |
| 3 | Menús con click-toggle | HECHO: clima/lighting/dock/map ya eran click; lobby `group-hover` gateado táctil; W1 ya usaba `click()` |
| 4 | AI Map Analysis | Revisión DM antes de confirmar (batch + individual); CollisionGraph superado (colisión ya en `wall-collision.ts`). **HECHO 2026-10-20**: la geometría propuesta (`pendingReview`) **no afecta al juego** hasta que el DM la aprueba (no bloquea, no ocluye, no llega al jugador) y se dibuja en ámbar; el DM puede **editar** lo que propuso la IA (nombre, "tapa la vista", "bloquea el movimiento", opacidad) y marcar una zona como `shadowOnly` (proyecta sombra pero no frena ni tapa la vista). **HECHO 2026-10-21**: las salas que detecta la IA entran como **zonas** (`origin: 'ai'`), la misma estructura que dibuja el DM a mano. Antes eran items `room`, un tipo en paralelo que el runtime no consumia: la deteccion con IA no llegaba a la niebla, la luz ni la LoS. **HECHO 2026-10-21 (2)**: las puertas detectadas son los **portales** entre las dos zonas que tocan (abiertos, reflejados en ambas): sin portales una zona de la IA encierra al token, porque su borde bloquea y el unico modo de cruzarlo es un portal abierto. **HECHO 2026-10-21 (ROADMAP G4)**: el perimetro de la zona **ES** la pared: la IA dejo de proponer muros sueltos al lado de la zona (la misma geometria vivia dos veces: colision duplicada y el muro dibujado encima del perimetro) y la zona lleva los flags de su borde (`lineOfSight`, `movement`, `soundOcclusion`, `height`, `thickness`), que el runtime respeta (LoS, luz y colision) y el DM edita desde el menu de la zona. **Falta** (ROADMAP G5): la review UI por zona con las herramientas del Modo Manual al detalle | **HECHO 2026-10-21 (3) — ROADMAP G5 (review por zona)**: el menú de la zona edita su **nombre, relleno y opacidad** (las herramientas del Modo Manual) y editarla la marca `touchedByDm`: su edicion manda sobre la de la IA. La **re-deteccion respeta el flag**: la zona que el DM toco se conserva y la deteccion nueva no propone otra encima. |la zona que el DM toco se conserva y la deteccion nueva no propone otra encima. **Triggers de zona HECHO 2026-10-21**: cuando un token **entra** en una zona, se dispara el evento que el DM le colgo (estar adentro no vuelve a disparar). El trigger vive en el metadata de la zona (`ZoneMetadata.triggers`), asi que se revisa con las mismas herramientas del Modo Manual. El evento sale por el **event bus** de la campana (la misma via que el monitor del DM y los handlers del world state). |
| 5 | AI Agents reales | Los 8 agentes del MVP ya existen (context manager, ingestion, world state y scene, desde 2026-10-14) y los 8 tienen endpoint HTTP. Hecho: `process-session` deja los eventos PROPOSED, el orchestrator ve la campaña real y su `full_pipeline` es el flujo del `docs/AGENTS.md` §104 (y deja los eventos PROPOSED por el mismo camino que `/agents/process-session`, que vive en `core/agents/proposals.py`). El botón "Procesar y resumir" del panel corre ese flujo. **Providers y seguridad**: plan en `engineering/PLAN-PROVEEDORES-IA-Y-SEGURIDAD.md` — **fases B1, B2, B3, B4, A1-A5 y M0 HECHAS** (límites a la salida: un `NaN` en un item rompía el snapshot del jugador y una `image` con URL absoluta hacía que el navegador del DM cargara un host ajeno; el marcado de datos en los prompts: todo el texto de la campaña entra delimitado como `<datos>` y lo que escribe el jugador no llega al prompt del DM; y los roles + auditoría: se encontró que `POST /campaigns/{id}/narrative/parse` no exigía rol DM y podía gastar la API key del DM, y ahora cada llamada a la IA queda en `data/ai_audit.log` con el hash del prompt y nunca su texto. Ya están también el presupuesto (un tope diario de requests por campaña que corta antes de gastar, con los reintentos contados), los **perfiles de proveedor** (fases A1–A5: adapters `openai_compatible`/`anthropic`/`ollama`/`mock`, la key en el vault por `key_ref`, descubrimiento de modelos, modelo por agente y el aviso de que un proveedor externo recibe el texto de la campaña) y la **monetización con candado** (M0: la flag `billing.enabled` está en `false`, con los planes y los precios preseteables y el plan por campaña; apagada no hay ningún camino de cobro). **B5 HECHO**: el advisor tiene tools de dominio con el perímetro cerrado (`consultar_estado` solo lectura; `proponer_evento` deja el evento PROPOSED y lo autoriza el DM: el canon no se toca sin su visto bueno) **B5c HECHO**: ese "visto bueno" ahora lo exige el **backend**, no solo la UI - las 7 rutas que deciden canon o rebobinan el estado (`PUT/DELETE /events/{id}`, `approve`/`reject` de eventos y de canon, y el `rollback` del world state) piden rol DM (401 sin token, 403 con token de jugador): antes `PUT /events/{id}/approve` respondía 200 sin token y cualquiera autorizaba una propuesta. Las lecturas de la campaña y la propuesta (`POST /events` → siempre `PROPOSED`) siguen abiertas, como estaban **J3 HECHO**: el advisor **avisa sin llamar al modelo** — un digest determinista (`GET /campaigns/{id}/agents/digest`) cuenta lo que espera la decisión del DM (propuestas de evento, canon en REVIEW); el dashboard lo mira cada 15s y pone un badge en el botón del asistente + un aviso cuando el número **crece** (no gasta API key: no hay llamada al proveedor) |
| 6 | Voice input | HECHO slice dictado: `VoiceInputButton` (Web Speech) en asistente DM + notas DM |
| 7 | REA (futuro, post-todo) | Docs reales otros VTT vía `rea-agents` externo; solo targets autorizados, reimplementación limpia |

> Login profesional **completado**: perfil + PIN contra el back, con perfiles guardados en el navegador (localStorage) — la pantalla ya no llama a `GET /api/auth/dms` (endpoint removido).
>
> Login **Magitech** (2026-10-21): la pantalla de acceso se rediseñó con vidrio oscuro, borde de bronce con rayo de luz (`border beam`), campos sin caja con línea que se enciende al enfocar, dígitos del PIN que prenden uno por uno, botón de gradiente con efecto magnético y un **desbloqueo** (pulso de luz → los campos se van hacia arriba → la placa se disuelve en partículas y revela el portal de fondo). Piezas: `components/ui/MagitechField.tsx`, `components/ui/MagitechButton.tsx`, `components/LoginShell.tsx`, `components/PinForm.tsx`, `components/PinLogin.tsx`.
>
> Handouts a jugadores **completado** (fases 1 y 2) — ver sección 6.
>
> Real-time sync (WebSocket) completado en ambos sentidos (jugador + dashboard DM) — ver secciones 2 y 6.
>
> Prioridades 1-10 originales (scene graph → 3D) quedaron cubiertas — ver secciones 2 y 6.

---

# 9. Last Updated

- **Date**: 2026-11-20
- **Updated By**: cierre de marcos de personaje + cierre del plan de modularización (11 fases completas) — ver sección 7
- **Trigger**: commits de marcos `1321851` a `f5ba4d6`, todos con CI verde; 22 commits previos de `e41729b` a `ee83e07`
- **Nota de verificación**: las cifras de la tabla de la sección 7 salen de conteos reales (líneas por archivo, vitest/pytest ejecutados, e2e por spec). Las tres regresiones se verificaron **fallando sin el fix**, no por inspección. Los ítems marcados `Planned` en marcos no están implementados.
