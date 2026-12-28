/**
 * Traduce errores crudos de los providers de IA a mensajes accionables para
 * el DM. Los providers devuelven texto tipo "Error HTTP 401 de https://...:
 * 401 Client Error..." — esto lo convierte en "qué hacer".
 */
export function friendlyAIError(raw: string, providerLabel?: string): string {
  const msg = raw.toLowerCase();
  const who = providerLabel ? ` (${providerLabel})` : '';

  // OpenRouter: la cuenta solo permite ciertos providers.
  if (msg.includes('no allowed providers') || msg.includes('allowed-providers')) {
    return (
      'OpenRouter rechazó el modelo: tu cuenta solo permite algunos proveedores ' +
      '(Settings → Privacy → Allowed providers en openrouter.ai). ' +
      'Agregá el proveedor del modelo o elegí otro modelo con "Descubrir".'
    );
  }
  if (msg.includes('model') && msg.includes('not found') || msg.includes('no endpoints')) {
    return (
      `El modelo configurado no existe o no está disponible${who}. ` +
      'Revisá el id del modelo o usá "Descubrir" para ver los que expone el servicio.'
    );
  }
  if (/\b404\b|\b410\b/.test(msg)) {
    return (
      `El servicio respondió que el modelo o el endpoint no existe${who}. ` +
      'Revisá la "Dirección del servicio" y el modelo (probá "Descubrir").'
    );
  }
  if (/\b401\b|\b403\b|unauthorized|invalid api key|incorrect api key|authentication/.test(msg)) {
    return (
      `La clave de API fue rechazada${who}. Revisá que esté completa, sin espacios, ` +
      'y que sea del proveedor correcto (una clave de OpenRouter no sirve en Groq, por ejemplo).'
    );
  }
  if (/\b429\b|rate.?limit|quota|insufficient|credit|balance/.test(msg)) {
    return (
      `El proveedor frenó la llamada${who}: límite de uso alcanzado, sin crédito ` +
      'o rate limit. Revisá tu cuenta del proveedor o probá más tarde.'
    );
  }
  if (/refused|econnrefused|connecterror|connect timeout|timed? ?out|connection attempts failed|name or service|no route|unreachable|no se pudo conectar/.test(msg)) {
    return (
      `No se pudo conectar al servicio${who}. ` +
      'Si es Ollama, verificá que esté corriendo (ollama serve). ' +
      'Si es una URL externa, revisá que esté bien escrita.'
    );
  }
  if (/bad request|\b400\b/.test(msg)) {
    return (
      'El proveedor rechazó el pedido (400 Bad Request). ' +
      'Si no elegiste modelo, el servicio no sabe a cuál llamar — ' +
      'elegí uno con "Descubrir" o escribí el id a mano.'
    );
  }
  if (/model.{0,20}required|no model|model.{0,10}not.{0,10}(set|configured)/.test(msg)) {
    return 'No hay modelo configurado — elegí uno con "Descubrir" o escribí el id a mano.';
  }
  if (/context length|too many tokens|max_tokens/.test(msg)) {
    return 'El modelo rechazó el tamaño del pedido. Probá con un modelo más grande.';
  }
  return raw;
}

/** Prefijos típicos de API keys → nombre del proveedor, para sugerir el preset. */
const KEY_PREFIXES: Array<[RegExp, string]> = [
  [/^sk-or-/, 'OpenRouter'],
  [/^sk-ant-/, 'Anthropic Claude'],
  [/^gsk_/, 'Groq'],
  [/^sk-proj-/, 'OpenAI'],
];

export function detectKeyProvider(key: string): string | null {
  const k = key.trim();
  if (k.length < 8) return null;
  for (const [re, label] of KEY_PREFIXES) {
    if (re.test(k)) return label;
  }
  return null;
}
