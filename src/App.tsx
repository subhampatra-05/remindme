import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import Dial from "./components/Dial";
import { darkroom, filmstrip, panel } from "./lib/assets";
import { blip, chime, ensureAudio, setVolume, startKlaxon, stopKlaxon } from "./lib/audio";

type Unit = "h" | "m" | "s";
type Perm = NotificationPermission | "unsupported";
type Entry = { id: number; at: number; label: string; cycle: number };

const UNIT_MS: Record<Unit, number> = { h: 3_600_000, m: 60_000, s: 1_000 };
const UNIT_LABEL: Record<Unit, string> = { h: "HOUR", m: "MINUTE", s: "SECOND" };
const PRESETS: Record<Unit, number[]> = {
  s: [5, 10, 15, 30, 45, 60],
  m: [1, 2, 5, 10, 15, 30, 45, 60],
  h: [1, 2, 4, 8, 12],
};

const plural = (u: Unit, n: number) => {
  const one = u === "h" ? "hour" : u === "m" ? "minute" : "second";
  return `${n} ${n === 1 ? one : one + "s"}`;
};
const pad = (n: number) => String(n).padStart(2, "0");

function clockOf(ms: number, long: boolean) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return long ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(Math.floor(total / 60))}:${pad(s)}`;
}

const wallTime = (t: number) => new Date(t).toLocaleTimeString([], { hour12: false });

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}
function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private mode — settings simply won't persist */
  }
}

export default function App() {
  const [unit, setUnit] = useState<Unit>(() => load("sl.unit", "m" as Unit));
  const [amountRaw, setAmountRaw] = useState<string>(() => String(load("sl.amount", 5)));
  const [volume, setVol] = useState<number>(() => load("sl.vol", 0.7));
  const [soundOn, setSoundOn] = useState<boolean>(() => load("sl.sound", true));

  const [running, setRunning] = useState(false);
  const [ringing, setRinging] = useState(false);
  const [nextAt, setNextAt] = useState<number | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [now, setNow] = useState<number>(() => Date.now());
  const [fired, setFired] = useState(0);
  const [log, setLog] = useState<Entry[]>([]);
  const [perm, setPerm] = useState<Perm>(() =>
    typeof window === "undefined" || !("Notification" in window) ? "unsupported" : Notification.permission,
  );
  const [wall, setWall] = useState<number>(() => Date.now());

  const amount = (() => {
    const n = parseInt(amountRaw, 10);
    return Number.isFinite(n) && n > 0 ? Math.min(n, 9999) : 1;
  })();
  const intervalMs = amount * UNIT_MS[unit];
  const long = intervalMs >= 3_600_000;
  const label = plural(unit, amount);

  // refs so the 200 ms tick never reads a stale closure
  const runningRef = useRef(running);
  const ringingRef = useRef(ringing);
  const soundRef = useRef(soundOn);
  const nextAtRef = useRef<number | null>(null);
  const fireRef = useRef<() => void>(() => {});
  const beepRef = useRef(-1);
  const idRef = useRef(1);
  const firedRef = useRef(0);

  const fire = useCallback(() => {
    ringingRef.current = true;
    firedRef.current += 1;
    const at = Date.now();
    setRinging(true);
    setFired(firedRef.current);
    setLog((prev) =>
      [{ id: idRef.current++, at, label, cycle: firedRef.current }, ...prev].slice(0, 14),
    );
    if (soundRef.current) startKlaxon();
    if ("Notification" in window && Notification.permission === "granted") {
      try {
        new Notification(`Safe Light · every ${label}`, {
          body: `The interval is up — ${wallTime(at)}. Tap to return to the timer.`,
          tag: "safelight",
        });
      } catch {
        /* some platforms require a service worker — the on-screen alarm still fires */
      }
    }
  }, [label]);

  useEffect(() => {
    fireRef.current = fire;
  });

  // sync refs each render
  useEffect(() => {
    runningRef.current = running;
    ringingRef.current = ringing;
    soundRef.current = soundOn;
    nextAtRef.current = nextAt;
  });

  // the single clock: drives the countdown, the wall time and the alarm
  useEffect(() => {
    const id = window.setInterval(() => {
      const t = Date.now();
      setNow(t);
      setWall(t);
      if (!runningRef.current) return;
      const next = nextAtRef.current;
      if (next == null || ringingRef.current) return;
      const rem = next - t;
      if (rem <= 0) {
        fireRef.current();
        return;
      }
      if (rem <= 3000 && soundRef.current) {
        const s = Math.ceil(rem / 1000);
        if (s !== beepRef.current) {
          beepRef.current = s;
          blip(1150, 0.045, 0.16);
        }
      }
    }, 200);
    return () => window.clearInterval(id);
  }, []);

  // editing the interval while armed re-arms the current cycle
  useEffect(() => {
    if (!running || ringing) return;
    const next = Date.now() + intervalMs;
    nextAtRef.current = next;
    setNextAt(next);
    beepRef.current = -1;
  }, [intervalMs, running, ringing]);

  // keep the screen awake while armed
  useEffect(() => {
    if (!running) return;
    let lock: { release?: () => Promise<void> } | null = null;
    let dead = false;
    const acquire = async () => {
      try {
        const nav = navigator as Navigator & { wakeLock?: { request: (t: string) => Promise<{ release?: () => Promise<void> }> } };
        if (nav.wakeLock && !dead) lock = await nav.wakeLock.request("screen");
      } catch {
        /* unsupported or refused — the timer keeps counting regardless */
      }
    };
    void acquire();
    const onVis = () => {
      if (document.visibilityState === "visible") void acquire();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      dead = true;
      document.removeEventListener("visibilitychange", onVis);
      try {
        void lock?.release?.();
      } catch {
        /* noop */
      }
    };
  }, [running]);

  useEffect(() => () => stopKlaxon(), []);

  useEffect(() => {
    document.title = ringing ? "Safe Light · ALARM" : "Safe Light — Interval Reminder";
  }, [ringing]);

  useEffect(() => save("sl.unit", unit), [unit]);
  useEffect(() => save("sl.amount", amount), [amount]);
  useEffect(() => save("sl.vol", volume), [volume]);
  useEffect(() => save("sl.sound", soundOn), [soundOn]);
  useEffect(() => setVolume(volume), [volume]);

  const askNotify = useCallback(async () => {
    if (!("Notification" in window)) {
      setPerm("unsupported");
      return;
    }
    try {
      const p = await Notification.requestPermission();
      setPerm(p);
      if (p === "granted") blip(1320, 0.07, 0.16);
    } catch {
      setPerm(Notification.permission);
    }
  }, []);

  const start = useCallback(() => {
    ensureAudio();
    setVolume(volume);
    if (soundOn) chime();
    const t = Date.now();
    nextAtRef.current = t + intervalMs;
    setNextAt(t + intervalMs);
    setStartedAt(t);
    setNow(t);
    beepRef.current = -1;
    ringingRef.current = false;
    setRinging(false);
    setRunning(true);
    if ("Notification" in window && Notification.permission === "default") void askNotify();
  }, [intervalMs, soundOn, volume, askNotify]);

  const silence = useCallback(() => {
    stopKlaxon();
    const t = Date.now();
    ringingRef.current = false;
    setRinging(false);
    nextAtRef.current = t + intervalMs;
    setNextAt(t + intervalMs);
    setNow(t);
    beepRef.current = -1;
  }, [intervalMs]);

  const stopTimer = useCallback(() => {
    stopKlaxon();
    ringingRef.current = false;
    setRinging(false);
    nextAtRef.current = null;
    setNextAt(null);
    setRunning(false);
    setStartedAt(null);
  }, []);

  const step = (dir: number) => {
    setAmountRaw(String(Math.max(1, Math.min(9999, amount + dir))));
    if (running && !ringing) blip(dir > 0 ? 980 : 740, 0.04, 0.12);
  };

  const remaining = nextAt != null && running ? Math.max(0, nextAt - now) : intervalMs;
  const progress = running || ringing ? 1 - remaining / intervalMs : 0;
  const timeLabel = clockOf(remaining, long);
  const state: "IDLE" | "ARMED" | "ALARM" = ringing ? "ALARM" : running ? "ARMED" : "IDLE";
  const ledColor = ringing ? "#FF3B14" : running ? "#A8E063" : "#5B5148";

  const cells = [
    { k: "ELAPSED", v: running && startedAt ? clockOf(now - startedAt, long) : "—" },
    { k: "FIRED", v: fired > 0 ? `${fired}` : "—" },
    { k: "NEXT AT", v: running && nextAt ? wallTime(nextAt) : "—" },
  ];

  const permLabel =
    perm === "granted"
      ? "ON · GRANTED"
      : perm === "denied"
        ? "BLOCKED"
        : perm === "unsupported"
          ? "UNAVAILABLE"
          : "ENABLE";

  return (
    <div className="relative min-h-screen" style={{ paddingBottom: ringing ? 132 : 0 }}>
      {/* ── the darkroom ── */}
      <div className="pointer-events-none fixed inset-0 z-0">
        <img
          src={darkroom}
          alt=""
          aria-hidden
          className="h-full w-full object-cover opacity-55"
          style={{ objectPosition: "76% 45%" }}
        />
        <div
          className="absolute inset-0"
          style={{
            background:
              "radial-gradient(115% 85% at 92% -8%, rgba(255,106,19,.34), rgba(255,106,19,0) 58%), linear-gradient(180deg, rgba(12,11,10,.74) 0%, rgba(12,11,10,.90) 55%, #0C0B0A 100%)",
          }}
        />
      </div>

      {/* ── the room goes red ── */}
      {ringing && (
        <div
          className="flood pointer-events-none fixed inset-0 z-40"
          style={{
            mixBlendMode: "screen",
            background:
              "radial-gradient(120% 78% at 50% 108%, rgba(255,59,20,.92), rgba(255,106,19,.34) 42%, rgba(255,106,19,0) 74%)",
          }}
        />
      )}

      <div className="relative z-10">
        {/* ── header ── */}
        <header className="mx-auto flex max-w-[1240px] items-center justify-between gap-4 px-5 pt-6 sm:px-8">
          <div className="flex items-center gap-3">
            <svg viewBox="0 0 40 40" className="h-9 w-9 shrink-0" aria-hidden>
              <circle cx="20" cy="20" r="18.2" fill="none" stroke="#FF6A13" strokeWidth="1.4" opacity=".85" />
              <path d="M9.5 20.5a10.5 10.5 0 0 1 21 0z" fill="#FF6A13" />
              <path d="M9.5 20.5h21" stroke="#0C0B0A" strokeWidth="1.6" />
              <path d="M20 24.5v6" stroke="#FF6A13" strokeWidth="2.4" strokeLinecap="round" />
              <path d="M14.5 31.5h11" stroke="#FF6A13" strokeWidth="2.4" strokeLinecap="round" />
              <circle cx="20" cy="15.5" r="3" fill="#0C0B0A" />
            </svg>
            <div>
              <div className="text-[13px] font-semibold tracking-[0.3em] text-[#EDE4D8]">SAFE LIGHT</div>
              <div className="engraved mt-0.5">Interval reminder · model 300</div>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <span className="tnum hidden text-[13px] text-[#8A817A] sm:block">{wallTime(wall)}</span>
            <div className="flex items-center gap-2.5 border border-[#2A241E] bg-[#100E0C]/80 px-3 py-2">
              <span
                className={`h-2 w-2 rounded-full ${state !== "IDLE" ? "led-on" : ""}`}
                style={{ background: ledColor, color: ledColor }}
              />
              <span className="engraved" style={{ color: state === "ALARM" ? "#FF6A13" : undefined }}>
                {state}
              </span>
            </div>
          </div>
        </header>

        {/* ── bench ── */}
        <main className="mx-auto grid max-w-[1240px] gap-10 px-5 pt-9 sm:px-8 lg:grid-cols-[1.12fr_0.88fr] lg:gap-14">
          {/* left: voice + dial */}
          <section>
            <h1 className="serif text-[clamp(2.1rem,5vw,3.7rem)] leading-[0.98] text-[#EDE4D8]">
              Every <span className="tnum text-[#FF6A13]">{label}</span>,{" "}
              <em className="italic text-[#FFB067]">without fail.</em>
            </h1>
            <p className="engraved mt-4 max-w-[46ch] leading-[1.9]">
              Hours · minutes · seconds — the interval repeats until you silence it
            </p>

            <div className="relative mx-auto mt-8 w-full max-w-[440px]">
              <Dial
                progress={progress}
                running={running}
                ringing={ringing}
                timeLabel={timeLabel}
                caption={ringing ? "alarm — silence it" : running ? "until next reminder" : "not armed"}
                compact={timeLabel.length > 5}
              />
            </div>

            <div className="mx-auto mt-7 grid max-w-[440px] grid-cols-3 border-y border-[#2A241E]">
              {cells.map((c, i) => (
                <div key={c.k} className={i > 0 ? "border-l border-[#2A241E] px-3 py-3" : "px-3 py-3"}>
                  <div className="engraved">{c.k}</div>
                  <div className="tnum mt-1.5 text-[15px] font-medium text-[#EDE4D8]">{c.v}</div>
                </div>
              ))}
            </div>
          </section>

          {/* right: the control plate */}
          <section className="plate lg:mt-1">
            <img
              src={panel}
              alt=""
              aria-hidden
              className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-55 mix-blend-soft-light"
            />
            <div
              className="pointer-events-none absolute inset-0"
              style={{ background: "linear-gradient(180deg, rgba(0,0,0,.45), rgba(0,0,0,.25) 40%, rgba(0,0,0,.6))" }}
            />
            <span className="screw left-3 top-3" />
            <span className="screw right-3 top-3" />
            <span className="screw bottom-3 left-3" />
            <span className="screw bottom-3 right-3" />

            <div className="relative z-10 p-6 sm:p-7">
              <div className="flex items-baseline justify-between">
                <span className="engraved" style={{ color: "#FFB067" }}>
                  Interval
                </span>
                <span className="engraved">min 1</span>
              </div>

              {/* unit strip */}
              <div className="mt-3 grid grid-cols-3 gap-1 border border-[#2A241E] bg-[#0B0A09] p-1">
                {(["h", "m", "s"] as Unit[]).map((u) => {
                  const on = unit === u;
                  return (
                    <button
                      key={u}
                      type="button"
                      aria-pressed={on}
                      onClick={() => {
                        setUnit(u);
                        if (running && !ringing) blip(880, 0.04, 0.12);
                      }}
                      className={`h-11 text-[12px] font-semibold tracking-[0.18em] transition ${
                        on ? "text-[#14100C]" : "text-[#8A817A] hover:text-[#EDE4D8]"
                      }`}
                      style={
                        on
                          ? {
                              background: "linear-gradient(180deg,#FF8338,#E8560A)",
                              boxShadow: "inset 0 1px 0 rgba(255,255,255,.5), 0 4px 14px rgba(255,106,19,.35)",
                            }
                          : undefined
                      }
                    >
                      {UNIT_LABEL[u]}
                    </button>
                  );
                })}
              </div>

              {/* amount */}
              <div className="mt-5 flex items-center gap-2 sm:gap-3">
                <button
                  type="button"
                  aria-label="Less"
                  onClick={() => step(-1)}
                  className="btn-ghost h-14 w-12 shrink-0 rounded-[3px] text-[22px] leading-none text-[#EDE4D8] sm:w-14"
                >
                  −
                </button>
                <div className="relative flex-1">
                  <input
                    value={amountRaw}
                    inputMode="numeric"
                    aria-label={`Number of ${UNIT_LABEL[unit].toLowerCase()}s`}
                    onChange={(e) => setAmountRaw(e.target.value.replace(/\D/g, "").slice(0, 4))}
                    onBlur={() => setAmountRaw(String(amount))}
                    className="tnum w-full bg-transparent text-center text-[clamp(2.4rem,7vw,3.9rem)] font-bold leading-none text-[#EDE4D8] outline-none"
                  />
                </div>
                <button
                  type="button"
                  aria-label="More"
                  onClick={() => step(1)}
                  className="btn-ghost h-14 w-12 shrink-0 rounded-[3px] text-[22px] leading-none text-[#EDE4D8] sm:w-14"
                >
                  +
                </button>
              </div>
              <div className="engraved mt-1 text-center">type a value · 1 minimum</div>

              {/* presets */}
              <div className="mt-4 flex flex-wrap gap-2">
                {PRESETS[unit].map((v) => {
                  const on = amount === v;
                  return (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setAmountRaw(String(v))}
                      className={`h-8 px-3 text-[12px] transition ${
                        on
                          ? "rounded-[3px] border border-[#FF6A13] bg-[#FF6A13]/12 text-[#FF6A13]"
                          : "btn-ghost rounded-[3px] text-[#8A817A] hover:text-[#EDE4D8]"
                      }`}
                    >
                      {v}
                      {unit === "h" ? "h" : unit === "m" ? "m" : "s"}
                    </button>
                  );
                })}
              </div>

              <p className="serif mt-5 text-[clamp(1.1rem,2.2vw,1.45rem)] leading-snug text-[#FFB067]">
                Remind me every{" "}
                <span className="tnum text-[#EDE4D8]">{label}</span>,{" "}
                <em className="italic">again and again.</em>
              </p>

              <div className="my-5 h-px bg-[#2A241E]" />

              {running ? (
                <button
                  type="button"
                  onClick={stopTimer}
                  className="btn-ghost h-14 w-full rounded-[3px] text-[13px] font-bold tracking-[0.24em] text-[#FFB067]"
                >
                  STOP TIMER
                </button>
              ) : (
                <button
                  type="button"
                  onClick={start}
                  className="btn-lamp h-14 w-full rounded-[3px] text-[13px] font-bold tracking-[0.24em]"
                >
                  START REMINDING
                </button>
              )}
              <p className="engraved mt-3 text-center leading-[1.8]">
                {running
                  ? "alarm repeats every cycle · silence to continue"
                  : "sound + notification on every cycle"}
              </p>

              <button
                type="button"
                onClick={() => {
                  if (ringingRef.current) return;
                  ensureAudio();
                  setVolume(volume);
                  fireRef.current();
                }}
                className="engraved mx-auto mt-3 block border-b border-dashed border-[#5B5148] pb-0.5 transition hover:border-[#FF6A13] hover:text-[#FFB067]"
              >
                run a test alarm
              </button>

              {/* settings */}
              <div className="mt-5 grid gap-3.5 border border-[#2A241E] bg-[#0B0A09]/80 p-4">
                <div className="flex items-center justify-between gap-3">
                  <span className="engraved">Sound</span>
                  <button
                    type="button"
                    aria-pressed={soundOn}
                    onClick={() => {
                      const next = !soundOn;
                      setSoundOn(next);
                      ensureAudio();
                      if (next) blip(1040, 0.06, 0.16);
                      if (!next) stopKlaxon();
                    }}
                    className="flex items-center gap-2.5 text-[12px] tracking-[0.16em]"
                    style={{ color: soundOn ? "#A8E063" : "#8A817A" }}
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${soundOn ? "led-on" : ""}`}
                      style={{ background: soundOn ? "#A8E063" : "#3A322A", color: "#A8E063" }}
                    />
                    {soundOn ? "ON" : "OFF"}
                  </button>
                </div>

                <div className="flex items-center gap-3">
                  <span className="engraved w-[62px] shrink-0">Volume</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={Math.round(volume * 100)}
                    aria-label="Alarm volume"
                    onChange={(e) => setVol(Number(e.target.value) / 100)}
                    className="flex-1"
                    style={{ "--fill": `${Math.round(volume * 100)}%` } as CSSProperties}
                  />
                  <span className="tnum w-9 text-right text-[11px] text-[#8A817A]">
                    {Math.round(volume * 100)}%
                  </span>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <span className="engraved">Notify</span>
                  <button
                    type="button"
                    onClick={() => void askNotify()}
                    disabled={perm !== "default"}
                    className={`h-8 px-3 text-[11px] tracking-[0.16em] transition ${
                      perm === "granted"
                        ? "border border-[#A8E063]/50 text-[#A8E063]"
                        : perm === "default"
                          ? "btn-ghost rounded-[3px] text-[#EDE4D8]"
                          : "border border-[#2A241E] text-[#8A817A]"
                    }`}
                  >
                    {permLabel}
                  </button>
                </div>
              </div>
            </div>
          </section>
        </main>

        {/* ── negatives band + record tape ── */}
        <section className="mt-16">
          <div className="relative h-28 w-full overflow-hidden sm:h-36">
            <img src={filmstrip} alt="" aria-hidden className="h-full w-full object-cover opacity-75" />
            <div
              className="absolute inset-0"
              style={{
                background:
                  "linear-gradient(180deg,#0C0B0A 0%, rgba(12,11,10,.12) 42%, rgba(12,11,10,.82) 100%)",
              }}
            />
          </div>

          <div className="mx-auto -mt-9 max-w-[1040px] px-5 sm:px-8">
            <div className="tape px-5 py-5 sm:px-8">
              <div className="flex items-baseline justify-between border-b border-dashed border-[#16130F]/35 pb-3">
                <span className="engraved" style={{ color: "#6A625B" }}>
                  Reminder record
                </span>
                <span className="tnum text-[11px] tracking-[0.16em]" style={{ color: "#6A625B" }}>
                  {log.length} PRINTED
                </span>
              </div>

              {log.length === 0 ? (
                <div className="py-9 text-center">
                  <p className="serif text-[22px] italic" style={{ color: "#4A413A" }}>
                    The tape is blank yet.
                  </p>
                  <p className="engraved mt-2" style={{ color: "#5B5148" }}>
                    every reminder prints here
                  </p>
                </div>
              ) : (
                <ul className="divide-y divide-[#16130F]/15">
                  {log.map((e) => (
                    <li key={e.id} className="tape-in flex items-center gap-4 py-2.5 text-[13px]">
                      <span className="tnum w-[68px] shrink-0 font-semibold">{wallTime(e.at)}</span>
                      <span className="flex-1 truncate" style={{ color: "#4A413A" }}>
                        every {e.label}
                      </span>
                      <span className="tnum text-[11px]" style={{ color: "#6A625B" }}>
                        #{e.cycle}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </section>

        {/* ── footer ── */}
        <footer className="mx-auto mt-16 max-w-[1240px] px-5 pb-14 sm:px-8">
          <div className="h-px bg-[#2A241E]" />
          <div className="mt-5 grid gap-4 text-[11px] leading-[1.9] text-[#8A817A] sm:grid-cols-3">
            <p className="tracking-[0.14em]">SAFE LIGHT · MODEL 300</p>
            <p>Sound is synthesised in your browser — no audio files are loaded, nothing is fetched.</p>
            <p>
              Notifications need permission and a visible tab. The screen stays awake while armed; the
              interval restarts the moment you silence it.
            </p>
          </div>
        </footer>
      </div>

      <div aria-live="assertive" className="sr-only">
        {ringing ? `Alarm. It has been ${label}.` : ""}
      </div>

      {/* ── the amber bar ── */}
      {ringing && (
        <div
          className="slam fixed inset-x-0 bottom-0 z-50 border-t-2 border-[#14100C]"
          style={{ background: "linear-gradient(180deg,#FF8338,#E8560A)" }}
        >
          <div className="mx-auto flex max-w-[1240px] flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:px-8">
            <div className="min-w-0 text-[#14100C]">
              <div className="engraved" style={{ color: "#7A2E06" }}>
                alarm · reminder #{fired} · {wallTime(wall)}
              </div>
              <div className="mt-1 truncate text-[clamp(1.05rem,2.6vw,1.5rem)] font-bold tracking-tight">
                IT HAS BEEN {label.toUpperCase()}
              </div>
            </div>
            <div className="flex shrink-0 gap-2">
              <button
                type="button"
                onClick={silence}
                autoFocus
                className="h-14 flex-1 rounded-[3px] bg-[#14100C] px-6 text-[13px] font-bold tracking-[0.2em] text-[#FFB067] transition hover:bg-[#241C14] sm:flex-none"
              >
                SILENCE &amp; CONTINUE
              </button>
              <button
                type="button"
                onClick={stopTimer}
                className="h-14 flex-1 rounded-[3px] border border-[#14100C]/60 px-5 text-[13px] font-bold tracking-[0.2em] text-[#14100C] transition hover:bg-[#14100C]/12 sm:flex-none"
              >
                STOP
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
