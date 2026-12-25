# Condiciones y Auras — Plan de implementación

> Estado: COMPLETO — Fase A ✓ (60342dd), Fase B ✓ (f466262), Fase C ✓ (108f05c). **Rework visual `6253474` (pendiente): auras geométricas (anillos/llama) y esferas badge REEMPLAZADAS por iconos emoji flotantes sobre el token, chip con color característico de cada marca.**
> Relación con rumbo normal: pendiente de aprobación; no bloquea otras fases.

## Objetivo

Que una ficha/token muestre sus condiciones (sangrado, envenenado, aturdido,
ciego, ardiendo, invisible, etc.) de forma legible en el VTT:

1. **Marca sobre la ficha**: badges con color característico (ficha 3D + HUD de jugador + ficha de personaje).
2. **Aura sobre el modelo**: halo/anillo de color sobre el token en el renderer 3D.
3. **Invisible**: la ficha se vuelve (semi)transparente.
4. **Animación** que respeta SIEMPRE el `token_scale` del personaje (escala 1:1, sin deformar).

## Estado actual (ya existe — NO se rehace)

- **Backend listo**: `scene_characters.statuses_json` (`# ["poisoned", "concentrating", ...]`); el snapshot ya devuelve `statuses`. `backend/tests/test_api.py:197` y `tests/e2e/status.spec.ts` ya lo cubren.
- **API lista**: `updateCharacters` acepta `statuses[]` (`apps/dm/src/lib/api.ts:740`).
- **Toggle en UI listo**: context menu del token → "Marcar/Quitar {Condición}" (`DmDashboard.tsx:1485-1492`, `handleToggleStatus`).
- **Catálogo listo**: `apps/dm/src/lib/statusMarkers.ts` — 8 condiciones con label ES + color:
  Ciego `#9ca3af`, Ardiendo `#f97316`, Sangrando `#ef4444`, Envenenado `#22c55e`,
  Concentrando `#3b82f6`, Aturdido `#eab308`, Derribado `#a855f7`, Restringido `#06b6d4`.
- **Render 3D básico**: `SceneRenderer.tsx:680-699` `TokenStatusBadges` — esferitas flotantes
  sobre la cabeza (ya escala por `tokenScale`, pero solo 3D dots, sin aura, sin animación).

## Lo que falta (alcance del plan)

| # | Falta | Dónde |
|---|-------|-------|
| 1 | Aura de color sobre el token (anillo/halo) | `SceneRenderer` — nuevo componente `StatusAura` |
| 2 | Badges de condiciones en HUD de jugador / ficha | `PlayerView.tsx`, `CharacterSheet.tsx` |
| 3 | Condición `invisible` (semi-transparencia) | `statusMarkers.ts` + renderer (opacity) |
| 4 | Animaciones por condición (pulso, giro, llama) | `SceneRenderer` — nueva capa animada |
| 5 | Definir semántica `invisible` vs toggle 👁 existente | docs + statusMarkers |

## Decisiones de diseño

### Semántica invisible
- `visible` del scene_char (toggle 👁 "Ocultar a los jugadores") = presencia: el jugador NO ve el token.
- Nueva condición `invisible` = visual: el modelo se dibuja semi-transparente (opacity ~0.25) para TODOS, incluso el DM. Ambas combinables.

### Aura
- Un `mesh` anillo plano (ring geometry) + halo opcional, hijo del MISMO `<group>` que el modelo, en `y ≈ 0.05..0.15` (peana).
- Radio base `0.55 * tokenScale`; color = `STATUS_COLORS[status]`.
- Multi-estado: anillos concéntricos si hay varias condiciones activas (máx 3 visibles, resto solo en badge).
- `renderOrder` alto + `depthWrite={false}` para no tapar al modelo.

### Animaciones (respeta escala al 100%)
- **Regla dura**: toda dimensión/posición/velocidad animada = `f(estado, tokenScale)`; NUNCA constantes absolutas.
  Ejemplos:
  - Pulso de sangrado: radio = `(0.55 + 0.08·sin(t·3)) · tokenScale`, opacity `0.35 + 0.15·sin(t·6)`.
  - Ardiendo: partículas/llama con tamaño `0.15·tokenScale` y offset `0.9·tokenScale` sobre el centro.
  - Aturdido/Concentrando: anillo giratorio con radio fijo `0.6·tokenScale` (rotación no deforma tamaño).
- Implementación: `useFrame` en `StatusAura`; refs por token; `requestAnimationFrame` ya lo da R3F.
- Umbral perf: única animación por condición activa, barata (1-2 meshes por condición). `PlayerView POLL_MS=16` NO tocar.

### Invisible (rendering)
- `TokenSprite`: `opacity` del material sprite.
- `TokenModel` (gltf): `traverse` materiales → `transparent=true, opacity=0.25, depthWrite=false`.
- DM: función "revelar invisible" (toggle rápido) para no perder el token — opcional, Fase C.

## Fases (1 commit por fase, "ir de a poco")

### Fase A — Aura estática + badges en fichas ✓ (60342dd)
1. `statusMarkers.ts`: + `invisible` (color `#a1a1aa` o violeta) → 9 condiciones.
2. `SceneRenderer.tsx`: componente `StatusAura` (anillo estático multi-estado, escala por `tokenScale`).
3. `CharacterSheet.tsx` + `PlayerView.tsx`: fila de badges con color + tooltip label.
4. Verificación: typecheck, vitest (si aplica), pytest (`status.spec` ya cubre API), e2e status offline→online visual.

### Fase B — Animaciones + invisible ✓
5. `StatusAura` animado: pulso (sangrado), giro (aturdido/concentrando), llama (ardiendo).
6. Condición `invisible`: opacity en sprite/gltf; semántica del toggle 👁 documentada.
7. Verificación: perf con N tokens (objetivo: sin caída de fps con 20 tokens animados), typecheck, e2e snapshot.

**Rework iconos (decisiones post-C):**
- **Nada geométrico**: anillos concéntricos, arcos giratorios y llama-cono ELIMINADOS. usuario: "no quiero formas geométricas, quiero iconos correspondientes arriba del personaje".
- **StatusIconMarkers** (reemplaza StatusAura + TokenStatusBadges): fila de chips circulares billboardeados sobre el token (ancla `topY`: altura real del modelo 3D medida por Box3 en TokenModel (`onHeight` → Character3D) multiplicada por tokenScale y +6%, sprite → 1.3·tokenScale; separación `0.52·tokenScale`, radio `0.22·tokenScale`), cada chip con el color característico de la marca + emoji del icono (`STATUS_ICONS` en statusMarkers). Máx 5 visibles (slice).**Anclaje a modelo real**: TokenModel reporta `box.max.y - box.min.y` vía prop `onHeight`; Character3D guarda en estado `modelH` y calcula `topY` — iconos/partículas quedan a la altura de la cabeza aunque el modelo sea alto (ej: Ignatus).
- Icons: Ciego 🙈, Ardiendo 🔥, Sangrando 🩸, Envenenado ☠️, Concentrando 🧘, Aturdido 💫, Derribado 🛌, Restringido ⛓️, Invisible 👻. Badges de icono reducidos (círculo 0.16·scale, spacing 0.42; 💗 0.12, z 0.15).
- `STATUS_CONFIG` (aura/anim/intensity/spinArc/spinDir) ELIMINADA — statusMarkers queda `{id, label, color, icon}`.
- Invisible intacto: opacity 0.25 modelo + chip 👻 visible (indicador).

**Partículas características (commit `6dedce7`+1):** cada marca anima con partículas fijas al token/modelo (hijos del group del Character3D → siguen al token). Todo dimensionado por tokenScale, nunca absoluto.

**Rework visual `statusFx.tsx` (pendiente):** los 6 estados `fisico` se reescribieron como componentes dedicados en `apps/dm/src/components/statusFx.tsx` (extraídos de SceneRenderer junto a `ParticleField`/`FireParticles`, que se movieron ahí). `AmbientPoints` = sistema genérico de `THREE.Points` + ShaderMaterial (rampa de 3 colores por fase de vida, vaivén/turbulencia/órbita en vertex shader, `uDir` ±1 para subir o caer, texturas `softDot`/`smoke` en canvas). `GroundDecal` = decal de suelo con `alphaMap` orgánico y pulso opcional.
- **Ardiendo** (`BurningFx`): 6 `FireParticles` (4 en la base en anillo + 2 en el torso, **sin pointLight** — la luz ambiental lavaba la escena) + humo gris `AmbientPoints` (normal blending) + 32 brasas aditivas + `GroundDecal` de ceniza. `FireParticles` usa textura de llama en forma de **lágrima** (base ancha → punta fina, núcleo incandescente) y cada partícula nace en un radio propio que converge al centro — la llama tiene cuerpo en vez de columna de puntos.
- **Sangrando** (`BleedingFx`): `BloodDrips` = 26 gotas `InstancedMesh` esféricas con gravedad real, estiradas por velocidad (quaternion velocidad→eje), micro-estallido cada ~2.4s (tick), `meshPhysicalMaterial` roughness 0.12 + `BloodPool` (charco que crece en ~9s, se oscurece al secar).
- **Envenenado** (`PoisonedFx`): dos capas de miasma (pantano oscuro abajo + lima ácido en espiral arriba), `GasBubbles` (14 burbujas que se inflan y estallan), `GroundDecal` corrosivo verde con pulso emissive + `PointLight` verde tenue.
- **Electrificado** (`ShockedFx`): `ArcBolts` = 4 arcos `TubeGeometry` regenerados cada ~85ms por midpoint displacement entre puntos del contorno del token (a veces caen al suelo), núcleo blanco + halo cian aditivo + `PointLight` estroboscópica irregular + chispas que caen.
- **Helado** (`FrozenFx`): `IceCluster` (12 octaedros `meshPhysicalMaterial` translúcidos en anillo, facetados), `GroundDecal` de escarcha con textura de fracturas radiales, motas que caen lento (`dir:-1`) + diamond dust aditivo titilando en órbita.
- **Enfermo** (`SickFx`): miasma oliva opaco bajo (normal blending, desaturado), 34 esporas en órbita caótica (`orbit` alto + turb), `GroundDecal` de moho que palpite como respiración.
- Dispose: los `ShaderMaterial`/`BufferGeometry` de `useMemo` se liberan en `useEffect` cleanup; el resto lo hace R3F al desmontar. Texturas canvas en cache módulo (no se disponen, como los sprites de VFX).
- **Estados de control (rework con bounds reales)**: `StatusEffects` recibe `bounds: TokenBounds` calculado en `DraggableToken` — modelo 3D → cilindro proxy `{radius: 0.38·tokenScale, centerY/headY desde topY real del bbox}`; orbe 2D → `{radius: 0.42·tokenScale, centerY: 0.6·tokenScale, headY: 1.02·tokenScale}` (dimensiones del billboard de TokenSprite).
  - **Aturdido** (`StunnedFx`, rebuild): 3 **orbitadores-estela** — cada uno es un `Sprite` con `stunStarTexture()` (canvas: núcleo incandescente + cruz de difracción, `AdditiveBlending`) coronando la cabeza, seguido por un `TubeGeometry` de estela dorada (`uv.x` cabeza→cola, flujo animado) en su plano orbital inclinado (`tiltX/Z` + órbita elíptica `squash` en Z). Estrellas con latido de escala; halo aditivo tenue alrededor del cráneo; chispas doradas residuales; pulso `RingGeometry` en el suelo cada ~1.5s; `PointLight` ámbar titilante. Esfera: órbita sobre el polo (`centerY + radius·1.12`, radio `radius·0.62`); modelo 3D: corona de cabeza (`headY ± 0.12·scale`, radio `radius·0.55`).
  - **Derribado** (`ProneFx`): `GroundDecal` de cráter con `craterTexture()` (canvas: hoyo oscuro + grietas radiales claras) + mancha oscura debajo, 24 polvo gris-violeta que se asienta, 10 escombros `dodecahedronGeometry` instanciados que rebotan una vez (~1.1s) y quedan reposando alrededor de `radiusXZ`.
  - **Restringido** (`RestrainedFx`): cadenas metálicas reales — `InstancedMesh` de eslabones torus alargados (`metalness 0.9`, `roughness 0.55`, `map`+`roughnessMap` de `chainLinkTexture()` — canvas con vetas de acero pulido y desgaste; `envMap` de `RoomEnvironment` vía PMREM — sin envmap el metal se veía negro; emissive cian `#1a5a80` sutil, quaternions alineados a tangente con roll alternado 90°). Eslabones por curva calculados por longitud (`getLength()/0.1·scale`, 12-36) para solaparse ~20% como cadena real, distribuidos sobre 3 `CatmullRomCurve3`. Esfera: envoltura exacta `r(y)=√(R²-(y-yc)²)·1.02` (2 espirales + cinturón). Modelo 3D: 3 anclas en el suelo a `1.35·radiusXZ`, suben y dan 1.5 vueltas al torso. Animación de tensión (cinch ~0.45s con stagger + vibración) al aplicar; grilletes cónicos + glow cian `GroundDecal` en los puntos de anclaje.
  - **Petrificado** (`PetrifiedFx` + shell en `TokenModel`): 9 fragmentos de roca instanciados que crecen en la base en ~1.3s + polvo mineral gris descendente (`AmbientPoints dir:-1`). El modelo **nunca cambia de material**: `TokenModel` crea un shell = clone del scene inflado ×1.015 con materiales de granito propios (`petrifyMaterial`: `graniteTextures()` canvas como `map`+`bumpMap`, roughness 0.92/metalness 0.05, `polygonOffset -1`). El shader inyectado (`onBeforeCompile`) tiene uniform `uRevealHeight` (Y mundo): `petrFbm` da borde dentado orgánico, `discard` sobre la línea, y en la franja del borde (<0.1) sombra de oclusión + línea de tiza del labio roto. **Al quitar el estado** `uRevealHeight` baja de `topY` a la base en ~1.3s → la costra se rompe revelando el original (visible debajo todo el tiempo, sin parpadeos); `PetrifyDebris` (montado solo durante la animación) emite micro-fragmentos con gravedad + polvo exactamente en la altura del corte; al llegar a la base se retira el shell y los uniformes vuelven a 1e9. Re-aplicar petrificado a mitad de disolución restaura la costra completa.
  - **Estados de mente (rework con bounds reales)**: todos en `statusFx.tsx`, escalados por `bounds.radius/headY/topY` (orbe 2D y modelo 3D).
    - **Ciego** (`BlindFx`): 3 capas de velo de bruma `AmbientPoints` con `map:'smoke'` y `NormalBlending` orbitando `headY` (colores carbón→humo→ceniza), `BlindBand` = `TubeGeometry` sobre círculo de radio irregular (`sin(3θ)+sin(7θ)+sin(11θ)`) a `headY·0.96` con `ShaderMaterial` aditivo — segmentos luminosos que viajan y se encienden/apagan por hash temporal (venda etérea); 10 motas de ceniza cayendo del velo al cuerpo.
    - **Concentrando** (`FocusFx`): `runeMat` shader en `circleGeometry` a `min.y+0.015` (anillos concéntricos + ticks radiales + runas internas rotando, aditivo, respiración `sin(1.6t)`), 2 `AmbientPoints` en modo `orbit` subiendo en espiral del borde del círculo a `topY` (capa exterior azul profundo→cian, núcleo cian→blanco), toro halo fino alrededor de `headY` y `PointLight` azul cuya intensidad respira (`0.7+0.3·sin(1.4t)`).
    - **Silenciado** (`SilencedFx`): `MuteWaves` = 3 `RingGeometry` aditivos desde `headY` que expanden con ease-out-cúbico y se **frenan al 62% del ciclo** contra `Rmax = radius·1.25+0.15·scale`, tiemblan (jitter senoidal 42Hz) y se cortan bruscamente; `MuteDome` = `SphereGeometry` con `ShaderMaterial` fresnel (`BackSide`, opacidad base 0.03) cuyo `uFlash` se enciende cuando cada onda impacta; 16 motas plateadas casi inmóviles en cuello/cabeza (`sway 0.03`, `turb 0.6`, twinkle).
    - **Encantado** (`CharmedFx`): `PheromoneFilaments` = 2 `TubeGeometry` finos en hélice ascendente `min.y→headY` (1.6 vueltas, radio decreciente, `ShaderMaterial` aditivo con gradiente magenta→blanco-rosado por `uv.x` y flujo `sin(uv.x·26−1.8t)`); `HeartCrystals` = 5 octaedros `MeshStandardMaterial` emisivos rosa nacarado que emergen junto a `headY` con wobble lateral y ciclo de vida 3s; anillo difuso pulsante en `min.y+0.02` (`RingGeometry` aditivo), estela de polvo rosado en órbita y `PointLight` rosada tenue.
    - **Maldito** (`CursedFx`, rebuild v3 — espacio mundo): se monta vía `createPortal` a la `scene` (grupo en posición mundo, escala 1) para que tamaño/órbita salgan de `getVisualTokenBounds(root)` (`lib/tokenBounds.ts`: `Box3` mundo solo de meshes del cuerpo, poda `userData.isVfx` — VFX/textos/proxies/sombra — y rescate por `boundingSphere` para el orbe billboard). Bounds se recalculan ~cada 12 frames. 4 máscaras Ghostface con fase `i·π/2`, `angle=phase+t·speed`, posición `x=cos·orbitR, z=sin·orbitR, y=yOff+sin(2·angle+phase)·vertWave`. Medidas: modelo → `orbitR=radiusXZ·1.18`, `yOff=height·0.08`, `vertWave=height·0.14`, máscara `height·0.28`; esfera → `orbitR=radiusXZ·1.24`, `yOff=0` (centrada en el retrato flotante, nunca en el suelo), `vertWave=radiusXZ·0.25`, máscara `radiusXZ·0.65`. `ghostfaceTexture()`/`ghostMaskMaterial()`/`ghostRibbonMaterial()` sin cambios (capucha `#160024→#4a0072`, máscara `#fff0ff→#e83cff`, facciones `#090012`; `NormalBlending`, `depthTest:true`, `depthWrite:false`, sin renderOrder forzado → oclusión real por depth buffer: pasan por delante y por detrás del token; `uOpacity` lerp a 0.78 en la mitad trasera respecto a cámara). Estela = **14 sprites de humo** (`smokeTexture`, `NormalBlending`, `depthTest:true`) por fantasma siguiendo el arco orbital por detrás (`angle − 0.16·k`), cada uno con jitter propio, altura propia (mismo oleaje `sin(2·angle)`) y escala creciente hacia la cola; color `#e83cff`→`#160024` y opacidad `0.5·(1−f)^1.4` — misma paleta que las máscaras. Velocidad orbital `0.85 + i·0.14` rad/s. `PointLight` magenta + `AmbientPoints` residuales en coords mundo.
    - **Bendecido** (`BlessedFx`, rebuild — espacio mundo): se monta vía `createPortal` a la `scene` (grupo en posición mundo, escala 1) y sigue `worldCenter` de `getVisualTokenBounds(root)` recalculado ~cada 12 frames, igual que `CursedFx`. 5 capas: (1) **sello sagrado** — plano circular a `groundY+0.015` con radio `radiusXZ·1.55` (modelo) / `·1.50` (esfera), `CanvasTexture` 1024² de geometría sagrada (dos anillos finos, 32 ticks radiales, 8 arcos simétricos, centro de 4 puntos — solo trazos, sin rellenos) en `ShaderMaterial` aditivo con pulso `sin(0.9t)` y giro ultra lento `0.045 rad/s`; (2) **halo** — `RingGeometry` horizontal con shader de doble capa (núcleo `#fff5d6` + banda exterior difusa `#d99226` con ruido angular por senos), a `worldMax.y+height·0.22` (modelo, radio `radiusXZ·0.62`) o `worldCenter.y+radiusXZ·1.38` (esfera, radio `·0.72`), oscilación `±height·0.025`; (3) **2 haces de contraluz** — billboards diagonales (`rotation.z ±0.45`) posicionados detrás y arriba del token respecto a cámara, `ShaderMaterial` aditivo con fade vertical en ambos extremos + bordes laterales caídos, pico `0.09`/`0.065` en `#ffd27a→#fff`; (4) **20 motas** `ParticleField` naciendo en el anillo `radiusXZ·0.95–1.45` y subiendo en espiral abierta (radio crece 30% en el ciclo, fade `sin(πk)`); (5) **`PointLight` `#ffcf73`** arriba y levemente detrás (`worldMax.y+height·0.35`), intensidad respirando `sin(1.4t)`. El badge de estado sube a `topY+0.22·topY+0.2·tokenScale` y se reduce al 65% cuando el token está bendecido (`StatusIconMarkers`). Todo `depthWrite:false`, `depthTest:true`, `toneMapped:false`; materiales/geometrías con `dispose()` al desmontar (texturas `cachedTex` compartidas, no se disponen).
    - **Aturdido — ajuste esférico**: si `!bounds.isModel`, los orbitadores se elevan a `centerY + radius·1.12` (sobre el polo de la bola, nunca atravesándola) con radio orbital `radius·0.62`; en modelos 3D coronan `headY` (`radius·0.55`).
- **Sangrando**: 12 salpicaduras #ef4444 disparadas radialmente del cuerpo (velocidad 0.5–1.0·scale) con gravedad (curva balística), vuelan más allá de la mitad del token y se desvanecen.
- **Ardiendo**: 110 partículas de llama (THREE.Points + ShaderMaterial con textura canvas de nube de fuego: transparent, depthWrite=false, AdditiveBlending) que nacen en la base y suben hasta 1.4·scale con vaivén de viento creciente (2 senos por partícula) + rampa de COLOR por vida: blanco→amarillo (overbright para bloom)→naranja→rojo→humo gris; shrink 55% + fade-out antes de morir. + POINTLIGHT naranja 0xff8c00 en la base con intensity parpadeante (senos 7.3/13.7 Hz + ruido low-pass). Ascuas naranjas ascendiendo. Sin conos.
- **Aturdido**: además de las 4 ⭐, dos anillos torus elípticos #eab308 (color del icono) que se tambalean (rotation.x oscila ±0.55, escala x/z elíptica contrafase, rotación y propia) alrededor de la cabeza.
- **Envenenado**: 8 puff verdes expandiéndose (sin(π·age)) alrededor del cuerpo, deriva lenta.
- **Concentrando**: aura tipo supersaiyán — 3 capas aditivas ascendiendo de todo el cuerpo (núcleo blanco #ffffff rápido, medio celeste #bfdbfe, exterior azul #3b82f6 lento), vaivén senoidal + swirl, superposición = energy flare.
- **Aturdido**: 4 estrellas ⭐ billboardeadas orbitando la cabeza (radio 0.18·scale, y = topY − 0.08·scale, 2.2 rad/s).
- **Restringido**: 4 cadenas de eslabones torus (metal #94a3b8) en esquinas del token, del cuerpo al suelo con sway. **v2: eslabones convergen todos a un punto central a la mitad de la altura del modelo (0.5·scale) — quaternion setFromUnitVectors(eje Z torus → dirección base→centro) + sag parabólico; eslabón maestro torus #64748b en el punto de unión. v3: eslabones ELÍPTICOS** — torus con scale local `[1.6,1,1]` (elongados tipo eslabón real), alternando 90° por eslabón (`(l % 2) · π/2`) para que se toquen/entrelacen como cadena; 5 eslabones por cadena, tube 0.019·scale.
- **Derribado**: 3 "z" blancas ascendiendo en cascada con fade.
- **Ciego**: 6 wisps grises lentos alrededor de la cabeza (alpha 0.55).
- **Invisible**: 12 destellos violetas parpadeando (twinkle cuadrado) alrededor del cuerpo translúcido.
- **Muerto** (`DeadFx`, rebuild — espacio mundo): se monta vía `createPortal` a la `scene` y sigue `worldCenter` de `getVisualTokenBounds(root)` (~cada 12 frames), como `CursedFx`/`BlessedFx`. El componente queda siempre montado con prop `active` para disolver al quitar el estado. Capas: (1) **desaturación del token** — clona los materiales del cuerpo (poda `userData.isVfx`, snapshots de originales en `WeakMap`, soporta material-array) y aplica por frame: luminancia → lerp a gris 80%, tinte pizarra `#8a929e` 16%, brillo −15%, emisivo ×0.45; fade-in ~0.6s ("se apaga la vida"), meshes que cargan a mitad de fade también se clonan; al quitar el estado revierte en ~0.35s y restaura los materiales originales + `dispose()` de clones (flag opcional `tiltOnDeath=false` ladea el token restaurando su rotación); (2) **escape del alma one-shot ~1.4s** — 3 `TubeGeometry` en espiral ascendente con `ShaderMaterial` aditivo (scroll `sin(along·34−10t)`, revelado `uProgress` 0→1s, fade-out hasta 1.4s, gradiente `#6a5fa8` cola → `#dbe6ff` cabeza) + ráfaga radial de 14 cenizas desde la base con gravedad suave; (3) **mancha de reposo** — `CanvasTexture` 512² de borde orgánico ruidoso (centro `#0b0c10` ~0.55, halo indigo sutil) en plano a `groundY+0.012`, radio `radiusXZ·1.45` (modelo) / `·1.38` (esfera), `NormalBlending` + `polygonOffset`; (4) **bruma baja** — 5 billboards con `ShaderMaterial` fBm 4 octavas (`NormalBlending`, `#1c1e26→#5c6370`, opacidad ~0.3, fade en bordes) entre `groundY` y `+height·0.35`; (5) **cenizas + ecos** — `ParticleField` ×2: 22 motas grises `#8d97a8` en anillo `radiusXZ·1.0–1.3` cayendo/float muy lento, y 8 ecos `#8c82e6` aditivos subiendo desde el centro sin superar la cabeza; (6) **`PointLight #6f7ea8`** junto a la base (`groundY+height·0.25`), respiración `sin(0.7t)`. Todo `depthWrite:false`/`depthTest:true`; el badge 💀 sube a `topY·1.2+0.2·tokenScale` (`StatusIconMarkers`). Icono 💀.
- **Electrificado**: rayos ⚡ aditivos — 8 rayos forma relámpago (Shape zigzag, #fde047 con núcleo blanco #ffffff alternado, ×0.55) en 2 bandas del cuerpo (topY·0.28 y topY·0.7), flicker senoidal por fase (escala y + opacity por rayo), grupo rota 0.7 rad/s + 14 chispas blancas radiales volando hacia afuera con fade. Icono ⚡.
- **Helado**: 9 copos de nieve (Shape 12 puntas hexagonales, diminutos 0.055·scale) cayendo con spin y sway + 7 puffos de aliento frío #e0f2fe creciendo/encogiendo en la base.
- **Maldito**: ver la entrada canónica de `CursedFx` (rebuild v3) en la sección de estados de mente — 4 máscaras Ghostface en órbita 360° real alrededor del centro visual del token (portal a escena, bounds de `getVisualTokenBounds`, oclusión por depth buffer).
- **Enfermo**: 8 burbujas verdosas #a3e635 translúcidas subiendo lento con wobble (crecen/encogen senoidal). Icono 🤢.
- **Petrificado**: el modelo se vuelve color piedra (#9ca3af, emissive gris tenue — originales guardados en WeakMap y restaurados al quitar) + 10 motas de polvo derivando/asentándose.
- **Encantado**: 3 corazones 💗 billboard subiendo en bucle con sway + latido de escala + 6 motas rosas #f9a8d4 aditivas twinkle en la cabeza. Icono 💞.
- **Silenciado**: 3 ondas de sonido rotas (arcos Shape, billboardeados) #94a3b8 pulsando hacia afuera desde la cabeza con fade. Icono 🔇.
- **Bendecido**: ver la entrada canónica de `BlessedFx` (rebuild en espacio mundo) en la sección de estados de mente — sello sagrado en el suelo + halo elevado + contraluz + motas en espiral + rim light. Icono ✨.
- **Menú contextual agrupado**: sección "Activas" (quitar rápido) + 4 categorías (Físico/Control/Mente/Sobrenatural) — evita lista plana de 18 ítems.
- **Motor**: `ParticleField` genérico = instancedMesh pool (1 draw call por campo), respawn automático, fade por escala. Sin gate de perf (ops triviales).

### Fase C — Polish ✓ (commit pendiente)
8. Config por condición: mostrar solo badge / badge+aura / aura+animación, intensidad.
9. Test: extender `tests/e2e/status.spec.ts` (marcar via API, assert snapshot en players).
10. ADR corto en `docs/adr/` si la semántica invisible lo amerita.

**Decisiones tomadas en C:** *(config geométrica — SUPERSEDIDA por rework iconos, ver abajo; apply: config por condición = editar statusMarkers, cero cambios en renderer, sigue vigente)*
- **Config en `statusMarkers.ts`** (STATUS_CONFIG derivada de STATUS_OPTIONS): campos `aura` ('ring'|'flame'|'none'), `anim` ('pulse'|'spin'|'none'), `intensity`, `spinArc` (rad), `spinDir`. StatusAura consume la config — agrego una condición nueva = editar statusMarkers, cero cambios en renderer.
- Valores por condición: burning=flame; bleeding=pulse; concentrating=spin lento (arc 5.2, dir −1, intensity 0.33); stunned=spin rápido (arc 2.6, intensity 1.4); resto estático ring.
- **ADR NO escrito**: semántica invisible ya documentada en este doc (Fase B) — el ADR no aporta; se evita ruido.
- **e2e S3**: marca `['bleeding','invisible']` via PUT directo (spread del GET + statuses) → snapshot invitación contiene ambos. Complementa S1 (UI toggle) y S2 (snapshot).

## Riesgos
- **Perf 3D**: muchas auras animadas → decidido en Fase B: sin gate por ahora (ops triviales); re-activar si fps cae con muchos tokens.
- **conflicto invisible vs luz/fog**: token invisible sigue afectado por iluminación (no es "etéreo" salvo que se pida).
- **Drag/drop y aura**: aura en grupo hijo no interfiere con raycasting del token (pointer-events en el mesh del modelo, aura con `raycast` deshabilitado).

## No incluido (fuera de alcance por ahora)
- Condiciones con duración/timer automático.
- Effects mecánicos (ventaja/desventaja en tiradas).
- Auras radiales de área (efecto "campo" sobre otros tokens).