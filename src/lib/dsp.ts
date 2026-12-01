/**
 * DSP - Filtros IIR Butterworth de segundo orden (biquad)
 *
 * Transferencia: H(z) = (b0 + b1·z⁻¹ + b2·z⁻²) / (1 + a1·z⁻¹ + a2·z⁻²)
 */

export interface BiquadCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

/** Butterworth pasa-bajos 2do orden */
export function lowpass(fc: number, fs: number): BiquadCoeffs {
  const omega = (2 * Math.PI * fc) / fs;
  const s = Math.sin(omega);
  const c = Math.cos(omega);
  const alpha = s / Math.SQRT2; // Q = 1/√2 para Butterworth
  const a0 = 1 + alpha;
  return {
    b0: (1 - c) / 2 / a0,
    b1: (1 - c) / a0,
    b2: (1 - c) / 2 / a0,
    a1: (-2 * c) / a0,
    a2: (1 - alpha) / a0,
  };
}

/** Butterworth pasa-altos 2do orden */
export function highpass(fc: number, fs: number): BiquadCoeffs {
  const omega = (2 * Math.PI * fc) / fs;
  const s = Math.sin(omega);
  const c = Math.cos(omega);
  const alpha = s / Math.SQRT2;
  const a0 = 1 + alpha;
  return {
    b0: (1 + c) / 2 / a0,
    b1: -(1 + c) / a0,
    b2: (1 + c) / 2 / a0,
    a1: (-2 * c) / a0,
    a2: (1 - alpha) / a0,
  };
}

/** Filtro notch (rechaza-banda) 2do orden */
export function notch(fc: number, fs: number, Q = 30): BiquadCoeffs {
  const omega = (2 * Math.PI * fc) / fs;
  const alpha = Math.sin(omega) / (2 * Q);
  const c = Math.cos(omega);
  const a0 = 1 + alpha;
  return {
    b0: 1 / a0,
    b1: (-2 * c) / a0,
    b2: 1 / a0,
    a1: (-2 * c) / a0,
    a2: (1 - alpha) / a0,
  };
}

/** Aplica un filtro biquad in-place (modifica el array de entrada) */
export function applyBiquadInPlace(values: number[], coeffs: BiquadCoeffs): void {
  const { b0, b1, b2, a1, a2 } = coeffs;
  const n = values.length;
  if (n === 0) return;
  // Arrancar en estado estacionario como si la entrada hubiera valido
  // values[0] desde siempre. Con estado cero, el offset DC del ADC (~2048
  // cuentas) producía un transitorio enorme al inicio del buffer que
  // inflaba la desviación estándar y rompía la detección de picos R.
  const x0 = values[0];
  const den = 1 + a1 + a2;
  const y0 = Math.abs(den) > 1e-12 ? (x0 * (b0 + b1 + b2)) / den : 0;
  let x1 = x0,
    x2 = x0,
    y1 = y0,
    y2 = y0;

  for (let i = 0; i < n; i++) {
    const x = values[i];
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    values[i] = y;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
  }
}

/** Aplica un filtro biquad a un array de valores (crea nuevo array) */
export function applyBiquad(values: number[], coeffs: BiquadCoeffs): number[] {
  const out = values.slice();
  applyBiquadInPlace(out, coeffs);
  return out;
}

export interface FilterConfig {
  notchEnabled: boolean;
  notchFreq: 50 | 60;
  highpassEnabled: boolean;
  highpassFreq: 0.05 | 0.5;
  lowpassEnabled: boolean;
  lowpassFreq: 40 | 150;
}

export const DEFAULT_FILTER_CONFIG: FilterConfig = {
  notchEnabled: true,
  notchFreq: 50,
  highpassEnabled: true,
  highpassFreq: 0.5,
  lowpassEnabled: true,
  lowpassFreq: 40,
};

/** Estima la frecuencia de muestreo a partir de los timestamps */
export function estimateSampleRate(
  timestamps: number[],
  fallback = 80,
): number {
  if (timestamps.length < 10) return fallback;
  const dt =
    (timestamps[timestamps.length - 1] - timestamps[0]) /
    (timestamps.length - 1);
  return dt > 0 ? 1000 / dt : fallback;
}

/**
 * Aplica la cadena de filtros configurada a los valores crudos.
 * El orden es: HP → Notch → LP (clinicamente estandar).
 * Opera sobre una copia unica (1 alloc en vez de 3).
 */
export function applyFilterChain(
  values: number[],
  fs: number,
  config: FilterConfig,
): number[] {
  const out = values.slice(); // unica copia

  if (config.highpassEnabled) {
    applyBiquadInPlace(out, highpass(config.highpassFreq, fs));
  }

  if (config.notchEnabled) {
    applyBiquadInPlace(out, notch(config.notchFreq, fs));
  }

  if (config.lowpassEnabled) {
    applyBiquadInPlace(out, lowpass(config.lowpassFreq, fs));
  }

  return out;
}
