import { useEffect, useRef, useState, Suspense, lazy } from 'react';
import { useParams } from 'react-router-dom';
import { api, Scene, SceneCharacter, Character, NPC, Map } from '@/lib/api';
import { staticUrl } from '@/lib/staticUrl';
const SceneRenderer = lazy(() => import('@/components/SceneRenderer'));
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import type { Occluder } from '@/lib/lightOcclusion';
import type { FogRegion } from '@/lib/fogMask';

// Esta vista es una vista previa read-only sin items ni niebla: listas vacías
// constantes, para no crear un array nuevo en cada render del preview.
const NO_OCCLUDERS: Occluder[] = [];
const NO_FOG_REGIONS: FogRegion[] = [];

function randomOffset(): number {
  return Math.random() * 4 - 2;
}

export default function SceneDetail() {
  const { id: campaignId, sceneId } = useParams<{ id: string; sceneId: string }>();
  const [scene, setScene] = useState<Scene | null>(null);
  const [sceneChars, setSceneChars] = useState<SceneCharacter[]>([]);
  const [characters, setCharacters] = useState<Character[]>([]);
  const [npcs, setNpcs] = useState<NPC[]>([]);
  const [maps, setMaps] = useState<Map[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [lighting, setLighting] = useState('neutral');
  const [notes, setNotes] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const audioFileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!campaignId || !sceneId) return;
    Promise.all([
      api.scenes.get(campaignId, sceneId),
      api.scenes.getCharacters(campaignId, sceneId).catch(() => []),
      api.characters.list(campaignId).catch(() => []),
      api.npcs.list(campaignId).catch(() => []),
      api.maps.list(campaignId).catch(() => []),
    ])
      .then(([s, sc, c, n, m]) => {
        setScene(s);
        setSceneChars(sc);
        setCharacters(c);
        setNpcs(n);
        setMaps(m);
        setName(s.name);
        setDesc(s.description);
        setLighting(s.lighting);
        setNotes(s.notes || '');
      })
      .finally(() => setLoading(false));
  }, [campaignId, sceneId]);

  useEffect(() => {
    if (!campaignId || !sceneId) return;
    let cancelled = false;
    let timer: number;
    const poll = async () => {
      try {
        if (document.visibilityState !== 'hidden') {
          const sc = await api.scenes.getCharacters(campaignId, sceneId);
          if (!cancelled) setSceneChars(sc);
        }
      } catch {}
      if (!cancelled) timer = window.setTimeout(poll, 3000);
    };
    timer = window.setTimeout(poll, 1500);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [campaignId, sceneId]);

  const handleSave = async () => {
    if (!campaignId || !sceneId) return;
    const updated = await api.scenes.update(campaignId, sceneId, { name, description: desc, lighting, notes });
    setScene(updated);
    setEditing(false);
  };

  const handleUploadBg = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !campaignId || !sceneId) return;
    const updated = await api.scenes.uploadBackground(campaignId, sceneId, file);
    setScene(updated);
    e.target.value = '';
  };

  const handleUploadAudio = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !campaignId || !sceneId) return;
    const updated = await api.scenes.uploadAudio(campaignId, sceneId, file);
    setScene(updated);
    e.target.value = '';
  };

  const handleClearAudio = async () => {
    if (!campaignId || !sceneId) return;
    const updated = await api.scenes.clearAudio(campaignId, sceneId);
    setScene(updated);
  };

  const handlePickFromLibrary = async (mapId: string) => {
    if (!campaignId || !sceneId) return;
    const map = maps.find((m) => m.id === mapId);
    if (!map) return;
    const updated = await api.scenes.update(campaignId, sceneId, {});
    setScene({ ...updated, background_path: map.file_path });
  };

  const handleToggleActive = async () => {
    if (!campaignId || !sceneId || !scene) return;
    const newStatus = scene.status === 'active' ? 'inactive' : 'active';
    const updated = await api.scenes.update(campaignId, sceneId, { status: newStatus });
    setScene(updated);
  };

  const handleAddToScene = async (entityType: string, entityId: string) => {
    if (!campaignId || !sceneId) return;
    const newChars = [...sceneChars, {
      entity_type: entityType,
      entity_id: entityId,
      x: randomOffset(),
      y: 0,
      z: randomOffset(),
      visible: true,
      order: sceneChars.length,
    }];
    const updated = await api.scenes.updateCharacters(campaignId, sceneId, newChars);
    setSceneChars(updated);
  };

  const handleRemoveFromScene = async (scId: string) => {
    if (!campaignId || !sceneId) return;
    const updated = sceneChars.filter((c) => c.id !== scId);
    const result = await api.scenes.updateCharacters(campaignId, sceneId, updated);
    setSceneChars(result);
  };

  if (loading) return <p className="text-[var(--text-secondary)]">Cargando...</p>;
  if (!scene) return <p className="text-[var(--danger)]">Escena no encontrada</p>;

  const allEntities = [
    ...characters.map((c) => ({ type: 'character' as const, id: c.id, name: c.name, sub: `${c.race} ${c.class_}`, portrait_path: c.portrait_path })),
    ...npcs.map((n) => ({ type: 'npc' as const, id: n.id, name: n.name, sub: n.status, portrait_path: n.portrait_path })),
  ];
  const onSceneIds = new Set(sceneChars.map((c) => c.entity_id));

  return (
    <div className="max-w-5xl">
      <div className="flex items-center justify-between mb-4">
        <div>
          {editing ? (
            <div className="flex gap-2 items-center">
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="px-3 py-1 rounded bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)] text-[var(--text-primary)] text-lg font-bold"
              />
              <input
                type="text"
                value={desc}
                onChange={(e) => setDesc(e.target.value)}
                className="px-3 py-1 rounded bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)] text-[var(--text-secondary)] text-sm flex-1"
                placeholder="Descripción"
              />
              <select
                value={lighting}
                onChange={(e) => setLighting(e.target.value)}
                className="px-2 py-1 rounded bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)] text-[var(--text-primary)] text-sm"
              >
                <option value="neutral">Neutra</option>
                <option value="dark">Oscura</option>
                <option value="dim">Tenue</option>
                <option value="bright">Brillante</option>
                <option value="torchlight">Antorcha</option>
              </select>
              <Button size="sm" onClick={() => void handleSave()}>Guardar</Button>
              <Button size="sm" variant="outline" onClick={() => setEditing(false)}>Cancelar</Button>
            </div>
          ) : (
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-bold">{scene.name}</h1>
              {scene.description && <span className="text-[var(--text-secondary)] text-sm">{scene.description}</span>}
              <Badge variant={scene.status === 'active' ? 'success' : 'secondary'}>
                {scene.status === 'active' ? 'Activa' : 'Inactiva'}
              </Badge>
            </div>
          )}
        </div>
        <div className="flex gap-2">
          {!editing && (
            <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
              Editar
            </Button>
          )}
          <Button
            size="sm"
            variant={scene.status === 'active' ? 'destructive' : 'default'}
            onClick={() => void handleToggleActive()}
          >
            {scene.status === 'active' ? 'Desactivar' : 'Activar'}
          </Button>
          <Button size="sm" variant="outline" onClick={() => fileInput.current?.click()}>
            Subir fondo
          </Button>
          <input ref={fileInput} type="file" accept="image/*,.glb,.gltf" className="hidden" onChange={handleUploadBg} />
          {scene.audio_path ? (
            <div className="hidden md:flex items-center gap-2">
              <audio
                controls
                loop
                className="h-8 w-48"
                src={staticUrl(scene.audio_path)!}
                data-testid="scene-audio"
              />
              <Button
                size="sm"
                variant="destructive"
                onClick={() => void handleClearAudio()}
                title="Quitar audio de la escena"
              >
                Quitar
              </Button>
            </div>
          ) : (
            <Button size="sm" variant="outline" onClick={() => audioFileInput.current?.click()}>
              Subir audio
            </Button>
          )}
          <input ref={audioFileInput} type="file" accept="audio/*" className="hidden" onChange={handleUploadAudio} />
        </div>
      </div>

      <div className="grid grid-cols-[1fr_280px] gap-4">
        <div className="border border-[var(--bg-tertiary)] rounded-lg overflow-hidden bg-black aspect-video">
          {scene.background_path ? (
            <Suspense fallback={<div className="w-full h-full flex items-center justify-center text-[var(--text-secondary)]">Cargando 3D...</div>}>
              <SceneRenderer
                backgroundUrl={staticUrl(scene.background_path)!}
                characters={sceneChars.map((sc) => {
                  const ent = allEntities.find((e) => e.id === sc.entity_id);
                  return {
                    id: sc.id,
                    sceneCharId: sc.id,
                    name: ent?.name || 'Desconocido',
                    type: sc.entity_type,
                    x: sc.x,
                    y: sc.y,
                    z: sc.z,
                    visible: !!sc.visible,
                    portraitUrl: staticUrl(ent?.portrait_path ?? null),
                  };
                })}
                lighting={scene.lighting}
                occluders={NO_OCCLUDERS}
                fogRegions={NO_FOG_REGIONS}
                weather={scene.weather ?? null}
                mapScale={scene.map_scale ?? 1}
                modelYOffset={scene.model_y_offset ?? 0}
                gridSize={scene.grid_size ?? 0}
                gridSnap={scene.grid_snap ?? false}
              />
            </Suspense>
          ) : (
            <div className="w-full h-full flex items-center justify-center text-[var(--text-secondary)]">
              <div className="text-center">
                <p className="text-lg mb-2">Sin imagen de fondo</p>
                <p className="text-sm mb-4">Subí un mapa o elegilo de la Biblioteca de imágenes.</p>
                {maps.length > 0 && (
                  <div className="flex gap-2 justify-center flex-wrap">
                    {maps.filter((m) => m.file_path).map((m) => (
                      <Button
                        key={m.id}
                        size="sm"
                        variant="outline"
                        onClick={() => void handlePickFromLibrary(m.id)}
                      >
                        {m.name}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="space-y-3">
          <div className="border border-[var(--bg-tertiary)] rounded-lg p-3">
            <h3 className="text-sm font-medium mb-2">En escena ({sceneChars.length})</h3>
            {sceneChars.length === 0 ? (
              <p className="text-xs text-[var(--text-secondary)]">Sin entidades colocadas</p>
            ) : (
              <div className="space-y-1">
                {sceneChars.map((sc) => {
                  const ent = allEntities.find((e) => e.id === sc.entity_id);
                  return (
                    <div key={sc.id} className="flex items-center justify-between text-xs py-1 px-2 rounded bg-[var(--bg-tertiary)]">
                      <span>
                        <span className="opacity-50">[{sc.entity_type}]</span> {ent?.name || 'Desconocido'}
                      </span>
                      <button
                        onClick={() => handleRemoveFromScene(sc.id)}
                        className="text-[var(--danger)] hover:opacity-80"
                      >
                        ×
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="border border-[var(--bg-tertiary)] rounded-lg p-3">
            <h3 className="text-sm font-medium mb-2">Disponibles</h3>
            <div className="space-y-1 max-h-60 overflow-y-auto">
              {allEntities.filter((e) => !onSceneIds.has(e.id)).map((ent) => (
                <button
                  key={ent.id}
                  onClick={() => handleAddToScene(ent.type, ent.id)}
                  className="w-full flex items-center justify-between text-xs py-1 px-2 rounded hover:bg-[var(--bg-tertiary)] transition-colors text-left"
                >
                  <span>
                    <span className="opacity-50">[{ent.type}]</span> {ent.name}
                  </span>
                  <span className="text-[var(--accent)]">+ Agregar</span>
                </button>
              ))}
            </div>
          </div>

          <div className="border border-[var(--bg-tertiary)] rounded-lg p-3">
            <h3 className="text-sm font-medium mb-2">Notas de la escena</h3>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              onBlur={handleSave}
              placeholder="Notas sobre esta escena..."
              className="w-full h-32 text-xs bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)] rounded p-2 text-[var(--text-primary)] placeholder-[var(--text-secondary)] resize-none focus:outline-none focus:border-[var(--accent)]"
            />
          </div>
        </div>
      </div>
    </div>
  );
}
