import { Component, useState, useCallback, useRef, lazy, Suspense, type ErrorInfo, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const DiceTray = lazy(() => import('./DiceTray'));
import type { DiceTrayResult } from './DiceTray';

interface ErrorBoundaryState {
  hasError: boolean
  error?: Error
}

export class DiceTrayErrorBoundary extends Component<{ children: ReactNode; onError?: (error: Error) => void }, ErrorBoundaryState> {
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
