// The hero illustration, flat: one changed line, the files that import it, and the finding. Drawn in code from fixed colors, because it
// always sits on the ink panel. landing/hero-3d.ts builds the same story as solid objects.
import {
  ADDED_ROW,
  ART_LABEL,
  ART_SIZE,
  CHANGED_FILE,
  colored,
  DEPENDENTS,
  FINDING,
  INK,
  rowMiddle,
  TAB,
} from "@/components/landing/hero-story";

const MONO = "var(--font-mono)";
const SANS = "var(--font-sans)";

/** One layer of the picture on its own, for the home page, which sets them at different depths. */
export function ArtLayer({ children }: { children: React.ReactNode }) {
  return (
    <svg viewBox={`0 0 ${ART_SIZE.width} ${ART_SIZE.height}`} aria-hidden>
      {children}
    </svg>
  );
}

export function HeroArt({ className }: { className?: string }) {
  return (
    <svg viewBox={`0 0 ${ART_SIZE.width} ${ART_SIZE.height}`} role="img" aria-label={ART_LABEL} className={className}>
      <ArtDependents />
      <ArtChange />
      <ArtFinding />
    </svg>
  );
}

function Code({ x, y, size, children }: { x: number; y: number; size: number; children: string }) {
  return (
    <text x={x} y={y} fill={INK.text} fontSize={size} fontFamily={MONO} style={{ whiteSpace: "pre" }}>
      {colored(children).map((part, i) => (
        <tspan key={i} fill={part.keyword ? INK.keyword : INK.text}>
          {part.text}
        </tspan>
      ))}
    </text>
  );
}

export function ArtChange() {
  const { box, rows, rowHeight, name } = CHANGED_FILE;
  return (
    <g transform={`translate(${box.x} ${box.y})`}>
      <rect x=".5" y=".5" width={box.width - 1} height={box.height - 1} rx="10" fill={INK.panel} stroke={INK.edge} />
      <text x="16" y="27" fill={INK.text} fontSize="12" fontFamily={MONO}>
        {name}
      </text>
      <line x1="0" y1="41" x2={box.width} y2="41" stroke={INK.edge} />
      {rows.map((row, i) => (
        <g key={i} transform={`translate(0 ${rowMiddle(i)})`}>
          {row.change && (
            <rect x="1" y={-rowHeight / 2} width={box.width - 2} height={rowHeight} fill={INK[`${row.change}Row`]} />
          )}
          <text x="24" y="3.5" fill={INK.quiet} fontSize="9.5" fontFamily={MONO} textAnchor="end">
            {row.number}
          </text>
          {row.change && (
            <text x="30" y="3.5" fill={INK[row.change]} fontSize="10.5" fontFamily={MONO}>
              {row.change === "added" ? "+" : "−"}
            </text>
          )}
          <Code x={42} y={3.5} size={10.5}>
            {row.code}
          </Code>
        </g>
      ))}
    </g>
  );
}

export function ArtDependents() {
  const from = { x: CHANGED_FILE.box.x + CHANGED_FILE.box.width, y: CHANGED_FILE.box.y + rowMiddle(ADDED_ROW) };
  return (
    <>
      {DEPENDENTS.map((file, i) => {
        const top = TAB.y + i * (TAB.height + TAB.gap);
        const middle = top + 40;
        return (
          <g key={file.name}>
            <path
              className="art-draw"
              pathLength="1"
              d={`M ${from.x} ${from.y} C ${from.x + 18} ${from.y}, ${TAB.x - 18} ${middle}, ${TAB.x} ${middle}`}
              fill="none"
              stroke={INK.thread}
              strokeWidth="1.5"
            />
            <rect x={TAB.x + 0.5} y={top + 0.5} width={TAB.width - 1} height={TAB.height - 1} rx="7" fill={INK.panel} stroke={INK.edge} />
            <text x={TAB.x + 12} y={top + 21} fill={INK.text} fontSize="11" fontFamily={MONO}>
              {file.name}
            </text>
            <rect x={TAB.x + 1} y={top + 31} width={TAB.width - 2} height="18" fill={INK.linked} opacity=".55" />
            <Code x={TAB.x + 12} y={top + 43.5} size={9.5}>
              {"import { readSession }"}
            </Code>
          </g>
        );
      })}
    </>
  );
}

export function ArtFinding() {
  const { box } = FINDING;
  return (
    <g transform={`translate(${box.x} ${box.y})`}>
      <rect width={box.width} height={box.height} rx="10" fill={INK.card} />
      <rect x="16" y="14" width="74" height="20" rx="4" fill={INK.readFirst} opacity=".14" />
      <text x="25" y="28" fill={INK.readFirst} fontSize="11.5" fontWeight="600" fontFamily={SANS}>
        {FINDING.badge}
      </text>
      <text x="102" y="28" fill={INK.cardQuiet} fontSize="11" fontFamily={MONO}>
        {FINDING.place}
      </text>
      <text x={box.width - 16} y="28" fill={INK.high} fontSize="11.5" fontWeight="600" fontFamily={SANS} textAnchor="end">
        {FINDING.severity}
      </text>
      <text x="16" y="57" fill={INK.cardText} fontSize="15.5" fontWeight="600" fontFamily={SANS}>
        {FINDING.title}
      </text>
      <text x="16" y="78" fill={INK.cardQuiet} fontSize="12.5" fontFamily={SANS}>
        {FINDING.reason}
      </text>
    </g>
  );
}
