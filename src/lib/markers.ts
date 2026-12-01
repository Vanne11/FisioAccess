/** Tipos de marcador puntual */
export const POINT_TYPES = ["P", "Q", "R", "S", "T", "U"] as const;
export type PointType = (typeof POINT_TYPES)[number];

/** Tipos de intervalo / segmento */
export const INTERVAL_TYPES = ["PR", "ST", "QT", "RR"] as const;
export type IntervalType = (typeof INTERVAL_TYPES)[number];

export type MarkerToolType = PointType | IntervalType;

export interface PointMarker {
  id: string;
  kind: "point";
  type: PointType;
  timestamp_ms: number;
  /** Puesto por la clasificación automática (se reemplaza al reclasificar) */
  auto?: boolean;
}

export interface IntervalMarker {
  id: string;
  kind: "interval";
  type: IntervalType;
  startMs: number;
  endMs: number;
}

export type ECGMarker = PointMarker | IntervalMarker;

// Colores por tipo de marcador
export const MARKER_COLORS: Record<MarkerToolType, string> = {
  P: "#60a5fa",   // blue
  Q: "#f97316",   // orange
  R: "#ef4444",   // red
  S: "#a855f7",   // purple
  T: "#22c55e",   // green
  U: "#06b6d4",   // cyan
  PR: "#60a5fa",
  ST: "#22c55e",
  QT: "#eab308",  // yellow
  RR: "#ef4444",
};

/** Complejo QRS detectado automaticamente a partir de marcas Q, R, S */
export interface QRSComplex {
  qId: string;
  rId: string;
  sId: string;
  qMs: number;
  rMs: number;
  sMs: number;
  durationMs: number; // S - Q
}

export const QRS_COLOR = "#f59e0b"; // amber

/**
 * Detecta complejos QRS agrupando marcas Q, R, S cercanas.
 * Reglas: Q < R < S, todos dentro de 300ms, cada marca usada una sola vez.
 */
export function detectQRSComplexes(markers: ECGMarker[]): QRSComplex[] {
  const qs = markers
    .filter((m): m is PointMarker => m.kind === "point" && m.type === "Q")
    .sort((a, b) => a.timestamp_ms - b.timestamp_ms);
  const rs = markers
    .filter((m): m is PointMarker => m.kind === "point" && m.type === "R")
    .sort((a, b) => a.timestamp_ms - b.timestamp_ms);
  const ss = markers
    .filter((m): m is PointMarker => m.kind === "point" && m.type === "S")
    .sort((a, b) => a.timestamp_ms - b.timestamp_ms);

  const usedR = new Set<string>();
  const usedS = new Set<string>();
  const complexes: QRSComplex[] = [];

  for (const q of qs) {
    // Buscar la R mas cercana despues de Q (dentro de 200ms)
    const r = rs.find(
      (r) =>
        !usedR.has(r.id) &&
        r.timestamp_ms > q.timestamp_ms &&
        r.timestamp_ms - q.timestamp_ms < 200,
    );
    if (!r) continue;

    // Buscar la S mas cercana despues de R (dentro de 200ms)
    const s = ss.find(
      (s) =>
        !usedS.has(s.id) &&
        s.timestamp_ms > r.timestamp_ms &&
        s.timestamp_ms - r.timestamp_ms < 200,
    );
    if (!s) continue;

    // QRS total debe ser <= 300ms
    const dur = s.timestamp_ms - q.timestamp_ms;
    if (dur > 300) continue;

    usedR.add(r.id);
    usedS.add(s.id);

    complexes.push({
      qId: q.id,
      rId: r.id,
      sId: s.id,
      qMs: q.timestamp_ms,
      rMs: r.timestamp_ms,
      sMs: s.timestamp_ms,
      durationMs: dur,
    });
  }

  return complexes;
}

/**
 * Clasificación automática de ondas P, Q, R, S, T latido a latido.
 *
 * Parte de los picos R ya detectados y busca cada onda en una ventana
 * fisiológica alrededor de R (adulto, ritmo sinusal):
 *   Q: mínimo en los 60 ms previos a R
 *   S: mínimo en los 70 ms posteriores a R
 *   T: máximo entre R+150 ms y R+min(450 ms, 60 % del RR siguiente)
 *   P: máximo entre R−min(280 ms, 40 % del RR previo) y Q−40 ms
 * Se omiten los latidos cuyas ventanas quedan fuera del registro.
 * Es una heurística pensada para trazados normales; en patologías
 * (bloqueos, fibrilación, ondas invertidas) conviene revisar a mano.
 */
export function classifyECGWaves(
  data: { timestamp_ms: number; value: number }[],
  rPeaks: { index: number }[],
): PointMarker[] {
  if (data.length < 20 || rPeaks.length === 0) return [];
  const msPerSample =
    (data[data.length - 1].timestamp_ms - data[0].timestamp_ms) / (data.length - 1);
  if (!(msPerSample > 0)) return [];
  const n = (ms: number) => Math.round(ms / msPerSample);

  const argExt = (from: number, to: number, sign: 1 | -1): number | null => {
    if (from < 0 || to >= data.length || to <= from) return null;
    let best = from;
    for (let i = from + 1; i <= to; i++) {
      if (sign * data[i].value > sign * data[best].value) best = i;
    }
    return best;
  };

  const out: PointMarker[] = [];
  const mk = (type: PointType, i: number): PointMarker => ({
    id: nextMarkerId(),
    kind: "point",
    type,
    timestamp_ms: data[i].timestamp_ms,
    auto: true,
  });

  for (let k = 0; k < rPeaks.length; k++) {
    const r = rPeaks[k].index;
    const rrPrev = k > 0 ? r - rPeaks[k - 1].index : rPeaks[k + 1] ? rPeaks[k + 1].index - r : n(800);
    const rrNext = k < rPeaks.length - 1 ? rPeaks[k + 1].index - r : rrPrev;

    const q = argExt(r - n(60), r - 1, -1);
    const s = argExt(r + 1, r + n(70), -1);
    const t = argExt(r + n(150), r + Math.min(n(450), Math.round(rrNext * 0.6)), 1);
    const p = q !== null ? argExt(r - Math.min(n(280), Math.round(rrPrev * 0.4)), q - n(40), 1) : null;
    if (q === null || s === null || t === null || p === null) continue;

    out.push(mk("P", p), mk("Q", q), mk("R", r), mk("S", s), mk("T", t));
  }
  return out;
}

let _id = 0;
export function nextMarkerId(): string {
  return `m${++_id}`;
}
