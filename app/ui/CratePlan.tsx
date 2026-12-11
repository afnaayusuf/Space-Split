import type { Crate, Line, Pile, Settings } from '../model/types';
import { columnsOf } from '../pack/column';
import { nestGap } from '../pack/nest';
import { n0 } from './format';

/** One gasket stack on the plan: where it stands (from the crate's inside corner), and all its pieces. */
interface Ring {
  key: string;
  line: string;
  od: number;
  bore: number;
  x: number;
  y: number;
  depth: number;
  n: number;
  p: Pile;
}

/**
 * The crate's floor plan, as the planner lays it out (in 2D: the height comes last): every stack as its ring, OD and
 * bore, where it stands; the ones nested inside a bore drawn there, with the clear space they keep round them dashed.
 * A column of squares one on another is one place on the plan, its rings counted together.
 */
export function CratePlan({ crate, settings, lines, colorOf }: { crate: Crate; settings: Settings; lines: Map<string, Line>; colorOf: (line: string) => string }) {
  const L = crate.inner.L;
  const W = crate.inner.W;
  const places: { x: number; y: number; side: number; rings: Ring[] }[] = [];
  for (const col of columnsOf(crate)) {
    const base = crate.groups[col[0]];
    const rings = new Map<string, Ring>();
    for (const i of col) {
      const g = crate.groups[i];
      const cx = g.x + g.group.side / 2;
      const cy = g.y + g.group.side / 2;
      for (const p of g.group.piles) {
        const x = cx + p.x;
        const y = cy + p.y;
        const key = `${p.od.toFixed(1)}|${Math.round(x)}|${Math.round(y)}`;
        const r = rings.get(key);
        if (r) r.n += p.n;
        else rings.set(key, { key, line: p.line, od: p.od, bore: p.bore, x, y, depth: p.depth, n: p.n, p });
      }
    }
    places.push({ x: base.x, y: base.y, side: base.group.side, rings: [...rings.values()].sort((a, b) => a.depth - b.depth || b.od - a.od) });
  }
  const pad = Math.max(L, W) * 0.04;
  const font = Math.max(L, W) / 42;
  const ringPath = (r: Ring) => {
    const o = r.od / 2;
    const b = r.bore / 2;
    const circle = (rad: number) => `M ${r.x - rad} ${r.y} a ${rad} ${rad} 0 1 0 ${2 * rad} 0 a ${rad} ${rad} 0 1 0 ${-2 * rad} 0 Z`;
    return b > 0.5 ? `${circle(o)} ${circle(b)}` : circle(o);
  };
  return (
    <div className="crate-plan" role="img" aria-label={`Floor plan of crate ${crate.no}: ${places.length} places, ${places.reduce((a, q) => a + q.rings.length, 0)} stacks`}>
      <svg viewBox={`${-pad} ${-pad} ${L + 2 * pad} ${W + 2 * pad}`} preserveAspectRatio="xMidYMid meet">
        <rect className="plan-floor" x={0} y={0} width={L} height={W} rx={font * 0.3} />
        {places.map((q) => (
          <rect key={`sq${q.x},${q.y}`} className="plan-square" x={q.x} y={q.y} width={q.side} height={q.side} />
        ))}
        {places.flatMap((q) =>
          q.rings.map((r) => {
            const l = lines.get(r.line);
            const gap = r.depth > 0 ? Math.max(nestGap(r.p, settings), settings.pile) : 0;
            return (
              <g key={r.key}>
                <title>{`${l ? `SL ${l.sl} · ` : ''}${n0(r.od)} × ${n0(r.bore)} mm · ${r.n} pcs${r.depth ? ` · nested, ${n0(gap)} mm clear` : ''}`}</title>
                {r.depth > 0 && <circle className="plan-clear" cx={r.x} cy={r.y} r={r.od / 2 + gap} />}
                <path d={ringPath(r)} fillRule="evenodd" fill={colorOf(r.line)} className="plan-ring" />
                {r.od / 2 > font * 1.6 && (
                  <text x={r.x} y={r.y - (r.bore > 0 ? (r.od + r.bore) / 4 : 0)} fontSize={font} className="plan-label" textAnchor="middle" dominantBaseline="central">
                    {n0(r.od)}
                  </text>
                )}
              </g>
            );
          }),
        )}
      </svg>
      <p className="plan-key">
        Floor plan, from above · {n0(L)} × {n0(W)} mm inside · dashed: the clear space round a nested gasket
      </p>
    </div>
  );
}
