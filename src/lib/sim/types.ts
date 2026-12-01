/**
 * Generadores de señal sintética para probar los monitores sin hardware.
 *
 * Cada simulador produce muestras a su propia frecuencia de muestreo; el hook
 * useSerial los "reproduce" en tiempo real (ver startSimulation).
 */

export interface SimSample {
  timestamp_ms: number;
  /** Señal principal (ECG: valor crudo como el del ADC; EMG: señal filtrada en mV) */
  filtered: number;
  /** Envolvente (solo EMG; 0 en ECG) */
  envelope: number;
}

export interface SignalSimulator {
  readonly sampleRate: number;
  next(): SimSample;
}

/** Normal estándar (Box-Muller). */
export function gaussian(): number {
  let u = 0;
  while (u === 0) u = Math.random();
  const v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
