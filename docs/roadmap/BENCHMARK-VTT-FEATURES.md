# Benchmark VTT — features externas vs 22W22

> Borrador de investigación. Fecha: 2026-11-28.  
> Objetivo: listar features comunes en otros VTT y marcar si 22W22 ya las tiene, las tiene parcial, o podrían ser mejora.  
> No es backlog comprometido. Antes de implementar, validar alcance, licencia, costo, privacidad y encaje con la tesis local-first/DM-authority.

## Fuentes externas revisadas

| Fuente | Qué aporta | Nota |
|---|---|---|
| [Roll20](https://roll20.net/) | VTT browser, compendio/licencias, dynamic lighting/fog, hojas integradas, macros, marketplace, comunidad/LFG | Landing pública; no inventarié pricing/features detrás de login |
| [Foundry VTT FAQ](https://foundryvtt.com/article/faq/) | Modelo self-host, licencias, módulos, paquetes premium | Buen benchmark para extensibilidad/modding |
| [Foundry VTT packages/modules](https://foundryvtt.com/packages/modules) | Ecosistema: audio/video modules, token editors, importadores, FX, automatización | Señal de lo que el core delega a módulos |
| [Owlbear Rodeo](https://www.owlbear.rodeo/) | VTT simple/browser, extensiones, UX liviana | Sitio público con poco contenido estático extraíble |
| [Shard Tabletop](https://www.shardtabletop.com/) | 5e rules-aware, character builder, SRD, journal, audio, chat, creators | Más "rules engine" que 22W22 |
| [Quest Portal](https://www.questportal.com/) + `/llms.txt` público | Campaign tools, character sheets, maps, notes, AI assistant, marketplace, mobile/desktop | Fuente pública limitada; no asumir paridad completa |
| [Wikipedia: Digital tabletop game / VTT](https://en.wikipedia.org/wiki/Virtual_tabletop) | Contexto general de VTT/simuladores | Solo contexto |

## Estado 22W22 (base interna)

Fuente: `docs/roadmap/IMPLEMENTATION-STATUS.md`, `docs/roadmap/ROADMAP-MEJORAS.md`, `docs/core/PRODUCT.md`, código actual. Resumen rápido:

- **Fuerte hoy**: escenas 2D/3D, fog/walls/LOS, luz, visión por token, clima, VFX de habilidades, handouts, quests, iniciativa/dados, personajes/NPCs, mapas, calendario, relojes, notebook, recap, TTS, AI assistant, invites/player view por WS, assets.
- **Explícito fuera o parcial**: voice/video chat integrado (PRODUCT lo marca fuera de MVP), reglas 5e completas, compendio/SRD, macros/API pública, marketplace, módulos/plugins, mobile nativa.

## Matriz de oportunidades

Leyenda estado 22W22: `Sí` = implementado/usable. `Parcial` = existe pero incompleto o acotado. `No` = no encontrado como feature producto.  
Leyenda valor: `Alto/Medio/Bajo` = valor esperado para DM/jugadores de 22W22.  
Leyenda esfuerzo: `S/M/L/XL` estimación gruesa.

| Feature observada en VTT | Quién la destaca | Estado 22W22 | Valor | Esfuerzo | Notas / encaje |
|---|---|---:|---:|---:|---|
| **Compendio/SRD integrado** (monstruos, hechizos, ítems, clases) | Roll20, Shard, Foundry vía sistemas/paquetes | No | Alto | XL | Gran salto UX para 5e; requiere licencia/contenido, modelo de datos, búsqueda, drag-drop. Riesgo legal/licencias. |
| **Importador D&D Beyond / fichas externas** | Foundry módulos, AboveVTT | No | Medio | L | Muy pedido por usuarios 5e; frágil por cambios externos/TOS. Mejor como integración opcional. |
| **Reglas/automatización de sistema** (tiradas, condiciones, recursos, efectos activos) | Shard, Foundry sistemas | Parcial | Alto | XL | 22W22 tiene dados, iniciativa, abilities/VFX, stats; no motor completo de reglas 5e. Encaja si se mantiene "DM authority" y no se vuelve rules-lawyer engine. |
| **Macros / atajos programables** | Roll20, Foundry | No | Medio | M | Útil para DM power users: tiradas, mostrar handout, cambiar clima, aplicar daño. Debe ser sandboxed. |
| **API / sistema de módulos/plugins** | Foundry | No | Alto | XL | Multiplicador de ecosistema, pero enorme costo de estabilidad/seguridad/versionado. Alinear con local-first y permisos. |
| **Marketplace/contenido premium instalable** | Roll20, Foundry, Quest Portal, Shard | No | Medio | XL | Requiere storefront, licencias, empaquetado, updates, soporte legal/pagos. No prioritario para MVP local-first. |
| **Chat de voz/video integrado** | Foundry módulos, otros VTT | No | Medio | L | PRODUCT lo deja fuera de MVP; hoy se puede usar Discord/Meet externo. Si se hace: WebRTC, permisos, latencia, privacidad. |
| **Audio ambiente avanzado** (playlists, soundboard, capas, sync jugador) | Foundry playlists/módulos, Shard audio | Parcial | Alto | M | Hay TTS y plan/infra audio parcial; falta UX completa de soundboard/playlists/canales/mixing por escena. Buen encaje. |
| **Biblioteca de música/SFX con licencias claras** | VTTs con asset packs | Parcial | Medio | M | Ya hay créditos/audio assets; falta catálogo curado, tags, preview, volumen por canal. |
| **Journals ricos enlazados** (wiki, links entidad, pins, permisos granulares) | Foundry journals, Quest Portal notes | Parcial | Alto | L | 22W22 tiene notebook/handouts/quests/recap; falta linking bidireccional tipo wiki y permisos finos por entrada. |
| **Compendio de campaña compartible / export packs** | Foundry packages, Shard creators | Parcial | Medio | M | Hay export/import parcial de campañas/assets; falta empaquetado reusable de contenido con metadatos/licencia. |
| **Mapas multinivel / scene levels** | Foundry módulos/scene levels | No | Medio | L | 22W22 soporta escenas y mapas; multinivel real con LOS/luz entre pisos es complejo en 3D/2D. |
| **Portales/teleports entre escenas** | Foundry módulos | No | Medio | M | Útil para dungeons; necesita triggers, permisos, animación, sync jugador. |
| **Puertas avanzadas** (animadas, secretos, llaves, triggers) | Foundry módulos | Parcial | Medio | M | Hay puertas open/close/locked; faltan llaves, permisos por token, trampas, animación, sonido. |
| **Iluminación avanzada** (sombras coloreadas, luces animadas, clima-luz, visión nocturna rica) | Foundry/Roll20 | Parcial | Medio | M/L | Ya hay luz, oclusión, clima, visión por token. Mejoras incrementales de calidad visual/controles. |
| **Herramientas de dibujo avanzadas** (formas, texto, medidas, templates AoE persistentes) | Roll20, Foundry | Parcial | Alto | M | Hay dibujo/fog/walls/markers; faltan templates AoE reutilizables, medición precisa, capas de anotación. |
| **Medición/regla inteligente** (ruta, terreno difícil, alcance) | Roll20, Foundry | Parcial | Medio | M | Hay grilla/movimiento; falta ruler con path cost, snap, alcance de habilidad. |
| **Automatización de combate** (turnos, condiciones, timers, reacciones, HP sync) | Foundry sistemas, Shard | Parcial | Alto | L | Iniciativa/dados existen; falta pipeline de daño/curación/condiciones/efectos con confirmación DM. |
| **Cards/decks** (cartas de iniciativa, items, oráculos) | Foundry core | No | Bajo | M | Nice-to-have; no core para 22W22 hoy. |
| **Handouts/journals con "reveal by area" o popouts enriquecidos** | VTTs varios | Parcial | Medio | M | Handouts fase 1/2 existen; falta revelar fragmentos, popout jugador, handout folders/tags. |
| **Pings/punteros sincronizados** | Owlbear, Foundry | Parcial | Alto | S/M | ROADMAP menciona punteros/marcadores temporales. Alto valor, bajo/medio esfuerzo. |
| **Whiteboard compartido / modo anotación rápida** | Owlbear/simple VTTs | No | Medio | M | Útil para explicar tácticas; puede resolverse con capa overlay efímera. |
| **Mobile-first / app nativa / PWA offline robusta** | Quest Portal, Roll20 | Parcial | Medio | L | Web responsive parcial; falta experiencia mobile táctil, PWA/cache robusto, reconexión suave. |
| **Accesibilidad profunda** (screen reader canvas, keyboard play, contraste, captions) | Best practice VTTs | Parcial | Alto | M/L | Ya hay línea de a11y; canvas sigue difícil. Alto impacto de calidad. |
| **Localización completa** | Roll20/Foundry comunidades | Parcial | Medio | M | i18n existe; faltan claves/cobertura y flujo de traducción. |
| **Herramientas de seguridad de mesa** (X-card, lines/veils, fade-to-black) | VTT comunidades | No | Medio | S/M | Fácil de agregar, alto valor de cuidado en mesa. |
| **Compartir vista / spectator mode pulido** | VTTs varios | Parcial | Medio | M | Existe player view; falta modo espectador formal, permisos, sin consumir personaje. |
| **Gestión de permisos granular por jugador** | Foundry | Parcial | Alto | M/L | Hay DM/player; faltan permisos finos: mover token, usar VFX, ver handout, dibujar, controlar luz. |
| **Búsqueda global** (entidades, notas, reglas, assets) | Varios | No | Medio | M | Con crecimiento de campañas, search unifica notebook/assets/scenes/NPCs. |
| **Timeline/replay de sesión** | Roadmap interno | No | Medio | L | Ya está en roadmap; útil para recap y auditoría narrativa. |
| **Templates de campaña / starter kits** | Roll20, Foundry modules | No | Medio | M | Reduce onboarding DM. Puede empaquetar escenas, NPCs, quests, assets libres. |
| **Herramientas para creadores** (exportar módulos, publicar contenido) | Shard creators, Foundry packages | No | Bajo/Medio | L | Solo si 22W22 apunta a comunidad creadora. |

## Recomendadas para 22W22 (orden sugerido)

### Quick wins (alto valor, bajo/medio costo)

1. **Pings/punteros sincronizados** — ya previsto; mejora coordinación inmediata.
2. **Soundboard/playlists por escena** — completa audio existente; muy visible en playtest.
3. **Herramientas de seguridad de mesa** — bajo costo, buena señal de producto.
4. **Búsqueda global** — mejora uso diario del DM.
5. **Permisos granulares simples** — habilita delegar acciones sin abrir todo.

### Apuestas medianas

1. **Journals enlazados tipo wiki** — notebook/quests/handouts conectados por entidad.
2. **Medición/AoE templates** — calidad táctica en combate.
3. **Automatización ligera de combate** — daño/curación/condiciones con confirmación DM.
4. **Puertas/portales avanzados** — aprovecha walls/scenes existentes.

### Apuestas grandes (solo con objetivo claro)

1. **Compendio/SRD + importadores** — solo con estrategia legal/licencias.
2. **Sistema de módulos/plugins** — solo si se quiere ecosistema; requiere API estable y sandbox.
3. **Reglas 5e profundas** — riesgo de desviar producto desde "DM authority + AI assist" a "rules engine".
4. **Voice/video nativo** — evaluar contra integración externa.

## No recomendado por ahora

- **Marketplace/pagos/contenido premium**: desvío grande de producto/soporte/legal.
- **Mobile nativa**: antes pulir web/PWA.
- **Cards/decks genéricos**: bajo retorno frente a gaps de juego.

## Siguientes pasos concretos

1. Elegir 3 quick wins para próximo ciclo.
2. Para cada uno: escribir mini-spec en `docs/` con alcance, no-objetivos, datos, UI, riesgos.
3. Validar con playtests DM/jugadores reales.
4. Actualizar `IMPLEMENTATION-STATUS.md` y roadmap al cerrar.

## Criterio de encaje 22W22

Priorizar features que:

- refuercen **autoridad del DM** y canon revisable;
- mejoren sesión en vivo (latencia, claridad, coordinación);
- mantengan **local-first / privacidad** por defecto;
- no obliguen dependencia cloud/SaaS para el flujo básico;
- sean incrementales sobre sistemas ya existentes (escena, fog, audio, handouts, quests).
