// Decorative illustration: a question linked to the lines of code that answer it, with a "verified" mark.
// Drawn in code (no image files) from fixed colors, because it always sits on the ink panel.

const ROW_Y0 = 76;
const ROW_STEP = 17;
const CITED = [8, 9, 10, 11];

function lines() {
  let seed = 7;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  return Array.from({ length: 20 }, (_, i) => ({
    y: ROW_Y0 + i * ROW_STEP,
    indent: [0, 0, 18, 18, 36][Math.floor(rnd() * 5)],
    length: 70 + Math.round(rnd() * 250),
    cited: CITED.includes(i),
  }));
}

const BAND_TOP = ROW_Y0 + CITED[0] * ROW_STEP - 7;
const BAND_HEIGHT = CITED.length * ROW_STEP;
const BAND_BOTTOM = BAND_TOP + BAND_HEIGHT;

const VIEW_BOX = "0 0 560 500";
export const HERO_ART_LABEL = "Illustration: a question linked to the lines of code that answer it";

/** One layer of the picture on its own, for the home page, which sets them at different depths. */
export function ArtLayer({ children }: { children: React.ReactNode }) {
  return (
    <svg viewBox={VIEW_BOX} aria-hidden>
      {children}
    </svg>
  );
}

export function HeroArt({ className }: { className?: string }) {
  return (
    <svg viewBox={VIEW_BOX} role="img" aria-label={HERO_ART_LABEL} className={className}>
      <ArtPanel />
      <ArtCode />
      <ArtQuestion />
    </svg>
  );
}

export function ArtPanel() {
  return (
    <>
      <rect x=".5" y=".5" width="559" height="499" rx="16" fill="#1A1F25" stroke="#262D35" />
      {[28, 44, 60].map((cx) => (
        <circle key={cx} cx={cx} cy="28" r="4.5" fill="#323A43" />
      ))}
      <text x="88" y="32" fill="#778290" fontSize="11" fontFamily="var(--font-mono)">
        session.ts
      </text>
      <line x1="0" y1="52" x2="560" y2="52" stroke="#262D35" />
    </>
  );
}

export function ArtCode() {
  return (
    <>
      <rect x="16" y={BAND_TOP} width="528" height={BAND_HEIGHT} rx="6" fill="#8FA8FF" opacity=".09" />
      {lines().map((r) => (
        <g key={r.y}>
          <rect x="28" y={r.y - 3} width="14" height="5" rx="2.5" fill={r.cited ? "#8FA8FF" : "#2C343D"} opacity={r.cited ? 0.7 : 1} />
          <rect
            x={58 + r.indent}
            y={r.y - 4}
            width={r.length}
            height="7"
            rx="3.5"
            fill={r.cited ? "#8FA8FF" : "#2C343D"}
            opacity={r.cited ? 0.9 : 1}
          />
        </g>
      ))}
    </>
  );
}

export function ArtQuestion() {
  return (
    <>
      <path
        className="art-draw"
        d={`M 332 372 C 332 ${BAND_BOTTOM + 60}, 470 ${BAND_BOTTOM + 70}, 470 ${BAND_BOTTOM + 4}`}
        fill="none"
        stroke="#E9B44C"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <circle cx="470" cy={BAND_BOTTOM + 4} r="4" fill="#E9B44C" />

      <g transform="translate(236 372)">
        <rect width="300" height="104" rx="12" fill="#EEF1F4" />
        <text x="18" y="26" fill="#56606B" fontSize="10" letterSpacing="1.2" fontFamily="var(--font-mono)">
          QUESTION
        </text>
        <rect x="18" y="38" width="210" height="8" rx="4" fill="#13171C" opacity=".85" />
        <rect x="18" y="54" width="140" height="8" rx="4" fill="#13171C" opacity=".45" />
        <rect x="18" y="72" width="188" height="22" rx="6" fill="#2A4BD7" opacity=".12" />
        <text x="28" y="87" fill="#2A4BD7" fontSize="11" fontFamily="var(--font-mono)">
          src/auth/session.ts:42–58
        </text>
        <rect x="214" y="72" width="70" height="22" rx="6" fill="#12693C" opacity=".14" />
        <text x="226" y="87" fill="#12693C" fontSize="11" fontWeight="600" fontFamily="var(--font-sans)">
          Verified
        </text>
      </g>
    </>
  );
}
