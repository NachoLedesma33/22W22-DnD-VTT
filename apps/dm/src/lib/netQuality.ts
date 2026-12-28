import { useEffect, useState } from 'react';

/**
 * Calidad de red estimada para priorizar descargas en el POV.
 * Usa NetworkInformation (Chromium/Android); en navegadores sin soporte
 * (Firefox, Safari) devuelve 'fast' — no hay señal confiable.
 * 'slow' cuando: Data Saver activo, effectiveType 2g/3g, o downlink < 1.5 Mbps.
 * Escucha 'change': si la red mejora, el consumidor reordena prioridades.
 * NO se usa para saltear assets: en red lenta todo termina de cargar igual,
 * solo se ordena qué va primero.
 */
export type NetworkQuality = 'fast' | 'slow';

interface NetInfo {
  saveData?: boolean;
  effectiveType?: string;
  downlink?: number;
  addEventListener?: (type: 'change', listener: () => void) => void;
  removeEventListener?: (type: 'change', listener: () => void) => void;
}

function isSlowConnection(conn: NetInfo | undefined): boolean {
  if (!conn) return false;
  if (conn.saveData) return true;
  const et = conn.effectiveType;
  if (et === 'slow-2g' || et === '2g' || et === '3g') return true;
  if (typeof conn.downlink === 'number' && conn.downlink > 0 && conn.downlink < 1.5) return true;
  return false;
}

function currentConnection(): NetInfo | undefined {
  if (typeof navigator === 'undefined') return undefined;
  return (navigator as Navigator & { connection?: NetInfo }).connection;
}

export function useNetworkQuality(): NetworkQuality {
  const [quality, setQuality] = useState<NetworkQuality>(() =>
    isSlowConnection(currentConnection()) ? 'slow' : 'fast',
  );

  useEffect(() => {
    const conn = currentConnection();
    if (!conn?.addEventListener) return;
    const update = () => setQuality(isSlowConnection(conn) ? 'slow' : 'fast');
    conn.addEventListener('change', update);
    return () => conn.removeEventListener?.('change', update);
  }, []);

  return quality;
}
