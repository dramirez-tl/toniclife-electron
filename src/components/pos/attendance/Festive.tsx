// Lo festivo del Checador de la caja (2.5.2), igual que en la app de las tabletas:
//   - felicitación de CUMPLEAÑOS (confeti, letrero, gorro sobre la foto y una
//     musiquita corta, una vez por identificación);
//   - decoración por TEMPORADA (luces navideñas del 1-dic al 6-ene).
// Todo es adorno: no intercepta clics y respeta "reducir movimiento" de Windows.

import { useEffect, useMemo } from 'react';
import { PartyPopper } from 'lucide-react';
import cumpleUrl from '@/assets/cumple.wav';

const CONFETTI_COLORS = ['#e11d48', '#f59e0b', '#10b981', '#3b82f6', '#8b5cf6', '#ec4899'];
const LIGHT_COLORS = ['#ef4444', '#f59e0b', '#22c55e', '#3b82f6', '#a855f7'];

/** Las animaciones viven aquí (la CSP del POS permite estilos en línea). */
const KEYFRAMES = `
@keyframes tl-confetti-fall {
  0% { transform: translate3d(0, -12%, 0) rotate(0deg); opacity: 0; }
  8% { opacity: 1; }
  100% { transform: translate3d(var(--tl-drift, 0px), 520%, 0) rotate(var(--tl-spin, 540deg)); opacity: 0.9; }
}
@keyframes tl-light-blink {
  0%, 100% { opacity: 1; filter: drop-shadow(0 0 4px currentColor); }
  50% { opacity: 0.35; filter: none; }
}
@keyframes tl-birthday-pop {
  0% { transform: scale(0.9); opacity: 0; }
  100% { transform: scale(1); opacity: 1; }
}
@media (prefers-reduced-motion: reduce) {
  .tl-confetti, .tl-light { animation: none !important; }
}
`;

function FestiveStyles() {
  return <style>{KEYFRAMES}</style>;
}

/** Número seudoaleatorio estable por índice (sin Math.random en el render). */
function seeded(index: number, salt: number): number {
  const x = Math.sin(index * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/**
 * Confeti + letrero «¡Feliz cumpleaños!» sobre el panel, y la musiquita una
 * sola vez por persona identificada (se monta con `key` = su número).
 */
export function BirthdayCelebration({ name }: { name: string }) {
  useEffect(() => {
    // La misma melodía de la app (sintetizada; no es grabación de nadie).
    const audio = new Audio(cumpleUrl);
    audio.volume = 0.8;
    void audio.play().catch(() => {
      /* sin bocinas o sin permiso de sonido: la felicitación se ve igual */
    });
    return () => {
      audio.pause();
    };
  }, []);

  const pieces = useMemo(
    () =>
      Array.from({ length: 42 }, (_, i) => ({
        left: `${Math.round(seeded(i, 1) * 100)}%`,
        delay: `${(seeded(i, 2) * 2.4).toFixed(2)}s`,
        duration: `${(2.6 + seeded(i, 3) * 2.2).toFixed(2)}s`,
        drift: `${Math.round((seeded(i, 4) - 0.5) * 120)}px`,
        spin: `${Math.round(360 + seeded(i, 5) * 720)}deg`,
        color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
        wide: seeded(i, 6) > 0.5,
      })),
    [],
  );
  const firstName = name.trim().split(/\s+/)[0] || name;

  return (
    <>
      <FestiveStyles />
      <div
        className="pointer-events-none absolute inset-0 z-20 overflow-hidden"
        aria-hidden="true"
        data-testid="attendance-confetti"
      >
        {pieces.map((p, i) => (
          <span
            key={i}
            className="tl-confetti absolute top-0 block rounded-[2px]"
            style={{
              left: p.left,
              width: p.wide ? 10 : 6,
              height: p.wide ? 6 : 10,
              background: p.color,
              animation: `tl-confetti-fall ${p.duration} linear ${p.delay} 3 both`,
              ['--tl-drift' as string]: p.drift,
              ['--tl-spin' as string]: p.spin,
            }}
          />
        ))}
      </div>
      <div
        className="flex items-center gap-2 rounded-xl border border-pink-200 bg-gradient-to-r from-pink-50 via-amber-50 to-sky-50 px-3 py-2.5 text-pink-900"
        style={{ animation: 'tl-birthday-pop 0.35s ease-out both' }}
        role="status"
        data-testid="attendance-birthday"
      >
        <PartyPopper className="size-6 shrink-0 text-pink-600" />
        <div>
          <div className="text-sm font-extrabold">¡Feliz cumpleaños, {firstName}!</div>
          <div className="text-[11px] font-medium text-pink-800/80">
            Todo Tonic Life te desea un gran día.
          </div>
        </div>
      </div>
    </>
  );
}

/** Gorro de fiesta. Se acomoda con `className` sobre la foto o el óvalo. */
export function PartyHat({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 72" className={className} aria-hidden="true">
      <path d="M32 4 L58 62 Q32 72 6 62 Z" fill="#ec4899" />
      <path d="M32 4 L43 28 Q32 33 21 28 Z" fill="#f59e0b" opacity="0.9" />
      <path d="M17 38 Q32 45 47 38 L52 50 Q32 58 12 50 Z" fill="#3b82f6" opacity="0.9" />
      <ellipse cx="32" cy="63" rx="27" ry="6.5" fill="#fde68a" />
      <circle cx="32" cy="6" r="6" fill="#fde047" />
    </svg>
  );
}

/**
 * Serie de luces en las cuatro orillas del Checador. `dots` foquitos por lado
 * largo; parpadean despacio y alternados.
 */
export function SeasonLights() {
  const side = (count: number) => Array.from({ length: count }, (_, i) => i);
  const bulb = (i: number, style: React.CSSProperties) => (
    <span
      key={i}
      className="tl-light absolute block size-2 rounded-full"
      style={{
        ...style,
        color: LIGHT_COLORS[i % LIGHT_COLORS.length],
        background: 'currentColor',
        animation: `tl-light-blink 2.4s ease-in-out ${((i % 5) * 0.48).toFixed(2)}s infinite`,
      }}
    />
  );
  const along = (i: number, count: number) => `${((i + 0.5) / count) * 100}%`;

  return (
    <>
      <FestiveStyles />
      <div
        className="pointer-events-none absolute inset-0 z-10 overflow-hidden rounded-2xl"
        aria-hidden="true"
        data-testid="attendance-season-lights"
      >
        {/* El cable */}
        <div className="absolute inset-[5px] rounded-[14px] border border-dashed border-emerald-900/25" />
        {side(22).map((i) => bulb(i, { top: 1, left: along(i, 22), transform: 'translateX(-50%)' }))}
        {side(22).map((i) => bulb(i + 2, { bottom: 1, left: along(i, 22), transform: 'translateX(-50%)' }))}
        {side(12).map((i) => bulb(i + 1, { left: 1, top: along(i, 12), transform: 'translateY(-50%)' }))}
        {side(12).map((i) => bulb(i + 3, { right: 1, top: along(i, 12), transform: 'translateY(-50%)' }))}
      </div>
    </>
  );
}
