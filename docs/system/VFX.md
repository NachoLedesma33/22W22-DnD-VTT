# VFX de habilidades — renderer procedural por habilidad

> Estado: evolución visual de las 36 habilidades implementada en `VfxBurst.tsx`. Contrato funcional sin cambios; el broadcast WS cubre DM→jugador y jugador→DM.
> Alcance anterior (5 VFX, textura radial por familia, sin luces ni librerías externas): **RESUELTO / SUPERADO**. Se conserva aquí como registro histórico; ya no describe el renderer actual.

## Contrato `VfxEffect`

Definido en `apps/dm/src/components/VfxBurst.tsx`. `VfxType` vive en `apps/dm/src/lib/vfxParticles.ts`.

| Campo | Tipo | Valor / rango | Nota |
|---|---|---|---|
| `id` | `number` | `Date.now()` | Seed del burst; identidad propia por disparo. |
| `type` | `VfxType` | 36 variantes | `fire`, `ice`, `lightning`, `heal`, `void`, `flamethrower`, `thunder`, `meteor`, `frostnova`, `poison`, `holy`, `shadow`, `arcane`, `arrow`, `arrowrain`, `throwingknife`, `javelin`, `slash`, `cleave`, `gunshot`, `burstfire`, `punch`, `slam`, `chainlightning`, `icespear`, `hail`, `earthquake`, `vines`, `bleed`, `toxiccloud`, `sonicwave`, `forcepush`, `gravityfield`, `barrier`, `lifedrain`, `hex`. |
| `from` | `[number, number, number]` | `[x, 0.6, z]` | `y=0.6` fijado por `backend/routes.py`. |
| `to` | `[number, number, number]` | `[x, 0.6, z]` | Ídem. |
| `duration` | `number` | `1500` ms | Fijado en `DmDashboard.tsx` / `PlayerView.tsx`. |
| `startedAt` | `number \| undefined` | `performance.now()` | Renderer lo ignora: usa su primer frame para absorber latencia del WS. |

## Flujo (DM ↔ jugador)

```
DM: menú "Habilidades VFX" (data-anchor="vfx", testid vfx-menu)
  → handleTokenClick(atacante, objetivo)   [DmDashboard.tsx]
  → setVfx local + api.campaigns.placeVfx()
  → POST /api/campaigns/{id}/vfx  { type, from_x, from_z, to_x, to_z }
  → backend/routes.py  → WS { type:'vfx', vfx_type, from:[x,0.6,z], to:[x,0.6,z] }
  → usePlayerSync.ts  → onVfx  → setVfx  [PlayerView.tsx]
  → SceneRenderer.tsx  → <ScaledVfx> → <VfxBurst effect={e} />
  → cleanup local a los 2000 ms

jugador: menú VFX → setVfx local (inmediato) + api.campaigns.placeVfxByInvite()
   → POST /api/campaigns/invite/{code}/vfx
   → backend/routes.py → WS a la sala de campaña
   → DmDashboard.tsx onmessage → setVfx; descarta el eco de sus propios disparos
     comparando huella type|from.x|from.z|to.x|to.z (ventana 3 s)
   → usePlayerSync.ts → onVfx en el jugador; descarta su propio eco con la
     misma huella (ventana 3 s), así no duplica el efecto ya mostrado localmente
```

Archivos funcionales del flujo (contrato congelado):
`backend/routes.py`, `backend/models.py` (`can_use_vfx`), `backend/database.py`, `backend/schemas.py`,
`apps/dm/src/lib/usePlayerSync.ts`, `apps/dm/src/pages/DmDashboard.tsx`,
`apps/dm/src/pages/PlayerView.tsx`, `apps/dm/src/lib/api.ts`.

Guardrail: `tests/e2e/vfx.spec.ts` intercepta el POST, fija `type` y `from/to` para `fire`, dispara `Rayo` (locator `exact`) y falla si aparecen errores `WebGL|shader|ERROR: 0:` en consola. `VFX3` dispara `chainlightning`, `lifedrain`, `hex` y `earthquake` con el mismo filtro de errores.

## Origen y movimiento

Origen centralizado en `vfxEmitterPose(type, t, from, to, offsetY)` (función pura en `VfxBurst.tsx`), usada por el renderer para posición y dirección del emisor.

| Grupo | Tipos | Origen |
|---|---|---|
| `projectile` | `fire`, `ice`, `lightning`, `meteor`, `poison`, `arrow`, `throwingknife`, `javelin`, `slash`, `cleave`, `punch`, `slam`, `icespear`, `gunshot` | Atacante (`from`) → objetivo (`to`), con arco por tipo (`ARC`). |
| `stream` | `flamethrower`, `burstfire`, `chainlightning`, `forcepush` | Atacante, dirigido al objetivo. |
| `strike` | `thunder` | Centrado en objetivo (rayo cae desde arriba). |
| `impact` | `heal`, `void`, `frostnova`, `holy`, `shadow`, `arcane`, `arrowrain`, `hail`, `earthquake`, `vines`, `bleed`, `toxiccloud`, `sonicwave`, `gravityfield`, `barrier`, `lifedrain`, `hex` | Centrado en objetivo. |

### Lunge melee (solo visual)

`MELEE_VFX` (`slash`, `cleave`, `punch`, `slam`) vive en `lib/vfxParticles.ts`. `handleTokenClick` en `DmDashboard.tsx` guarda un override de posición del atacante: se detiene a `0.9` del objetivo y permanece ahí. El override alimenta el `characters` de `SceneRenderer` y se descarta cuando el WS mueve esa ficha (`sceneChars`). Ni `sceneChars` ni el contrato DM→WS cambian; la interpolación 60fps existente produce el abalanchamiento. El impacto se ve en ambos tokens: `impactFrom` en el atacante y `ring`/`burst` en el objetivo. `burstfire` usa un canal paralelo (`recoilAnimRef`/`recoilOverrides` en `DmDashboard.tsx`): ~11 pulsos de jitter opuestos al objetivo cada ~68 ms durante la ráfaga, sumados como delta sobre la posición del token (solo vista DM, como el lunge).

### Habilidades adicionales (13)

| `type` | Etiqueta | Sello visual propio |
|---|---|---|
| `chainlightning` | Rayo en cadena | `bolts.hops:3` — el arco salta `from→to→areaPoints` (targets cercanos vía `areaPoints`, ahora también para este tipo) con 75 ms entre saltos, cada arco más fino y tenue (`dimStep`), 1 rama por salto, destellos en cada nodo. |
| `icespear` | Lanza de hielo | Carga de cristales en el tirador (`grow` + `anchor:'from'`), lanza `mesh:'spear'` en `shot` (400-480 ms, giro sobre su eje), estela de chispas con `echoes` e impacto `arrival` con fragmentos `frag`, parches de escarcha y tinte cian del objetivo. |
| `hail` | Granizo | `bounce` de icosaedros `mesh:'hail'` (58, caída con gravedad −55 y 1-2 rebotes, sombras que crecen), astillas `shard`/`chip` por impacto, destellos `burstPoints` en tokens del área (`areaPoints`, `VFX_AREA_RADIUS`), parches de escarcha y neblina fría residual. |
| `earthquake` | Terremoto | Anillo de radio 5, escombros que caen, polvo pegado al suelo y esquirlas en órbita. |
| `vines` | Enredaderas | `Look.vineTendrils`: 8 `TubeGeometry` sobre `CatmullRomCurve3` que brotan del suelo en espiral y abrazan el token — crecimiento escalonado por `drawRange` (sin allocs por frame), taper radial + sway orgánico por shader (`aAxis` attribute + `onBeforeCompile`, uTime/uPhase/uSway con "respiración"), vertex colors corteza→bosque→musgo, `bumpMap` de fibra procedural (`getFiberTexture`), espinas `InstancedMesh` acopladas a la curva, polvo de tierra al brotar, mancha `frost`/`stain` de tierra y retracción hacia el suelo al final. Duración 2400 ms. |
| `bleed` | Hemorragia | Brote balístico real (`mode:'blood'`, config `BLEED_VFX_CONFIG`): gotas con posición/velocidad 3D, gravedad y drag horizontal, nacidas en la herida (~0.55 de altura) en cono opuesto al atacante con elevación 30-50°. Emisión en pulsos decrecientes (0-120 ms + 0.20/0.50/0.85/1.25 s) + goteo 1.4-4.4 s + bruma de microgotas por pulso. Blending normal, rojos oscuros saturados y `flat` (sin rampa de temperatura), borde líquido (`wet`, umbral de alfa con ruido), estiramiento por velocidad (hasta ×4 cerca del origen → hilo que se rompe en gotas). **Manchas de impacto** (`InstancedMesh` + `STAIN_VERTEX/FRAGMENT`, `aInfo`=birth/seed): elípticas orientadas al vuelo con satélites, shader con secado (oscurece a `colorDry`, pierde el especular) y desvanecido. Charco `frost`/`stain` que crece en `poolGrowTime`. Retroceso breve del objetivo (~100 ms) vía `recoilAnimRef` en `DmDashboard`. Duración `VFX_DURATION_MS.bleed = 14000`. |
| `toxiccloud` | Nube tóxica | Humo verde persistente que asciende, con motes ácidos en órbita. |
| `sonicwave` | Onda sónica | `shockRings` ×4 escalonados cada ~100 ms (borde brillante + relleno con gradiente radial que se apaga hacia adentro), polvo claro empujado hacia afuera, runas en órbita y chispas. |
| `forcepush` | Empujón arcano | Cono direccional de runas orientadas, retroceso en `from` e impacto en `to`. |
| `gravityfield` | Campo de gravedad | Implosión con giro inverso (`spin` negativo) de runas, escombros y humo. |
| `barrier` | Barrera de energía | Cúpula de runas/chispas que ascienden en órbita sobre anillo base. |
| `lifedrain` | Drenaje de vida | Morado: `Look.siphons` — 3 hebras `TubeGeometry` trenzadas (CatmullRom con offset helicoidal, hebra central más gruesa) de `to`→`from` con `ShaderMaterial` propio (scroll de flujo hacia el lanzador, fresnel núcleo blanco-rosado→magenta→violeta, corte progresivo desde el objetivo en la disipación). Esencia succionada (`siphon`/`riseFrom`), disco oscuro con borde magenta (`decal`) + `contractRings` que se contraen en el objetivo, `impactFrom` + `shockRings` con `origin:'from'` (ondas de absorción) y `PointLight` magenta anclada al lanzador (`light.at:'from'`) que pulsa con el flujo. **Altura de emisión**: si el token es un modelo 3D medido, los filamentos, partículas `siphon`/`implode`/`riseFrom`, la luz y la herida de `bleed` nacen en la mitad real del modelo (`anchorToY`/`anchorFromY`); los orbes 2D mantienen la altura fija. Duración 2000 ms. |
| `hex` | Maldición | Morado: zarcillos `mesh:'tendril'` que se enroscan, volutas oscuras en el suelo, ojos magenta pulsantes (`pulse`), runas que caen (`rain`), marca rúnica oscura flotante con brillo magenta y ceniza final. |

## Renderer actual

`VfxBurst.tsx` no usa `three.quarks`. Dibuja cada burst con `THREE.Points` + `ShaderMaterial` propio.

- **Sprites procedurales**: `soft`, `flame`, `smoke`, `spark`, `shard`, `rune`, `arrow`, `blade`, `bullet`. Se generan en canvas 64×64 y se cachean module-level vía `memoByKey('vfx-sprite-...')`. No se hace `dispose()` por burst.
- **Shader**: 3 paradas de color por capa (`uColorA/B/C`), rotación por `aRot` + `uSpin`, escala creciente por `uEndScale`, fade por edad, `uGlow > 1` con `toneMapped:false` y `AdditiveBlending`. Humo usa `additive:false`.
- **Orientación**: sprite por defecto rota con ángulo fijo por seed. Capas `oriented:true` (flecha, jabalina, balas, lluvia de flechas) recalculan `aRot` por frame proyectando la velocidad a pantalla, así punta/estela siguen la trayectoria; `uSpin` se suma encima. `rain` apunta la flecha hacia abajo y la clava en el suelo del objetivo.
- **Capas por habilidad** (`LOOKS`): combinan modos `head`, `trail`, `burst`, `recoil`, `stream`, `rise`, `riseFrom`, `implode`, `orbit`, `rain`, `siphon`, `chain`, `shot`, `fall`, `burstArea`, `burstPoints`; parámetros `birth`, `life`, `size`, `speed`, `spread`, `rise`, `gravity`, `drag`, `radius`, `spin`, `glow`, `opacity`, `endScale`, `oriented`, `spawnHeight`, `arrival`, `stretch`, `minPx`, `flight`, `stagger`, `echoes`, `stick`, `disc`. `recoil` emite en `from` (atacante) para el impacto doble de melee y armas de fuego (incluye eyección de casquillos en `gunshot`/`burstfire`).
- **Proyectiles `shot`/`fall`**: `shot` es un proyectil individual con objetivo propio (`ex/ey/ez` = `to` + cono de dispersión `cone`, ~20% de fallos lejanos), vuelo lineal en `flight` segundos y estela por `echoes` (fantasmas ~13 ms detrás). `fall` es una flecha que nace a `spawnHeight` con ángulo 65-75°, cae a un punto aleatorio del disco `spread` y queda clavada `stick` segundos antes del fade. `burstArea`/`burstPoints` reparten impactos en un disco (`disc`) o sobre tokens del área (`areaPoints` de `VfxEffect`, calculados en `ScaledVfx` con `VFX_AREA_RADIUS`). `stagger` espacia los `birth` uniformemente (cadencia de ráfaga). `stretch` afina el sprite (grosor ≈ `pointSize/stretch`) y `minPx` (`uMinPx`) fija el tamaño mínimo en pantalla para zoom-out.
- **Telegraph y sombras (`arrowrain`, `hail`)**: `Look.decal` dibuja un `CircleGeometry` + `RingGeometry` planos sobre el objetivo que persisten durante el área; `Look.shadows` crea un `InstancedMesh` de elipses bajo cada punto de impacto (`fall`/`bounce`), que crecen con la fracción de caída/bote.
- **Mallas de hielo (`mesh`)**: las capas pueden declarar `mesh: 'crystal' | 'chip' | 'hail' | 'spear' | 'frag'` y renderizan como `InstancedMesh` con `MeshPhysicalMaterial` (`flatShading`, `clearcoat`, leve emisivo, tinte por instancia) en vez de `THREE.Points`. Geometrías procedurales en `meshGeometry` (prisma hexagonal, icosaedro, astillas). Modos propios: `grow` (crecimiento elástico con overshoot + agrietamiento final, `params` = tilt/crecimiento/seed, `anchor:'from'|'to'`) y `bounce` (balística con 1-2 rebotes, `params` = t1/vuelo2/vyUp/fase). En `shot` la instancia se alinea a la dirección de vuelo y gira sobre su eje. `ice` usa cristales `grow` + `Look.frost` (decal circular con textura procedural de copo generado en canvas, crece desde el centro y se encoge al final); `hail`/`icespear` usan `Look.frostPatches` (`InstancedMesh` de parches que aparecen escalonados en el área).
- **Tinte cian**: `ice`, `hail` e `icespear` tiñen de cian suave al token en `effect.to` mientras dura el efecto: `SceneRenderer` calcula `iceTintIds` (chars a ≤0.9 unidades del impacto) y lo pasa como prop `iceTint` por `DraggableToken` a `TokenSprite`/`TokenModel` (lerp hacia `#a8dcff` con emisivo cian; `petrified` tiene prioridad).
- **Estructuras de suelo y volumen (`Look`)**: además de `decal`/`ring`, un Look puede declarar `glyphs` (1-3 `CircleGeometry` con textura procedural de runas/sigilo generada en canvas — `makeGlyphTexture` — que aparecen con "dibujado" en ~300 ms y giran en sentidos opuestos), `column` (haz vertical con `ShaderMaterial` propio: fade vertical + borde fresnel sin tapa + 4 god rays, para `holy`), `contractRings` (anillos finos que se **contraen** hacia el centro, para `void`), `halo` (anillo de luz horizontal sobre el token que pulsa, para `holy`), `siphons` (hebras de `TubeGeometry` trenzadas con `ShaderMaterial` de flujo/fresnel/corte, para `lifedrain`) y `vineTendrils` (enredaderas 3D con crecimiento por `drawRange`, sway y retracción, para `vines`) y `frost`/`frostPatches` con `tex:'stain'` (mancha orgánica procedural para sangre: `growSec` controla el crecimiento lento del charco y `dry` oscurece el color hacia el final).
- **Anclas de altura por token 3D**: `TokenModel` mide el bbox del GLTF y lo guarda en `tokenModelHeights` (`lib/tokenBounds.ts`, por `sceneCharId`). `ScaledVfx` busca el char más cercano a `from`/`to`; si tiene `modelUrl` y altura medida, pasa `anchorFromY`/`anchorToY` (mitad del modelo, en coords locales del efecto) a `VfxBurst`. Los modos que nacen "en el cuerpo" (`siphon`, `implode`, `riseFrom`, herida de `blood`, luz `at:'from'`, extremos de `siphons`) usan el anchor cuando existe; si no, altura fija (~0.6-1.15). Orbes 2D no cambian.
- **Modos y flags nuevos**: `spiralIn` (partículas que espiralan **hacia adentro** acelerando y achicándose, para `void`), `blood` (gota balística 3D: `params`=[vx0,vy0,vz0], `ex/ey/ez/flight`=punto y tiempo de impacto al piso, `aStretch` por velocidad para el hilo cerca del origen; la capa genera además `stains`, decals de impacto horneados con shader propio de secado/desvanecido, para `bleed`), `mesh:'tendril'` (zarcillo curvo que nace del piso y se enrosca/balancea hacia el token en modo `grow`, para `shadow`/`hex`), `wet` (uniform `uHardEdge`: umbral de alfa con ruido → borde líquido nítido tipo metaball, para `bleed`), `pulse` (amplitud de `uPulse` por capa: parpadeo de ojos magenta y marca rúnica). `decal` admite `fillColor`/`rimColor` separados (disco oscuro + borde brillante de `void`, halo violeta profundo de `arcane`).
- **Duraciones por tipo**: `vfxDurationMs(type)` en `lib/vfxParticles.ts` extiende efectos que necesitan más de 1500 ms: `bleed` 14000 (brote + secado + desvanecido de manchas), `hex` 2800, `shadow` 2600, `arcane` 2000, `holy` 2100, `void` 1900; y acorta los de descarga: `sonicwave` 1600. Los rayos se estiraron: `lightning` 1700, `thunder` 2400, `chainlightning` 2500 (el `dur` de `Look.bolts` es fracción de la duración y la regeneración de la forma bajó a ~90 ms para un flicker menos nervioso). El timeout de remoción en `DmDashboard`/`PlayerView` usa `duration + buffer`.
- **Física**: avance con `speed` y `drag` opcional, gravedad, subida, estela con dirección inversa al movimiento, chispas alargadas y fragmentos angulares. `rain` siembra flechas escalonadas desde `spawnHeight` sobre el área del objetivo.
- **Tiempo de vuelo**: `FLIGHT` define `arrow: 0.62` y `javelin: 0.7` como fracción de duración en que el proyectil llega; la estela se corta ahí, el impacto (astillas, chispas, polvo de suelo y escombros) arranca en ese instante y la punta vibra al clavarse. En `gunshot` el impacto y el anillo son `arrival`: `arrivalT = (birthMedio·duración + vueloMedio) / duración` de la capa `shot`, así el impacto dispara cuando el trazador toca al objetivo; `burstfire` escalona impactos con `burstArea` en la ventana de la ráfaga.
- **Rayos (`Look.bolts`)**: `lightning`, `thunder` y `chainlightning` usan cintas orientadas a cámara generadas por **desplazamiento de punto medio** (`genBoltPath`, 32 segmentos el principal + 14 por rama): el rayo se **regenera cada ~50 ms** con nueva semilla y parpadea (flicker + dropouts). Núcleo blanco fino (`width` ~0.05) + halo aditivo cian-violeta ×4.2. Opciones: `sky` (cae desde +5.2 de altura, `thunder`), `hops`/`delayStep`/`dimStep` (saltos encadenados, `chainlightning`), `branches` (ramas tenues desde puntos del principal). `thunder` suma `shockRings` (3 anillos rápidos con `RingGeometry` brillante + `CircleGeometry` con textura radial `getRingFillTexture`), scorch `frost`/`stain`, polvo gris claro, y en `SceneRenderer` un **flash blanco de pantalla completa (CSS, 90 ms, α 0.28)** + **shake de cámara (~4-6 px, 180 ms)** para `thunder` y `sonicwave`.
- **Complementos**: `RingGeometry` expansivo en el impacto (`ring`) y otro en el atacante (`impactFrom`, melee/armas de fuego), roca visible hasta `t<0.76` en `meteor`. Sin `PointLight` por burst: iluminaba la niebla y aclaraba el mapa completo.
- **Audio**: `lib/vfxSound.ts` dispara un sonido procedural Web Audio por cada uno de los 36 tipos al montar el burst, con volumen derivado del master. Sin assets ni dependencias nuevas; `VfxBurst.tsx` lo llama una vez por efecto, cubriendo DM y jugador.

Coste: un anillo opcional, un mesh de roca opcional, un `<points>` por capa y los rayos (`bolts`: hasta `hops × (1+branches)` cintas de 32/14 segmentos) más `shockRings` (2 meshes por anillo). Geometrías y materiales se liberan al desmontar; las texturas cacheadas no.

## `lib/vfxParticles.ts`

Sigue siendo matemática pura: sin `three`, sin DOM, sin `Math.random`.

- `VfxType`, `MOTION`, `ARC`, `RECIPES`, `memoByKey`, `seededRandom` y `vfxEmitterPose` alimentan el renderer.
- `sampleVfx`, `layerCount` y las 5 capas históricas (`core`, `trail`, `motes`, `impact`, `aftermath`, 192 partículas) **quedan solo para specs deterministas**; el renderer actual ya no las consume.

## Decisiones / deuda

- `three.quarks@0.15.5` sigue instalado en `apps/dm/package.json` y `package-lock.json`, pero `VfxBurst.tsx` no lo importa. Pendiente decisión: removerlo o reservarlo para otra capa.
- El catálogo de 36 entradas y sus etiquetas en español viven en los menús de `DmDashboard.tsx` y `PlayerView.tsx` (mismos 4 grupos).
- Aesthetic final requiere QA visual humana: e2e cubre contrato y errores de shader, no realismo percibido.
- `Maldito` (`cursed`) no dispara `BloomPass` global. Violeta unificado `#9e38ff` (`uColor` de la estela y shader del vórtice; el cuerpo de cara usa el mismo tono en `rim`). **Sin estela de humo por cara**: se removieron `smokeGeo`/`smokeMat` y su `<points>` hijo del grupo de cada cara; queda solo la estela global de almas (`NormalBlending`, 120 puntos, alfa ×0.45, 2.8 vueltas, radio 0.62→0.40×, ondulación ×0.09) que serpentea alrededor del token. **Serpenteo principal del trazado**, con un **mini serpenteo local** en el vertex shader de la cara: onda X/Y/Z de amplitudes 0.035/0.03/0.01 (≈⅓ del anterior), reforzada en la cola (`body = 0.25 + 0.75·tail`), sin bamboleo Z local. Las 3 caras salen disparadas hacia afuera y se cierran en espiral hasta el centro del token: 2.4 vueltas, radio 0.98→0.08×, arco sinusoidal (base → `topY+0.18×` → base), más un **desplazamiento tangente en S** (2 ondas de `sin(p·4π)`, ±0.36×). Ciclo común de 0.16/s con fases `i/3` para que **entren de una en una** (sincronizadas, sin deriva); giro Z/Y/X solo oscilación de orientación. `fout` 0.92→1.0 mantiene la cara visible mientras se sumerge; encogimiento hasta 0.225×. Opacidad `uFade` 1.1 con degradado `core→rim` y `grad` vertical intactos. Vórtice de implosión tipo `void` (96 puntos sprite difuso, `NormalBlending`, alfa ×0.28) sin `PointLight` ni audio. Icono de estado reducido a 0.42× en `SceneRenderer.tsx`.
- Niebla del jugador: `PlayerView.tsx` pasa `fogColor="rgba(0, 0, 0, 0.98)"`. El DM conserva `rgba(15, 23, 42, 0.55)` en `DmDashboard.tsx`.

## Verificación

```
npm run typecheck
npm run lint
npm run test --workspace=apps/dm
npm run test:e2e -- tests/e2e/vfx.spec.ts
```
