// The PrepPath mark: ascending connected nodes. Geometry measured from the supplied artwork (512 box).
const G = { r: 52, w: 46, light: [96, 402], mid: [[177, 260], [251, 399]], dark: [[262, 108], [338, 253], [414, 398]] } as const;
const TILE = { light: '#C9C3FF', mid: '#8F88FF', dark: '#635BFF' };

/** tile = navy rounded square with indigo tints (works on any surface); otherwise the original violets, which switch to tints in dark mode via --bm-* variables. */
export default function BrandMark({ size = 32, tile = true, className }: { size?: number; tile?: boolean; className?: string }) {
  const c = tile ? TILE : { light: 'var(--bm-1)', mid: 'var(--bm-2)', dark: 'var(--bm-3)' };
  const scale = tile ? 0.82 : 0.95;
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" role="img" aria-label="PrepPath" className={className}>
      {tile && <rect width="512" height="512" rx="112" fill="#111B31" />}
      <g transform={`translate(256 256) scale(${scale}) translate(-256 -256)`}>
        <g strokeLinecap="round" strokeLinejoin="round" fill="none" strokeWidth={G.w}>
          <line x1={G.mid[0][0]} y1={G.mid[0][1]} x2={G.mid[1][0]} y2={G.mid[1][1]} stroke={c.mid} />
          <polyline points={G.dark.map((p) => p.join(',')).join(' ')} stroke={c.dark} />
        </g>
        <circle cx={G.light[0]} cy={G.light[1]} r={G.r} fill={c.light} />
        {G.mid.map((p) => <circle key={p.join()} cx={p[0]} cy={p[1]} r={G.r} fill={c.mid} />)}
        {G.dark.map((p) => <circle key={p.join()} cx={p[0]} cy={p[1]} r={G.r} fill={c.dark} />)}
      </g>
    </svg>
  );
}
