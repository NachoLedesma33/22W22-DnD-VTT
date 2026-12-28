import { motion } from 'motion/react';

/**
 * Barra de carga de la entrada (§6.3). Es una vista tonta: NO monta su propio
 * `<video>` ni lleva su propio reloj. El avance se lo pasa `LoginShell`, que lo
 * calcula del tiempo real del video de marca (`currentTime / duracion`), asi
 * que el porcentaje refleja lo que realmente falta. Solo dibuja la barra, el
 * porcentaje y el boton Saltar.
 */
export default function ProfileIntro({
  progress,
  onSkip,
}: {
  /** 0..100 */
  progress: number;
  onSkip: () => void;
}) {
  const pct = Math.min(100, Math.max(0, Math.round(progress)));
  return (
    <motion.div
      role="progressbar"
      aria-label="Cargando el mundo"
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.6, ease: 'easeOut' }}
      className="fixed inset-0 z-50"
    >
      <div className="absolute inset-x-0 bottom-0 flex items-center gap-4 bg-gradient-to-t from-black/80 to-transparent px-6 py-4">
        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/20">
          <div className="h-full rounded-full bg-brand" style={{ width: `${pct}%` }} />
        </div>
        <span className="font-mono text-sm tabular-nums text-white/80">
          Cargando el mundo… {pct}%
        </span>
        <button
          type="button"
          onClick={onSkip}
          className="rounded-md border border-white/30 px-4 py-1.5 text-sm text-white transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Saltar ▸
        </button>
      </div>
    </motion.div>
  );
}
