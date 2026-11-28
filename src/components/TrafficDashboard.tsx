import { useEffect, useRef, useState, useCallback, useMemo } from "react";
import { toast } from "sonner";
import {
  Activity, AlertTriangle, Camera, Car, Gauge, MapPin, Pause, Play,
  Radio, Signal, Sparkles, Upload, Video, Wind, Zap, Bike, Bus, Truck, Users, ShieldAlert,
} from "lucide-react";
import { LineChart, Line, ResponsiveContainer, AreaChart, Area, BarChart, Bar, XAxis, YAxis, Tooltip, PieChart, Pie, Cell } from "recharts";

import { VehicleTracker, SPEED_LIMIT } from "@/lib/traffic/tracker";
import { assessRisk, densityLevel } from "@/lib/traffic/risk";
import { optimiseSignals } from "@/lib/traffic/signal";
import type { Alert, Detection, RiskAssessment, Hotspot } from "@/lib/traffic/types";

const CLASS_COLORS: Record<Detection["class"], string> = {
  car: "#38bdf8",
  motorcycle: "#f472b6",
  bus: "#facc15",
  truck: "#a78bfa",
  person: "#4ade80",
};

const CLASS_ICONS: Record<Detection["class"], typeof Car> = {
  car: Car, motorcycle: Bike, bus: Bus, truck: Truck, person: Users,
};

const SAMPLE_VIDEOS = [
  { label: "Highway (day)", url: "https://storage.googleapis.com/tfjs-models/assets/posenet/traffic_video_1.mp4" },
  { label: "Intersection", url: "https://storage.googleapis.com/gtv-videos-bucket/sample/ForBiggerJoyrides.mp4" },
];

const INITIAL_HOTSPOTS: Hotspot[] = [
  { id: "h1", name: "Junction A-14", lat: 12.97, lng: 77.59, incidents: 42, peakHour: "18:00" },
  { id: "h2", name: "Ring Road x MG", lat: 12.98, lng: 77.61, incidents: 31, peakHour: "09:15" },
  { id: "h3", name: "Airport Flyover", lat: 12.95, lng: 77.65, incidents: 27, peakHour: "20:30" },
  { id: "h4", name: "Silk Board", lat: 12.91, lng: 77.62, incidents: 58, peakHour: "18:45" },
  { id: "h5", name: "Old City Gate", lat: 12.96, lng: 77.57, incidents: 18, peakHour: "07:30" },
];

export default function TrafficDashboard() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const modelRef = useRef<any>(null);
  const trackerRef = useRef(new VehicleTracker());
  const rafRef = useRef<number | null>(null);

  const [modelStatus, setModelStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [running, setRunning] = useState(false);
  const [source, setSource] = useState<"sample" | "upload" | "webcam">("sample");
  const [sampleUrl, setSampleUrl] = useState(SAMPLE_VIDEOS[0].url);
  const [detections, setDetections] = useState<Detection[]>([]);
  const [risk, setRisk] = useState<RiskAssessment | null>(null);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [history, setHistory] = useState<Array<{ t: number; count: number; speed: number; risk: number }>>([]);
  const [signalCycle, setSignalCycle] = useState(0);

  // Load model on mount (client only)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        setModelStatus("loading");
        const [tf, cocoSsd] = await Promise.all([
          import("@tensorflow/tfjs"),
          import("@tensorflow-models/coco-ssd"),
        ]);
        await tf.ready();
        try { await tf.setBackend("webgl"); } catch {}
        const model = await cocoSsd.load({ base: "lite_mobilenet_v2" });
        if (cancelled) return;
        modelRef.current = model;
        setModelStatus("ready");
        toast.success("AI detection model loaded");
      } catch (e) {
        console.error(e);
        setModelStatus("error");
        toast.error("Failed to load detection model");
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Signal rotation
  useEffect(() => {
    const t = setInterval(() => setSignalCycle((c) => (c + 1) % 3), 4000);
    return () => clearInterval(t);
  }, []);

  // Detection loop
  const step = useCallback(async () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    const model = modelRef.current;
    if (!video || !canvas || !model || video.paused || video.ended) {
      rafRef.current = requestAnimationFrame(step);
      return;
    }
    const w = video.videoWidth, h = video.videoHeight;
    if (!w || !h) { rafRef.current = requestAnimationFrame(step); return; }
    if (canvas.width !== w) { canvas.width = w; canvas.height = h; }

    try {
      const preds = await model.detect(video, 20, 0.4);
      const tracked = trackerRef.current.update(
        preds.map((p: any) => ({ class: p.class, score: p.score, bbox: p.bbox as [number, number, number, number] })),
      );
      draw(canvas, tracked);
      setDetections(tracked);
      const r = assessRisk(tracked);
      setRisk(r);

      // history sample every ~1s
      setHistory((h0) => {
        const now = Date.now();
        if (h0.length && now - h0[h0.length - 1].t < 900) return h0;
        const speeds = tracked.filter((d) => d.class !== "person").map((d) => d.speedKmh);
        const avg = speeds.length ? speeds.reduce((a, b) => a + b, 0) / speeds.length : 0;
        return [...h0.slice(-40), { t: now, count: tracked.length, speed: Math.round(avg), risk: r.percent }];
      });

      // Alerts
      const newAlerts: Alert[] = [];
      if (r.level === "Critical") newAlerts.push({ id: crypto.randomUUID(), time: Date.now(), kind: "risk", message: `Critical accident risk ${r.percent}%`, severity: "critical" });
      const os = tracked.filter((t) => t.overspeed);
      if (os.length) newAlerts.push({ id: crypto.randomUUID(), time: Date.now(), kind: "overspeed", message: `${os.length} vehicle(s) overspeeding`, severity: "warning" });
      if (newAlerts.length) setAlerts((a) => [...newAlerts, ...a].slice(0, 30));
    } catch (e) {
      console.error(e);
    }
    rafRef.current = requestAnimationFrame(step);
  }, []);

  useEffect(() => {
    if (running && modelStatus === "ready") {
      rafRef.current = requestAnimationFrame(step);
    }
    return () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); };
  }, [running, modelStatus, step]);

  const handleStart = async () => {
    const video = videoRef.current;
    if (!video || modelStatus !== "ready") return;
    trackerRef.current.reset();

    try {
      if (source === "webcam") {
        const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        video.srcObject = stream;
        video.src = "";
      } else {
        (video as any).srcObject = null;
        video.src = source === "sample" ? sampleUrl : video.src;
        video.crossOrigin = "anonymous";
        video.loop = true;
      }
      await video.play();
      setRunning(true);
    } catch (e) {
      console.error(e);
      toast.error("Could not start video source");
    }
  };

  const handleStop = () => {
    const video = videoRef.current;
    if (video) {
      video.pause();
      const stream = video.srcObject as MediaStream | null;
      stream?.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
    }
    setRunning(false);
  };

  const handleUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f || !videoRef.current) return;
    const url = URL.createObjectURL(f);
    videoRef.current.src = url;
    setSource("upload");
    toast.success(`Loaded ${f.name}`);
  };

  // Aggregates
  const counts = useMemo(() => {
    const c = { car: 0, motorcycle: 0, bus: 0, truck: 0, person: 0 } as Record<Detection["class"], number>;
    detections.forEach((d) => (c[d.class]++));
    return c;
  }, [detections]);

  const vehicleCount = counts.car + counts.motorcycle + counts.bus + counts.truck;
  const avgSpeed = useMemo(() => {
    const s = detections.filter((d) => d.class !== "person").map((d) => d.speedKmh);
    return s.length ? Math.round(s.reduce((a, b) => a + b, 0) / s.length) : 0;
  }, [detections]);
  const density = densityLevel(vehicleCount);

  const signals = useMemo(() => {
    // Fake secondary approaches based on live count to demonstrate optimisation.
    const primary = vehicleCount;
    return optimiseSignals(
      [
        { name: "Road A (Live)", vehicles: primary },
        { name: "Road B", vehicles: Math.max(4, Math.round(primary * 0.4) + 5) },
        { name: "Road C", vehicles: Math.max(2, Math.round(primary * 0.2) + 3) },
      ],
      signalCycle,
    );
  }, [vehicleCount, signalCycle]);

  return (
    <div className="min-h-screen grid-bg pb-16">
      <Header modelStatus={modelStatus} running={running} vehicleCount={vehicleCount} />

      <div className="mx-auto max-w-[1440px] px-6 mt-6 grid grid-cols-12 gap-5">
        {/* Live video + KPIs */}
        <section className="col-span-12 xl:col-span-8 space-y-5">
          <div className="panel p-4">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <div className="relative">
                  <span className={`inline-block w-2.5 h-2.5 rounded-full ${running ? "bg-[var(--color-success)]" : "bg-muted-foreground"}`} />
                  {running && <span className="absolute inset-0 rounded-full bg-[var(--color-success)] animate-ping opacity-60" />}
                </div>
                <h2 className="text-sm font-medium tracking-wide uppercase text-muted-foreground">
                  Live Feed · {source === "webcam" ? "Webcam" : source === "upload" ? "Uploaded" : "Sample"}
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  className="bg-input text-sm rounded-md px-2 py-1.5 border border-border"
                  value={source}
                  onChange={(e) => setSource(e.target.value as any)}
                >
                  <option value="sample">Sample video</option>
                  <option value="upload">Upload file</option>
                  <option value="webcam">Webcam</option>
                </select>
                {source === "sample" && (
                  <select
                    className="bg-input text-sm rounded-md px-2 py-1.5 border border-border max-w-[180px]"
                    value={sampleUrl}
                    onChange={(e) => setSampleUrl(e.target.value)}
                  >
                    {SAMPLE_VIDEOS.map((s) => <option key={s.url} value={s.url}>{s.label}</option>)}
                  </select>
                )}
                {source === "upload" && (
                  <label className="cursor-pointer inline-flex items-center gap-1.5 text-sm bg-secondary hover:bg-secondary/70 rounded-md px-3 py-1.5">
                    <Upload className="w-4 h-4" /> File
                    <input type="file" accept="video/*" className="hidden" onChange={handleUpload} />
                  </label>
                )}
                {!running ? (
                  <button
                    onClick={handleStart}
                    disabled={modelStatus !== "ready"}
                    className="inline-flex items-center gap-1.5 text-sm rounded-md px-3 py-1.5 bg-primary text-primary-foreground hover:opacity-90 disabled:opacity-40 glow-primary font-medium"
                  >
                    <Play className="w-4 h-4" /> {modelStatus === "loading" ? "Loading AI…" : "Start"}
                  </button>
                ) : (
                  <button
                    onClick={handleStop}
                    className="inline-flex items-center gap-1.5 text-sm rounded-md px-3 py-1.5 bg-destructive text-destructive-foreground hover:opacity-90"
                  >
                    <Pause className="w-4 h-4" /> Stop
                  </button>
                )}
              </div>
            </div>

            <div className="relative rounded-lg overflow-hidden bg-black aspect-video border border-border">
              <video ref={videoRef} playsInline muted className="w-full h-full object-contain" />
              <canvas ref={canvasRef} className="absolute inset-0 w-full h-full pointer-events-none" />
              {!running && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/60">
                  <div className="text-center">
                    <Video className="w-10 h-10 mx-auto mb-2 text-primary" />
                    <p className="text-sm text-muted-foreground">
                      {modelStatus === "ready" ? "Press Start to begin AI monitoring" : modelStatus === "loading" ? "Loading YOLO-lite model…" : modelStatus === "error" ? "Model failed to load" : "Initializing…"}
                    </p>
                  </div>
                </div>
              )}
              {risk && running && (
                <div className={`absolute top-3 right-3 rounded-md px-3 py-1.5 text-xs font-medium ${
                  risk.level === "Critical" ? "bg-[var(--color-critical)] text-white pulse-critical" :
                  risk.level === "High" ? "bg-[var(--color-warning)] text-black" :
                  risk.level === "Medium" ? "bg-[var(--color-info)] text-black" :
                  "bg-[var(--color-success)] text-black"
                }`}>
                  Risk: {risk.percent}% · {risk.level}
                </div>
              )}
            </div>
          </div>

          {/* KPI row */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <Kpi icon={Car} label="Vehicles" value={vehicleCount} accent="var(--color-primary)" />
            <Kpi icon={Gauge} label="Avg Speed" value={`${avgSpeed} km/h`} accent="var(--color-info)" sub={avgSpeed > SPEED_LIMIT ? "Above limit" : "Normal"} />
            <Kpi icon={Activity} label="Density" value={density.label} accent={density.color} />
            <Kpi icon={ShieldAlert} label="Accident Risk" value={`${risk?.percent ?? 0}%`} accent={
              risk?.level === "Critical" ? "var(--color-critical)" :
              risk?.level === "High" ? "var(--color-warning)" :
              risk?.level === "Medium" ? "var(--color-info)" : "var(--color-success)"
            } sub={risk?.level ?? "Safe"} />
          </div>

          {/* Class breakdown */}
          <div className="panel p-4">
            <SectionHeader icon={Radio} title="Vehicle Class Distribution" />
            <div className="grid grid-cols-5 gap-3 mt-3">
              {(Object.keys(counts) as Detection["class"][]).map((k) => {
                const Icon = CLASS_ICONS[k];
                return (
                  <div key={k} className="rounded-lg bg-secondary/40 border border-border p-3">
                    <div className="flex items-center gap-2 text-xs uppercase tracking-wide text-muted-foreground">
                      <Icon className="w-3.5 h-3.5" style={{ color: CLASS_COLORS[k] }} />
                      {k}
                    </div>
                    <div className="mt-1 text-2xl font-display font-semibold count-anim" key={counts[k]}>{counts[k]}</div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Timeline chart */}
          <div className="panel p-4">
            <SectionHeader icon={Activity} title="Live Analytics (last 40s)" />
            <div className="h-52 mt-3">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={history.map((h, i) => ({ ...h, i }))}>
                  <defs>
                    <linearGradient id="g1" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--color-primary)" stopOpacity={0.6} />
                      <stop offset="100%" stopColor="var(--color-primary)" stopOpacity={0} />
                    </linearGradient>
                    <linearGradient id="g2" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--color-critical)" stopOpacity={0.5} />
                      <stop offset="100%" stopColor="var(--color-critical)" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <XAxis dataKey="i" hide />
                  <YAxis hide />
                  <Tooltip contentStyle={{ background: "var(--color-popover)", border: "1px solid var(--color-border)", borderRadius: 8 }} />
                  <Area type="monotone" dataKey="count" stroke="var(--color-primary)" fill="url(#g1)" name="Vehicles" />
                  <Area type="monotone" dataKey="risk" stroke="var(--color-critical)" fill="url(#g2)" name="Risk %" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        </section>

        {/* Right column */}
        <aside className="col-span-12 xl:col-span-4 space-y-5">
          <RiskPanel risk={risk} />
          <RecommendationsPanel risk={risk} />
          <SignalPanel signals={signals} />
          <AlertsPanel alerts={alerts} />
        </aside>

        {/* Bottom sections */}
        <section className="col-span-12 xl:col-span-7 space-y-5">
          <HotspotPanel hotspots={INITIAL_HOTSPOTS} />
        </section>
        <section className="col-span-12 xl:col-span-5 space-y-5">
          <ReportPanel history={history} counts={counts} avgSpeed={avgSpeed} risk={risk} />
        </section>
      </div>
    </div>
  );
}

/* ---------- Sub-components ---------- */

function Header({ modelStatus, running, vehicleCount }: { modelStatus: string; running: boolean; vehicleCount: number }) {
  const time = useLiveTime();
  return (
    <header className="sticky top-0 z-30 border-b border-border/70 backdrop-blur-md bg-background/70">
      <div className="mx-auto max-w-[1440px] px-6 py-3 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-primary/20 border border-primary/40 flex items-center justify-center glow-primary">
            <Sparkles className="w-5 h-5 text-primary" />
          </div>
          <div>
            <h1 className="text-base font-display font-semibold tracking-tight">Neural Traffic Ops</h1>
            <p className="text-[11px] text-muted-foreground uppercase tracking-widest">AI Monitoring & Accident Prediction</p>
          </div>
        </div>
        <div className="flex items-center gap-4 text-xs">
          <StatusPill dot={modelStatus === "ready" ? "bg-[var(--color-success)]" : modelStatus === "loading" ? "bg-[var(--color-warning)]" : "bg-destructive"} label={`Model: ${modelStatus}`} />
          <StatusPill dot={running ? "bg-[var(--color-success)]" : "bg-muted-foreground"} label={running ? "Streaming" : "Idle"} />
          <div className="hidden md:flex items-center gap-2 text-muted-foreground">
            <Radio className="w-3.5 h-3.5 text-primary" />
            <span className="font-mono">{vehicleCount} tracked</span>
          </div>
          <div className="hidden md:block font-mono text-muted-foreground">{time}</div>
        </div>
      </div>
    </header>
  );
}

function useLiveTime() {
  const [t, setT] = useState(() => new Date().toLocaleTimeString());
  useEffect(() => {
    const i = setInterval(() => setT(new Date().toLocaleTimeString()), 1000);
    return () => clearInterval(i);
  }, []);
  return t;
}

function StatusPill({ dot, label }: { dot: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-secondary/40 px-2.5 py-1">
      <span className={`inline-block w-1.5 h-1.5 rounded-full ${dot}`} />
      {label}
    </span>
  );
}

function SectionHeader({ icon: Icon, title, right }: { icon: any; title: string; right?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between">
      <div className="flex items-center gap-2">
        <Icon className="w-4 h-4 text-primary" />
        <h3 className="text-sm font-medium tracking-wide uppercase text-muted-foreground">{title}</h3>
      </div>
      {right}
    </div>
  );
}

function Kpi({ icon: Icon, label, value, sub, accent }: { icon: any; label: string; value: React.ReactNode; sub?: string; accent: string }) {
  return (
    <div className="panel p-4 relative overflow-hidden">
      <div className="absolute -right-4 -top-4 w-24 h-24 rounded-full opacity-20 blur-2xl" style={{ background: accent }} />
      <div className="flex items-center gap-2 text-xs text-muted-foreground uppercase tracking-wider">
        <Icon className="w-3.5 h-3.5" style={{ color: accent }} />{label}
      </div>
      <div className="mt-2 text-3xl font-display font-semibold count-anim" key={String(value)}>{value}</div>
      {sub && <div className="mt-1 text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}

function draw(canvas: HTMLCanvasElement, dets: Detection[]) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (const d of dets) {
    const [x, y, w, h] = d.bbox;
    const color = d.overspeed ? "#ef4444" : CLASS_COLORS[d.class];
    ctx.lineWidth = 2;
    ctx.strokeStyle = color;
    ctx.strokeRect(x, y, w, h);
    // Corner accents
    ctx.beginPath();
    const c = 12;
    ctx.moveTo(x, y + c); ctx.lineTo(x, y); ctx.lineTo(x + c, y);
    ctx.moveTo(x + w - c, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + c);
    ctx.moveTo(x, y + h - c); ctx.lineTo(x, y + h); ctx.lineTo(x + c, y + h);
    ctx.moveTo(x + w - c, y + h); ctx.lineTo(x + w, y + h); ctx.lineTo(x + w, y + h - c);
    ctx.lineWidth = 3;
    ctx.stroke();

    const label = `#${d.id} ${d.class} ${d.speedKmh}km/h ${Math.round(d.score * 100)}%`;
    ctx.font = "600 12px 'Inter', sans-serif";
    const tw = ctx.measureText(label).width + 10;
    ctx.fillStyle = color;
    ctx.fillRect(x, y - 20, tw, 20);
    ctx.fillStyle = "#0b0f1a";
    ctx.fillText(label, x + 5, y - 6);
  }
}

/* ------ Right column panels ------ */
function RiskPanel({ risk }: { risk: RiskAssessment | null }) {
  const data = risk ? [
    { name: "Speed", value: risk.contribution.speed, color: "var(--color-chart-1)" },
    { name: "Distance", value: risk.contribution.distance, color: "var(--color-chart-2)" },
    { name: "Braking", value: risk.contribution.braking, color: "var(--color-chart-3)" },
    { name: "Congestion", value: risk.contribution.congestion, color: "var(--color-chart-4)" },
    { name: "Wrong-way", value: risk.contribution.wrongWay, color: "var(--color-chart-5)" },
  ].filter((d) => d.value > 0) : [];
  return (
    <div className="panel p-4">
      <SectionHeader icon={ShieldAlert} title="Explainable AI Risk" />
      {!risk ? (
        <p className="mt-4 text-sm text-muted-foreground">Start the stream to compute risk.</p>
      ) : (
        <>
          <div className="mt-3 flex items-center justify-between">
            <div>
              <div className="text-4xl font-display font-semibold">{risk.percent}%</div>
              <div className={`text-xs uppercase tracking-widest mt-1 ${
                risk.level === "Critical" ? "text-[var(--color-critical)]" :
                risk.level === "High" ? "text-[var(--color-warning)]" :
                risk.level === "Medium" ? "text-[var(--color-info)]" : "text-[var(--color-success)]"
              }`}>{risk.level}</div>
            </div>
            <div className="w-28 h-28">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={data.length ? data : [{ name: "n/a", value: 1, color: "var(--color-muted)" }]} dataKey="value" innerRadius={30} outerRadius={50} stroke="none">
                    {(data.length ? data : [{ color: "var(--color-muted)" }]).map((d, i) => <Cell key={i} fill={d.color} />)}
                  </Pie>
                </PieChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="mt-3">
            <div className="text-xs uppercase tracking-widest text-muted-foreground mb-1.5">Why</div>
            <ul className="space-y-1 text-sm">
              {risk.reasons.map((r, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-primary mt-1.5" /> {r}
                </li>
              ))}
            </ul>
          </div>

          <div className="mt-3 space-y-1.5">
            {data.map((d) => (
              <div key={d.name} className="flex items-center gap-2 text-xs">
                <div className="w-20 text-muted-foreground">{d.name}</div>
                <div className="flex-1 h-1.5 bg-secondary rounded-full overflow-hidden">
                  <div className="h-full rounded-full" style={{ width: `${d.value}%`, background: d.color }} />
                </div>
                <div className="w-10 text-right font-mono">{d.value}%</div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function RecommendationsPanel({ risk }: { risk: RiskAssessment | null }) {
  return (
    <div className="panel p-4">
      <SectionHeader icon={Sparkles} title="AI Prevention Actions" />
      <ul className="mt-3 space-y-2 text-sm">
        {(risk?.recommendations ?? ["Waiting for live data…"]).map((r, i) => (
          <li key={i} className="flex items-start gap-2 rounded-md bg-secondary/40 border border-border px-3 py-2">
            <Zap className="w-4 h-4 text-[var(--color-warning)] mt-0.5" />
            <span>{r}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function SignalPanel({ signals }: { signals: ReturnType<typeof optimiseSignals> }) {
  return (
    <div className="panel p-4">
      <SectionHeader icon={Signal} title="Smart Signal Optimiser" />
      <div className="mt-3 space-y-2.5">
        {signals.map((s) => (
          <div key={s.name} className="flex items-center gap-3 rounded-md bg-secondary/40 border border-border px-3 py-2">
            <div className="flex flex-col gap-1">
              <span className={`w-3 h-3 rounded-full ${s.state === "red" ? "bg-[var(--color-critical)]" : "bg-muted/50"} ${s.state === "red" ? "signal-blink" : ""}`} />
              <span className={`w-3 h-3 rounded-full ${s.state === "yellow" ? "bg-[var(--color-warning)]" : "bg-muted/50"}`} />
              <span className={`w-3 h-3 rounded-full ${s.state === "green" ? "bg-[var(--color-success)]" : "bg-muted/50"}`} />
            </div>
            <div className="flex-1">
              <div className="text-sm font-medium">{s.name}</div>
              <div className="text-[11px] text-muted-foreground uppercase tracking-widest font-mono">{s.vehicles} veh · {s.green}s green</div>
            </div>
            <div className="text-xs font-mono uppercase text-muted-foreground">{s.state}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function AlertsPanel({ alerts }: { alerts: Alert[] }) {
  return (
    <div className="panel p-4">
      <SectionHeader icon={AlertTriangle} title="Recent Alerts" right={<span className="text-xs text-muted-foreground font-mono">{alerts.length}</span>} />
      <div className="mt-3 max-h-64 overflow-y-auto space-y-1.5 pr-1">
        {alerts.length === 0 && <p className="text-sm text-muted-foreground">No alerts yet.</p>}
        {alerts.map((a) => (
          <div key={a.id} className={`flex items-center gap-2 rounded-md px-2.5 py-1.5 border text-xs ${
            a.severity === "critical" ? "border-[var(--color-critical)]/50 bg-[var(--color-critical)]/10" :
            a.severity === "warning" ? "border-[var(--color-warning)]/50 bg-[var(--color-warning)]/10" :
            "border-border bg-secondary/40"
          }`}>
            <Wind className="w-3.5 h-3.5 opacity-70" />
            <span className="flex-1">{a.message}</span>
            <span className="font-mono opacity-60">{new Date(a.time).toLocaleTimeString()}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function HotspotPanel({ hotspots }: { hotspots: Hotspot[] }) {
  const max = Math.max(...hotspots.map((h) => h.incidents));
  // Simple SVG scatter "heatmap" from lat/lng (no external map dep)
  const lats = hotspots.map((h) => h.lat), lngs = hotspots.map((h) => h.lng);
  const minLat = Math.min(...lats), maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs), maxLng = Math.max(...lngs);
  const pad = 0.02;
  const toXY = (lat: number, lng: number) => ({
    x: ((lng - (minLng - pad)) / ((maxLng + pad) - (minLng - pad))) * 100,
    y: 100 - ((lat - (minLat - pad)) / ((maxLat + pad) - (minLat - pad))) * 100,
  });

  return (
    <div className="panel p-4">
      <SectionHeader icon={MapPin} title="Accident Hotspots" />
      <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="relative rounded-lg border border-border bg-black/40 aspect-[4/3] overflow-hidden">
          <div className="absolute inset-0 opacity-40" style={{
            backgroundImage: "linear-gradient(oklch(1 0 0 / 5%) 1px, transparent 1px), linear-gradient(90deg, oklch(1 0 0 / 5%) 1px, transparent 1px)",
            backgroundSize: "24px 24px",
          }} />
          <svg viewBox="0 0 100 100" className="absolute inset-0 w-full h-full">
            {hotspots.map((h) => {
              const { x, y } = toXY(h.lat, h.lng);
              const intensity = h.incidents / max;
              const r = 2 + intensity * 5;
              return (
                <g key={h.id}>
                  <circle cx={x} cy={y} r={r * 2} fill="var(--color-critical)" opacity={0.15 * intensity} />
                  <circle cx={x} cy={y} r={r} fill="var(--color-critical)" opacity={0.4 + intensity * 0.6} />
                  <text x={x + r + 1} y={y + 1} fontSize="2.4" fill="var(--color-foreground)">{h.name}</text>
                </g>
              );
            })}
          </svg>
        </div>
        <div className="space-y-2">
          {[...hotspots].sort((a, b) => b.incidents - a.incidents).map((h) => (
            <div key={h.id} className="flex items-center gap-3 rounded-md bg-secondary/40 border border-border px-3 py-2">
              <div className="w-10 h-10 rounded-md bg-[var(--color-critical)]/20 border border-[var(--color-critical)]/40 flex items-center justify-center">
                <MapPin className="w-4 h-4 text-[var(--color-critical)]" />
              </div>
              <div className="flex-1">
                <div className="text-sm font-medium">{h.name}</div>
                <div className="text-[11px] text-muted-foreground uppercase tracking-widest font-mono">Peak {h.peakHour}</div>
              </div>
              <div className="text-right">
                <div className="text-lg font-display">{h.incidents}</div>
                <div className="text-[10px] text-muted-foreground uppercase">incidents</div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function ReportPanel({ history, counts, avgSpeed, risk }: {
  history: Array<{ t: number; count: number; speed: number; risk: number }>;
  counts: Record<Detection["class"], number>; avgSpeed: number; risk: RiskAssessment | null;
}) {
  const peak = history.reduce((m, h) => (h.count > m ? h.count : m), 0);
  const highRiskCount = history.filter((h) => h.risk >= 75).length;
  const barData = (Object.keys(counts) as Detection["class"][]).map((k) => ({ name: k, value: counts[k], color: CLASS_COLORS[k] }));
  return (
    <div className="panel p-4">
      <SectionHeader icon={Camera} title="Session Report" right={
        <button
          onClick={() => downloadReport({ history, counts, avgSpeed, risk })}
          className="text-xs px-2 py-1 rounded-md bg-primary/20 border border-primary/40 text-primary hover:bg-primary/30"
        >Export JSON</button>
      } />
      <div className="mt-3 grid grid-cols-3 gap-2 text-center">
        <MiniStat label="Peak Vehicles" value={peak} />
        <MiniStat label="High-Risk Windows" value={highRiskCount} />
        <MiniStat label="Avg Speed" value={`${avgSpeed} km/h`} />
      </div>
      <div className="h-40 mt-3">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={barData}>
            <XAxis dataKey="name" stroke="var(--color-muted-foreground)" fontSize={11} />
            <YAxis stroke="var(--color-muted-foreground)" fontSize={11} />
            <Tooltip contentStyle={{ background: "var(--color-popover)", border: "1px solid var(--color-border)", borderRadius: 8 }} />
            <Bar dataKey="value" radius={[6, 6, 0, 0]}>
              {barData.map((d, i) => <Cell key={i} fill={d.color} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="h-32 mt-2">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={history}>
            <XAxis dataKey="t" hide />
            <YAxis hide />
            <Tooltip contentStyle={{ background: "var(--color-popover)", border: "1px solid var(--color-border)", borderRadius: 8 }} labelFormatter={(v) => new Date(v).toLocaleTimeString()} />
            <Line dataKey="speed" stroke="var(--color-info)" dot={false} strokeWidth={2} name="Speed" />
            <Line dataKey="risk" stroke="var(--color-critical)" dot={false} strokeWidth={2} name="Risk" />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-md bg-secondary/40 border border-border py-2">
      <div className="text-xl font-display">{value}</div>
      <div className="text-[10px] uppercase tracking-widest text-muted-foreground">{label}</div>
    </div>
  );
}

function downloadReport(payload: unknown) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = `traffic-report-${Date.now()}.json`; a.click();
  URL.revokeObjectURL(url);
  toast.success("Report exported");
}
