import { useEffect, useState } from 'react';
import {
  Cloud,
  KeyRound,
  MonitorSmartphone,
  PlugZap,
  Server,
  Zap,
} from 'lucide-react';
import { api, AIAdapter, AIModel, AIProfile } from '@/lib/api';
import { friendlyAIError, detectKeyProvider } from '@/lib/aiErrors';

const AGENT_LABELS: Record<string, string> = {
  'session-processor': 'Procesador de sesión',
  lore: 'Lore',
  narrator: 'Narrador',
  recap: 'Recap',
  'world-state': 'Estado del mundo',
  scene: 'Escena',
  ingestion: 'Ingesta',
  'narrative-parser': 'Parser de narrativa',
  'wall-detection': 'Detección de paredes',
};

/**
 * Presets de proveedor: el DM no tiene que saber qué es un "adapter" ni una
 * "base_url". Cada tarjeta llena el formulario con lo correcto; "Otro" deja
 * todo a mano para cualquier API compatible con OpenAI (LiteLLM, LM Studio,
 * vLLM, opencode serve…).
 */
interface ProviderPreset {
  id: string;
  label: string;
  desc: string;
  adapter: string;
  base_url: string;
  /** Dónde conseguir la clave (null = no hace falta). */
  key_hint: string | null;
  /** La clave es opcional (Ollama local no usa ninguna). */
  key_optional?: boolean;
  icon: typeof Server;
}

const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'ollama',
    label: 'Ollama',
    desc: 'Gratis · corre en tu PC, nada sale de la máquina',
    adapter: 'ollama',
    base_url: 'http://localhost:11434',
    key_hint: null,
    key_optional: true,
    icon: Server,
  },
  {
    id: 'openai',
    label: 'OpenAI',
    desc: 'GPT-4o, GPT-4o mini y más',
    adapter: 'openai_compatible',
    base_url: 'https://api.openai.com/v1',
    key_hint: 'platform.openai.com → API keys',
    icon: Cloud,
  },
  {
    id: 'anthropic',
    label: 'Anthropic Claude',
    desc: 'Claude Sonnet y Haiku',
    adapter: 'anthropic',
    base_url: 'https://api.anthropic.com',
    key_hint: 'console.anthropic.com → API keys',
    icon: Cloud,
  },
  {
    id: 'groq',
    label: 'Groq',
    desc: 'Muy rápido · tiene tier gratis',
    adapter: 'openai_compatible',
    base_url: 'https://api.groq.com/openai/v1',
    key_hint: 'console.groq.com → API Keys',
    icon: Zap,
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    desc: 'Un saldo, cientos de modelos',
    adapter: 'openai_compatible',
    base_url: 'https://openrouter.ai/api/v1',
    key_hint: 'openrouter.ai → Keys',
    icon: PlugZap,
  },
  {
    id: 'custom',
    label: 'Otro (OpenAI-compatible)',
    desc: 'LM Studio, LiteLLM, vLLM, DeepSeek…',
    adapter: 'openai_compatible',
    base_url: '',
    key_hint: null,
    icon: MonitorSmartphone,
  },
];

interface Draft {
  id: string;
  adapter: string;
  base_url: string;
  model: string;
  label: string;
  key_ref: string;
}

const EMPTY_DRAFT: Draft = {
  id: '',
  adapter: 'openai_compatible',
  base_url: '',
  model: '',
  label: '',
  key_ref: '',
};

function normUrl(url: string): string {
  return url.trim().replace(/\/+$/, '');
}

/** La clave pegada delata su proveedor → preset sugerido. */
function presetForKey(key: string): ProviderPreset | null {
  const label = detectKeyProvider(key);
  return label ? PROVIDER_PRESETS.find((p) => p.label === label) || null : null;
}

/** El preset que corresponde a un perfil (por adapter + URL), si hay. */
function presetOf(profile: { adapter: string; base_url: string }): ProviderPreset | null {
  const adapter = profile.adapter === 'remote' ? 'openai_compatible' : profile.adapter;
  const url = normUrl(profile.base_url || '');
  const exact = PROVIDER_PRESETS.find(
    (p) => p.id !== 'custom' && p.adapter === adapter && normUrl(p.base_url) === url,
  );
  if (exact) return exact;
  if (adapter === 'openai_compatible') return PROVIDER_PRESETS.find((p) => p.id === 'custom') || null;
  if (adapter === 'mock') return PROVIDER_PRESETS.find((p) => p.id === 'mock') || null;
  return null;
}

/**
 * Los perfiles de proveedor: a quién le pregunto.
 *
 * La key se guarda en el vault (por el `key_ref` del perfil) y nunca vuelve
 * en una respuesta: la UI solo sabe si hay key.
 */
export default function AIProfiles() {
  const [adapters, setAdapters] = useState<AIAdapter[]>([]);
  const [profiles, setProfiles] = useState<AIProfile[]>([]);
  const [defaultProfile, setDefaultProfile] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const [apiKey, setApiKey] = useState('');
  const [models, setModels] = useState<AIModel[]>([]);
  const [modelSource, setModelSource] = useState<'discovered' | 'manual'>('manual');
  const [agentModels, setAgentModels] = useState<Record<string, string | null>>({});
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const load = async () => {
    try {
      const [adaptersRes, profilesRes, agentsRes] = await Promise.all([
        api.ai.adapters(),
        api.ai.profiles(),
        api.ai.agentModels(),
      ]);
      setAdapters(adaptersRes.adapters);
      setProfiles(profilesRes.profiles);
      setDefaultProfile(profilesRes.default_profile);
      setAgentModels(agentsRes.agents);
    } catch {
      setError('No se pudieron cargar los perfiles');
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const current = profiles.find((p) => p.id === selected) || null;
  const draftPreset = PROVIDER_PRESETS.find(
    (p) => p.adapter === draft.adapter && (p.base_url === '' || normUrl(p.base_url) === normUrl(draft.base_url)),
  );
  const adapterMeta = adapters.find((a) => a.id === draft.adapter);
  const needsKey = draft.adapter !== 'mock';
  const keyOptional = draftPreset?.key_optional === true;
  // Si la clave pegada delata su proveedor y el formulario apunta a otro,
  // sugerir el cambio en vez de dejar que falle con un 401 críptico.
  const keyPreset = apiKey.length > 8 ? presetForKey(apiKey) : null;
  const keyMismatch =
    keyPreset && draftPreset?.id !== keyPreset.id ? keyPreset : null;
  // Se puede probar el borrador si tiene lo minimo: mock/ollama no piden URL,
  // el resto necesita la direccion del servicio.
  const canTestDraft =
    draft.adapter === 'mock' || draft.adapter === 'ollama' || Boolean(draft.base_url);

  const startNew = () => {
    setSelected(null);
    setDraft(EMPTY_DRAFT);
    setModels([]);
    setModelSource('manual');
    setApiKey('');
    setTestResult(null);
    setError('');
  };

  /** Un id de perfil libre a partir del sugerido por el preset. */
  const freeId = (base: string) => {
    const taken = new Set(profiles.map((p) => p.id));
    if (!taken.has(base)) return base;
    for (let i = 2; ; i++) {
      const candidate = `${base}-${i}`;
      if (!taken.has(candidate)) return candidate;
    }
  };

  /** Elegir un preset: si ya hay un perfil igual, se edita; si no, formulario nuevo. */
  const pickPreset = (preset: ProviderPreset) => {
    setError('');
    setInfo('');
    const existing = profiles.find(
      (p) => p.adapter === preset.adapter && normUrl(p.base_url || '') === normUrl(preset.base_url),
    );
    if (existing) {
      edit(existing);
      return;
    }
    const id = freeId(preset.id);
    setSelected(null);
    setDraft({
      id,
      adapter: preset.adapter,
      base_url: preset.base_url,
      model: '',
      label: preset.label,
      key_ref: id,
    });
    setModels([]);
    setModelSource('manual');
    setApiKey('');
    setTestResult(null);
  };

  const edit = (profile: AIProfile) => {
    setSelected(profile.id);
    setDraft({
      id: profile.id,
      adapter: profile.adapter,
      base_url: profile.base_url,
      model: profile.model || '',
      label: profile.label,
      key_ref: profile.key_ref || profile.id,
    });
    setModels([]);
    setModelSource('manual');
    setApiKey('');
    setTestResult(null);
    setError('');
  };

  const discover = async () => {
    setError('');
    setInfo('');
    try {
      const res = await api.ai.models(draft.id || undefined);
      setModels(res.models);
      setModelSource(res.source);
      if (res.source === 'manual') {
        setInfo('Este proveedor no expone la lista de modelos: escribí el id a mano.');
      }
    } catch {
      // Descubrir es una ayuda, no un requisito: no alarmar si falla.
      setInfo('No se pudieron descubrir los modelos automáticamente — escribí el id a mano.');
    }
  };

  const save = async () => {
    setError('');
    // Las API keys reales nunca tienen espacios: si el portapapeles trajo
    // una frase o un salto de línea, mejor frenar acá que guardar basura.
    if (/\s/.test(apiKey.trim())) {
      setError('La clave tiene espacios o saltos de línea — copiá solo la key, completa.');
      return;
    }
    try {
      const payload = {
        adapter: draft.adapter,
        base_url: draft.base_url,
        model: draft.model || null,
        label: draft.label || draft.id,
        key_ref: draft.key_ref || draft.id,
      };
      if (selected) {
        await api.ai.updateProfile(selected, payload);
      } else {
        await api.ai.createProfile({ ...payload, id: draft.id });
        // Queda seleccionado: el botón "Probar" ya funciona sobre lo guardado.
        setSelected(draft.id);
      }
      if (apiKey.trim()) {
        // La key va al vault, con el nombre del perfil.
        await api.vault.store(draft.key_ref || draft.id, apiKey.trim());
        setApiKey('');
      }
      await load();
      setInfo('Perfil guardado.');
      // Ayuda extra: si el proveedor expone /models, la lista aparece sola.
      if (draft.adapter !== 'mock' && draft.base_url) void discover();
    } catch {
      setError('No se pudo guardar el perfil');
    }
  };

  /** Prueba la conexión del borrador: la key sin guardar viaja solo en la request. */
  const testConnection = async () => {
    if (/\s/.test(apiKey.trim())) {
      setTestResult({
        ok: false,
        text: 'La clave tiene espacios o saltos de línea — copiá solo la key, completa.',
      });
      return;
    }
    // Los providers remotos no tienen un modelo por defecto valido para
    // cualquier servicio: sin modelo, la API responde 400 y confunde.
    if (draft.adapter !== 'mock' && draft.adapter !== 'ollama' && !draft.model) {
      setTestResult({
        ok: false,
        text: 'Elegí un modelo primero — tocá "Descubrir" o escribí el id a mano.',
      });
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.ai.test(undefined, undefined, {
        adapter: draft.adapter,
        base_url: draft.base_url || undefined,
        model: draft.model || undefined,
        key_ref: draft.key_ref || draft.id || undefined,
        api_key: apiKey.trim() || undefined,
      });
      const presetLabel = draftPreset?.label;
      setTestResult(
        res.ok
          ? { ok: true, text: `Conectado (${res.latency_ms}ms): ${res.response ?? ''}` }
          : { ok: false, text: friendlyAIError(res.error ?? 'sin respuesta', presetLabel) },
      );
      if (res.ok && !selected) {
        setInfo('Conexión OK — guardá el perfil para empezar a usarlo.');
      }
    } catch {
      setTestResult({ ok: false, text: 'Error de red al contactar el backend' });
    }
    setTesting(false);
  };

  const remove = async () => {
    if (!selected) return;
    setError('');
    try {
      await api.ai.deleteProfile(selected);
      startNew();
      await load();
      setInfo('Perfil borrado.');
    } catch {
      setError('No se pudo borrar el perfil');
    }
  };

  const setDefault = async (id: string) => {
    setError('');
    try {
      await api.ai.setAgentModels(
        Object.fromEntries(Object.entries(agentModels).filter(([, v]) => v)) as Record<string, string>,
        id,
      );
      await load();
    } catch {
      setError('No se pudo cambiar el perfil por defecto');
    }
  };

  const changeAgent = async (agentId: string, profileId: string) => {
    setError('');
    const next = { ...agentModels, [agentId]: profileId || null };
    setAgentModels(next);
    try {
      await api.ai.setAgentModels(
        Object.fromEntries(Object.entries(next).filter(([, v]) => v)) as Record<string, string>,
      );
    } catch {
      setError('No se pudo guardar el modelo por agente');
    }
  };

  return (
    <div className="space-y-3" data-testid="ai-profiles">
      <div className="flex items-center justify-between">
        <span className="text-[10px] uppercase tracking-wide text-[var(--text-secondary)]">
          Proveedores de IA
        </span>
        <button
          type="button"
          onClick={startNew}
          className="text-[10px] px-2 py-1 rounded border border-[var(--bg-tertiary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
          data-testid="ai-profile-new"
        >
          Nuevo
        </button>
      </div>

      <p className="text-[10px] text-[var(--text-secondary)] leading-relaxed">
        Elegí tu proveedor y pegá tu clave: los agentes de la campaña lo usan
        automáticamente. Tu clave queda guardada cifrada en el vault y nunca
        vuelve a mostrarse.
      </p>

      {/* Presets: un clic y el formulario queda listo. */}
      <div className="grid grid-cols-2 gap-1.5" data-testid="ai-preset-grid">
        {PROVIDER_PRESETS.map((preset) => {
          const Icon = preset.icon;
          const configured = profiles.some(
            (p) => p.adapter === preset.adapter && normUrl(p.base_url || '') === normUrl(preset.base_url),
          );
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => pickPreset(preset)}
              className={`text-left rounded border px-2 py-1.5 transition-colors ${
                configured
                  ? 'border-[var(--accent)]/60 bg-[var(--accent)]/10'
                  : 'border-[var(--bg-tertiary)] hover:border-[var(--text-secondary)]/40'
              }`}
              data-testid={`ai-preset-${preset.id}`}
            >
              <span className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-primary)]">
                <Icon size={12} className="shrink-0 opacity-70" />
                {preset.label}
                {configured && <span className="ml-auto text-[9px] text-emerald-400">conectado</span>}
              </span>
              <span className="block text-[9px] text-[var(--text-secondary)] mt-0.5 leading-snug">
                {preset.desc}
              </span>
            </button>
          );
        })}
      </div>

      <div className="space-y-1">
        {profiles.length > 0 && (
          <div className="flex items-center gap-2 text-[10px]">
            <span className="flex-1 text-[var(--text-secondary)]">Perfil por defecto</span>
            <select
              value={defaultProfile}
              onChange={(e) => void setDefault(e.target.value)}
              className="text-[10px] bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)] rounded px-1.5 py-1 text-[var(--text-primary)]"
              data-testid="ai-default-profile"
            >
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label || p.id}
                </option>
              ))}
            </select>
          </div>
        )}
        {profiles.map((p) => (
          <div
            key={p.id}
            className={`flex items-center gap-2 text-[10px] px-2 py-1 rounded border cursor-pointer ${
              selected === p.id
                ? 'border-[var(--accent)] text-[var(--text-primary)]'
                : 'border-[var(--bg-tertiary)] text-[var(--text-secondary)]'
            }`}
            onClick={() => edit(p)}
            data-testid={`ai-profile-${p.id}`}
          >
            <span className="font-medium">{p.label || p.id}</span>
            <span className="opacity-70">{presetOf(p)?.label || p.adapter}</span>
            {p.model && <span className="opacity-70">{p.model}</span>}
            <span className="ml-auto">
              {p.has_key ? 'con clave' : 'sin clave'}
              {p.id === defaultProfile ? ' · default' : ''}
            </span>
          </div>
        ))}
        {profiles.length === 0 && (
          <p className="text-[10px] text-[var(--text-secondary)]">Sin perfiles todavía.</p>
        )}
      </div>

      <div className="space-y-2 border-t border-[var(--bg-tertiary)] pt-2">
        {draftPreset && (
          <p className="text-[10px] text-[var(--text-secondary)]">
            Proveedor: <span className="text-[var(--text-primary)]">{draftPreset.label}</span>
            {selected ? '' : ' — se crea al guardar'}
          </p>
        )}

        {!selected && (
          <div>
            <label className="block text-[10px] uppercase tracking-wide text-[var(--text-secondary)] mb-1">
              Nombre del perfil
            </label>
            <input
              type="text"
              value={draft.id}
              onChange={(e) => setDraft({ ...draft, id: e.target.value.toLowerCase() })}
              placeholder="openai"
              autoComplete="off"
              className="w-full text-xs bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)] rounded px-2 py-1.5 text-[var(--text-primary)]"
              data-testid="ai-profile-id"
            />
          </div>
        )}

        {needsKey && (
          <div>
            <label className="block text-[10px] uppercase tracking-wide text-[var(--text-secondary)] mb-1">
              Clave de API
              {keyOptional && (
                <span className="normal-case text-[var(--text-secondary)]"> (opcional)</span>
              )}
            </label>
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={current?.has_key ? 'Guardada en el Vault (escribí para cambiarla)' : 'sk-...'}
              autoComplete="new-password"
              data-1p-ignore
              data-lpignore="true"
              className="w-full text-xs bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)] rounded px-2 py-1.5 text-[var(--text-primary)]"
              data-testid="ai-profile-key"
            />
            {draftPreset?.key_hint && !current?.has_key && (
              <p className="text-[10px] text-[var(--text-secondary)] mt-1 flex items-center gap-1">
                <KeyRound size={10} className="shrink-0" />
                Conseguí la clave en {draftPreset.key_hint}
              </p>
            )}
            {keyMismatch && (
              <p className="text-[10px] text-amber-500/90 mt-1 flex items-center gap-1.5">
                <KeyRound size={10} className="shrink-0" />
                <span className="flex-1">
                  Esta clave parece de {keyMismatch.label} — el formulario está en{' '}
                  {draftPreset?.label}.
                </span>
                <button
                  type="button"
                  onClick={() => pickPreset(keyMismatch)}
                  className="px-1.5 py-0.5 rounded border border-amber-700/50 text-amber-300 hover:bg-amber-950/40 transition-colors"
                  data-testid="ai-key-preset-hint"
                >
                  Usar {keyMismatch.label}
                </button>
              </p>
            )}
          </div>
        )}
        {!needsKey && (
          <p className="text-[10px] text-[var(--text-secondary)]">
            Este proveedor no usa clave de API.
          </p>
        )}

        {draft.adapter !== 'mock' && (
          <div>
            <label className="block text-[10px] uppercase tracking-wide text-[var(--text-secondary)] mb-1">
              Dirección del servicio
            </label>
            <input
              type="text"
              value={draft.base_url}
              onChange={(e) => setDraft({ ...draft, base_url: e.target.value })}
              placeholder="https://api.groq.com/openai/v1"
              autoComplete="off"
              className="w-full text-xs bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)] rounded px-2 py-1.5 text-[var(--text-primary)]"
              data-testid="ai-profile-url"
            />
            <p className="text-[9px] text-[var(--text-secondary)] mt-1">
              Ya viene cargada si elegiste un preset; solo hace falta tocarla para "Otro".
            </p>
          </div>
        )}

        {draft.adapter !== 'mock' && (
          <div>
            <label className="block text-[10px] uppercase tracking-wide text-[var(--text-secondary)] mb-1">
              Modelo
            </label>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={draft.model}
                onChange={(e) => setDraft({ ...draft, model: e.target.value })}
                placeholder="gpt-4o-mini"
                autoComplete="off"
                className="flex-1 text-xs bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)] rounded px-2 py-1.5 text-[var(--text-primary)]"
                data-testid="ai-profile-model"
              />
              <button
                type="button"
                onClick={discover}
                className="text-[10px] px-2 py-1 rounded border border-[var(--bg-tertiary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
                data-testid="ai-profile-discover"
              >
                Descubrir
              </button>
            </div>
            {modelSource === 'discovered' && models.length > 0 && (
              <select
                value={draft.model}
                onChange={(e) => setDraft({ ...draft, model: e.target.value })}
                className="w-full text-xs mt-1 bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)] rounded px-2 py-1.5 text-[var(--text-primary)]"
                data-testid="ai-profile-models"
              >
                <option value="">Elegí un modelo</option>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.display_name} ({m.id})
                  </option>
                ))}
              </select>
            )}
          </div>
        )}

        {testResult && (
          <p
            className={`text-[10px] rounded px-2 py-1 border break-words ${
              testResult.ok
                ? 'border-emerald-800/50 text-emerald-300'
                : 'border-red-800/50 text-red-300'
            }`}
            role="status"
            data-testid="ai-profile-test-result"
          >
            {testResult.text}
          </p>
        )}

        {(adapterMeta?.external || draftPreset?.id === 'custom') && draft.adapter !== 'mock' && (
          <p
            className="text-[10px] text-amber-500/80"
            data-testid="ai-profile-privacy"
          >
            Este proveedor recibe el texto de tu campaña (nombres, notas y
            escenas). Si preferís que nada salga de tu máquina, usá Ollama.
          </p>
        )}
        {draft.adapter === 'ollama' && (
          <p className="text-[10px] text-emerald-500/80">
            Local: el texto de la campaña no sale de tu computadora.
          </p>
        )}

        <div className="flex gap-2">
          <button
            type="button"
            onClick={save}
            className="flex-1 text-xs px-2 py-1.5 rounded bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)] transition-colors"
            data-testid="ai-profile-save"
          >
            Guardar perfil
          </button>
          {(selected || canTestDraft) && (
            <button
              type="button"
              onClick={testConnection}
              disabled={testing}
              className="text-[10px] px-2 py-1.5 rounded border border-[var(--bg-tertiary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors disabled:opacity-50"
              data-testid="ai-profile-test"
            >
              {testing ? 'Probando...' : 'Probar'}
            </button>
          )}
          {selected && (
            <button
              type="button"
              onClick={remove}
              className="text-[10px] px-2 py-1.5 rounded border border-red-800/50 text-red-400 hover:bg-red-950/50 transition-colors"
              data-testid="ai-profile-delete"
            >
              Borrar
            </button>
          )}
        </div>
      </div>

      <div className="space-y-1 border-t border-[var(--bg-tertiary)] pt-2">
        <span className="text-[10px] uppercase tracking-wide text-[var(--text-secondary)]">
          Modelo por agente
        </span>
        <p className="text-[9px] text-[var(--text-secondary)]">
          "usar el default" = el perfil por defecto de arriba. Solo hace falta
          cambiarlo si querés que un agente use otro proveedor.
        </p>
        {Object.entries(AGENT_LABELS).map(([agentId, label]) => (
          <div key={agentId} className="flex items-center gap-2 text-[10px]">
            <span className="flex-1 text-[var(--text-secondary)]">{label}</span>
            <select
              value={agentModels[agentId] || ''}
              onChange={(e) => void changeAgent(agentId, e.target.value)}
              className="text-[10px] bg-[var(--bg-secondary)] border border-[var(--bg-tertiary)] rounded px-1.5 py-1 text-[var(--text-primary)]"
              data-testid={`ai-agent-model-${agentId}`}
            >
              <option value="">usar el default</option>
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label || p.id}
                </option>
              ))}
            </select>
          </div>
        ))}
      </div>

      {error && (
        <p className="text-xs text-red-400" role="alert">
          {error}
        </p>
      )}
      {info && (
        <p className="text-[10px] text-[var(--text-secondary)]" role="status">
          {info}
        </p>
      )}
    </div>
  );
}
