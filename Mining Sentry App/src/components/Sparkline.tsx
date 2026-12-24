export interface SparklineProps {
  /** The samples, the oldest first; those that are not finite leave a gap. */
  values: ArrayLike<number>;
  colour: string;
  /** Its height (px); it takes the width it is given. */
  height?: number;
  className?: string;
}

/** The drawing's width in its own units; it is stretched to the box. */
const W = 100;
/** Room above and below for the line and its end dot (px). */
const PAD = 4;
/** The scale spans at least this share of the largest value, so a steady value stays a flat line. */
const MIN_SPAN = 0.1;

/** The points "x,y" of every run of finite values, scaled between the lowest and the highest. */
function runs(values: ArrayLike<number>, height: number): string[][] {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < values.length; i++) {
    if (!Number.isFinite(values[i])) continue;
    min = Math.min(min, values[i]);
    max = Math.max(max, values[i]);
  }
  const span = Math.max(max - min, MIN_SPAN * Math.max(Math.abs(max), Math.abs(min))) || 1;
  const mid = (max + min) / 2;
  const at = (v: number) => height / 2 - ((v - mid) / span) * (height - 2 * PAD);
  const step = W / Math.max(1, values.length - 1);
  const round = (v: number) => Math.round(v * 100) / 100;

  const out: string[][] = [];
  let run: string[] | null = null;
  for (let i = 0; i < values.length; i++) {
    if (Number.isFinite(values[i])) {
      if (run === null) out.push((run = []));
      run.push(`${round(i * step)},${round(at(values[i]))}`);
    } else {
      run = null;
    }
  }
  return out;
}

/** A small trend without axes: a line over the finite values, a dot at the latest one. */
export function Sparkline({ values, colour, height = 36, className = "" }: SparklineProps) {
  const lines = runs(values, height);
  const last = values.length > 0 && Number.isFinite(values[values.length - 1]) ? lines.at(-1)?.at(-1) : undefined;
  // The box is stretched sideways; the strokes, and so the round dot, keep their shape.
  const stroke = { stroke: colour, fill: "none", strokeLinecap: "round", vectorEffect: "non-scaling-stroke" } as const;
  return (
    <svg
      aria-hidden="true"
      viewBox={`0 0 ${W} ${height}`}
      preserveAspectRatio="none"
      height={height}
      className={`w-full overflow-visible ${className}`}
    >
      {lines.map((points) => (
        <polyline key={points[0]} points={points.join(" ")} strokeWidth={1.6} strokeLinejoin="round" {...stroke} />
      ))}
      {last && <path d={`M${last}h0`} strokeWidth={6} {...stroke} />}
    </svg>
  );
}
