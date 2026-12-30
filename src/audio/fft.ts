/**
 * Fast iterative Radix-2 Cooley-Tukey FFT for real-time audio onset & spectral analysis.
 */
export class Radix2FFT {
  readonly size: number
  private readonly bitRev: Uint32Array
  private readonly cosTable: Float32Array
  private readonly sinTable: Float32Array
  private readonly hannWindow: Float32Array

  constructor(size: number) {
    if ((size & (size - 1)) !== 0) {
      throw new Error(`FFT size must be a power of 2, got ${size}`)
    }
    this.size = size
    this.bitRev = new Uint32Array(size)
    this.cosTable = new Float32Array(size / 2)
    this.sinTable = new Float32Array(size / 2)
    this.hannWindow = new Float32Array(size)

    const bits = Math.log2(size)
    for (let i = 0; i < size; i++) {
      let rev = 0
      let x = i
      for (let b = 0; b < bits; b++) {
        rev = (rev << 1) | (x & 1)
        x >>= 1
      }
      this.bitRev[i] = rev
      this.hannWindow[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (size - 1)))
    }

    for (let i = 0; i < size / 2; i++) {
      const angle = (-2 * Math.PI * i) / size
      this.cosTable[i] = Math.cos(angle)
      this.sinTable[i] = Math.sin(angle)
    }
  }

  /**
   * Computes magnitude spectrum (size / 2 bins) of a real windowed frame.
   */
  computeMagnitude(
    signal: Float32Array,
    offset: number,
    realBuf: Float32Array,
    imagBuf: Float32Array,
    outMag: Float32Array,
  ): void {
    const n = this.size
    const sigLen = signal.length

    for (let i = 0; i < n; i++) {
      const rev = this.bitRev[i]
      const sample = offset + i < sigLen ? signal[offset + i] : 0
      realBuf[rev] = sample * this.hannWindow[i]
      imagBuf[rev] = 0
    }

    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1
      const step = n / len
      for (let i = 0; i < n; i += len) {
        let k = 0
        for (let j = 0; j < half; j++) {
          const cos = this.cosTable[k]
          const sin = this.sinTable[k]
          const idx1 = i + j
          const idx2 = idx1 + half

          const tRe = realBuf[idx2] * cos - imagBuf[idx2] * sin
          const tIm = realBuf[idx2] * sin + imagBuf[idx2] * cos

          realBuf[idx2] = realBuf[idx1] - tRe
          imagBuf[idx2] = imagBuf[idx1] - tIm
          realBuf[idx1] += tRe
          imagBuf[idx1] += tIm

          k += step
        }
      }
    }

    const halfN = n >> 1
    for (let i = 0; i < halfN; i++) {
      const re = realBuf[i]
      const im = imagBuf[i]
      outMag[i] = Math.sqrt(re * re + im * im)
    }
  }
}
