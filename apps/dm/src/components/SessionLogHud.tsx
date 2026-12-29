import { useState, useRef, useEffect, useCallback } from 'react';
import {
  BookOpen,
  CalendarDays,
  Clock,
  Edit3,
  Flame,
  MessageSquare,
  Plus,
  Save,
  Shield,
  Swords,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import HudPanel from './HudPanel';
import ConfirmModal from './ConfirmModal';
import { api, type Session, type SessionLogEntry } from '@/lib/api';

type LogCategory = 'note' | 'event' | 'decision' | 'combat' | 'roleplay';

interface SessionLogHudProps {
  campaignId: string;
  sessionId: string | null;
  sessionTitle: string;
  sessionNumber: number | null;
  onClose: () => void;
}

const CATEGORY_CONFIG: Record<
  LogCategory,
  { label: string; icon: React.ReactNode; color: string; bg: string }
> = {
  note: {
    label: 'Nota',
    icon: <MessageSquare className="h-3 w-3" />,
    color: 'text-sky-300',
    bg: 'bg-sky-900/40 border-sky-700/50',
  },
  event: {
    label: 'Evento',
    icon: <Flame className="h-3 w-3" />,
    color: 'text-amber-300',
    bg: 'bg-amber-900/40 border-amber-700/50',
  },
  decision: {
    label: 'Decisión',
    icon: <Shield className="h-3 w-3" />,
    color: 'text-violet-300',
    bg: 'bg-violet-900/40 border-violet-700/50',
  },
  combat: {
    label: 'Combate',
    icon: <Swords className="h-3 w-3" />,
    color: 'text-red-300',
    bg: 'bg-red-900/40 border-red-700/50',
  },
  roleplay: {
    label: 'Interpretación',
    icon: <BookOpen className="h-3 w-3" />,
    color: 'text-emerald-300',
    bg: 'bg-emerald-900/40 border-emerald-700/50',
  },
};

function formatTime(ts: string): string {
  const date = new Date(ts);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function formatDate(ts: string): string {
  const date = new Date(ts);
  return date.toLocaleDateString('es-AR', { day: 'numeric', month: 'short' });
}

export default function SessionLogHud({
  campaignId,
  sessionId,
  sessionTitle,
  sessionNumber,
  onClose,
}: SessionLogHudProps) {
  const [entries, setEntries] = useState<SessionLogEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [input, setInput] = useState('');
  const [category, setCategory] = useState<LogCategory>('note');
  const [importance, setImportance] = useState(0);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [editCategory, setEditCategory] = useState<LogCategory>('note');
  const [editImportance, setEditImportance] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SessionLogEntry | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [resolvedId, setResolvedId] = useState<string | null>(null);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [creatingSession, setCreatingSession] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  // La bitácora cuelga de una sesión: si el padre no pasa una, se resuelve
  // acá — la sesión actual de la campaña o, si no hay, la más reciente.
  const effectiveSessionId = pickedId ?? sessionId ?? resolvedId;
  const effectiveSession = sessions.find((s) => s.id === effectiveSessionId) || null;
  const displayNumber = effectiveSession?.number ?? sessionNumber;
  const displayTitle = effectiveSession?.title || sessionTitle;

  useEffect(() => {
    if (sessionId) return;
    let cancelled = false;
    (async () => {
      const list = await api.sessions.list(campaignId).catch(() => [] as Session[]);
      if (cancelled) return;
      setSessions(list);
      try {
        const current = await api.sessions.getCurrent(campaignId);
        if (!cancelled) setResolvedId(current.id);
      } catch {
        const latest = [...list].sort((a, b) => b.number - a.number)[0];
        if (!cancelled) setResolvedId(latest?.id ?? null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [campaignId, sessionId]);

  // Load entries when session changes
  useEffect(() => {
    if (!effectiveSessionId) {
      setEntries([]);
      return;
    }
    setLoading(true);
    setError(null);
    api.sessionLog
      .list(campaignId, effectiveSessionId)
      .then(setEntries)
      .catch(() => setError('No se pudieron cargar las entradas'))
      .finally(() => setLoading(false));
  }, [campaignId, effectiveSessionId]);

  // Scroll to bottom on new entries
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [entries]);

  const handleAdd = useCallback(async () => {
    const text = input.trim();
    if (!text || !effectiveSessionId || saving) return;

    setSaving(true);
    setError(null);
    try {
      const entry = await api.sessionLog.create(campaignId, effectiveSessionId, {
        text,
        category,
        importance,
      });
      setEntries((prev) => [...prev, entry]);
      setInput('');
      setCategory('note');
      setImportance(0);
    } catch {
      setError('No se pudo guardar la entrada');
    }
    setSaving(false);
  }, [campaignId, effectiveSessionId, input, category, importance, saving]);

  const handleEdit = useCallback((entry: SessionLogEntry) => {
    setEditingId(entry.id);
    setEditText(entry.text);
    setEditCategory(entry.category);
    setEditImportance(entry.importance);
  }, []);

  const handleSaveEdit = useCallback(async () => {
    if (!editingId || !effectiveSessionId || !editText.trim()) return;

    setSaving(true);
    setError(null);
    try {
      const updated = await api.sessionLog.update(campaignId, effectiveSessionId, editingId, {
        text: editText.trim(),
        category: editCategory,
        importance: editImportance,
      });
      setEntries((prev) => prev.map((e) => (e.id === editingId ? updated : e)));
      setEditingId(null);
      setEditText('');
    } catch {
      setError('No se pudo actualizar la entrada');
    }
    setSaving(false);
  }, [campaignId, effectiveSessionId, editingId, editText, editCategory, editImportance]);

  const handleCancelEdit = useCallback(() => {
    setEditingId(null);
    setEditText('');
  }, []);

  const handleDelete = useCallback(
    async (entry: SessionLogEntry) => {
      setDeleteTarget(entry);
    },
    []
  );

  const confirmDelete = useCallback(async () => {
    if (!deleteTarget || !effectiveSessionId) return;

    try {
      await api.sessionLog.delete(campaignId, effectiveSessionId, deleteTarget.id);
      setEntries((prev) => prev.filter((e) => e.id !== deleteTarget.id));
      setDeleteTarget(null);
    } catch {
      setError('No se pudo eliminar la entrada');
      setDeleteTarget(null);
    }
  }, [campaignId, effectiveSessionId, deleteTarget]);

  // Sin sesiones la bitácora no tiene dónde colgar las entradas: se crea la
  // primera acá mismo en vez de mandar al DM a otra pantalla.
  const handleCreateSession = useCallback(async () => {
    if (creatingSession) return;
    setCreatingSession(true);
    setError(null);
    try {
      const nextNumber = sessions.reduce((max, s) => Math.max(max, s.number), 0) + 1;
      const created = await api.sessions.create(campaignId, {
        number: nextNumber,
        date: new Date().toISOString().slice(0, 10),
        title: '',
      });
      setSessions((prev) => [...prev, created]);
      setPickedId(created.id);
    } catch {
      setError('No se pudo crear la sesión');
    }
    setCreatingSession(false);
  }, [campaignId, creatingSession, sessions]);

  const toggleImportance = useCallback(() => {
    setImportance((prev) => (prev + 1) % 3);
  }, []);

  return (
    <HudPanel
      title={`Bitácora de sesión${displayNumber ? ` ${displayNumber}` : ''}${displayTitle ? ` — ${displayTitle}` : ''}`}
      panelId="session-log"
      onClose={onClose}
      defaultX={Math.max(8, window.innerWidth - 420)}
      defaultY={120}
      defaultWidth={400}
      minHeight={300}
    >
      <div className="flex flex-col gap-3 h-full min-h-0">
        {/* Selector de sesión: la bitácora cuelga de una sesión concreta */}
        {sessions.length > 0 && (
          <select
            value={effectiveSessionId ?? ''}
            onChange={(e) => setPickedId(e.target.value || null)}
            className="w-full text-[10px] bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)] rounded px-1.5 py-1 text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            data-testid="session-log-session-select"
          >
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                Sesión {s.number}
                {s.title ? ` — ${s.title}` : ''}
                {s.status ? ` (${s.status.toLowerCase()})` : ''}
              </option>
            ))}
          </select>
        )}
        {!effectiveSessionId && (
          <div className="flex items-center gap-2 px-2 py-1.5 rounded bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)] text-[10px] text-[var(--text-secondary)]">
            <CalendarDays className="h-3.5 w-3.5" />
            {sessions.length === 0 ? (
              <>
                <span className="flex-1">No hay sesiones en la campaña.</span>
                <button
                  onClick={handleCreateSession}
                  disabled={creatingSession}
                  className="shrink-0 px-2 py-0.5 rounded bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)] transition-colors disabled:opacity-50"
                  data-testid="session-log-create-session"
                >
                  {creatingSession ? 'Creando...' : 'Crear sesión'}
                </button>
              </>
            ) : (
              <span>Elegí una sesión para ver su bitácora</span>
            )}
          </div>
        )}

        {/* Lista de entradas */}
        <div
          ref={scrollRef}
          className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-1 scrollbar-none"
          data-testid="session-log-entries"
        >
          {loading ? (
            <div className="text-center py-8">
              <div className="animate-pulse text-xs text-[var(--text-secondary)]">Cargando bitácora...</div>
            </div>
          ) : entries.length === 0 ? (
            <div className="text-center py-8 space-y-2">
              <BookOpen className="h-8 w-8 mx-auto text-[var(--text-secondary)] opacity-50" />
              <p className="text-xs text-[var(--text-secondary)]">
                Bitácora vacía. Agregá notas durante la partida para que el asistente las encuentre.
              </p>
            </div>
          ) : (
            entries.map((entry) => {
              const cat = CATEGORY_CONFIG[entry.category];
              const isEditing = editingId === entry.id;

              return (
                <div
                  key={entry.id}
                  className={`rounded-lg border p-2.5 transition-colors ${
                    entry.importance === 2
                      ? 'border-amber-500/60 bg-amber-950/30'
                      : entry.importance === 1
                        ? 'border-[var(--accent)]/40 bg-[var(--accent)]/10'
                        : 'border-[var(--bg-tertiary)] bg-[var(--bg-secondary)]'
                  }`}
                >
                  {/* Header de la entrada */}
                  <div className="flex items-center gap-1.5 mb-1.5">
                    <span
                      className={`flex items-center gap-1 text-[9px] uppercase tracking-wide px-1.5 py-0.5 rounded border ${cat.bg} ${cat.color}`}
                    >
                      {cat.icon}
                      {cat.label}
                    </span>
                    {entry.importance > 0 && (
                      <span className="flex items-center gap-0.5 text-[9px] text-amber-400">
                        {Array.from({ length: entry.importance }).map((_, i) => (
                          <Star key={i} className="h-2.5 w-2.5 fill-current" />
                        ))}
                      </span>
                    )}
                    <span className="text-[9px] text-[var(--text-secondary)] ml-auto flex items-center gap-1">
                      <Clock className="h-2.5 w-2.5" />
                      {formatDate(entry.created_at)} {formatTime(entry.created_at)}
                      {entry.updated_at &&
                        Math.abs(
                          new Date(entry.updated_at).getTime() -
                            new Date(entry.created_at).getTime(),
                        ) > 1000 && <span className="opacity-60">· editada</span>}
                    </span>
                  </div>

                  {/* Contenido */}
                  {isEditing ? (
                    <div className="space-y-2">
                      <textarea
                        value={editText}
                        onChange={(e) => setEditText(e.target.value)}
                        className="w-full h-20 text-xs bg-[var(--bg-primary)] border border-[var(--bg-tertiary)] rounded p-2 text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none resize-none"
                        autoFocus
                      />
                      <div className="flex items-center gap-2">
                        <select
                          value={editCategory}
                          onChange={(e) => setEditCategory(e.target.value as LogCategory)}
                          className="text-[10px] bg-[var(--bg-tertiary)] border border-[var(--bg-tertiary)] rounded px-1.5 py-0.5 text-[var(--text-primary)] focus:outline-none"
                        >
                          {Object.entries(CATEGORY_CONFIG).map(([value, cfg]) => (
                            <option key={value} value={value}>
                              {cfg.label}
                            </option>
                          ))}
                        </select>
                        <button
                          onClick={() => setEditImportance((prev) => (prev + 1) % 3)}
                          className="flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded bg-[var(--bg-tertiary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
                        >
                          {Array.from({ length: 3 }).map((_, i) => (
                            <Star
                              key={i}
                              className={`h-2.5 w-2.5 ${i < editImportance ? 'text-amber-400 fill-current' : 'text-[var(--text-secondary)]'}`}
                            />
                          ))}
                        </button>
                        <div className="flex-1" />
                        <button
                          onClick={handleCancelEdit}
                          className="text-[10px] px-2 py-1 rounded bg-[var(--bg-tertiary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
                        >
                          Cancelar
                        </button>
                        <button
                          onClick={handleSaveEdit}
                          disabled={!editText.trim() || saving}
                          className="flex items-center gap-1 text-[10px] px-2 py-1 rounded bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)] transition-colors disabled:opacity-50"
                        >
                          <Save className="h-3 w-3" />
                          Guardar
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="group">
                      <p className="text-xs text-[var(--text-primary)] leading-relaxed whitespace-pre-wrap">
                        {entry.text}
                      </p>
                      <div className="flex items-center gap-1 mt-1.5 opacity-0 group-hover:opacity-100 transition-opacity">
                        <button
                          onClick={() => handleEdit(entry)}
                          className="text-[9px] px-1.5 py-0.5 rounded bg-[var(--bg-tertiary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
                        >
                          <Edit3 className="h-3 w-3" />
                        </button>
                        <button
                          onClick={() => handleDelete(entry)}
                          className="text-[9px] px-1.5 py-0.5 rounded bg-[var(--bg-tertiary)] text-[var(--text-secondary)] hover:text-red-400 transition-colors"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>

        {/* Error */}
        {error && (
          <div className="flex items-center gap-2 px-2 py-1.5 rounded bg-red-900/30 border border-red-700/50 text-[10px] text-red-300">
            <span className="flex-1">{error}</span>
            <button onClick={() => setError(null)} className="hover:text-red-200">
              <X className="h-3 w-3" />
            </button>
          </div>
        )}

        {/* Input para nueva entrada */}
        <div className="space-y-2 border-t border-[var(--bg-tertiary)] pt-3">
          <div className="flex items-center gap-2">
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as LogCategory)}
              className="text-[10px] bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)] rounded px-1.5 py-1 text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            >
              {Object.entries(CATEGORY_CONFIG).map(([value, cfg]) => (
                <option key={value} value={value}>
                  {cfg.label}
                </option>
              ))}
            </select>
            <button
              onClick={toggleImportance}
              className="flex items-center gap-1 text-[10px] px-1.5 py-1 rounded bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
              title="Importancia"
            >
              {Array.from({ length: 3 }).map((_, i) => (
                <Star
                  key={i}
                  className={`h-2.5 w-2.5 ${i < importance ? 'text-amber-400 fill-current' : 'text-[var(--text-secondary)]'}`}
                />
              ))}
            </button>
          </div>
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Escribí la entrada de bitácora..."
            disabled={!effectiveSessionId || saving}
            rows={2}
            className="w-full text-xs bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)] rounded px-2.5 py-1.5 text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]/60 focus:border-[var(--accent)] focus:outline-none disabled:opacity-50 resize-none"
            data-testid="session-log-input"
          />
          <div className="flex justify-end gap-2">
            <button
              onClick={handleAdd}
              disabled={!input.trim() || !effectiveSessionId || saving}
              className="flex items-center gap-1 text-xs px-3 py-1.5 rounded bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)] transition-colors disabled:opacity-50"
              data-testid="session-log-add"
            >
              <Plus className="h-3.5 w-3.5" />
              {saving ? 'Guardando...' : 'Agregar'}
            </button>
          </div>
        </div>
      </div>

      {/* Modal de confirmación para eliminar */}
      <ConfirmModal
        open={deleteTarget !== null}
        title="Eliminar entrada"
        message={`¿Seguro que querés eliminar esta entrada de bitácora? Esta acción no se puede deshacer.`}
        confirmLabel="Eliminar"
        cancelLabel="Cancelar"
        variant="danger"
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </HudPanel>
  );
}
