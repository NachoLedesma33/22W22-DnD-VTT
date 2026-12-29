import { useState, useRef, useEffect, useCallback, type ReactNode, type ChangeEvent } from 'react';
import { ArrowRight, BookOpen, FileUp, Network, Search, Sparkles } from 'lucide-react';
import HudPanel from './HudPanel';
import VoiceInputButton from './VoiceInputButton';
import { api } from '@/lib/api';

interface DMAssistantProps {
  campaignId: string;
  onClose: () => void;
}

type AssistantMode = 'local' | 'ai';
type SettingPreset = 'generic' | 'fantasy' | 'dark_fantasy' | 'cyberpunk';

interface SearchHitView {
  doc_id: string;
  source_type: string;
  title: string;
  snippet: string;
  score: number;
  status: string;
  canon: boolean;
  entity_id: string;
  chunk_index: number;
  metadata: Record<string, string>;
  match_reasons?: string[];
  related_entities: Array<{ id: string; name: string; type: string; relation: string }>;
}

interface RelatedEntityView {
  id: string;
  name: string;
  type: string;
  relation: string;
}

interface CorrectionView {
  from: string;
  to: string;
  display: string;
}

interface GraphPathView {
  from: string;
  to: string;
  steps: string[];
  relations: string[];
}

interface ChatMessage {
  role: 'user' | 'assistant';
  mode?: AssistantMode;
  content: string;
  entities?: string[];
  confidence?: number;
  source?: string;
  hits?: SearchHitView[];
  relatedEntities?: RelatedEntityView[];
  corrections?: CorrectionView[];
  expandedConcepts?: string[];
  graphPath?: GraphPathView | null;
  graphStats?: { nodes?: number; edges?: number };
  capabilities?: Record<string, boolean>;
  meta?: { totalDocs: number; totalChunks: number; elapsedMs: number; preset: string };
}

const SETTING_OPTIONS: Array<{ value: SettingPreset; label: string }> = [
  { value: 'generic', label: 'Genérico' },
  { value: 'fantasy', label: 'Fantasía' },
  { value: 'dark_fantasy', label: 'Fantasía oscura' },
  { value: 'cyberpunk', label: 'Cyberpunk' },
];

const SOURCE_LABELS: Record<SettingPreset, Record<string, string>> = {
  generic: {
    campaign: 'Campaña',
    character: 'Personaje',
    npc: 'NPC',
    location: 'Lugar',
    quest: 'Misión',
    event: 'Evento',
    session: 'Sesión',
    notebook: 'Cuaderno DM',
    handout: 'Documento',
    scene: 'Escena',
    wiki: 'Wiki',
  },
  fantasy: {
    campaign: 'Crónica',
    character: 'Héroe',
    npc: 'PNJ',
    location: 'Lugar',
    quest: 'Gesta',
    event: 'Suceso',
    session: 'Sesión',
    notebook: 'Grimorio DM',
    handout: 'Pergamino',
    scene: 'Escena',
    wiki: 'Códice',
  },
  dark_fantasy: {
    campaign: 'Crónica',
    character: 'Superviviente',
    npc: 'Figura',
    location: 'Dominio',
    quest: 'Juramento',
    event: 'Presagio',
    session: 'Sesión',
    notebook: 'Apuntes DM',
    handout: 'Reliquia',
    scene: 'Escena',
    wiki: 'Tomo',
  },
  cyberpunk: {
    campaign: 'Archivo',
    character: 'Runner',
    npc: 'Contacto',
    location: 'Sector',
    quest: 'Contrato',
    event: 'Incidente',
    session: 'Bitácora',
    notebook: 'Nota DM',
    handout: 'Datapad',
    scene: 'Escena',
    wiki: 'NetWiki',
  },
};

function renderHighlightedSnippet(snippet: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const regex = /\[\[hl\]\]([\s\S]*?)\[\[\/hl\]\]/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = regex.exec(snippet)) !== null) {
    if (match.index > lastIndex) {
      parts.push(snippet.slice(lastIndex, match.index));
    }
    parts.push(
      <mark
        key={key++}
        className="rounded px-0.5 bg-amber-500/25 text-[var(--text-primary)] font-medium"
      >
        {match[1]}
      </mark>,
    );
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < snippet.length) {
    parts.push(snippet.slice(lastIndex));
  }
  return parts;
}

function readStoredPreset(campaignId: string): SettingPreset {
  try {
    const raw = localStorage.getItem(`roleito:assistant:preset:${campaignId}`);
    if (raw === 'fantasy' || raw === 'dark_fantasy' || raw === 'cyberpunk' || raw === 'generic') {
      return raw;
    }
  } catch {
    // Ignore storage access failures.
  }
  return 'generic';
}

export default function DMAssistant({ campaignId, onClose }: DMAssistantProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [mode, setMode] = useState<AssistantMode>('local');
  const [preset, setPreset] = useState<SettingPreset>(() => readStoredPreset(campaignId));
  const [includeDrafts, setIncludeDrafts] = useState(false);
  const [importingWiki, setImportingWiki] = useState(false);
  const [caps, setCaps] = useState<Record<string, boolean> | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setPreset(readStoredPreset(campaignId));
  }, [campaignId]);

  useEffect(() => {
    let active = true;
    api.agents.searchCapabilities(campaignId)
      .then((res) => { if (active) setCaps(res); })
      .catch(() => { /* optional metadata */ });
    return () => { active = false; };
  }, [campaignId]);

  useEffect(() => {
    scrollRef.current?.scrollTo(0, scrollRef.current.scrollHeight);
  }, [messages]);

  const handlePresetChange = useCallback(
    (next: SettingPreset) => {
      setPreset(next);
      try {
        localStorage.setItem(`roleito:assistant:preset:${campaignId}`, next);
      } catch {
        // Ignore storage access failures.
      }
    },
    [campaignId],
  );

  const runQuery = useCallback(
    async (rawQuery: string, forcedMode?: AssistantMode) => {
      const q = rawQuery.trim();
      if (!q || loading) return;

      const activeMode = forcedMode ?? mode;
      setInput('');
      setMessages((prev) => [...prev, { role: 'user', mode: activeMode, content: q }]);
      setLoading(true);

      try {
        if (activeMode === 'local') {
          const res = await api.agents.search(campaignId, q, {
            limit: 8,
            include_non_canon: includeDrafts,
            setting_preset: preset,
          });
          if (res.status === 'success' && res.data) {
            setMessages((prev) => [
              ...prev,
              {
                role: 'assistant',
                mode: 'local',
                content: res.data!.answer,
                hits: res.data!.hits,
                relatedEntities: res.data!.related_entities,
                corrections: res.data!.corrections,
                expandedConcepts: res.data!.expanded_concepts,
                graphPath: res.data!.graph_path,
                graphStats: res.data!.graph_stats,
                capabilities: res.data!.capabilities,
                meta: {
                  totalDocs: res.data!.total_docs,
                  totalChunks: res.data!.total_chunks,
                  elapsedMs: res.data!.elapsed_ms,
                  preset: res.data!.setting_preset,
                },
              },
            ]);
          } else {
            setMessages((prev) => [
              ...prev,
              {
                role: 'assistant',
                mode: 'local',
                content: `Error: ${res.error || 'No se pudo completar la búsqueda local.'}`,
              },
            ]);
          }
        } else {
          const res = await api.agents.lore(campaignId, q);
          if (res.status === 'success' && res.data) {
            setMessages((prev) => [
              ...prev,
              {
                role: 'assistant',
                mode: 'ai',
                content: res.data!.answer,
                entities: res.data!.entities_mentioned,
                confidence: res.data!.confidence,
                source: res.data!.source_hint,
              },
            ]);
          } else {
            setMessages((prev) => [
              ...prev,
              {
                role: 'assistant',
                mode: 'ai',
                content: `Error: ${res.error || 'No se pudo obtener respuesta'}`,
              },
            ]);
          }
        }
      } catch {
        setMessages((prev) => [
          ...prev,
          {
            role: 'assistant',
            mode: activeMode,
            content:
              activeMode === 'local'
                ? 'Error de red al consultar el índice local.'
                : 'Error de red al contactar el agente.',
          },
        ]);
      }
      setLoading(false);
    },
    [campaignId, includeDrafts, loading, mode, preset],
  );

  const handleSend = useCallback(() => {
    void runQuery(input);
  }, [input, runQuery]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleSend();
      }
    },
    [handleSend],
  );

  const handleDictation = useCallback((text: string) => {
    setInput((prev) => (prev ? `${prev} ${text}` : text));
  }, []);

  const handleWikiUpload = useCallback(
    async (e: ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file || importingWiki) return;
      setImportingWiki(true);
      try {
        const created = await api.wiki.importFile(campaignId, file, preset, 'lore');
        setMessages((prev) => [
          ...prev,
          {
            role: 'assistant',
            mode: 'local',
            content: `Wiki importada como REFERENCIA (no canon): «${created.title}» (${created.source_name}). Ya podés buscarla acá.`,
          },
        ]);
      } catch {
        setMessages((prev) => [
          ...prev,
          {
            role: 'assistant',
            mode: 'local',
            content: 'No se pudo importar el archivo a la wiki (máximo 10 MB; .md, .txt, .html, .docx, .pdf).',
          },
        ]);
      }
      setImportingWiki(false);
    },
    [campaignId, importingWiki, preset],
  );

  return (
    <HudPanel
      title="Asistente del DM"
      panelId="dm-assistant"
      onClose={onClose}
      defaultX={Math.max(8, window.innerWidth - 400)}
      defaultY={120}
      defaultWidth={380}
    >
      <div className="flex flex-col gap-2 h-full min-h-0">
        <div className="flex items-center gap-1.5 pb-1.5 border-b border-[var(--bg-tertiary)]">
          <div className="flex rounded border border-[var(--bg-tertiary)] bg-[var(--bg-secondary)] p-0.5">
            <button
              type="button"
              onClick={() => setMode('local')}
              data-testid="dm-assistant-mode-local"
              className={`flex items-center gap-1 text-[10px] px-2 py-0.5 rounded transition-colors ${
                mode === 'local'
                  ? 'bg-[var(--accent)] text-white font-medium'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
              title="Búsqueda local FTS5 + grafo de entidades (sin API key)"
            >
              <Search className="w-3 h-3" />
              Local
            </button>
            <button
              type="button"
              onClick={() => setMode('ai')}
              data-testid="dm-assistant-mode-ai"
              className={`flex items-center gap-1 text-[10px] px-2 py-0.5 rounded transition-colors ${
                mode === 'ai'
                  ? 'bg-violet-700 text-white font-medium'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
              title="Consultar al agente con proveedor de IA configurado"
            >
              <Sparkles className="w-3 h-3" />
              IA
            </button>
          </div>

          {mode === 'local' && (
            <>
              <select
                value={preset}
                onChange={(e) => handlePresetChange(e.target.value as SettingPreset)}
                aria-label="Ambientación del asistente"
                data-testid="dm-assistant-preset"
                className="flex-1 min-w-0 text-[10px] bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)] rounded px-1.5 py-0.5 text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              >
                {SETTING_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <label
                className="flex items-center gap-1 text-[10px] text-[var(--text-secondary)] shrink-0 cursor-pointer select-none"
                title="Incluir eventos en borrador (PROPOSED / REVIEW / REJECTED)"
              >
                <input
                  type="checkbox"
                  checked={includeDrafts}
                  onChange={(e) => setIncludeDrafts(e.target.checked)}
                  className="accent-[var(--accent)]"
                  data-testid="dm-assistant-include-drafts"
                />
                Borradores
              </label>
              <input
                ref={fileInputRef}
                type="file"
                accept=".md,.markdown,.txt,.html,.htm,.docx,.pdf,.csv,.json"
                onChange={(e) => void handleWikiUpload(e)}
                className="hidden"
                data-testid="dm-assistant-wiki-file"
              />
              <button
                type="button"
                disabled={importingWiki}
                onClick={() => fileInputRef.current?.click()}
                title="Importar documento a la Wiki de referencia (.md, .txt, .html, .docx, .pdf)"
                aria-label="Importar archivo a la Wiki"
                data-testid="dm-assistant-wiki-import"
                className="shrink-0 flex items-center justify-center p-1 rounded border border-[var(--bg-tertiary)] bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--accent)] transition-colors disabled:opacity-50"
              >
                <FileUp className="w-3 h-3" />
              </button>
            </>
          )}
        </div>

        {mode === 'local' && caps && (
          <div className="flex flex-wrap gap-1 px-0.5 text-[8px] text-[var(--text-secondary)]">
            {caps.fts5 && <span className="px-1 py-0.5 rounded bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)]">FTS5</span>}
            {caps.rapidfuzz && <span className="px-1 py-0.5 rounded bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)]">RapidFuzz</span>}
            {caps.fastembed && caps.sqlite_vec && <span className="px-1 py-0.5 rounded bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)]">Vec+RRF</span>}
            {caps.flashrank && <span className="px-1 py-0.5 rounded bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)]">Rerank</span>}
            {caps.networkx && <span className="px-1 py-0.5 rounded bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)]">Grafo</span>}
            {caps.markitdown && <span className="px-1 py-0.5 rounded bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)]">WikiDocs</span>}
          </div>
        )}

        <div
          ref={scrollRef}
          className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-1"
          data-testid="dm-assistant-messages"
        >
          {messages.length === 0 && (
            <div className="text-[11px] text-[var(--text-secondary)] text-center py-6 space-y-1.5">
              {mode === 'local' ? (
                <>
                  <BookOpen className="w-5 h-5 mx-auto text-[var(--accent)]" />
                  <p className="text-[var(--text-primary)] font-medium">
                    Buscador local de campaña (sin API key)
                  </p>
                  <p className="text-[10px]">
                    Busca en personajes, NPCs, lugares, sesiones, eventos canon, cuadernos DM y
                    documentos. Navega relaciones y enlaces [[wiki]].
                  </p>
                </>
              ) : (
                <>
                  <Sparkles className="w-5 h-5 mx-auto text-violet-400" />
                  <p className="text-[var(--text-primary)] font-medium">Asistente de IA</p>
                  <p className="text-[10px]">
                    Preguntale sobre el lore usando el proveedor configurado en Ajustes de IA.
                  </p>
                </>
              )}
            </div>
          )}

          {messages.map((msg, i) => {
            const msgPreset =
              msg.meta?.preset === 'fantasy' ||
              msg.meta?.preset === 'dark_fantasy' ||
              msg.meta?.preset === 'cyberpunk'
                ? msg.meta.preset
                : preset;
            const labels = SOURCE_LABELS[msgPreset];

            return (
              <div
                key={i}
                className={`text-xs rounded-lg px-2.5 py-2 ${
                  msg.role === 'user'
                    ? 'bg-[var(--accent)]/20 text-[var(--text-primary)] ml-6'
                    : 'bg-[var(--bg-tertiary)] text-[var(--text-primary)] mr-2'
                }`}
              >
                <div className="whitespace-pre-wrap leading-relaxed">{msg.content}</div>

                {msg.role === 'assistant' && msg.mode === 'local' && msg.graphPath && (
                  <div
                    className="mt-1.5 px-2 py-1 rounded bg-emerald-950/50 border border-emerald-700/40 text-[9px] text-emerald-200 flex items-center gap-1 flex-wrap"
                    data-testid="dm-assistant-graph-path"
                  >
                    <Network className="w-3 h-3 shrink-0" />
                    <span>{msg.graphPath.steps.join(' → ')}</span>
                  </div>
                )}

                {msg.role === 'assistant' && msg.mode === 'local' && msg.corrections && msg.corrections.length > 0 && (
                  <div
                    className="mt-1.5 flex flex-wrap gap-1 text-[9px]"
                    data-testid="dm-assistant-corrections"
                  >
                    {msg.corrections.map((c, idx) => (
                      <span
                        key={`${c.from}-${c.to}-${idx}`}
                        className="px-1.5 py-0.5 rounded bg-sky-900/40 border border-sky-700/50 text-sky-200"
                      >
                        Corregido: «{c.from}» → «{c.display}»
                      </span>
                    ))}
                  </div>
                )}

                {msg.role === 'assistant' && msg.mode === 'local' && msg.hits && msg.hits.length > 0 && (
                  <div className="mt-2 pt-2 border-t border-[var(--bg-secondary)] space-y-1.5">
                    {msg.hits.map((hit) => (
                      <div
                        key={`${hit.doc_id}:${hit.chunk_index}`}
                        className="rounded border border-[var(--bg-secondary)] bg-[var(--bg-secondary)] px-2 py-1.5 space-y-1"
                        data-testid="dm-assistant-hit"
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <div className="flex items-center gap-1 min-w-0">
                            <span className="shrink-0 text-[9px] uppercase tracking-wide px-1 py-0.5 rounded bg-[var(--bg-tertiary)] text-[var(--accent)] font-medium">
                              {labels[hit.source_type] || hit.source_type}
                            </span>
                            <span className="text-[11px] font-medium text-[var(--text-primary)] truncate">
                              {hit.title}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {!hit.canon && (
                              <span className="text-[9px] px-1 py-0.5 rounded bg-amber-900/50 text-amber-300">
                                {hit.status}
                              </span>
                            )}
                            <span className="text-[9px] text-[var(--text-secondary)]">
                              {Math.round(hit.score * 100)}%
                            </span>
                          </div>
                        </div>
                        <p className="text-[10px] leading-snug text-[var(--text-secondary)]">
                          {renderHighlightedSnippet(hit.snippet)}
                        </p>
                        {hit.match_reasons && hit.match_reasons.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {hit.match_reasons.map((reason, rIdx) => (
                              <span
                                key={rIdx}
                                className="text-[8px] px-1 py-0.5 rounded bg-[var(--bg-tertiary)] text-[var(--text-secondary)]"
                              >
                                {reason}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}

                    {msg.relatedEntities && msg.relatedEntities.length > 0 && (
                      <div className="pt-1 space-y-1">
                        <div className="flex items-center gap-1 text-[9px] uppercase tracking-wide text-[var(--text-secondary)]">
                          <Network className="w-3 h-3" />
                          Conexiones (click para navegar)
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {msg.relatedEntities.map((ent, j) => (
                            <button
                              key={`${ent.type}-${ent.id || ent.name}-${j}`}
                              type="button"
                              disabled={loading}
                              onClick={() => void runQuery(ent.name, 'local')}
                              title={`${ent.relation} (${ent.type})`}
                              className="text-[9px] px-1.5 py-0.5 rounded bg-[var(--bg-secondary)] border border-[var(--accent)]/40 text-[var(--text-primary)] hover:border-[var(--accent)] hover:bg-[var(--accent)]/15 transition-colors disabled:opacity-50"
                            >
                              {ent.name}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {msg.meta && (
                      <div className="text-[9px] text-[var(--text-secondary)] pt-0.5">
                        {msg.meta.totalDocs} fuentes · {msg.meta.totalChunks} fragmentos ·{' '}
                        {msg.meta.elapsedMs} ms
                      </div>
                    )}
                  </div>
                )}

                {msg.role === 'assistant' && msg.mode !== 'local' && msg.entities && msg.entities.length > 0 && (
                  <div className="mt-1.5 pt-1.5 border-t border-[var(--bg-secondary)]">
                    <div className="flex flex-wrap gap-1">
                      {msg.entities.map((e, j) => (
                        <span
                          key={j}
                          className="text-[9px] px-1 py-0.5 rounded bg-violet-900/30 text-violet-300"
                        >
                          {e}
                        </span>
                      ))}
                    </div>
                    {msg.confidence !== undefined && (
                      <div className="text-[9px] text-[var(--text-secondary)] mt-1">
                        Confianza: {Math.round(msg.confidence * 100)}%
                        {msg.source && ` · Fuente: ${msg.source}`}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {loading && (
            <div className="text-xs text-[var(--text-secondary)] bg-[var(--bg-tertiary)] rounded-lg px-2.5 py-2 mr-6 animate-pulse">
              {mode === 'local' ? 'Buscando en la campaña...' : 'Pensando...'}
            </div>
          )}
        </div>

        <div className="flex gap-1.5">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={
              mode === 'local'
                ? 'Buscar NPC, lugar, evento o texto...'
                : 'Preguntale algo a tu campaña...'
            }
            disabled={loading}
            className="flex-1 min-w-0 text-xs bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)] rounded px-2.5 py-1.5 text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]/60 focus:border-[var(--accent)] focus:outline-none disabled:opacity-50"
            data-testid="dm-assistant-input"
          />
          <VoiceInputButton onResult={handleDictation} disabled={loading} />
          <button
            type="button"
            onClick={handleSend}
            disabled={loading || !input.trim()}
            aria-label={mode === 'local' ? 'Buscar' : 'Enviar'}
            className="shrink-0 flex items-center justify-center text-xs px-2.5 py-1.5 rounded bg-[var(--accent)] text-white hover:opacity-90 transition-opacity disabled:opacity-50"
          >
            {loading ? '...' : <ArrowRight className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>
    </HudPanel>
  );
}
