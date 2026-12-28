import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { useAuth } from '@/contexts/AuthContext';
import PinLogin from './PinLogin';
import ProfileIntro from './ProfileIntro';

const VIDEO_SRC = '/ui/22w22Logo-animado.mp4';
const EXIT_MS = 1250;
/** Velocidad del video de carga (1.25x = 20.01 s → ~16 s). Subir a 1.5 si sigue lento. */
const PLAYBACK_RATE = 1.25;
/** Red de seguridad: si el video no falla ni termina en este tiempo, entramos igual. */
const LOADING_TIMEOUT_MS = 30000;

/**
 * Particulas del desbloqueo. Posiciones fijas (nada de azar: el mismo
 * estallido en cada corrida) que salen disparadas del centro cuando el
 * formulario se abre y se disuelve.
 */
const PARTICLES = Array.from({ length: 18 }, (_, i) => {
  const angle = (i / 18) * Math.PI * 2 + (i % 2 ? 0.14 : -0.14);
  const dist = 130 + (i % 3) * 70;
  return {
    x: Math.round(Math.cos(angle) * dist),
    y: Math.round(Math.sin(angle) * dist * 0.55),
    delay: (i % 6) * 0.035,
    tone: i % 2 ? 'bg-azure-500' : 'bg-arcana-500',
  };
});

/**
 * Pantalla de entrada. El video de marca vive de fondo **quieto en su primer
 * frame** mientras se completa el formulario: sin autoplay, para no gastar la
 * animacion antes de tiempo. Recien cuando la sesión confirma que el PIN era
 * correcto el video **arranca** y pasa a ser la pantalla de carga: el
 * formulario **se abre** (el boton emite el pulso de luz, los campos se van
 * hacia arriba, la placa de vidrio se disuelve en particulas) y encima cae la
 * barra de progreso (`ProfileIntro`). El progreso sale del tiempo real del
 * video, asi que termina justo cuando el video termina (sin `loop`: no vuelve
 * al principio) y ahi se avisa con `onExitComplete` para entrar al lobby.
 * El `<video>` es uno solo y nunca se desmonta, asi que el paso de formulario
 * a carga no reinicia ni corta la reproduccion.
 */
export default function LoginShell({ onExitComplete }: { onExitComplete: () => void }) {
  const { session } = useAuth();
  const videoRef = useRef<HTMLVideoElement>(null);
  const [unlocking, setUnlocking] = useState(false);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState(0);
  const doneRef = useRef(onExitComplete);
  doneRef.current = onExitComplete;

  // El login fue aceptado: arranca el video (el que va a hacer de pantalla de
  // carga) y el formulario se abre.
  useEffect(() => {
    if (!session || unlocking) return;
    setUnlocking(true);
    const v = videoRef.current;
    if (v) {
      v.playbackRate = PLAYBACK_RATE;
      void v.play().catch(() => {});
    }
  }, [session, unlocking]);

  // Al terminar el remolino montamos la barra de carga sobre el video que ya
  // corre (sin remontarlo: no hay reinicio ni corte).
  useEffect(() => {
    if (!unlocking) return;
    const t = window.setTimeout(() => setLoading(true), EXIT_MS);
    return () => window.clearTimeout(t);
  }, [unlocking]);

  // La carga avanza con el video real: el porcentaje es `currentTime / duracion`
  // y termina justo al terminar el video (o al fallar, para no colgarse).
  useEffect(() => {
    if (!loading) return;
    const finish = () => doneRef.current();
    const v = videoRef.current;
    if (!v || v.error || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      finish();
      return;
    }
    const safety = window.setTimeout(finish, LOADING_TIMEOUT_MS);
    let raf = 0;
    const tick = () => {
      if (v.error) {
        finish();
        return;
      }
      const d = v.duration;
      if (Number.isFinite(d) && d > 0) {
        const p = Math.min(1, v.currentTime / d);
        setProgress(p * 100);
        if (v.ended || p >= 1) {
          setProgress(100);
          finish();
          return;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(safety);
    };
  }, [loading]);

  return (
    <main className="relative min-h-screen overflow-hidden bg-black">
      <video
        ref={videoRef}
        src={VIDEO_SRC}
        muted
        playsInline
        preload="auto"
        aria-hidden="true"
        className="absolute inset-0 h-full w-full object-cover bg-black"
      />
      {/* El velo se aclara al abrirse: el portal y el video tienen que verse. */}
      <motion.div
        className="absolute inset-0 bg-black"
        aria-hidden="true"
        animate={{ opacity: loading ? 0.15 : unlocking ? 0.35 : 0.65 }}
        transition={{ duration: 0.9 }}
      />
      <div
        className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_30%,rgba(0,0,0,0.8)_100%)]"
        aria-hidden="true"
      />

      {/* El portal que se abre detras del formulario. */}
      {unlocking && (
        <motion.div
          className="pointer-events-none absolute left-1/2 top-1/2 h-[560px] w-[560px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(circle,rgba(76,194,255,0.4),rgba(124,77,224,0.2)_45%,transparent_70%)] blur-2xl"
          initial={{ opacity: 0, scale: 0.25 }}
          animate={{ opacity: 1, scale: 1.6 }}
          transition={{ duration: 1.2, ease: 'easeOut' }}
        />
      )}

      {/* El formulario se desmonta al surgir la carga: ya está disuelto. */}
      {!loading && (
        <div className="relative z-10">
          <motion.div
            animate={
              unlocking
                ? { opacity: 0, scale: 1.08, filter: 'blur(10px)' }
                : { opacity: 1, scale: 1, filter: 'blur(0px)' }
            }
            transition={{ duration: 0.85, ease: [0.4, 0, 0.2, 1] }}
          >
            <PinLogin unlocking={unlocking} />
          </motion.div>
        </div>
      )}

      {unlocking && (
        <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
          {PARTICLES.map((p, i) => (
            <motion.span
              key={i}
              className={`absolute left-1/2 top-1/2 h-1.5 w-1.5 rounded-full ${p.tone}`}
              initial={{ x: 0, y: 0, opacity: 0.9, scale: 1 }}
              animate={{ x: p.x, y: p.y, opacity: 0, scale: 0.2 }}
              transition={{ duration: 0.95, delay: p.delay, ease: 'easeOut' }}
            />
          ))}
        </div>
      )}

      {/* Barra de carga sobre el MISMO video que arranco al entrar (sin remontarlo). */}
      {loading && <ProfileIntro progress={progress} onSkip={() => doneRef.current()} />}
    </main>
  );
}
