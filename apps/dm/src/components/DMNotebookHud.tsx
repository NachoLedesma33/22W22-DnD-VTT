import { useState, useEffect, useCallback } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Bot,
  Map as MapIcon,
  MapPin,
  NotebookPen,
  Pin,
  Scale,
  ScrollText,
  Trash2,
  Users,
  type LucideIcon,
} from 'lucide-react';
import HudPanel from './HudPanel';
import VoiceInputButton from './VoiceInputButton';
import { api, DMNotebook, DMNotebookVersion } from '@/lib/api';

interface DMNotebookHudProps {
  campaignId: string;
  onClose: () => void;
}

const CATEGORIES = [
  { value: 'notes', label: 'Notas' },
  { value: 'rules', label: 'Reglas' },
  { value: 'lore', label: 'Lore' },
  { value: 'locations', label: 'Ubicaciones' },
  { value: 'npcs', label: 'PNJs' },
  { value: 'decisions', label: 'Decisiones' },
];

const CATEGORY_ICONS: Record<string, LucideIcon> = {
  notes: NotebookPen,
  rules: ScrollText,
  lore: BookOpen,
  locations: MapIcon,
  npcs: Users,
  decisions: Scale,
};

function CategoryGlyph({ category }: { category: string }) {
  const Icon = CATEGORY_ICONS[category] ?? NotebookPen;
  return <Icon className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />;
}

function formatTime(ts: string): string {
  return new Date(ts).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export default function DMNotebookHud({ campaignId, onClose }: DMNotebookHudProps) {
  const [notebooks, setNotebooks] = useState<DMNotebook[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [contentDraft, setContentDraft] = useState('');
  const [filterCat, setFilterCat] = useState<string>('all');
  const [showVersions, setShowVersions] = useState(false);
  const [versions, setVersions] = useState<DMNotebookVersion[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!campaignId) return;
    api.notebooks.list(campaignId)
      .then(setNotebooks)
      .catch(() => setNotebooks([]))
      .finally(() => setLoading(false));
  }, [campaignId]);

  const selected = notebooks.find((n) => n.id === selectedId);

  useEffect(() => {
    if (!selectedId) return;
    api.notebooks.get(campaignId, selectedId).then((n) => {
      setTitleDraft(n.title);
      setContentDraft(n.content);
    });
  }, [selectedId, campaignId]);

  const filtered = filterCat === 'all'
    ? notebooks
    : notebooks.filter((n) => n.category === filterCat);

  const handleDictation = useCallback((text: string) => {
    setContentDraft((prev) => (prev ? `${prev} ${text}` : text));
  }, []);

  const handleCreate = useCallback(async () => {
    const nb = await api.notebooks.create(campaignId, { title: 'Nueva nota', category: 'notes' });
    setNotebooks((prev) => [nb, ...prev]);
    setSelectedId(nb.id);
    setEditing(true);
    setTitleDraft(nb.title);
    setContentDraft(nb.content);
  }, [campaignId]);

  const handleSave = useCallback(async () => {
    if (!selectedId) return;
    const updated = await api.notebooks.update(campaignId, selectedId, {
      title: titleDraft,
      content: contentDraft,
    });
    setNotebooks((prev) => prev.map((n) => (n.id === selectedId ? updated : n)));
    setEditing(false);
  }, [campaignId, selectedId, titleDraft, contentDraft]);

  const handleDelete = useCallback(async (id: string) => {
    if (!confirm('¿Eliminar esta nota?')) return;
    await api.notebooks.delete(campaignId, id);
    setNotebooks((prev) => prev.filter((n) => n.id !== id));
    if (selectedId === id) {
      setSelectedId(null);
      setEditing(false);
      setShowVersions(false);
    }
  }, [campaignId, selectedId]);

  const handlePin = useCallback(async (id: string, pinned: number) => {
    const updated = await api.notebooks.update(campaignId, id, { pinned: pinned ? 0 : 1 });
    setNotebooks((prev) => {
      const next = prev.map((n) => (n.id === id ? updated : n));
      return [...next].sort(
        (a, b) => b.pinned - a.pinned || b.updated_at.localeCompare(a.updated_at),
      );
    });
  }, [campaignId]);

  const handleShowVersions = useCallback(async (id: string) => {
    const vers = await api.notebooks.versions(id);
    setVersions(vers);
    setShowVersions(true);
  }, []);

  const handleRestore = useCallback(async (notebookId: string, versionId: string) => {
    const updated = await api.notebooks.restoreVersion(notebookId, versionId);
    setNotebooks((prev) => prev.map((n) => (n.id === notebookId ? updated : n)));
    setTitleDraft(updated.title);
    setContentDraft(updated.content);
    setShowVersions(false);
  }, []);

  const handleAiContext = useCallback(async (id: string, ai_context: number) => {
    const updated = await api.notebooks.update(campaignId, id, { ai_context: ai_context ? 0 : 1 });
    setNotebooks((prev) => prev.map((n) => (n.id === id ? updated : n)));
  }, [campaignId]);

  const handleCategoryChange = useCallback(async (id: string, category: string) => {
    const updated = await api.notebooks.update(campaignId, id, { category });
    setNotebooks((prev) => prev.map((n) => (n.id === id ? updated : n)));
  }, [campaignId]);

  if (loading) {
    return (
      <HudPanel title="Cuaderno del DM" panelId="notebook" onClose={onClose} defaultX={Math.max(8, window.innerWidth - 380)} defaultY={120} defaultWidth={360}>
        <p className="text-xs text-[var(--text-secondary)]">Cargando...</p>
      </HudPanel>
    );
  }

  return (
    <HudPanel title="Cuaderno del DM" panelId="notebook" onClose={onClose} defaultX={Math.max(8, window.innerWidth - 380)} defaultY={120} defaultWidth={360}>
      <div className="space-y-3">
        {/* Category Filter */}
        <div className="flex items-center gap-1 flex-wrap">
          <button
            onClick={() => setFilterCat('all')}
            className={`text-[10px] px-1.5 py-0.5 rounded transition-colors ${
              filterCat === 'all' ? 'bg-[var(--accent)] text-white' : 'bg-[var(--bg-tertiary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            Todas ({notebooks.length})
          </button>
          {CATEGORIES.map((c) => {
            const count = notebooks.filter((n) => n.category === c.value).length;
            return (
              <button
                key={c.value}
                onClick={() => setFilterCat(c.value)}
                className={`text-[10px] px-1.5 py-0.5 rounded transition-colors ${
                  filterCat === c.value ? 'bg-[var(--accent)] text-white' : 'bg-[var(--bg-tertiary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <CategoryGlyph category={c.value} />
                {c.label} ({count})
              </button>
            );
          })}
        </div>

        {/* Action Buttons */}
        <div className="flex gap-2">
          <button
            onClick={handleCreate}
            className="flex-1 text-[10px] px-2 py-1.5 rounded bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)] transition-colors font-medium"
          >
            + Nueva nota
          </button>
          {selected && (
            <>
              {editing ? (
                <button
                  onClick={handleSave}
                  className="flex-1 text-[10px] px-2 py-1.5 rounded bg-emerald-600 text-white hover:bg-emerald-500 transition-colors font-medium"
                >
                  Guardar
                </button>
              ) : (
                <button
                  onClick={() => setEditing(true)}
                  className="flex-1 text-[10px] px-2 py-1.5 rounded bg-[var(--bg-tertiary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
                >
                  Editar
                </button>
              )}
              <button
                onClick={() => handleShowVersions(selected.id)}
                className="text-[10px] px-2 py-1.5 rounded bg-[var(--bg-tertiary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
              >
                Historial
              </button>
            </>
          )}
        </div>

        {/* Note List / Editor */}
        {selected && !showVersions ? (
          <div className="space-y-2">
            {/* Note Header */}
            <div className="flex items-center gap-2">
              {editing ? (
                <input
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  className="flex-1 text-sm font-bold bg-transparent text-[var(--text-primary)] border-b border-[var(--bg-tertiary)] focus:border-[var(--accent)] focus:outline-none"
                  autoFocus
                />
              ) : (
                <span className="flex-1 text-sm font-bold">{selected.title}</span>
              )}
              <select
                value={selected.category}
                onChange={(e) => handleCategoryChange(selected.id, e.target.value)}
                className="text-[10px] px-1 py-0.5 rounded bg-[var(--bg-tertiary)] text-[var(--text-secondary)] focus:outline-none"
              >
                {CATEGORIES.map((c) => (
                  <option key={c.value} value={c.value}>{c.label}</option>
                ))}
              </select>
              <button
                onClick={() => handlePin(selected.id, selected.pinned)}
                className="text-xs"
                title={selected.pinned ? 'Desfijar' : 'Fijar'}
              >
                {selected.pinned ? (
                  <Pin className="h-3.5 w-3.5" />
                ) : (
                  <MapPin className="h-3.5 w-3.5" />
                )}
              </button>
              <button
                onClick={() => handleAiContext(selected.id, selected.ai_context)}
                className={`text-xs ${selected.ai_context ? 'text-emerald-400' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}`}
                title={selected.ai_context ? 'La IA usa esta nota como contexto. Click para sacar.' : 'La IA no ve esta nota. Click para compartirla como contexto.'}
              >
                <Bot className="h-3.5 w-3.5" />
              </button>
              <VoiceInputButton onResult={handleDictation} disabled={!editing} />
              <button
                onClick={() => handleDelete(selected.id)}
                className="text-[var(--text-secondary)] hover:text-red-400 text-xs"
                title="Eliminar"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>

            <p className="text-[10px] text-[var(--text-secondary)]">
              {formatTime(selected.updated_at)}
            </p>

            {/* Content Editor / Display */}
            {editing ? (
              <textarea
                value={contentDraft}
                onChange={(e) => setContentDraft(e.target.value)}
                className="w-full h-64 text-xs bg-[var(--bg-primary)] text-[var(--text-primary)] rounded p-2 border border-[var(--bg-tertiary)] focus:border-[var(--accent)] focus:outline-none resize-none font-mono"
                spellCheck={false}
              />
            ) : (
              <div className="max-h-64 overflow-y-auto text-xs text-[var(--text-secondary)] whitespace-pre-wrap font-mono leading-relaxed bg-[var(--bg-tertiary)]/30 rounded p-2">
                {selected.content || 'Sin contenido. Hacé clic en Editar para agregar.'}
              </div>
            )}

            <button
              onClick={() => {
                setSelectedId(null);
                setEditing(false);
                setShowVersions(false);
              }}
              className="text-[10px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
            >
              <span className="inline-flex items-center gap-1">
                <ArrowLeft className="h-3 w-3" /> Volver a la lista
              </span>
            </button>
          </div>
        ) : showVersions ? (
          <div className="space-y-2">
            <button
              onClick={() => setShowVersions(false)}
              className="text-[10px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
            >
              <span className="inline-flex items-center gap-1">
                <ArrowLeft className="h-3 w-3" /> Volver a la nota
              </span>
            </button>
            <p className="text-[10px] text-[var(--text-secondary)] uppercase tracking-wide">Historial de versiones</p>
            {versions.length === 0 ? (
              <p className="text-xs text-[var(--text-secondary)]">No hay versiones anteriores.</p>
            ) : (
              <div className="space-y-1 max-h-48 overflow-y-auto">
                {versions.map((v) => (
                  <div
                    key={v.id}
                    className="flex items-center gap-2 px-2 py-1.5 rounded bg-[var(--bg-tertiary)]/30 hover:bg-[var(--bg-tertiary)] transition-colors group"
                  >
                    <span className="text-[10px] text-[var(--text-secondary)] font-mono shrink-0">
                      v{v.version_number}
                    </span>
                    <span className="text-[10px] text-[var(--text-secondary)] flex-1 truncate">
                      {formatTime(v.created_at)}
                    </span>
                    <button
                      onClick={() => handleRestore(selected!.id, v.id)}
                      className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--accent)] text-white opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 transition-opacity"
                    >
                      Restaurar
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          /* Note List */
          <div className="space-y-0.5 max-h-64 overflow-y-auto">
            {filtered.length === 0 ? (
              <p className="text-xs text-[var(--text-secondary)] text-center py-4">
                Sin notas todavía. Hacé clic en "+ Nueva nota" para empezar.
              </p>
            ) : (
              filtered.map((n) => (
                <button
                  key={n.id}
                  onClick={() => setSelectedId(n.id)}
                  className="w-full text-left px-2 py-1.5 rounded hover:bg-[var(--bg-tertiary)] transition-colors flex items-center gap-2"
                >
                  <CategoryGlyph category={n.category} />
                  <span className="text-xs font-medium truncate flex-1 flex items-center gap-1">
                    {n.pinned && <Pin className="h-3 w-3 shrink-0 text-amber-400" />}
                    {n.ai_context ? <Bot className="h-3 w-3 shrink-0 text-emerald-400" /> : null}
                    {n.title}
                  </span>
                  <span className="text-[10px] text-[var(--text-secondary)] shrink-0">
                    {formatTime(n.updated_at)}
                  </span>
                </button>
              ))
            )}
          </div>
        )}
      </div>
    </HudPanel>
  );
}
