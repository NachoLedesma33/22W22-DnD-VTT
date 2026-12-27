import { useCallback, useEffect, useMemo, useState } from 'react';
import HudPanel from './HudPanel';
import { rollDice } from './DiceRoller';
import { api, type CombatantResponse, type CombatResponse } from '@/lib/api';
import InitiativeCombatantRow from './InitiativeCombatantRow';

interface CombatantSource {
  id: string;
  name: string;
  type: 'character' | 'npc';
  current_pv: number;
  max_pv: number;
  current_pm: number;
  max_pm: number;
}

interface MapCombatantSelection {
  entityId: string;
  entityType: CombatantSource['type'];
}

interface InitiativeTrackerProps {
  isOpen: boolean;
  combatants: CombatantSource[];
  mapSelectionMode: boolean;
  mapSelectedCombatants: MapCombatantSelection[];
  campaignId: string;
  sceneId: string;
  onMapSelectionModeChange: (enabled: boolean) => void;
  onClearMapSelection: () => void;
  onUpdateHp: (type: CombatantSource['type'], id: string, current_pv: number) => Promise<void>;
  onUpdatePm: (type: CombatantSource['type'], id: string, current_pm: number) => Promise<void>;
  onOpenSheet: (type: CombatantSource['type'], id: string) => void;
  onActiveTurnChange?: (sceneId: string, combatant: CombatantResponse | null) => void;
  onClose: () => void;
}

const keyOf = (type: string, id: string) => `${type}:${id}`;

export default function InitiativeTracker({
  isOpen,
  combatants,
  mapSelectionMode,
  mapSelectedCombatants,
  campaignId,
  sceneId,
  onMapSelectionModeChange,
  onClearMapSelection,
  onUpdateHp,
  onUpdatePm,
  onOpenSheet,
  onActiveTurnChange,
  onClose,
}: InitiativeTrackerProps) {
  const [combat, setCombat] = useState<CombatResponse | null>(null);
  const [combatSceneId, setCombatSceneId] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [selPool, setSelPool] = useState<string[]>([]);
  const [quantityBySource, setQuantityBySource] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);

  const sources = useMemo(
    () => new Map(combatants.map((c) => [keyOf(c.type, c.id), c])),
    [combatants]
  );

  const instanceCounts = useMemo(
    () => (combat?.combatants ?? []).reduce((counts, combatant) => {
      const key = keyOf(combatant.entity_type, combatant.entity_id);
      counts.set(key, (counts.get(key) ?? 0) + 1);
      return counts;
    }, new Map<string, number>()),
    [combat]
  );

  const poolCandidates = combatants;
  const selectedQuantities = selPool.map((key) =>
    Number(quantityBySource[key] ?? '1')
  );
  const quantitiesValid = selectedQuantities.every(
    (quantity) => Number.isInteger(quantity) && quantity >= 1 && quantity <= 20
  );
  const totalToAdd = quantitiesValid
    ? selectedQuantities.reduce((total, quantity) => total + quantity, 0)
    : 0;

  // Resume active combat from server (survives refresh) + live poll for player rolls.
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      api.combat
        .getActive(campaignId, sceneId)
        .then((c) => {
          if (!cancelled) {
            setCombat(c);
            setCombatSceneId(sceneId);
            setError(null);
          }
        })
        .catch((e: unknown) => {
          if (!cancelled) {
            setCombat(null);
            setCombatSceneId(sceneId);
            setError(e instanceof Error ? e.message : 'No se pudo cargar el combate');
          }
        });
    load();
    const timer = window.setInterval(load, 2000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [campaignId, sceneId]);

  useEffect(() => {
    if (combatSceneId !== sceneId) {
      onActiveTurnChange?.(sceneId, null);
      return;
    }
    const ready =
      combat?.status === 'active' &&
      combat.combatants.length > 0 &&
      combat.combatants.every(
        (combatant) => combatant.initiative !== null && combatant.pending_roll === 0
      );
    const current = ready
      ? combat.combatants.find(
          (combatant) => combatant.id === combat.current_combatant_id
        ) ?? null
      : null;
    onActiveTurnChange?.(sceneId, current);
  }, [combat, combatSceneId, onActiveTurnChange, sceneId]);

  const persistRoll = useCallback(
    (cc: CombatantResponse, value: number) => {
      const src = sources.get(keyOf(cc.entity_type, cc.entity_id));
      api.rolls
        .create(campaignId, {
          entity_type: cc.entity_type,
          entity_id: cc.entity_id,
          entity_name: cc.instance_name ?? src?.name,
          roller_name: 'DM',
          dice_type: 6,
          count: 1,
          results: [value],
          total: value,
          label: 'Iniciativa',
        })
        .catch((e: unknown) => {
          setError(e instanceof Error ? e.message : 'No se pudo guardar la tirada');
        });
    },
    [campaignId, sources]
  );

  const handleStart = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const created = await api.combat.start(campaignId, sceneId);
      setCombat(created);
      setSelected([]);
      setSelPool([]);
      setQuantityBySource({});
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo iniciar el combate');
    } finally {
      setBusy(false);
    }
  }, [campaignId, sceneId]);

  const handleAddPool = useCallback(async () => {
    if (!combat || selPool.length === 0) return;
    const items = selPool.map((key) => {
      const [entityType, entityId] = key.split(':') as [string, string];
      return {
        entity_type: entityType as 'character' | 'npc',
        entity_id: entityId,
        quantity: Number(quantityBySource[key] ?? '1'),
      };
    });
    setBusy(true);
    setError(null);
    try {
      const updated = await api.combat.addCombatants(campaignId, combat.id, items);
      setCombat(updated);
      setSelPool([]);
      setQuantityBySource({});
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo agregar');
    } finally {
      setBusy(false);
    }
  }, [combat, campaignId, selPool, quantityBySource]);

  const handleAddMapSelection = useCallback(async () => {
    if (!combat || mapSelectedCombatants.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await api.combat.addCombatants(
        campaignId,
        combat.id,
        mapSelectedCombatants.map(({ entityId, entityType }) => ({
          entity_type: entityType,
          entity_id: entityId,
          quantity: 1,
        }))
      );
      setCombat(updated);
      onMapSelectionModeChange(false);
      onClearMapSelection();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudieron agregar las fichas del mapa');
    } finally {
      setBusy(false);
    }
  }, [
    campaignId,
    combat,
    mapSelectedCombatants,
    onClearMapSelection,
    onMapSelectionModeChange,
  ]);

  const handleRoll = useCallback(
    async (cc: CombatantResponse) => {
      if (!combat) return;
      const { results } = rollDice(6, 1);
      const value = results[0];
      persistRoll(cc, value);
      setBusy(true);
      setError(null);
      try {
        const updated = await api.combat.updateCombatant(
          campaignId,
          combat.id,
          cc.id,
          { initiative: value }
        );
        setCombat(updated);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'No se pudo tirar');
      } finally {
        setBusy(false);
      }
    },
    [combat, campaignId, persistRoll]
  );

  const handleRollBatch = useCallback(async () => {
    if (!combat || selected.length === 0) return;
    const byId = new Map(combat.combatants.map((c) => [c.id, c]));
    const { results } = rollDice(6, selected.length);
    const items = selected.flatMap((combatantId, i) => {
      const cc = byId.get(combatantId);
      if (!cc) return [];
      persistRoll(cc, results[i]);
      return {
        entity_type: cc.entity_type,
        entity_id: cc.entity_id,
        combatant_id: cc.id,
        initiative: results[i],
      };
    });
    setBusy(true);
    setError(null);
    try {
      const updated = await api.combat.addCombatants(campaignId, combat.id, items);
      setCombat(updated);
      setSelected([]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo tirar en lote');
    } finally {
      setBusy(false);
    }
  }, [combat, campaignId, selected, persistRoll]);

  const handleNext = useCallback(async () => {
    if (!combat) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await api.combat.next(campaignId, combat.id);
      setCombat(updated);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo pasar el turno');
    } finally {
      setBusy(false);
    }
  }, [combat, campaignId]);

  const handleEnd = useCallback(async () => {
    if (!combat) return;
    setBusy(true);
    setError(null);
    try {
      await api.combat.end(campaignId, combat.id);
      setCombat(null);
      setSelected([]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo terminar el combate');
    } finally {
      setBusy(false);
    }
  }, [combat, campaignId]);

  const toggleSelect = useCallback((key: string) => {
    setSelected((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  }, []);

  const togglePool = useCallback((key: string) => {
    setSelPool((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  }, []);

  const adjustStat = useCallback(
    async (cc: CombatantResponse, field: 'pv' | 'pm', delta: number) => {
      const src = sources.get(keyOf(cc.entity_type, cc.entity_id));
      if (!src || !combat) return;
      const currentPv = cc.current_pv_override ?? src.current_pv;
      const maxPv = cc.max_pv_override ?? src.max_pv;
      const currentPm = cc.current_pm_override ?? src.current_pm;
      const maxPm = cc.max_pm_override ?? src.max_pm;
      const current = field === 'pv' ? currentPv : currentPm;
      const max = field === 'pv' ? maxPv : maxPm;
      const newVal = Math.max(0, Math.min(max, current + delta));
      setError(null);
      try {
        if (cc.instance_name) {
          const updated = await api.combat.updateCombatant(
            campaignId,
            combat.id,
            cc.id,
            field === 'pv' ? { current_pv: newVal } : { current_pm: newVal }
          );
          setCombat(updated);
        } else if (field === 'pv') {
          await onUpdateHp(cc.entity_type, cc.entity_id, newVal);
        } else {
          await onUpdatePm(cc.entity_type, cc.entity_id, newVal);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : 'No se pudo actualizar el combatiente');
      }
    },
    [campaignId, combat, onUpdateHp, onUpdatePm, sources]
  );

  const saveInitiative = useCallback(async (
    cc: CombatantResponse,
    initiative: number
  ) => {
    if (!combat) return;
    setBusy(true);
    setError(null);
    try {
      setCombat(await api.combat.updateCombatant(
        campaignId,
        combat.id,
        cc.id,
        { initiative }
      ));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo guardar la iniciativa');
    } finally {
      setBusy(false);
    }
  }, [campaignId, combat]);

  const persistOrder = useCallback(async (ids: string[] | null) => {
    if (!combat) return;
    setBusy(true);
    setError(null);
    try {
      setCombat(await api.combat.updateOrder(campaignId, combat.id, ids));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo guardar el orden');
    } finally {
      setBusy(false);
      setDraggedId(null);
    }
  }, [campaignId, combat]);

  const moveCombatant = useCallback((combatantId: string, offset: -1 | 1) => {
    if (!combat) return;
    const ids = combat.combatants.map((combatant) => combatant.id);
    const index = ids.indexOf(combatantId);
    const destination = index + offset;
    if (index < 0 || destination < 0 || destination >= ids.length) return;
    [ids[index], ids[destination]] = [ids[destination], ids[index]];
    void persistOrder(ids);
  }, [combat, persistOrder]);

  const dropCombatant = useCallback((targetId: string) => {
    if (!combat || !draggedId || draggedId === targetId) return;
    const ids = combat.combatants.map((combatant) => combatant.id);
    const from = ids.indexOf(draggedId);
    const to = ids.indexOf(targetId);
    if (from < 0 || to < 0) return;
    ids.splice(from, 1);
    ids.splice(to, 0, draggedId);
    void persistOrder(ids);
  }, [combat, draggedId, persistOrder]);

  const removeSelected = useCallback(async () => {
    if (!combat || selected.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      setCombat(await api.combat.removeCombatants(
        campaignId,
        combat.id,
        selected
      ));
      setSelected([]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudieron quitar los combatientes');
    } finally {
      setBusy(false);
    }
  }, [campaignId, combat, selected]);

  const openSheet = useCallback((cc: CombatantResponse) => {
    onOpenSheet(cc.entity_type, cc.entity_id);
  }, [onOpenSheet]);

  if (!isOpen) return null;

  return (
    <HudPanel
      title={`Iniciativa — Ronda ${combat ? combat.round : '-'}`}
      panelId="initiative"
      onClose={onClose}
      defaultX={Math.max(8, window.innerWidth - 380)}
      defaultY={120}
      defaultWidth={360}
    >
      <div className="space-y-2">
        {error && (
          <div role="alert" className="rounded border border-red-700 bg-[var(--bg-surface-elevated)] px-2 py-1 text-[10px] text-red-300">
            {error}
          </div>
        )}

        {!combat && (
          <>
            <button
              onClick={handleStart}
              disabled={busy}
              className="w-full rounded border border-[var(--accent)] bg-[var(--bg-surface-elevated)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] hover:shadow-[0_0_15px_var(--accent)] disabled:opacity-50"
            >
              Iniciar combate
            </button>
            <p className="text-[10px] text-[var(--text-secondary)]">
              Iniciativa d6. Los empates siguen el orden de tirada.
            </p>
          </>
        )}

        {combat && (
          <>
            <div className="grid grid-cols-[1fr_auto] items-center gap-2">
              <span className="text-[10px] text-[var(--text-secondary)]">
                Ronda {combat.round} — Turno{' '}
                {combat.combatants.length
                  ? `${combat.current_turn + 1}/${combat.combatants.length}`
                  : '0/0'}
              </span>
              <div className="flex gap-1">
                <button
                  onClick={handleNext}
                  disabled={busy}
                  className="rounded border border-[var(--accent)] bg-[var(--bg-surface-elevated)] px-2 py-1 text-[10px] text-[var(--text-primary)] hover:shadow-[0_0_10px_var(--accent)] disabled:opacity-50"
                >
                  Siguiente turno
                </button>
                <button
                  onClick={handleEnd}
                  disabled={busy}
                  className="rounded border border-red-700 bg-[var(--bg-surface-elevated)] px-2 py-1 text-[10px] text-red-300 hover:border-red-500 disabled:opacity-50"
                >
                  Finalizar
                </button>
              </div>
            </div>

            <div className="space-y-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] p-2">
              <button
                type="button"
                aria-pressed={mapSelectionMode}
                onClick={() => onMapSelectionModeChange(!mapSelectionMode)}
                disabled={busy}
                className={`w-full rounded border px-2 py-1.5 text-[10px] font-semibold disabled:opacity-50 ${
                  mapSelectionMode
                    ? 'border-[var(--accent)] text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent)]'
                }`}
              >
                {mapSelectionMode ? 'Terminar selección en mapa' : 'Seleccionar en mapa'}
              </button>
              {mapSelectionMode && (
                <p
                  role="status"
                  aria-live="polite"
                  data-testid="initiative-map-selection-hint"
                  className="text-[10px] text-[var(--text-secondary)]"
                >
                  Ctrl/Cmd + clic en cada ficha para seleccionarla.
                </p>
              )}
              {mapSelectedCombatants.length > 0 && (
                <div className="flex items-center justify-between gap-2">
                  <span
                    role="status"
                    aria-live="polite"
                    data-testid="initiative-map-selection-count"
                    className="text-[10px] text-[var(--text-primary)]"
                  >
                    {mapSelectedCombatants.length}{' '}
                    {mapSelectedCombatants.length === 1 ? 'ficha' : 'fichas'} seleccionadas
                  </span>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => void handleAddMapSelection()}
                      disabled={busy}
                      className="rounded border border-[var(--accent)] px-2 py-1 text-[10px] text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-50"
                    >
                      Agregar al combate
                    </button>
                    <button
                      type="button"
                      onClick={onClearMapSelection}
                      disabled={busy}
                      className="rounded border border-[var(--border-subtle)] px-2 py-1 text-[10px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50"
                    >
                      Limpiar
                    </button>
                  </div>
                </div>
              )}
            </div>

            {selected.length > 0 && (
              <div className="grid grid-cols-2 gap-1">
                <button
                  onClick={handleRollBatch}
                  disabled={busy}
                  aria-label={`Tirada grupal d6 para ${selected.length} combatientes`}
                  title="Un d6 independiente por combatiente"
                  className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-2 py-1 text-[10px] text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-50"
                >
                  Tirada grupal d6 ({selected.length})
                </button>
                <button
                  onClick={() => void removeSelected()}
                  disabled={busy}
                  className="rounded border border-red-700 bg-[var(--bg-surface-elevated)] px-2 py-1 text-[10px] text-red-300 hover:border-red-500 disabled:opacity-50"
                >
                  Quitar ({selected.length})
                </button>
              </div>
            )}

            {poolCandidates.length > 0 && (
              <div className="space-y-1 border-t border-[var(--border-subtle)] pt-1.5">
                <p className="px-1 text-[10px] text-[var(--text-secondary)]">
                  Marcá las fichas y elegí cuántas añadir de cada una.
                </p>
                <div className="max-h-28 space-y-0.5 overflow-y-auto">
                  {poolCandidates.map((c) => {
                    const key = keyOf(c.type, c.id);
                    const isSel = selPool.includes(key);
                    const count = instanceCounts.get(key) ?? 0;
                    const checkboxId = `initiative-pool-${c.type}-${c.id}`;
                    const quantityId = `initiative-quantity-${c.type}-${c.id}`;

                    return (
                      <div
                        key={key}
                        className="grid grid-cols-[auto_auto_minmax(0,1fr)_auto_3rem] items-center gap-1.5 rounded px-1.5 py-1 text-[10px] text-[var(--text-secondary)] hover:bg-[var(--bg-tertiary)]"
                      >
                        <input
                          id={checkboxId}
                          type="checkbox"
                          checked={isSel}
                          onChange={() => togglePool(key)}
                          className="h-3 w-3 accent-[var(--accent)]"
                          aria-label={`Agregar ${c.name}`}
                        />
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${c.type === 'character' ? 'bg-green-400' : 'bg-yellow-400'}`}
                          aria-hidden="true"
                        />
                        <label htmlFor={checkboxId} className="truncate">
                          {c.name}
                        </label>
                        <span
                          className="text-[9px] text-[var(--text-secondary)]"
                          aria-label={`${count} en combate`}
                        >
                          {count > 0 ? `${count} en combate` : ''}
                        </span>
                        <input
                          id={quantityId}
                          type="number"
                          min={1}
                          max={20}
                          step={1}
                          value={quantityBySource[key] ?? '1'}
                          onChange={(event) => {
                            setQuantityBySource((current) => ({
                              ...current,
                              [key]: event.target.value,
                            }));
                          }}
                          onBlur={(event) => {
                            const quantity = Number(event.target.value);
                            if (
                              !Number.isInteger(quantity) ||
                              quantity < 1 ||
                              quantity > 20
                            ) {
                              setQuantityBySource((current) => ({
                                ...current,
                                [key]: '1',
                              }));
                            }
                          }}
                          disabled={!isSel}
                          className="w-12 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-1 py-0.5 text-center font-mono text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none focus:ring-1 focus:ring-[var(--accent)] disabled:opacity-40"
                          aria-label={`Cantidad de ${c.name}`}
                        />
                      </div>
                    );
                  })}
                </div>
                <button
                  onClick={handleAddPool}
                  disabled={busy || totalToAdd === 0}
                  className="w-full rounded border border-[var(--accent)] bg-[var(--bg-surface-elevated)] px-2 py-1.5 text-[10px] text-[var(--text-primary)] hover:shadow-[0_0_10px_var(--accent)] disabled:opacity-40"
                >
                  Agregar ({totalToAdd})
                </button>
              </div>
            )}

            {combat.manual_order && (
              <button
                type="button"
                onClick={() => void persistOrder(null)}
                disabled={busy}
                className="w-full rounded border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-2 py-1 text-[10px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50"
              >
                Volver al orden por iniciativa
              </button>
            )}

            <div className="max-h-[45vh] space-y-1 overflow-y-auto">
              {combat.combatants.map((cc, index) => {
                const src = sources.get(keyOf(cc.entity_type, cc.entity_id));
                if (!src) return null;
                const name = cc.instance_name ?? src.name;
                const currentPv = cc.current_pv_override ?? src.current_pv;
                const maxPv = cc.max_pv_override ?? src.max_pv;
                const currentPm = cc.current_pm_override ?? src.current_pm;
                const maxPm = cc.max_pm_override ?? src.max_pm;
                return (
                  <InitiativeCombatantRow
                    key={cc.id}
                    combatant={cc}
                    name={name}
                    currentPv={currentPv}
                    maxPv={maxPv}
                    currentPm={currentPm}
                    maxPm={maxPm}
                    active={cc.id === combat.current_combatant_id}
                    selected={selected.includes(cc.id)}
                    busy={busy}
                    canMoveUp={index > 0}
                    canMoveDown={index < combat.combatants.length - 1}
                    onToggle={toggleSelect}
                    onRoll={(item) => void handleRoll(item)}
                    onOpenSheet={openSheet}
                    onAdjust={(item, field, delta) => void adjustStat(item, field, delta)}
                    onSetInitiative={(item, value) => void saveInitiative(item, value)}
                    onMove={moveCombatant}
                    onDragStart={setDraggedId}
                    onDragEnd={() => setDraggedId(null)}
                    onDrop={dropCombatant}
                  />
                );
              })}
            </div>

            {combat.combatants.length === 0 && (
              <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-2 py-3 text-center text-[10px] text-[var(--text-secondary)]">
                Agregá fichas para iniciar los turnos.
              </div>
            )}
          </>
        )}
      </div>
    </HudPanel>
  );
}