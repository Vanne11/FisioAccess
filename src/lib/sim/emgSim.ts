/**
 * EMG de superficie sintético de un músculo sano (p. ej. bíceps).
 *
 * Modelo: ruido gaussiano filtrado a la banda del sEMG (~20–250 Hz) cuya
 * amplitud sigue un nivel de activación 0..1 (0 = reposo, 1 = contracción
 * máxima voluntaria). La activación sube/baja con constante de ~120 ms y
 * tiene un leve temblor fisiológico. Se emite ya "procesada" (mV centrados),
 * como la salida del backend (fisio-emg), y la envolvente se calcula con la
 * misma EMA (alpha 0.01 a 860 SPS).
 */
import { gaussian, type SignalSimulator, type SimSample } from "./types";

/** RMS (mV) de la señal a activación máxima */
const MVC_RMS_MV = 1.2;
/** RMS (mV) del ruido de fondo en reposo */
const REST_NOISE_MV = 0.008;
const ENVELOPE_ALPHA = 0.01;

/**
 * Patrón automático cuando nadie dicta el nivel (sin protocolo ni calibración):
 * ciclo de 14 s → reposo, contracción leve, reposo, contracción máxima, reposo.
 */
export function autoCycleLevel(tSec: number): number {
  const c = tSec % 14;
  if (c < 4) return 0;
  if (c < 7) return 0.2;
  if (c < 9) return 0;
  if (c < 11.5) return 1;
  return 0;
}

export class EMGSimulator implements SignalSimulator {
  readonly sampleRate = 860; // ADS1115 a 860 SPS
  private n = 0;
  private act = 0;
  private envelope = 0;
  private tremor = 0;
  // Pasabanda = LP rápido − LP lento
  private lpFast = 0;
  private lpSlow = 0;
  private readonly aFast: number;
  private readonly aSlow: number;
  private readonly bandNorm: number;

  /** @param level nivel de activación objetivo (0..1) en función del tiempo (s) */
  constructor(private readonly level: (tSec: number) => number = autoCycleLevel) {
    const dt = 1 / this.sampleRate;
    this.aFast = 1 - Math.exp(-2 * Math.PI * 250 * dt);
    this.aSlow = 1 - Math.exp(-2 * Math.PI * 20 * dt);
    // Normalizar la banda a RMS 1 midiendo el filtro con ruido blanco
    let sumSq = 0;
    const N = 8000;
    for (let i = 0; i < N; i++) {
      const b = this.band(gaussian());
      if (i >= 500) sumSq += b * b;
    }
    this.bandNorm = 1 / Math.sqrt(sumSq / (N - 500));
  }

  private band(x: number): number {
    this.lpFast += this.aFast * (x - this.lpFast);
    this.lpSlow += this.aSlow * (x - this.lpSlow);
    return this.lpFast - this.lpSlow;
  }

  next(): SimSample {
    const dt = 1 / this.sampleRate;
    const t = this.n * dt;
    this.n++;

    const target = Math.max(0, Math.min(1, this.level(t)));
    const tau = target > this.act ? 0.12 : 0.18; // relajar es algo más lento
    this.act += (target - this.act) * (1 - Math.exp(-dt / tau));

    // Temblor fisiológico: modulación lenta aleatoria (~±10 %)
    this.tremor += 0.02 * (gaussian() - this.tremor);
    const amp = MVC_RMS_MV * this.act * (1 + 0.5 * this.tremor);

    const filtered = this.band(gaussian()) * this.bandNorm * amp + gaussian() * REST_NOISE_MV;
    this.envelope = ENVELOPE_ALPHA * Math.abs(filtered) + (1 - ENVELOPE_ALPHA) * this.envelope;

    return { timestamp_ms: t * 1000, filtered, envelope: this.envelope };
  }
}
