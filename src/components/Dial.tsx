const C = 200; // centre
const R_ARC = 174;
const CIRC = 2 * Math.PI * R_ARC;

const ticks = Array.from({ length: 60 }, (_, i) => i);
const majors = ticks.filter((i) => i % 5 === 0);

function pt(r: number, deg: number) {
  const a = (deg * Math.PI) / 180;
  return { x: C + r * Math.cos(a), y: C + r * Math.sin(a) };
}

type Props = {
  /** 0 → 1 through the current interval */
  progress: number;
  running: boolean;
  ringing: boolean;
  timeLabel: string;
  caption: string;
  compact: boolean;
};

export default function Dial({ progress, running, ringing, timeLabel, caption, compact }: Props) {
  const p = Math.max(0, Math.min(1, progress));
  const deg = p * 360; // the hand is drawn pointing up, then swept clockwise

  return (
    <div className={`relative aspect-square w-full ${ringing ? "strobe" : ""}`}>
      <svg viewBox="0 0 400 400" className="h-full w-full" role="img" aria-label={`Interval dial, ${timeLabel} remaining`}>
        <defs>
          <radialGradient id="face" cx="50%" cy="38%" r="72%">
            <stop offset="0%" stopColor="#1B1712" />
            <stop offset="70%" stopColor="#100E0C" />
            <stop offset="100%" stopColor="#070605" />
          </radialGradient>
          <linearGradient id="bezel" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#3A322A" />
            <stop offset="55%" stopColor="#221D18" />
            <stop offset="100%" stopColor="#100D0B" />
          </linearGradient>
          <filter id="glow" x="-60%" y="-60%" width="220%" height="220%">
            <feGaussianBlur stdDeviation="5" result="b" />
            <feMerge>
              <feMergeNode in="b" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>

        {/* bezel + face */}
        <circle cx={C} cy={C} r="192" fill="none" stroke="url(#bezel)" strokeWidth="9" />
        <circle cx={C} cy={C} r="185" fill="none" stroke="#0A0908" strokeWidth="2" />
        <circle cx={C} cy={C} r="164" fill="url(#face)" />

        {/* ticks */}
        <g>
          {ticks.map((i) => {
            const major = i % 5 === 0;
            const a = i * 6 - 90;
            const o = pt(158, a);
            const inn = pt(major ? 140 : 150, a);
            return (
              <line
                key={i}
                x1={o.x}
                y1={o.y}
                x2={inn.x}
                y2={inn.y}
                stroke={major ? "#EDE4D8" : "#6A625B"}
                strokeWidth={major ? 3 : 1.4}
                strokeLinecap="butt"
                opacity={major ? 0.9 : 0.55}
              />
            );
          })}
        </g>

        {/* numerals */}
        <g fontFamily="'IBM Plex Mono', monospace" fontSize="15" fontWeight="600" textAnchor="middle">
          {majors.map((i) => {
            const pos = pt(124, i * 6 - 90);
            return (
              <text
                key={i}
                x={pos.x}
                y={pos.y}
                dy="0.36em"
                fill={i === 0 ? "#FFB067" : "#8A817A"}
                letterSpacing="0.06em"
              >
                {i === 0 ? "60" : String(i)}
              </text>
            );
          })}
        </g>

        {/* progress track + arc */}
        <circle cx={C} cy={C} r={R_ARC} fill="none" stroke="#241F1A" strokeWidth="7" />
        <g transform={`rotate(-90 ${C} ${C})`}>
          <circle
            cx={C}
            cy={C}
            r={R_ARC}
            fill="none"
            stroke={ringing ? "#FF3B14" : "#FF6A13"}
            strokeWidth="7"
            strokeLinecap="round"
            strokeDasharray={CIRC}
            strokeDashoffset={CIRC * (1 - p)}
            filter="url(#glow)"
            opacity={running || ringing ? 1 : 0.28}
          />
        </g>

        {/* hand */}
        <g
          style={{
            transformBox: "view-box",
            transformOrigin: "200px 200px",
            transform: `rotate(${deg}deg)`,
            transition: "transform 200ms linear",
          }}
        >
          <line x1={C} y1={C} x2={C} y2={96} stroke="#FFB067" strokeWidth="2.5" strokeLinecap="round" />
          <circle cx={C} cy={96} r="5.5" fill="#FF6A13" stroke="#0A0908" strokeWidth="1.5" />
        </g>
        <circle cx={C} cy={C} r="9" fill="#16130F" stroke="#4A413A" strokeWidth="2" />
        <circle cx={C} cy={C} r="3" fill="#FF6A13" />
      </svg>

      {/* readout */}
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        <div
          className={`tnum font-bold leading-none ${
            compact
              ? "text-[clamp(1.7rem,5.2vw,2.6rem)]"
              : "text-[clamp(2.4rem,7.5vw,4.1rem)]"
          }`}
          style={{ color: ringing ? "#FFF3E4" : "#EDE4D8", textShadow: running ? "0 0 26px rgba(255,106,19,.35)" : "none" }}
        >
          {timeLabel}
        </div>
        <div
          className="engraved mt-3 text-center"
          style={{ color: ringing ? "#FFB067" : undefined, letterSpacing: "0.24em" }}
        >
          {caption}
        </div>
      </div>
    </div>
  );
}
