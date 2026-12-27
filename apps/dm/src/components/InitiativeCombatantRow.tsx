import { useEffect, useState } from 'react';
import { BookOpen, ChevronDown, ChevronUp, Dices } from 'lucide-react';
import type { CombatantResponse } from '@/lib/api';

interface InitiativeCombatantRowProps {
  combatant: CombatantResponse;
  name: string;
  currentPv: number;
  maxPv: number;
  currentPm: number;
  maxPm: number;
  active: boolean;
  selected: boolean;
  busy: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onToggle: (combatantId: string) => void;
  onRoll: (combatant: CombatantResponse) => void;
  onOpenSheet: (combatant: CombatantResponse) => void;
  onAdjust: (combatant: CombatantResponse, field: 'pv' | 'pm', delta: number) => void;
  onSetInitiative: (combatant: CombatantResponse, initiative: number) => void;
  onMove: (combatantId: string, offset: -1 | 1) => void;
  onDragStart: (combatantId: string) => void;
  onDragEnd: () => void;
  onDrop: (combatantId: string) => void;
}

export default function InitiativeCombatantRow({
  combatant,
  name,
  currentPv,
  maxPv,
  currentPm,
  maxPm,
  active,
  selected,
  busy,
  canMoveUp,
  canMoveDown,
  onToggle,
  onRoll,
  onOpenSheet,
  onAdjust,
  onSetInitiative,
  onMove,
  onDragStart,
  onDragEnd,
  onDrop,
}: InitiativeCombatantRowProps) {
  const [initiativeDraft, setInitiativeDraft] = useState(
    combatant.initiative?.toString() ?? ''
  );

  useEffect(() => {
    setInitiativeDraft(combatant.initiative?.toString() ?? '');
  }, [combatant.initiative]);

  const commitInitiative = () => {
    const parsed = Number(initiativeDraft);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 6) {
      setInitiativeDraft(combatant.initiative?.toString() ?? '');
      return;
    }
    if (parsed !== combatant.initiative) {
      onSetInitiative(combatant, parsed);
    }
  };

  return (
    <div
      draggable
      onDragStart={() => onDragStart(combatant.id)}
      onDragEnd={onDragEnd}
      onDragOver={(event) => event.preventDefault()}
      onDrop={() => onDrop(combatant.id)}
      className={`grid gap-1 rounded px-1.5 py-1.5 text-xs transition-colors ${
        active
          ? 'border border-[var(--accent)] bg-[var(--bg-tertiary)]'
          : 'border border-transparent'
      }`}
      data-testid="combatant-row"
      data-combatant-id={combatant.id}
    >
      <div className="grid grid-cols-[auto_2.5rem_auto_minmax(0,1fr)_auto_auto_auto_auto] items-center gap-1.5">
        <input
          type="checkbox"
          checked={selected}
          onChange={() => onToggle(combatant.id)}
          className="h-3 w-3 accent-[var(--accent)]"
          aria-label={`Seleccionar ${name}`}
        />
        <input
          type="number"
          min={1}
          max={6}
          step={1}
          value={initiativeDraft}
          onChange={(event) => setInitiativeDraft(event.target.value)}
          onBlur={commitInitiative}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
          }}
          className="w-10 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] px-1 py-0.5 text-center font-mono text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
          aria-label={`Iniciativa de ${name}`}
          placeholder="—"
        />
        <span
          className={`h-2 w-2 rounded-full ${combatant.entity_type === 'character' ? 'bg-green-400' : 'bg-yellow-400'}`}
          aria-hidden="true"
        />
        <span className="truncate font-medium" title={name}>{name}</span>
        {combatant.entity_type === 'character' && combatant.pending_roll === 1 && (
          <span className="text-[9px] text-amber-400" aria-label="Esperando tirada del jugador">
            En espera
          </span>
        )}
        <button
          type="button"
          onClick={() => onOpenSheet(combatant)}
          className="flex h-6 w-6 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          aria-label={`Ver ficha de ${name}`}
          title="Ver ficha"
        >
          <BookOpen size={13} aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => onRoll(combatant)}
          disabled={busy}
          className="flex h-6 w-6 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-50"
          aria-label={`Tirar iniciativa de ${name}`}
          title="Tirar d6"
        >
          <Dices size={14} aria-hidden="true" />
        </button>
        <span className="flex flex-col">
          <button
            type="button"
            onClick={() => onMove(combatant.id, -1)}
            disabled={busy || !canMoveUp}
            className="flex h-3 w-5 items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-30"
            aria-label={`Mover ${name} arriba`}
            title="Mover arriba"
          >
            <ChevronUp size={13} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => onMove(combatant.id, 1)}
            disabled={busy || !canMoveDown}
            className="flex h-3 w-5 items-center justify-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-30"
            aria-label={`Mover ${name} abajo`}
            title="Mover abajo"
          >
            <ChevronDown size={13} aria-hidden="true" />
          </button>
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2 pl-7">
        <div className="grid grid-cols-[auto_1fr_auto] items-center gap-1">
          <span className="text-[9px] text-[var(--text-secondary)]">PV</span>
          <span className="text-center font-mono text-[10px]">
            <span className="text-red-400">{currentPv}</span>
            <span className="text-[var(--text-secondary)]">/{maxPv}</span>
          </span>
          <span className="flex gap-0.5">
            <button
              type="button"
              onClick={() => onAdjust(combatant, 'pv', -1)}
              disabled={busy}
              aria-label={`Restar PV a ${name}`}
              className="h-5 w-5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-red-300 hover:border-red-500 disabled:opacity-50"
            >−</button>
            <button
              type="button"
              onClick={() => onAdjust(combatant, 'pv', 1)}
              disabled={busy}
              aria-label={`Sumar PV a ${name}`}
              className="h-5 w-5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-green-300 hover:border-green-500 disabled:opacity-50"
            >+</button>
          </span>
        </div>
        <div className="grid grid-cols-[auto_1fr_auto] items-center gap-1">
          <span className="text-[9px] text-[var(--text-secondary)]">PM</span>
          <span className="text-center font-mono text-[10px]">
            <span className="text-blue-400">{currentPm}</span>
            <span className="text-[var(--text-secondary)]">/{maxPm}</span>
          </span>
          <span className="flex gap-0.5">
            <button
              type="button"
              onClick={() => onAdjust(combatant, 'pm', -1)}
              disabled={busy}
              aria-label={`Restar PM a ${name}`}
              className="h-5 w-5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-blue-300 hover:border-blue-500 disabled:opacity-50"
            >−</button>
            <button
              type="button"
              onClick={() => onAdjust(combatant, 'pm', 1)}
              disabled={busy}
              aria-label={`Sumar PM a ${name}`}
              className="h-5 w-5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface-elevated)] text-blue-300 hover:border-blue-500 disabled:opacity-50"
            >+</button>
          </span>
        </div>
      </div>
    </div>
  );
}
