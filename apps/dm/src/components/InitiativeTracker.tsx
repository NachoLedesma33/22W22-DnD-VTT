import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import HudPanel from './HudPanel';
import { InitiativeDiceTray } from './InitiativeDiceTray';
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
  sceneCharId: string;
}

interface PendingInitiativeDiceRoll {
  combatantIds: string[];
  title: string;
  entityKey: string;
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
  const [pendingDiceRoll, setPendingDiceRoll] =
    useState<PendingInitiativeDiceRoll | null>(null);
  const initiativeSavedRolls = useRef(new Set<string>());
  const persistedRollIndexes = useRef(new Map<string, Set<number>>());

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
  const mapSelection = useMemo(() => {
    // Un combatiente puede estar atado a un token del mapa (copias de la misma
    // ficha son tokens distintos) o ser una entrada "suelta" creada desde el pool
    // (sin token). Se evita duplicar: por token ya vinculado, o —para entradas
    // sin token— por entidad, para no repetir la misma ficha.
    const linkedTokens = new Set(
      (combat?.combatants ?? [])
        .map((combatant) => combatant.scene_char_id)
        .filter((id): id is string => Boolean(id))
    );
    const entityOnly = new Set(
      (combat?.combatants ?? [])
        .filter((combatant) => !combatant.scene_char_id)
        .map((combatant) => keyOf(combatant.entity_type, combatant.entity_id))
    );
    const seen = new Set<string>();
    const fresh: MapCombatantSelection[] = [];
    let skipped = 0;

    for (const candidate of mapSelectedCombatants) {
      if (
        linkedTokens.has(candidate.sceneCharId) ||
        entityOnly.has(keyOf(candidate.entityType, candidate.entityId)) ||
        seen.has(candidate.sceneCharId)
      ) {
        skipped += 1;
        continue;
      }
      seen.add(candidate.sceneCharId);
      fresh.push(candidate);
    }

    return { fresh, skipped };
  }, [combat, mapSelectedCombatants]);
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
      return api.rolls.create(campaignId, {
        entity_type: cc.entity_type,
        entity_id: cc.entity_id,
        entity_name: cc.instance_name ?? src?.name,
        roller_name: 'DM',
        dice_type: 6,
        count: 1,
        results: [value],
        total: value,
        label: 'Iniciativa',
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
    if (!combat || mapSelection.fresh.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await api.combat.addCombatants(
        campaignId,
        combat.id,
        mapSelection.fresh.map(({ entityId, entityType, sceneCharId }) => ({
          entity_type: entityType,
          entity_id: entityId,
          scene_char_id: sceneCharId,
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
    mapSelection.fresh,
    onClearMapSelection,
    onMapSelectionModeChange,
  ]);

  const handleRollBatch = useCallback(() => {
    if (!combat || selected.length === 0) return;
    setError(null);
    setPendingDiceRoll({
      combatantIds: selected,
      title: `Tirada grupal de iniciativa · ${selected.length} combatientes`,
      entityKey: `initiative:${combat.id}:group`,
    });
  }, [combat, selected]);

  // El dado de una fila tira por la selección completa si hay fichas marcadas
  // (un d6 por combatiente); si no hay ninguna, tira solo esa ficha.
  const handleRoll = useCallback((cc: CombatantResponse) => {
    if (!combat) return;
    if (selected.length > 0) {
      handleRollBatch();
      return;
    }
    const source = sources.get(keyOf(cc.entity_type, cc.entity_id));
    setError(null);
    setPendingDiceRoll({
      combatantIds: [cc.id],
      title: `Iniciativa de ${cc.instance_name ?? source?.name ?? 'combatiente'}`,
      entityKey: `initiative:${combat.id}:${cc.id}`,
    });
  }, [combat, sources, selected, handleRollBatch]);

  const handleInitiativeDiceRoll = useCallback(async (
    results: number[]
  ): Promise<boolean> => {
    if (!combat || !pendingDiceRoll) return false;
    const byId = new Map(combat.combatants.map((combatant) => [combatant.id, combatant]));
    const targets = pendingDiceRoll.combatantIds.map((id) => byId.get(id));
    const combatantsToRoll: CombatantResponse[] = [];
    for (const target of targets) {
      if (!target) {
        setError('La lista de combatientes cambió. Cerrá el tablero y volvé a iniciar la tirada.');
        return false;
      }
      combatantsToRoll.push(target);
    }
    if (
      results.length !== combatantsToRoll.length ||
      results.some((value) => !Number.isInteger(value) || value < 1 || value > 6)
    ) {
      setError('El tablero no devolvió un d6 válido por combatiente.');
      return false;
    }
    const rollKey = `${combat.id}:${pendingDiceRoll.combatantIds.join(',')}:${results.join(',')}`;
    const savedIndexes = persistedRollIndexes.current.get(rollKey) ?? new Set<number>();
    persistedRollIndexes.current.set(rollKey, savedIndexes);
    setBusy(true);
    setError(null);
    try {
      if (!initiativeSavedRolls.current.has(rollKey)) {
        const updated = combatantsToRoll.length === 1
          ? await api.combat.updateCombatant(
              campaignId,
              combat.id,
              combatantsToRoll[0].id,
              { initiative: results[0] }
            )
          : await api.combat.addCombatants(
              campaignId,
              combat.id,
              combatantsToRoll.map((combatant, index) => ({
                entity_type: combatant.entity_type,
                entity_id: combatant.entity_id,
                combatant_id: combatant.id,
                initiative: results[index],
              }))
            );
        setCombat(updated);
        initiativeSavedRolls.current.add(rollKey);
      }

      const unsavedIndexes = combatantsToRoll.flatMap((_, index) =>
        savedIndexes.has(index) ? [] : [index]
      );
      const rollSaves = await Promise.allSettled(
        unsavedIndexes.map((index) =>
          persistRoll(combatantsToRoll[index], results[index])
        )
      );
      rollSaves.forEach((save, index) => {
        if (save.status === 'fulfilled') {
          savedIndexes.add(unsavedIndexes[index]);
        }
      });
      const failedSave = rollSaves.find((save) => save.status === 'rejected');
      if (failedSave?.status === 'rejected') throw failedSave.reason;

      initiativeSavedRolls.current.delete(rollKey);
      persistedRollIndexes.current.delete(rollKey);
      setPendingDiceRoll(null);
      setSelected([]);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo guardar la tirada de iniciativa');
      return false;
    } finally {
      setBusy(false);
    }
  }, [combat, campaignId, pendingDiceRoll, persistRoll]);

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
    <>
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
                  Ctrl/Cmd + arrastrá un rectángulo para incluir varias fichas.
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
                    {mapSelection.fresh.length} nuevas para agregar
                  </span>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => void handleAddMapSelection()}
                      disabled={busy || mapSelection.fresh.length === 0}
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
              {mapSelection.skipped > 0 && (
                <p
                  role="status"
                  data-testid="initiative-map-selection-skipped"
                  className="text-[10px] text-[var(--text-secondary)]"
                >
                  {mapSelection.skipped}{' '}
                  {mapSelection.skipped === 1
                    ? 'ficha ya estaba en iniciativa o repetida; se omitirá.'
                    : 'fichas ya estaban en iniciativa o repetidas; se omitirán.'}
                </p>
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
    {pendingDiceRoll && (
      <InitiativeDiceTray
        count={pendingDiceRoll.combatantIds.length}
        entityKey={pendingDiceRoll.entityKey}
        title={pendingDiceRoll.title}
        error={error}
        onError={setError}
        onRoll={handleInitiativeDiceRoll}
        onClose={() => setPendingDiceRoll(null)}
      />
    )}
    </>
  );
}