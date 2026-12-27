# Design Spec: Sub-Escenas (Mapas de Bolsillo)

**Fecha**: 2026-12-26
**Estado**: Implementación MVP iniciada (2026-12-26)

## 1. Intención y Por qué
Permitir que un asset de imagen en modo mapa funcione como un entorno jugable independiente dentro de una escena. Esto evita la necesidad de cambiar de escena global para situaciones como un barco en el mar, una habitación secreta o una dimensión paralela. El DM puede orquestar la acción en múltiples planos sin perder el contexto del mapa base.

## 2. Metas (Goals)
- **Contenedores de Lógica**: Los assets-mapa pueden tener sus propios muros, luces, zonas, clima y nivel de iluminación.
- **Vínculo Jerárquico**: Todo el contenido "pintado" o colocado sobre un asset-mapa queda vinculado a él (si el asset se mueve, su contenido se mueve; si se borra, se advierte sobre la pérdida de datos).
- **Enfoque del DM**: Una interfaz para editar un sub-mapa sin que el resto de la escena interfiera.
- **Navegación Contenida**: Los jugadores pueden entrar a estos mapas y quedar "anclados" a ellos (movimiento relativo y cámara automática).

## 3. No-Metas (Non-Goals)
- Recursión infinita: Los mapas de bolsillo no necesitan contener otros mapas de bolsillo (al menos en V1).
- Transiciones físicas suaves: No se requiere que el jugador "salte" del barco al agua mediante física; es una transición lógica gestionada por el DM o por triggers.

## 4. Diseño Técnico (Propuesta)

### 4.1. Extensión del Modelo de Datos
- **`ImageMetadata`**: Añadir campos opcionales:
  - `weather?: string`: Clima local del asset.
  - `lighting?: string`: Iluminación local del asset.
  - `fogData?: string`: (Opcional) máscara de niebla local para ese asset.
- **Vínculos**: Los ítems (muros, luces, zonas) que pertenecen al sub-mapa usarán el sistema de `attachmentIds` ya existente en `SceneItem`.

### 4.2. Interfaz del DM (DmDashboard)
- **Botón "Enfocar Mapa"**: Disponible al seleccionar un asset en `mode: 'map'`.
- **Modo Edición**: Al enfocar, el `SceneRenderer` aplicará un filtro visual (dim) al resto de la escena y establecerá un `offsetY` y coordenadas locales para las herramientas de dibujo.
- **Modal de Advertencia**: Al cambiar un mapa de vuelta a `mode: 'asset'`, se verificará si tiene ítems vinculados (`attachmentIds`) y se pedirá confirmación.

### 4.3. Renderizado (SceneRenderer)
- **Capas de Clima**: `WeatherFX` se instanciará tanto globalmente como sobre cada asset-mapa que tenga clima definido.
- **Luces y Sombras**: Las luces vinculadas a un asset solo proyectarán sombras sobre ese asset y el mapa base (si la altura lo permite).

### 4.4. Movimiento del Jugador
- **Sistema de "Check-in"**: Cuando una ficha entra a un sub-mapa (movida por el DM o vía trigger), su posición en la base de datos sigue siendo global, pero el cliente la renderiza y mueve relativa al asset.
- **Cámara**: Al entrar a un sub-mapa, la cámara del jugador hará un `tween` hacia el centro del asset con el zoom adecuado.

## 5. Decisiones del Builder
- Se utilizará el sistema de `attachments` existente para evitar crear una nueva tabla de relaciones.
- El clima local reutilizará los componentes `Rain`, `Snow` y `FogDrift` pero limitados al bounding box del asset.

## 6. Riesgos
- **Rendimiento**: Múltiples capas de clima y niebla pueden impactar los FPS. Se debe optimizar el renderizado de partículas.
- **Coordenadas**: El cálculo de muros locales sobre un ítem rotado y escalado requiere precisión trigonométrica para evitar desfases en el `SceneRenderer`.

## 7. Estado de implementación MVP
- Implementado: superficies caminables `mode: 'map'`, altura de superficie, foco persistido en metadata, cámara automática solo al cambiar el mapa enfocado (no al editar tamaño, rotación o posición), iluminación local y clima local acotado al plano del asset.
- Implementado: la posición de un asset en modo mapa queda fija después de guardarse como mapa; el DM conserva la edición de escala y rotación. Convertirlo de nuevo a asset libera la posición; si contiene `attachmentIds`, se confirma antes de eliminarlos.
- Implementado: los límites de escala del mapa base y de los recursos coinciden según el tipo de fondo (300 para mapas 2D y 1000 para GLB/GLTF).
- Implementado: fichas pueden moverse fuera del mapa base si están dentro de una superficie `mode: 'map'`; DM y jugador usan la misma validación geométrica rotada.
- Implementado: el DM puede duplicar fichas y recursos de imagen. La ficha duplicada conserva personaje/estadísticas con posición e identidad de instancia independientes; el recurso conserva metadata, pero la copia empieza sin attachments.
- Implementado: los room skins ajustan escala y extensión para envolver el mapa base y los submapas colocados, manteniendo anclada la base del entorno.
- Pendiente: vínculo automático de nuevos muros/luces/zonas al asset enfocado, niebla local persistente, trazado local con coordenadas relativas y focos jerárquicos de varios mapas solapados.
