import { Component, useState, useCallback, useEffect, useRef, lazy, Suspense, type ErrorInfo, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import HudPanel from './HudPanel';
import { api, type Character, type NPC, type VidaAttr, type DiceRollResponse } from '@/lib/api';
import { isDice3dEnabled } from '@/lib/features';

const DiceTray = lazy(() => import('./DiceTray'));
import type { DiceTrayResult } from './DiceTray';

export interface DiceRoll {
  id: string;
  diceType: number;
  count: number;
  results: number[];
  total: number;
  timestamp: number;
  label?: string;
  rollerName?: string;
}

interface RollerEntity {
  key: string;
  name: string;
  vigor: VidaAttr;
  intelligence: VidaAttr;
  dexterity: VidaAttr;
  cunning: VidaAttr;
}

interface DiceRollerProps {
  onClose: () => void;
  onRoll?: (roll: DiceRoll) => void;
  characters?: Character[];
  npcs?: NPC[];
  campaignId?: string;
  rollerName: string;
  fixedEntityKey?: string;
  onRollCreated?: (response: DiceRollResponse) => void;
}

const DICE_TYPES = [4, 6, 8, 10, 12, 20];

const STATE_NAME: Record<VidaAttr, string> = {
  '+': 'Más',
  '/': 'Neutro',
  '-': 'Menos',
};

function AttrChip({ name, value, color }: { name: string; value: VidaAttr; color: string }) {
  return (
    <div
      title={`${name}: ${STATE_NAME[value]}`}
      className="flex items-center justify-center gap-1 border border-[var(--bg-tertiary)] rounded py-1"
    >
      <span className={`text-[10px] font-bold ${color}`}>{value === '-' ? '−' : value}</span>
      <span className="text-[10px] text-[var(--text-secondary)]">{name[0]}</span>
    </div>
  );
}

function rollDie(sides: number): number {
  return Math.floor(Math.random() * sides) + 1;
}

export function rollDice(diceType: number, count: number): { results: number[]; total: number } {
  const results = Array.from({ length: count }, () => rollDie(diceType));
  const total = results.reduce((a, b) => a + b, 0);
  return { results, total };
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function responseToRoll(r: DiceRollResponse): DiceRoll {
  return {
    id: r.id,
    diceType: r.dice_type,
    count: r.count,
    results: r.results,
    total: r.total,
    timestamp: new Date(r.created_at).getTime(),
    label: r.label ?? undefined,
    rollerName: r.roller_name,
  };
}

const HISTORY_POLL_MS = 5000;

interface ErrorBoundaryState {
  hasError: boolean
  error?: Error
}

class DiceTrayErrorBoundary extends Component<{ children: ReactNode; onError?: (error: Error) => void }, ErrorBoundaryState> {
  constructor(props: { children: ReactNode; onError?: (error: Error) => void }) {
    super(props)
    this.state = { hasError: false }
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error }
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('[DiceTrayErrorBoundary]', error, errorInfo)
    this.props.onError?.(error)
  }

  render() {
    if (this.state.hasError) {
      return null
    }
    return this.props.children
  }
}

export function InitiativeDiceTray({
  count,
  entityKey,
  title,
  error,
  onError,
  onRoll,
  onClose,
}: {
  count: number;
  entityKey: string;
  title: string;
  error: string | null;
  onError: (message: string) => void;
  onRoll: (results: number[]) => Promise<boolean>;
  onClose: () => void;
}) {
  const [completedResults, setCompletedResults] = useState<number[]>([]);
  const [finalResults, setFinalResults] = useState<number[] | null>(null);
  const [saving, setSaving] = useState(false);
  const [trayUnavailable, setTrayUnavailable] = useState(false);
  const accumulatedResults = useRef<number[]>([]);
  const batchCount = Math.min(15, count - completedResults.length);
  const batchNumber = Math.floor(completedResults.length / 15) + 1;
  const batchTotal = Math.ceil(count / 15);
  const batchTitle = batchTotal > 1
    ? `${title} · tanda ${batchNumber}/${batchTotal}`
    : title;

  const saveResults = useCallback(async (results: number[]) => {
    setSaving(true);
    try {
      if (await onRoll(results)) onClose();
    } catch (saveError) {
      onError(
        saveError instanceof Error
          ? saveError.message
          : 'No se pudo guardar la iniciativa.'
      );
    } finally {
      setSaving(false);
    }
  }, [onClose, onError, onRoll]);

  const handleRolled = useCallback((result: DiceTrayResult) => {
    const results = result.rolls
      .filter((roll) => roll.diceType === 6)
      .flatMap((roll) => roll.results);
    if (results.length !== batchCount || results.some(
      (value) => !Number.isInteger(value) || value < 1 || value > 6
    )) {
      onError('El tablero no devolvió un resultado válido por cada combatiente.');
      return;
    }

    const combined = [...accumulatedResults.current, ...results];
    accumulatedResults.current = combined;
    if (combined.length < count) {
      setCompletedResults(combined);
      return;
    }
    setFinalResults(combined);
    void saveResults(combined);
  }, [batchCount, count, onError, saveResults]);

  return createPortal(
    <div data-testid="initiative-dice-tray">
      {!trayUnavailable && (
        <Suspense
          fallback={
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 text-sm text-[var(--text-primary)]"
              role="status"
            >
              Preparando el dado 3D…
            </div>
          }
        >
          <DiceTrayErrorBoundary
            key={batchNumber}
            onError={(trayError) => {
              setTrayUnavailable(true);
              onError(trayError.message);
            }}
          >
            <DiceTray
              key={batchNumber}
              onRolled={handleRolled}
              onClose={onClose}
              fixedEntityKey={entityKey}
              fixedDice={{ form: 6, count: batchCount }}
              title={batchTitle}
              forcePhysical
              disabled={saving || finalResults !== null}
            />
          </DiceTrayErrorBoundary>
        </Suspense>
      )}
      {trayUnavailable && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4">
          <div className="max-w-sm rounded border border-red-700 bg-[var(--bg-primary)] p-4">
            <p role="alert" className="text-sm text-red-300">
              No se pudo cargar el tablero de dados 3D.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="mt-3 rounded border border-[var(--border-subtle)] px-3 py-1 text-xs text-[var(--text-primary)]"
            >
              Cerrar
            </button>
          </div>
        </div>
      )}
      {completedResults.length > 0 && completedResults.length < count && (
        <div
          className="fixed bottom-4 left-1/2 z-[60] -translate-x-1/2 rounded border border-[var(--border-subtle)] bg-[var(--bg-primary)] px-3 py-2 text-xs text-[var(--text-primary)]"
          data-testid="initiative-dice-progress"
          role="status"
        >
          {completedResults.length} de {count} dados resueltos. Tirar siguiente tanda.
        </div>
      )}
      {finalResults && error && (
        <div className="fixed bottom-4 left-1/2 z-[60] flex -translate-x-1/2 items-center gap-3 rounded border border-red-700 bg-[var(--bg-primary)] px-3 py-2">
          <span role="alert" className="text-xs text-red-300">{error}</span>
          <button
            type="button"
            onClick={() => void saveResults(finalResults)}
            disabled={saving}
            data-testid="initiative-roll-retry"
            className="rounded border border-[var(--border-subtle)] px-2 py-1 text-xs text-[var(--text-primary)] disabled:opacity-50"
          >
            Reintentar guardar
          </button>
        </div>
      )}
    </div>,
    document.body
  );
}

export default function DiceRoller({
  onClose,
  onRoll,
  characters = [],
  npcs = [],
  campaignId,
  rollerName,
  fixedEntityKey,
  onRollCreated,
}: DiceRollerProps) {
  const [diceType, setDiceType] = useState(6);
  const [count, setCantidad] = useState(1);
  const [entityKey, setEntityKey] = useState(fixedEntityKey ?? '');
  const [skill, setSkill] = useState('');
  const [lastRoll, setLastRoll] = useState<DiceRoll | null>(null);
  const [history, setHistory] = useState<DiceRoll[]>([]);
  const [rolling, setRolling] = useState(false);
  const [dice3d] = useState(() => isDice3dEnabled());
  const [historyEntityKey, setHistoryEntityKey] = useState<string>(fixedEntityKey ?? '');
  const [trayError, setTrayError] = useState(false);
  const rollTimeout = useRef<ReturnType<typeof setTimeout>>();

  const entities: RollerEntity[] = [
    ...characters.map((c) => ({
      key: `char:${c.id}`,
      name: c.name,
      vigor: c.vigor,
      intelligence: c.intelligence,
      dexterity: c.dexterity,
      cunning: c.cunning,
    })),
    ...npcs.map((n) => ({
      key: `npc:${n.id}`,
      name: n.name,
      vigor: n.vigor,
      intelligence: n.intelligence,
      dexterity: n.dexterity,
      cunning: n.cunning,
    })),
  ];
  const selected = entities.find((e) => e.key === entityKey) ?? null;

  const isDmMode = !fixedEntityKey;

  // Mesa 3D directa cuando el flag está prendido; el panel numérico solo se
  // usa si el 3D está apagado (kill-switch) o si la mesa 3D falló.
  const numericMode = !dice3d || trayError;

  useEffect(() => {
    if (isDmMode && entityKey && historyEntityKey !== entityKey) {
      setHistoryEntityKey(entityKey);
    }
  }, [entityKey, isDmMode]);

  useEffect(() => {
    if (!campaignId) return;
    let cancelled = false;

    const fetchHistory = async () => {
      try {
        let rolls: DiceRollResponse[];
        if (historyEntityKey === 'all') {
          rolls = await api.rolls.recentAll(campaignId);
        } else {
          const entityId = historyEntityKey.split(':')[1];
          if (!entityId) return;
          rolls = await api.rolls.history(campaignId, entityId);
        }
        if (!cancelled) {
          setHistory(rolls.map(responseToRoll));
        }
      } catch {
        // best-effort
      }
    };

    fetchHistory();
    const timer = window.setInterval(fetchHistory, HISTORY_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [campaignId, historyEntityKey]);

  const saveRoll = useCallback(
    async (
      diceTypeValue: number,
      countValue: number,
      results: number[],
      total: number,
      entity: RollerEntity | null,
      label: string | undefined,
    ) => {
      if (campaignId) {
        try {
          const entityType = entity?.key.split(':')[0];
          const entityId = entity?.key.split(':')[1];
          const response = await api.rolls.create(campaignId, {
            entity_type: entityType,
            entity_id: entityId,
            entity_name: entity?.name,
            roller_name: rollerName,
            dice_type: diceTypeValue,
            count: countValue,
            results,
            total,
            label,
          });
          const roll = responseToRoll(response);
          setLastRoll(roll);
          // Dedup por id: el poll de historial puede habernos ganado de mano e
          // insertar el mismo roll; sin esto quedaría duplicado en la lista.
          setHistory((prev) => [roll, ...prev.filter((r) => r.id !== roll.id)].slice(0, 20));
          onRoll?.(roll);
          onRollCreated?.(response);
          return;
        } catch {
          // fall through to local-only roll
        }
      }

      const roll: DiceRoll = {
        id: crypto.randomUUID(),
        diceType: diceTypeValue,
        count: countValue,
        results,
        total,
        timestamp: Date.now(),
        label,
      };
      setLastRoll(roll);
      setHistory((prev) => [roll, ...prev].slice(0, 20));
      onRoll?.(roll);
    },
    [campaignId, rollerName, onRoll, onRollCreated],
  );

  const buildLabel = useCallback(
    (entity: RollerEntity | null) =>
      [skill.trim(), entity?.name].filter(Boolean).join(' — ') || undefined,
    [skill],
  );

  const handleRoll = useCallback(() => {
    setRolling(true);
    rollTimeout.current = setTimeout(async () => {
      const { results, total } = rollDice(diceType, count);
      await saveRoll(diceType, count, results, total, selected, buildLabel(selected));
      setRolling(false);
    }, trayError ? 200 : 300);
  }, [trayError, diceType, count, saveRoll, buildLabel, selected]);

  const handleTrayRolled = useCallback(
    (result: DiceTrayResult, ctx: { entityKey: string; skill: string }) => {
      const entity = entities.find((e) => e.key === ctx.entityKey) ?? null;
      const label = [ctx.skill.trim(), entity?.name].filter(Boolean).join(' — ') || undefined;
      for (const row of result.rolls) {
        void saveRoll(row.diceType, row.count, row.results, row.total, entity, label);
      }
    },
    [entities, saveRoll],
  );

  useEffect(() => {
    return () => {
      if (rollTimeout.current) clearTimeout(rollTimeout.current);
    };
  }, []);

  if (!numericMode) {
    return createPortal(
      <Suspense fallback={null}>
        <DiceTrayErrorBoundary onError={() => setTrayError(true)}>
          <DiceTray
            entities={entities}
            fixedEntityKey={fixedEntityKey}
            onRolled={handleTrayRolled}
            onClose={onClose}
          />
        </DiceTrayErrorBoundary>
      </Suspense>,
      document.body,
    );
  }

  return (
    <HudPanel
      title="Tirada de dados"
      panelId="dice-roller"
      onClose={onClose}
      defaultX={Math.max(8, window.innerWidth - 380)}
      defaultY={120}
      defaultWidth={360}
    >
      <div className="space-y-3">
        <div>
          <p className="text-[10px] text-[var(--text-secondary)] mb-1 uppercase tracking-wide">Tipo de dado</p>
          <div className="flex gap-1">
            {DICE_TYPES.map((d) => (
              <button
                key={d}
                onClick={() => setDiceType(d)}
                className={`flex-1 py-1.5 rounded text-xs font-mono font-bold transition-colors ${
                  diceType === d
                    ? 'bg-[var(--accent)] text-white'
                    : 'bg-[var(--bg-tertiary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                d{d}
              </button>
            ))}
          </div>
        </div>

        <div>
          <p className="text-[10px] text-[var(--text-secondary)] mb-1 uppercase tracking-wide">Cantidad</p>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setCantidad((c) => Math.max(1, c - 1))}
              className="w-8 h-8 rounded bg-[var(--bg-tertiary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-sm font-bold transition-colors"
            >
              −
            </button>
            <span className="flex-1 text-center text-lg font-bold font-mono">{count}</span>
            <button
              onClick={() => setCantidad((c) => Math.min(10, c + 1))}
              className="w-8 h-8 rounded bg-[var(--bg-tertiary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] text-sm font-bold transition-colors"
            >
              +
            </button>
          </div>
        </div>

        {!fixedEntityKey && (
          <div>
            <p className="text-[10px] text-[var(--text-secondary)] mb-1 uppercase tracking-wide">Tirada para</p>
            <select
              aria-label="Tirada para"
              value={entityKey}
              onChange={(e) => setEntityKey(e.target.value)}
              className="w-full bg-[var(--bg-tertiary)] text-[var(--text-primary)] text-xs rounded px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
            >
              <option value="">— Sin personaje —</option>
              {characters.length > 0 && (
                <optgroup label="Personajes">
                  {characters.map((c) => (
                    <option key={c.id} value={`char:${c.id}`}>{c.name}</option>
                  ))}
                </optgroup>
              )}
              {npcs.length > 0 && (
                <optgroup label="PNJs">
                  {npcs.map((n) => (
                    <option key={n.id} value={`npc:${n.id}`}>{n.name}</option>
                  ))}
                </optgroup>
              )}
            </select>

            {selected && (
              <div className="grid grid-cols-4 gap-1 mt-2">
                <AttrChip name="Vigor" value={selected.vigor} color="text-red-400" />
                <AttrChip name="Inteligencia" value={selected.intelligence} color="text-blue-400" />
                <AttrChip name="Destreza" value={selected.dexterity} color="text-green-400" />
                <AttrChip name="Astucia" value={selected.cunning} color="text-yellow-400" />
              </div>
            )}

            <input
              type="text"
              value={skill}
              onChange={(e) => setSkill(e.target.value)}
              placeholder="Habilidad (ej: Sigilo) — opcional"
              className="w-full mt-2 bg-[var(--bg-tertiary)] text-[var(--text-primary)] text-xs rounded px-2 py-1.5 placeholder:text-[var(--text-secondary)]/50 focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
            />
          </div>
        )}

        {fixedEntityKey && selected && (
          <div className="grid grid-cols-4 gap-1">
            <AttrChip name="Vigor" value={selected.vigor} color="text-red-400" />
            <AttrChip name="Inteligencia" value={selected.intelligence} color="text-blue-400" />
            <AttrChip name="Destreza" value={selected.dexterity} color="text-green-400" />
            <AttrChip name="Astucia" value={selected.cunning} color="text-yellow-400" />
          </div>
        )}

        <button
          onClick={handleRoll}
          disabled={rolling}
          className={`w-full py-2.5 rounded font-semibold text-sm transition-all ${
            rolling
              ? 'bg-[var(--accent)]/50 text-white/70 cursor-wait'
              : 'bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)] active:scale-[0.98]'
          }`}
        >
          {rolling ? 'Tirando...' : `Tirar ${count}d${diceType}`}
        </button>

        {lastRoll && (
          <div className="bg-[var(--bg-tertiary)]/50 rounded-lg p-3">
            {lastRoll.label && (
              <p className="text-xs font-semibold text-[var(--accent)] truncate mb-1">{lastRoll.label}</p>
            )}
            <div className="flex items-center justify-between mb-1">
              <span className="text-[10px] text-[var(--text-secondary)] uppercase tracking-wide">Resultado</span>
              <span className="text-[10px] text-[var(--text-secondary)]">{lastRoll.count}d{lastRoll.diceType}</span>
            </div>
            <div className="flex items-center gap-1 flex-wrap mb-2">
              {lastRoll.results.map((r, i) => (
                <span
                  key={i}
                  className={`inline-flex items-center justify-center w-7 h-7 rounded text-xs font-mono font-bold ${
                    r === lastRoll.diceType
                      ? 'bg-emerald-500/20 text-emerald-400 ring-1 ring-emerald-500/40'
                      : r === 1
                      ? 'bg-red-500/20 text-red-400 ring-1 ring-red-500/40'
                      : 'bg-[var(--bg-secondary)] text-[var(--text-primary)]'
                  }`}
                >
                  {r}
                </span>
              ))}
            </div>
          </div>
        )}

        {isDmMode && (
          <div>
            <p className="text-[10px] text-[var(--text-secondary)] mb-1 uppercase tracking-wide">Historial para</p>
            <select
              aria-label="Entidad del historial"
              value={historyEntityKey}
              onChange={(e) => setHistoryEntityKey(e.target.value)}
              className="w-full bg-[var(--bg-tertiary)] text-[var(--text-primary)] text-xs rounded px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
            >
              <option value="all">Todas las tiradas</option>
              {characters.length > 0 && (
                <optgroup label="Personajes">
                  {characters.map((c) => (
                    <option key={c.id} value={`char:${c.id}`}>{c.name}</option>
                  ))}
                </optgroup>
              )}
              {npcs.length > 0 && (
                <optgroup label="PNJs">
                  {npcs.map((n) => (
                    <option key={n.id} value={`npc:${n.id}`}>{n.name}</option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>
        )}

        {history.length > 0 && (
          <div>
            <p className="text-[10px] text-[var(--text-secondary)] mb-1 uppercase tracking-wide">Historial (máx 20)</p>
            <div className="space-y-0.5 max-h-40 overflow-y-auto">
              {history.map((r) => (
                <div
                  key={r.id}
                  className="px-2 py-1 rounded hover:bg-[var(--bg-tertiary)] transition-colors"
                >
                  {r.label && (
                    <p className="text-[10px] font-semibold text-[var(--accent)] truncate">{r.label}</p>
                  )}
                  <div className="flex items-center gap-2 text-[10px]">
                    <span className="text-[var(--text-secondary)] font-mono w-14 shrink-0">
                      {formatTime(r.timestamp)}
                    </span>
                    <span className="text-[var(--text-secondary)] shrink-0">
                      {r.count}d{r.diceType}
                    </span>
                    {r.rollerName && (
                      <span className="text-[var(--text-secondary)]/70 shrink-0 truncate max-w-[60px]">
                        {r.rollerName}
                      </span>
                    )}
                    <span className="flex-1 truncate text-[var(--text-secondary)]">
                      {r.results.join(' + ')}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {trayError && (
        <div className="mt-2 rounded bg-amber-500/10 px-2 py-1 text-[10px] text-amber-400">
          Mesa 3D no disponible; tirada numerica
        </div>
      )}

    </HudPanel>
  );
}
