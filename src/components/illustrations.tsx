/**
 * Small drawings for empty screens, in the brand's own pieces: cards, the
 * tile, a person, a provenance highlight. Flat shapes in the tokens' colours,
 * so they follow light and dark with the rest of the page, and drawn lines
 * that settle in once (the .draw-line animation) like the landing page's
 * wires. Decorative: every one is aria-hidden, and the words next to it say
 * what the screen is.
 */

export type IllustrationKind = "roles" | "people" | "calendar" | "launch" | "inbox" | "search" | "form";

const S = "var(--rt-surface)";
const B = "var(--rt-border)";
const SUB = "var(--rt-subtle)";
const P = "var(--rt-primary)";
const A = "var(--rt-tier-a)";
const AI = "var(--rt-ai)";
const PA = "var(--rt-pasted)";
const F = "var(--rt-faint)";

function Card({ x, y, w, h, r = 8 }: { x: number; y: number; w: number; h: number; r?: number }) {
  return <rect x={x} y={y} width={w} height={h} rx={r} fill={S} stroke={B} />;
}
function Line({ x, y, w, c = SUB, h = 5 }: { x: number; y: number; w: number; c?: string; h?: number }) {
  return <rect x={x} y={y} width={w} height={h} rx={h / 2} fill={c} />;
}
function Person({ cx, cy, c = P, r = 9 }: { cx: number; cy: number; c?: string; r?: number }) {
  return (
    <g>
      <circle cx={cx} cy={cy} r={r} fill={`color-mix(in oklch, ${c} 18%, ${S})`} stroke={`color-mix(in oklch, ${c} 45%, transparent)`} />
      <circle cx={cx} cy={cy - r * 0.22} r={r * 0.32} fill={c} />
      <path d={`M${cx - r * 0.55} ${cy + r * 0.62} a${r * 0.55} ${r * 0.45} 0 0 1 ${r * 1.1} 0`} fill={c} />
    </g>
  );
}

const DRAWINGS: Record<IllustrationKind, React.ReactNode> = {
  roles: (
    <>
      <Card x={30} y={22} w={100} h={62} />
      <Card x={22} y={30} w={100} h={62} />
      <Card x={14} y={38} w={100} h={62} />
      <Line x={26} y={50} w={52} c={F} h={6} />
      <Line x={26} y={62} w={34} />
      <rect x={26} y={80} width={76} height={6} rx={3} fill={SUB} />
      <rect className="draw" x={26} y={80} width={46} height={6} rx={3} fill={P} />
      <circle cx={136} cy={30} r={12} fill={`color-mix(in oklch, ${P} 16%, ${S})`} stroke={P} strokeDasharray="3 3" />
      <path d="M136 25v10M131 30h10" stroke={P} strokeWidth={2} strokeLinecap="round" />
    </>
  ),
  people: (
    <>
      <Card x={18} y={20} w={124} h={74} />
      {[0, 1, 2].map((i) => (
        <g key={i}>
          <Person cx={36} cy={38 + i * 20} c={[A, P, F][i]} r={7} />
          <Line x={50} y={35 + i * 20} w={[54, 40, 48][i]} c={i === 0 ? F : SUB} />
          <rect x={116} y={32 + i * 20} width={16} height={11} rx={3} fill={`color-mix(in oklch, ${[A, P, F][i]} 16%, ${S})`} />
        </g>
      ))}
    </>
  ),
  calendar: (
    <>
      <Card x={34} y={18} w={92} h={80} />
      <rect x={34} y={18} width={92} height={18} rx={8} fill={SUB} />
      <path d="M56 12v12M104 12v12" stroke={F} strokeWidth={3} strokeLinecap="round" />
      {Array.from({ length: 12 }, (_, i) => (
        <rect key={i} x={44 + (i % 4) * 19} y={44 + Math.floor(i / 4) * 16} width={13} height={10} rx={3} fill={i === 6 ? P : SUB} />
      ))}
      <Person cx={128} cy={86} c={A} r={11} />
    </>
  ),
  launch: (
    <>
      <Card x={20} y={26} w={96} h={70} r={10} />
      <rect x={20} y={26} width={96} height={16} rx={10} fill={SUB} />
      <circle cx={30} cy={34} r={2.5} fill={F} />
      <circle cx={38} cy={34} r={2.5} fill={F} />
      <Line x={30} y={52} w={44} c={F} h={6} />
      <Line x={30} y={64} w={70} />
      <Line x={30} y={73} w={58} />
      <rect x={30} y={82} width={34} height={8} rx={4} fill={P} />
      <path d="M116 60 C 132 60, 132 34, 146 30" fill="none" stroke={P} strokeWidth={2} strokeDasharray="4 4" />
      <circle cx={146} cy={30} r={9} fill={`color-mix(in oklch, ${A} 20%, ${S})`} stroke={A} />
      <path d="m142 30 3 3 5-6" fill="none" stroke={A} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      <Person cx={140} cy={78} c={P} r={10} />
    </>
  ),
  inbox: (
    <>
      <Card x={24} y={30} w={112} h={64} />
      <path d="M24 38l56 32 56-32" fill="none" stroke={B} strokeWidth={1.5} />
      <circle cx={130} cy={30} r={11} fill={P} />
      <path d="m125 30 3.5 3.5 6-7" fill="none" stroke={S} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  search: (
    <>
      <Card x={20} y={24} w={96} h={70} />
      <Line x={32} y={38} w={60} c={F} />
      <Line x={32} y={50} w={72} />
      <Line x={32} y={62} w={48} />
      <circle cx={112} cy={70} r={18} fill={`color-mix(in oklch, ${P} 10%, ${S})`} stroke={P} strokeWidth={2.5} />
      <path d="m125 83 12 12" stroke={P} strokeWidth={4} strokeLinecap="round" />
    </>
  ),
  form: (
    <>
      <Card x={34} y={14} w={92} h={88} />
      <Line x={46} y={26} w={50} c={F} h={6} />
      <Line x={46} y={40} w={68} />
      <rect x={44} y={48} width={72} height={16} rx={4} fill={`color-mix(in oklch, ${PA} 16%, ${S})`} />
      <Line x={50} y={54} w={40} c={`color-mix(in oklch, ${PA} 60%, transparent)`} />
      <Line x={46} y={72} w={60} />
      <rect x={44} y={80} width={72} height={12} rx={4} fill={`color-mix(in oklch, ${AI} 14%, ${S})`} />
      <Line x={50} y={84} w={30} c={`color-mix(in oklch, ${AI} 60%, transparent)`} h={4} />
    </>
  ),
};

export function Illustration({ kind, className = "" }: { kind: IllustrationKind; className?: string }) {
  return (
    <svg viewBox="0 0 160 110" className={className} aria-hidden="true" focusable="false">
      {DRAWINGS[kind]}
    </svg>
  );
}
