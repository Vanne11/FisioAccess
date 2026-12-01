/**
 * ECG sintético de un adulto sano (derivación II, ritmo sinusal).
 *
 * Cada latido es una suma de gaussianas (P, Q, R, S, T), al estilo ECGSYN
 * (McSharry et al., 2003), con:
 *   - FC media ~72 lpm y arritmia sinusal respiratoria (±4 %, 0.25 Hz)
 *   - intervalo QT que se adapta al RR (escala con √RR, como Bazett)
 *   - deriva de línea base respiratoria y ruido leve
 *
 * Amplitudes en mV; la página convierte a cuentas de ADC con `toRaw` para que
 * la señal recorra el mismo camino (calibración, filtros) que la del AD8232.
 */
import { gaussian, type SignalSimulator, type SimSample } from "./types";

interface Wave {
  /** Amplitud (mV) */
  a: number;
  /** Centro relativo al pico R (s) */
  mu: number;
  /** Ancho antes del centro (s) */
  sigmaL: number;
  /** Ancho después del centro (s) */
  sigmaR: number;
  /** Si el centro escala con √RR (onda T) */
  scalesWithRR?: boolean;
}

const WAVES: Wave[] = [
  { a: 0.15, mu: -0.17, sigmaL: 0.022, sigmaR: 0.022 },               // P
  { a: -0.12, mu: -0.028, sigmaL: 0.009, sigmaR: 0.009 },             // Q
  { a: 1.2, mu: 0, sigmaL: 0.0095, sigmaR: 0.0095 },                  // R
  { a: -0.28, mu: 0.03, sigmaL: 0.010, sigmaR: 0.010 },               // S
  { a: 0.25, mu: 0.27, sigmaL: 0.05, sigmaR: 0.035, scalesWithRR: true }, // T
];

interface Beat {
  /** Instante del pico R (s) */
  tR: number;
  /** RR que precede a este latido (s) */
  rr: number;
  /** Factor de amplitud (modulación respiratoria del eje) */
  gain: number;
}

export interface ECGSimOptions {
  /** Frecuencia cardiaca media (lpm) */
  heartRate?: number;
  /** Conversión mV → valor crudo que emitiría el ADC */
  toRaw?: (mv: number) => number;
}

export class ECGSimulator implements SignalSimulator {
  readonly sampleRate = 250; // igual que firmware/ecg_ad8232
  private n = 0;
  private readonly meanRR: number;
  private readonly toRaw: (mv: number) => number;
  private beats: Beat[] = [];
  private readonly respPhase = Math.random() * 2 * Math.PI;

  constructor(opts: ECGSimOptions = {}) {
    const hr = opts.heartRate ?? 68 + Math.random() * 10;
    this.meanRR = 60 / hr;
    this.toRaw = opts.toRaw ?? ((mv) => mv);
    this.beats.push({ tR: 0.45, rr: this.meanRR, gain: 1 });
  }

  private resp(t: number): number {
    return Math.sin(2 * Math.PI * 0.25 * t + this.respPhase);
  }

  /** Asegura latidos generados hasta t + 1 s y descarta los viejos. */
  private ensureBeats(t: number) {
    let last = this.beats[this.beats.length - 1];
    while (last.tR < t + 1) {
      const rr = this.meanRR * (1 + 0.04 * this.resp(last.tR)) + gaussian() * 0.012 * this.meanRR;
      const tR = last.tR + rr;
      last = { tR, rr, gain: 1 + 0.05 * this.resp(tR) };
      this.beats.push(last);
    }
    while (this.beats.length > 1 && this.beats[0].tR < t - 1.5) this.beats.shift();
  }

  next(): SimSample {
    const t = this.n / this.sampleRate;
    this.n++;
    this.ensureBeats(t);

    let mv = 0;
    for (const b of this.beats) {
      const k = Math.sqrt(b.rr);
      for (const w of WAVES) {
        const center = b.tR + (w.scalesWithRR ? w.mu * k : w.mu);
        const d = t - center;
        const s = d < 0 ? w.sigmaL : w.sigmaR;
        if (Math.abs(d) > 5 * s) continue;
        mv += b.gain * w.a * Math.exp(-(d * d) / (2 * s * s));
      }
    }

    // Deriva de línea base (respiración) + ruido de electrodos
    mv += 0.06 * this.resp(t) + gaussian() * 0.008;

    return { timestamp_ms: t * 1000, filtered: this.toRaw(mv), envelope: 0 };
  }
}
