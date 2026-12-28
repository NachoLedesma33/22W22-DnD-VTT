import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api, apiPost, type Scene } from '@/lib/api';

interface SessionProcessResult {
  summary: string;
  events: { type: string; description: string; actors: string[]; importance: string }[];
  entities: {
    characters: { name: string; status: string }[];
    npcs: { name: string; status: string }[];
    locations: { name: string; type: string }[];
    items: { name: string; found_by: string | null }[];
  };
  thread_hooks: string[];
  character_changes: { character: string; change: string }[];
}

interface LoreResult {
  answer: string;
  entities_mentioned: string[];
  confidence: number;
  related_topics: string[];
  source_hint: string;
  /** Que vio la IA: el DM tiene que poder verificar (o desconfiar) la respuesta. */
  context: string;
  /** Otras lecturas validas del mismo canon (vacio si hay una sola). */
  alternative_readings: string[];
  /** Como esta la campana ahora mismo (lo que el advisor vio del estado). */
  live_state: string;
}

interface NarrationResult {
  narration: string;
  mood: string;
  environmental_cues: string[];
  suggested_effects: string[];
}

interface IngestResult {
  title: string;
  body: string;
  source: string;
  chars: number;
  segments: string[];
}

interface WorldStateResult {
  answer: string;
  positions: { name: string; location: string }[];
  active_quests: string[];
  confidence: number;
}

/** El estado real sobre el que respondio el agente (para no tomar su respuesta por un invento). */
interface WorldStateSnapshot {
  characters: { name: string; location: string }[];
  npcs: { name: string; location: string }[];
  locations: { name: string; description: string }[];
  quests: { title: string; status: string }[];
}

interface SceneResult {
  environment: string;
  lighting: string;
  atmosphere: Record<string, string>;
  structures: string[];
  mood: string;
}

type AgentResponse = {
  agent_id: string;
  status: string;
  data:
    | SessionProcessResult
    | LoreResult
    | NarrationResult
    | IngestResult
    | WorldStateResult
    | SceneResult
    | null;
  state?: WorldStateSnapshot;
  error: string | null;
};

/** La respuesta del orquestador (el flujo completo de la sesion). */
interface PipelineResult {
  task_type: string;
  status: string;
  agent_results: Record<
    string,
    { status: string; data: unknown; error?: string | null; proposed?: string[] }
  >;
  summary: string;
  errors: string[];
}

type Tab = 'session' | 'lore' | 'narrate' | 'ingest' | 'worldState' | 'scene';

const TAB_LABELS: Record<Tab, string> = {
  session: 'Procesador de sesión',
  lore: 'Agente de Lore',
  narrate: 'Narrador',
  ingest: 'Ingesta',
  worldState: 'Estado del mundo',
  scene: 'Diseñador de escena',
};

const TABS: Tab[] = ['session', 'lore', 'narrate', 'ingest', 'worldState', 'scene'];

export default function AgentPanel() {
  const { id: campaignId } = useParams<{ id: string }>();
  const [activeTab, setActiveTab] = useState<Tab>('session');
  const [sessionId, setSessionId] = useState('');
  const [question, setQuestion] = useState('');
  const [sceneDesc, setSceneDesc] = useState('');
  const [currentAction, setCurrentAction] = useState('');
  const [moodHint, setMoodHint] = useState('');
  const [ingestText, setIngestText] = useState('');
  const [worldQuestion, setWorldQuestion] = useState('');
  const [sceneConfigDesc, setSceneConfigDesc] = useState('');
  const [sceneMood, setSceneMood] = useState('');
  const [sceneId, setSceneId] = useState('');
  const [scenes, setScenes] = useState<Scene[]>([]);
  const [result, setResult] = useState<AgentResponse | null>(null);
  // El hilo del advisor: lo mantiene el panel y viaja al backend como dato
  // del contexto (asi una repregunta entiende de que se habla).
  const [loreTurns, setLoreTurns] = useState<{ question: string; answer: string }[]>([]);
  const [pipeline, setPipeline] = useState<PipelineResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleProcessSession = async () => {
    if (!campaignId || !sessionId.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const data = await apiPost<AgentResponse>(
        `/campaigns/${campaignId}/agents/process-session`,
        { session_id: sessionId.trim() }
      );
      setResult(data);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'No se pudo');
    } finally {
      setLoading(false);
    }
  };

  /**
   * El flujo completo (docs/AGENTS.md §104): la sesion se procesa, se consulta
   * el estado del mundo y se genera el recap. Los eventos quedan PROPOSED para
   * que el DM los apruebe.
   */
  const handlePipeline = async () => {
    if (!campaignId || !sessionId.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const data = await api.agents.runPipeline(campaignId, {
        task_type: 'full_pipeline',
        session_id: sessionId.trim(),
      });
      setPipeline(data);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'No se pudo');
    } finally {
      setLoading(false);
    }
  };

  const handleLoreQuery = async () => {
    if (!campaignId || !question.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const asked = question.trim();
      const data = await apiPost<AgentResponse>(
        `/campaigns/${campaignId}/agents/lore`,
        { question: asked, history: loreTurns }
      );
      setResult(data);
      const answer = (data.data as LoreResult | undefined)?.answer ?? '';
      if (answer) setLoreTurns([...loreTurns, { question: asked, answer }]);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'No se pudo');
    } finally {
      setLoading(false);
    }
  };

  const handleNarrate = async () => {
    if (!campaignId) return;
    setLoading(true);
    setError(null);
    try {
      const data = await apiPost<AgentResponse>(
        `/campaigns/${campaignId}/agents/narrate`,
        {
          scene_description: sceneDesc.trim() || undefined,
          current_action: currentAction.trim() || undefined,
          mood_hint: moodHint.trim() || undefined,
        }
      );
      setResult(data);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'No se pudo');
    } finally {
      setLoading(false);
    }
  };

  const handleIngest = async () => {
    if (!campaignId || !ingestText.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const data = await apiPost<AgentResponse>(
        `/campaigns/${campaignId}/agents/ingest`,
        { text: ingestText }
      );
      setResult(data);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'No se pudo');
    } finally {
      setLoading(false);
    }
  };

  const handleWorldState = async () => {
    if (!campaignId || !worldQuestion.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const data = await apiPost<AgentResponse>(
        `/campaigns/${campaignId}/agents/world-state`,
        { question: worldQuestion.trim() }
      );
      setResult(data);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'No se pudo');
    } finally {
      setLoading(false);
    }
  };

  // Las escenas de la campana alimentan al diseñador: el backend arma el
  // contexto con nombre + descripcion + notas del DM de la escena elegida.
  useEffect(() => {
    if (!campaignId || activeTab !== 'scene') return;
    api.scenes.list(campaignId).then(setScenes).catch(() => setScenes([]));
  }, [campaignId, activeTab]);

  const handleScene = async () => {
    if (!campaignId) return;
    setLoading(true);
    setError(null);
    try {
      const data = await apiPost<AgentResponse>(
        `/campaigns/${campaignId}/agents/scene`,
        {
          scene_description: sceneConfigDesc.trim(),
          mood: sceneMood.trim(),
          scene_id: sceneId || undefined,
        }
      );
      setResult(data);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'No se pudo');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div>
      <h1 className="text-2xl font-bold mb-6">Agentes de IA</h1>

      <div className="flex flex-wrap gap-2 mb-6">
        {TABS.map((tab) => (
          <button
            key={tab}
            onClick={() => { setActiveTab(tab); setResult(null); setError(null); }}
            className={`px-4 py-2 rounded text-sm font-medium transition-colors ${
              activeTab === tab
                ? 'bg-[var(--accent)] text-white'
                : 'bg-[var(--bg-tertiary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {TAB_LABELS[tab]}
          </button>
        ))}
      </div>

      {error && <p className="text-red-400 text-sm mb-4">{error}</p>}

      {activeTab === 'session' && (
        <div className="grid gap-4 mb-6">
          <div>
            <label className="block text-sm text-[var(--text-secondary)] mb-1">ID de sesión</label>
            <input
              type="text"
              value={sessionId}
              onChange={(e) => setSessionId(e.target.value)}
              placeholder="session-..."
              className="w-full bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)] rounded px-3 py-2 text-sm"
            />
          </div>
          <button
            onClick={handleProcessSession}
            disabled={loading || !sessionId.trim()}
            className="self-start px-4 py-2 rounded bg-[var(--accent)] text-white text-sm font-medium hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {loading ? 'Procesando...' : 'Procesar sesión'}
          </button>
          <button
            onClick={handlePipeline}
            disabled={loading || !sessionId.trim()}
            data-testid="run-pipeline"
            className="self-start px-4 py-2 rounded bg-[var(--bg-tertiary)] text-[var(--text-secondary)] text-sm font-medium hover:text-[var(--text-primary)] disabled:opacity-50"
          >
            {loading ? 'Procesando...' : 'Procesar y resumir (flujo completo)'}
          </button>
        </div>
      )}

      {pipeline && (
        <div className="border border-[var(--bg-tertiary)] rounded-lg p-4 mb-4" data-testid="pipeline-result">
          <div className="text-xs text-[var(--text-secondary)] mb-2">
            {pipeline.summary || pipeline.status}
          </div>
          {pipeline.errors.length > 0 && (
            <ul className="text-xs text-red-400 mb-2">
              {pipeline.errors.map((e, i) => (
                <li key={i}>• {e}</li>
              ))}
            </ul>
          )}
          {Object.entries(pipeline.agent_results).map(([name, r]) => (
            <div key={name} className="text-xs text-[var(--text-secondary)]">
              {name}: {r.status}
              {r.proposed && r.proposed.length > 0 && (
                <span> — {r.proposed.length} eventos propuestos (aprobalos en la lista de eventos)</span>
              )}
            </div>
          ))}
          {typeof pipeline.agent_results.world_state?.data === 'object' &&
            pipeline.agent_results.world_state?.data !== null && (
              <p className="text-sm mt-2">
                {(pipeline.agent_results.world_state.data as WorldStateResult).answer}
              </p>
            )}
          {typeof pipeline.agent_results.recap?.data === 'object' &&
            pipeline.agent_results.recap?.data !== null && (
              <p className="text-sm mt-2 whitespace-pre-wrap italic">
                {(pipeline.agent_results.recap.data as { recap: string }).recap}
              </p>
            )}
        </div>
      )}

      {activeTab === 'lore' && (
        <div className="grid gap-4 mb-6">
          <div>
            <label className="block text-sm text-[var(--text-secondary)] mb-1">Pregunta</label>
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="¿Qué sabes sobre la bóveda?"
              className="w-full bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)] rounded px-3 py-2 text-sm"
            />
          </div>
          <button
            onClick={handleLoreQuery}
            disabled={loading || !question.trim()}
            className="self-start px-4 py-2 rounded bg-[var(--accent)] text-white text-sm font-medium hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {loading ? 'Consultando...' : 'Consultar al Agente de Lore'}
          </button>
          {loreTurns.length > 0 && (
            <button
              onClick={() => setLoreTurns([])}
              className="self-start px-3 py-2 rounded border border-[var(--bg-tertiary)] text-sm text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              data-testid="lore-new-thread"
            >
              Nueva conversacion
            </button>
          )}
        </div>
      )}

      {activeTab === 'narrate' && (
        <div className="grid gap-4 mb-6">
          <div>
            <label className="block text-sm text-[var(--text-secondary)] mb-1">Descripción de la escena</label>
            <textarea
              value={sceneDesc}
              onChange={(e) => setSceneDesc(e.target.value)}
              rows={3}
              placeholder="La bóveda antigua se extiende ante ustedes..."
              className="w-full bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)] rounded px-3 py-2 text-sm resize-y"
            />
          </div>
          <div>
            <label className="block text-sm text-[var(--text-secondary)] mb-1">Acción actual</label>
            <input
              type="text"
              value={currentAction}
              onChange={(e) => setCurrentAction(e.target.value)}
              placeholder="El grupo entra a la habitación..."
              className="w-full bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)] rounded px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-sm text-[var(--text-secondary)] mb-1">Pista de ambiente</label>
            <input
              type="text"
              value={moodHint}
              onChange={(e) => setMoodHint(e.target.value)}
              placeholder="tenso, misterioso, tranquilo..."
              className="w-full bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)] rounded px-3 py-2 text-sm"
            />
          </div>
          <button
            onClick={handleNarrate}
            disabled={loading}
            className="self-start px-4 py-2 rounded bg-[var(--accent)] text-white text-sm font-medium hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {loading ? 'Generando...' : 'Generar narración'}
          </button>
        </div>
      )}

      {activeTab === 'ingest' && (
        <div className="grid gap-4 mb-6">
          <div>
            <label className="block text-sm text-[var(--text-secondary)] mb-1">Notas o documento</label>
            <textarea
              value={ingestText}
              onChange={(e) => setIngestText(e.target.value)}
              rows={6}
              placeholder="Las notas crudas de la sesión..."
              className="w-full bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)] rounded px-3 py-2 text-sm resize-y"
            />
          </div>
          <button
            onClick={handleIngest}
            disabled={loading || !ingestText.trim()}
            className="self-start px-4 py-2 rounded bg-[var(--accent)] text-white text-sm font-medium hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {loading ? 'Normalizando...' : 'Normalizar y segmentar'}
          </button>
        </div>
      )}

      {activeTab === 'worldState' && (
        <div className="grid gap-4 mb-6">
          <div>
            <label className="block text-sm text-[var(--text-secondary)] mb-1">Pregunta sobre el estado</label>
            <input
              type="text"
              value={worldQuestion}
              onChange={(e) => setWorldQuestion(e.target.value)}
              placeholder="¿Dónde está el grupo?"
              className="w-full bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)] rounded px-3 py-2 text-sm"
            />
          </div>
          <button
            onClick={handleWorldState}
            disabled={loading || !worldQuestion.trim()}
            className="self-start px-4 py-2 rounded bg-[var(--accent)] text-white text-sm font-medium hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {loading ? 'Consultando...' : 'Consultar el estado'}
          </button>
        </div>
      )}

      {activeTab === 'scene' && (
        <div className="grid gap-4 mb-6">
          <div>
            <label className="block text-sm text-[var(--text-secondary)] mb-1">Escena de la campaña (opcional)</label>
            <select
              value={sceneId}
              onChange={(e) => setSceneId(e.target.value)}
              className="w-full bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)] rounded px-3 py-2 text-sm"
            >
              <option value="">Escribir la descripción a mano…</option>
              {scenes.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
            <p className="text-[11px] text-[var(--text-secondary)] mt-1">
              Si elegís una escena, el agente usa su nombre, descripción y notas del DM como contexto.
            </p>
          </div>
          <div>
            <label className="block text-sm text-[var(--text-secondary)] mb-1">Descripción de la escena</label>
            <textarea
              value={sceneConfigDesc}
              onChange={(e) => setSceneConfigDesc(e.target.value)}
              rows={3}
              placeholder="Una cripta inundada de agua negra..."
              className="w-full bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)] rounded px-3 py-2 text-sm resize-y"
            />
          </div>
          <div>
            <label className="block text-sm text-[var(--text-secondary)] mb-1">Ángulo deseado</label>
            <input
              type="text"
              value={sceneMood}
              onChange={(e) => setSceneMood(e.target.value)}
              placeholder="inquietante, solemne..."
              className="w-full bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)] rounded px-3 py-2 text-sm"
            />
          </div>
          <button
            onClick={handleScene}
            disabled={loading || (!sceneConfigDesc.trim() && !sceneId)}
            className="self-start px-4 py-2 rounded bg-[var(--accent)] text-white text-sm font-medium hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {loading ? 'Proponiendo...' : 'Proponer configuración'}
          </button>
        </div>
      )}

      {result && (
        <div className="border border-[var(--bg-tertiary)] rounded-lg p-4">
          <div className="flex items-center gap-2 mb-3">
            <span className="text-xs px-2 py-1 rounded bg-[var(--bg-tertiary)] text-[var(--text-secondary)]">
              {result.agent_id}
            </span>
            <span className={`text-xs px-2 py-1 rounded ${
              result.status === 'success' ? 'bg-green-900/50 text-green-400' : 'bg-red-900/50 text-red-400'
            }`}>
              {result.status}
            </span>
          </div>

          {/* La vista se elige por agent_id y no por el tab: lore y world-state
              devuelven los mismos campos (answer) y se confundirian. */}
          {result.agent_id === 'session-processor' && result.data && 'summary' in result.data && (
            <SessionResult data={result.data as SessionProcessResult} />
          )}

          {result.agent_id === 'lore' && result.data && 'answer' in result.data && (
            <LoreResultView data={result.data as LoreResult} />
          )}

          {result.agent_id === 'narrator' && result.data && 'narration' in result.data && (
            <NarrationResultView data={result.data as NarrationResult} />
          )}

          {result.agent_id === 'ingestion' && result.data && 'segments' in result.data && (
            <IngestResultView data={result.data as IngestResult} />
          )}

          {result.agent_id === 'world-state' && result.data && 'answer' in result.data && (
            <WorldStateResultView data={result.data as WorldStateResult} state={result.state} />
          )}

          {result.agent_id === 'scene' && result.data && 'environment' in result.data && (
            <SceneResultView data={result.data as SceneResult} />
          )}
        </div>
      )}
    </div>
  );
}

function SessionResult({ data }: { data: SessionProcessResult }) {
  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-sm font-semibold mb-1">Resumen</h3>
        <p className="text-sm text-[var(--text-secondary)]">{data.summary}</p>
      </div>

      {data.events.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold mb-1">Eventos ({data.events.length})</h3>
          <div className="space-y-1">
            {data.events.map((e, i) => (
              <div key={i} className="text-xs flex items-center gap-2">
                <span className={`px-1.5 py-0.5 rounded ${
                  e.importance === 'CRITICAL' ? 'bg-red-900/50 text-red-400' :
                  e.importance === 'HIGH' ? 'bg-orange-900/50 text-orange-400' :
                  'bg-[var(--bg-tertiary)] text-[var(--text-secondary)]'
                }`}>
                  {e.type.replace(/_/g, ' ')}
                </span>
                <span>{e.description}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {data.thread_hooks.length > 0 && (
        <div>
          <h3 className="text-sm font-semibold mb-1">Ganchos de hilo</h3>
          <ul className="text-xs text-[var(--text-secondary)] space-y-1">
            {data.thread_hooks.map((t, i) => <li key={i}>• {t}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}

function LoreResultView({ data }: { data: LoreResult }) {
  return (
    <div className="space-y-3">
      <p className="text-sm">{data.answer}</p>
      <div className="flex items-center gap-4 text-xs text-[var(--text-secondary)]">
        <span>Confidence: {Math.round(data.confidence * 100)}%</span>
        {data.source_hint && <span>Source: {data.source_hint}</span>}
      </div>
      {data.entities_mentioned.length > 0 && (
        <div className="text-xs text-[var(--text-secondary)]">
          Entities: {data.entities_mentioned.join(', ')}
        </div>
      )}
      {data.live_state && (
        <details className="text-xs text-[var(--text-secondary)]" data-testid="lore-live-state">
          <summary className="cursor-pointer hover:text-[var(--text-primary)]">
            Como esta la campana ahora
          </summary>
          <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-[var(--bg-secondary)] p-2 font-mono text-[10px] leading-relaxed">
            {data.live_state}
          </pre>
        </details>
      )}
      {data.alternative_readings && data.alternative_readings.length > 0 && (
        <div className="text-xs" data-testid="lore-alternatives">
          <p className="text-[var(--text-secondary)] mb-1">Otras lecturas del canon:</p>
          <ul className="list-disc pl-4 space-y-0.5 text-[var(--text-secondary)]">
            {data.alternative_readings.map((reading, i) => (
              <li key={i}>{reading}</li>
            ))}
          </ul>
        </div>
      )}
      {data.context && (
        <details className="text-xs text-[var(--text-secondary)]" data-testid="lore-context">
          <summary className="cursor-pointer hover:text-[var(--text-primary)]">
            Qué vio la IA (contexto de la campaña)
          </summary>
          <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-[var(--bg-secondary)] p-2 font-mono text-[10px] leading-relaxed">
            {data.context}
          </pre>
        </details>
      )}
    </div>
  );
}

function NarrationResultView({ data }: { data: NarrationResult }) {
  return (
    <div className="space-y-3">
      <div className="text-sm whitespace-pre-wrap leading-relaxed italic">
        {data.narration}
      </div>
      <div className="flex items-center gap-4 text-xs text-[var(--text-secondary)]">
        <span className="px-2 py-0.5 rounded bg-[var(--bg-tertiary)]">Mood: {data.mood}</span>
      </div>
      {data.environmental_cues.length > 0 && (
        <div className="text-xs text-[var(--text-secondary)]">
          Cues: {data.environmental_cues.join(', ')}
        </div>
      )}
      {data.suggested_effects.length > 0 && (
        <div className="text-xs text-[var(--text-secondary)]">
          Effects: {data.suggested_effects.join(', ')}
        </div>
      )}
    </div>
  );
}

function IngestResultView({ data }: { data: IngestResult }) {
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-4 text-xs text-[var(--text-secondary)]">
        <span>{data.chars} caracteres</span>
        <span>{data.segments.length} segmentos</span>
        <span>origen: {data.source}</span>
      </div>
      {data.segments.length > 0 && (
        <div className="space-y-2">
          {data.segments.map((seg, i) => (
            <div key={i} className="text-xs text-[var(--text-secondary)] border-l-2 border-[var(--bg-tertiary)] pl-2">
              {seg}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function WorldStateResultView({ data, state }: { data: WorldStateResult; state?: WorldStateSnapshot }) {
  return (
    <div className="space-y-3">
      <p className="text-sm">{data.answer}</p>
      <div className="text-xs text-[var(--text-secondary)]">
        Confidence: {Math.round(data.confidence * 100)}%
      </div>
      {state && (
        <div className="text-xs text-[var(--text-secondary)] space-y-1">
          <div>El agente respondió sobre este estado:</div>
          {state.characters.length > 0 && (
            <div>
              Personajes: {state.characters.map((c) => `${c.name} (${c.location})`).join(', ')}
            </div>
          )}
          {state.quests.length > 0 && (
            <div>
              Misiones: {state.quests.map((q) => `${q.title} [${q.status}]`).join(', ')}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function SceneResultView({ data }: { data: SceneResult }) {
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-4 text-xs text-[var(--text-secondary)]">
        <span className="px-2 py-0.5 rounded bg-[var(--bg-tertiary)]">Entorno: {data.environment}</span>
        <span className="px-2 py-0.5 rounded bg-[var(--bg-tertiary)]">Luz: {data.lighting}</span>
        <span className="px-2 py-0.5 rounded bg-[var(--bg-tertiary)]">Ángulo: {data.mood}</span>
      </div>
      {Object.keys(data.atmosphere).length > 0 && (
        <div className="text-xs text-[var(--text-secondary)]">
          Ambiente: {Object.entries(data.atmosphere).map(([k, v]) => `${k}: ${v}`).join(', ')}
        </div>
      )}
      {data.structures.length > 0 && (
        <div className="text-xs text-[var(--text-secondary)]">
          Estructuras: {data.structures.join(', ')}
        </div>
      )}
    </div>
  );
}
