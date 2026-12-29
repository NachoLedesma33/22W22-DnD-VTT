import { useState, useEffect, useCallback, useRef } from 'react';
import {
  Clock,
  Edit3,
  FileText,
  Plus,
  Save,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import HudPanel from './HudPanel';
import ConfirmModal from './ConfirmModal';
import { api, type SceneNote } from '@/lib/api';

interface SceneNotesHudProps {
  campaignId: string;
  sceneId: string | null;
  sceneName: string;
  onClose: () => void;
}

function formatTime(ts: string): string {
  const date = new Date(ts);
  return date.toLocaleString('es-AR', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function SceneNotesHud({
  campaignId,
  sceneId,
  sceneName,
  onClose,
}: SceneNotesHudProps) {
  const [notes, setNotes] = useState<SceneNote[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<SceneNote | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Load notes when scene changes
  useEffect(() => {
    if (!sceneId) {
      setNotes([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    api.sceneNotes
      .list(campaignId, sceneId)
      .then(setNotes)
      .catch(() => setError('No se pudieron cargar las notas'))
      .finally(() => setLoading(false));
  }, [campaignId, sceneId]);

  const handleAdd = useCallback(async () => {
    const text = input.trim();
    if (!text || !sceneId || saving) return;

    setSaving(true);
    setError(null);
    try {
      const note = await api.sceneNotes.create(campaignId, sceneId, text);
      setNotes((prev) => [...prev, note]);
      setInput('');
      requestAnimationFrame(() => {
        if (scrollRef.current) {
          scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
        }
      });
    } catch {
      setError('No se pudo guardar la nota');
    }
    setSaving(false);
  }, [campaignId, sceneId, input, saving]);

  const handleStartEdit = useCallback((note: SceneNote) => {
    setEditingId(note.id);
    setEditText(note.text);
  }, []);

  const handleSaveEdit = useCallback(async () => {
    const text = editText.trim();
    if (!editingId || !sceneId || !text || saving) return;

    setSaving(true);
    setError(null);
    try {
      const updated = await api.sceneNotes.update(campaignId, sceneId, editingId, text);
      setNotes((prev) => prev.map((n) => (n.id === editingId ? updated : n)));
      setEditingId(null);
      setEditText('');
    } catch {
      setError('No se pudo actualizar la nota');
    }
    setSaving(false);
  }, [campaignId, sceneId, editingId, editText, saving]);

  const handleCancelEdit = useCallback(() => {
    setEditingId(null);
    setEditText('');
  }, []);

  const confirmDelete = useCallback(async () => {
    if (!deleteTarget || !sceneId) return;
    try {
      await api.sceneNotes.delete(campaignId, sceneId, deleteTarget.id);
      setNotes((prev) => prev.filter((n) => n.id !== deleteTarget.id));
      setDeleteTarget(null);
    } catch {
      setError('No se pudo eliminar la nota');
      setDeleteTarget(null);
    }
  }, [campaignId, sceneId, deleteTarget]);

  return (
    <HudPanel
      title={`Notas de escena${sceneName ? ` — ${sceneName}` : ''}`}
      panelId="scene-notes"
      onClose={onClose}
      defaultX={Math.max(8, window.innerWidth - 420)}
      defaultY={120}
      defaultWidth={400}
      minHeight={300}
    >
      <div className="flex flex-col gap-3 h-full min-h-0">
        {!sceneId && (
          <div className="flex items-center gap-2 px-2 py-1.5 rounded bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)] text-[10px] text-[var(--text-secondary)]">
            <FileText className="h-3.5 w-3.5" />
            <span>Sin escena seleccionada</span>
          </div>
        )}

        {/* Lista de notas */}
        <div
          ref={scrollRef}
          className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-1 scrollbar-none"
          data-testid="scene-notes-list"
        >
          {loading ? (
            <div className="text-center py-8">
              <div className="animate-pulse text-xs text-[var(--text-secondary)]">Cargando notas...</div>
            </div>
          ) : notes.length === 0 ? (
            <div className="text-center py-8 space-y-2">
              <StickyNote className="h-8 w-8 mx-auto text-[var(--text-secondary)] opacity-50" />
              <p className="text-xs text-[var(--text-secondary)]">
                Sin notas para esta escena. Agregá apuntes rápidos durante la partida.
              </p>
            </div>
          ) : (
            notes.map((note) => {
              const isEditing = editingId === note.id;
              const wasEdited =
                Math.abs(
                  new Date(note.updated_at).getTime() - new Date(note.created_at).getTime(),
                ) > 1000;

              return (
                <div
                  key={note.id}
                  className="rounded-lg border border-[var(--bg-tertiary)] bg-[var(--bg-secondary)] p-2.5"
                  data-testid="scene-note"
                >
                  <div className="flex items-center gap-1.5 mb-1.5">
                    <span className="text-[9px] text-[var(--text-secondary)] ml-auto flex items-center gap-1">
                      <Clock className="h-2.5 w-2.5" />
                      {formatTime(note.created_at)}
                      {wasEdited && <span className="opacity-60">· editada</span>}
                    </span>
                  </div>

                  {isEditing ? (
                    <div className="space-y-2">
                      <textarea
                        value={editText}
                        onChange={(e) => setEditText(e.target.value)}
                        className="w-full h-20 text-xs bg-[var(--bg-primary)] border border-[var(--bg-tertiary)] rounded p-2 text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none resize-none"
                        autoFocus
                      />
                      <div className="flex justify-end gap-2">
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
                        {note.text}
                      </p>
                      <div className="flex items-center gap-1 mt-1.5 opacity-0 group-hover:opacity-100 transition-opacity">
                        <button
                          onClick={() => handleStartEdit(note)}
                          className="text-[9px] px-1.5 py-0.5 rounded bg-[var(--bg-tertiary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
                          title="Editar nota"
                        >
                          <Edit3 className="h-3 w-3" />
                        </button>
                        <button
                          onClick={() => setDeleteTarget(note)}
                          className="text-[9px] px-1.5 py-0.5 rounded bg-[var(--bg-tertiary)] text-[var(--text-secondary)] hover:text-red-400 transition-colors"
                          title="Eliminar nota"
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

        {/* Input para nueva nota */}
        <div className="space-y-2 border-t border-[var(--bg-tertiary)] pt-3">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                void handleAdd();
              }
            }}
            placeholder="Nueva nota de escena... (Ctrl+Enter para agregar)"
            disabled={!sceneId || saving}
            rows={2}
            className="w-full text-xs bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)] rounded px-2.5 py-1.5 text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]/60 focus:border-[var(--accent)] focus:outline-none disabled:opacity-50 resize-none"
            data-testid="scene-notes-input"
          />
          <div className="flex justify-end">
            <button
              onClick={handleAdd}
              disabled={!input.trim() || !sceneId || saving}
              className="flex items-center gap-1 text-xs px-3 py-1.5 rounded bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)] transition-colors disabled:opacity-50"
              data-testid="scene-notes-add"
            >
              <Plus className="h-3.5 w-3.5" />
              {saving ? 'Guardando...' : 'Agregar nota'}
            </button>
          </div>
        </div>
      </div>

      {/* Modal de confirmación para eliminar */}
      <ConfirmModal
        open={deleteTarget !== null}
        title="Eliminar nota"
        message="¿Seguro que querés eliminar esta nota de escena? Esta acción no se puede deshacer."
        confirmLabel="Eliminar"
        cancelLabel="Cancelar"
        variant="danger"
        onConfirm={confirmDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </HudPanel>
  );
}
