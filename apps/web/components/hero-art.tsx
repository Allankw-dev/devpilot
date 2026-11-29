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

export function HeroArt({ className }: { className?: string }) {
  const rows = lines();
  const bandTop = ROW_Y0 + CITED[0] * ROW_STEP - 7;
  const bandHeight = CITED.length * ROW_STEP;
  const bandBottom = bandTop + bandHeight;
  return (
    <svg
      viewBox="0 0 560 500"
      role="img"
      aria-label="Illustration: a question linked to the lines of code that answer it"
      className={className}
    >
      <rect x=".5" y=".5" width="559" height="499" rx="16" fill="#23211E" stroke="#34312B" />
      {[28, 44, 60].map((cx) => (
        <circle key={cx} cx={cx} cy="28" r="4.5" fill="#3E3A33" />
      ))}
      <text x="88" y="32" fill="#8C8576" fontSize="11" fontFamily="var(--font-mono)">
        session.ts
      </text>
      <line x1="0" y1="52" x2="560" y2="52" stroke="#34312B" />

      <rect x="16" y={bandTop} width="528" height={bandHeight} rx="6" fill="#8FA8FF" opacity=".09" />
      {rows.map((r) => (
        <g key={r.y}>
          <rect x="28" y={r.y - 3} width="14" height="5" rx="2.5" fill={r.cited ? "#8FA8FF" : "#3A372F"} opacity={r.cited ? 0.7 : 1} />
          <rect
            x={58 + r.indent}
            y={r.y - 4}
            width={r.length}
            height="7"
            rx="3.5"
            fill={r.cited ? "#8FA8FF" : "#3A372F"}
            opacity={r.cited ? 0.9 : 1}
          />
        </g>
      ))}

      <path
        className="art-draw"
        d={`M 332 372 C 332 ${bandBottom + 60}, 470 ${bandBottom + 70}, 470 ${bandBottom + 4}`}
        fill="none"
        stroke="#E9B44C"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <circle cx="470" cy={bandBottom + 4} r="4" fill="#E9B44C" />

      <g transform="translate(236 372)">
        <rect width="300" height="104" rx="12" fill="#F4F1EA" />
        <text x="18" y="26" fill="#6B665B" fontSize="10" letterSpacing="1.2" fontFamily="var(--font-mono)">
          QUESTION
        </text>
        <rect x="18" y="38" width="210" height="8" rx="4" fill="#1D1B18" opacity=".85" />
        <rect x="18" y="54" width="140" height="8" rx="4" fill="#1D1B18" opacity=".45" />
        <rect x="18" y="72" width="188" height="22" rx="6" fill="#2A4BD7" opacity=".12" />
        <text x="28" y="87" fill="#2A4BD7" fontSize="11" fontFamily="var(--font-mono)">
          src/auth/session.ts:42–58
        </text>
        <rect x="214" y="72" width="70" height="22" rx="6" fill="#167040" opacity=".14" />
        <text x="226" y="87" fill="#167040" fontSize="11" fontWeight="600" fontFamily="var(--font-sans)">
          Verified
        </text>
      </g>
    </svg>
  );
}
