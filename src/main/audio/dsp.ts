/**
 * Local audio DSP used for waveform-independent analysis.
 *
 * Everything here is deterministic, offline and free of native dependencies.
 * It works on a mono Float32Array at a known sample rate. The results are
 * estimates: each one carries a confidence value and the version number of
 * the analysis engine (see ANALYSIS_VERSION).
 */

export const ANALYSIS_VERSION = 1

export interface PcmAnalysisResult {
  bpm: number | null
  bpmConfidence: number | null
  estimatedKey: string | null
  keyConfidence: number | null
  instrument: string
  instrumentConfidence: number
  sampleType: 'loop' | 'one_shot' | 'midi' | 'unknown'
  rootNote: string | null
  loudnessLufs: number | null
  peakDb: number | null
  spectralCentroid: number | null
  spectralRolloff: number | null
  spectralFlatness: number | null
  zeroCrossingRate: number | null
  stereoWidth: number | null
  isLoop: boolean
  transientCount: number
  onsetStrength: number
}

export interface TransientResult {
  times: number[]
  strengths: number[]
}

export interface PcmAnalysisOptions {
  stereoWidth?: number | null
  /** Skip the loudness-dependent parts for test speed if needed. */
  maxAnalysisSeconds?: number
}

// ---------------------------------------------------------------------------
// FFT (iterative radix-2)
// ---------------------------------------------------------------------------

export function fftInPlace(re: Float64Array, im: Float64Array): void {
  const n = re.length
  if (n <= 1) return
  if ((n & (n - 1)) !== 0) throw new Error('FFT size must be a power of two')

  // Bit-reversal permutation
  let j = 0
  for (let i = 1; i < n; i += 1) {
    let bit = n >> 1
    for (; (j & bit) !== 0; bit >>= 1) {
      j ^= bit
    }
    j ^= bit
    if (i < j) {
      const tr = re[i]!
      re[i] = re[j]!
      re[j] = tr
      const ti = im[i]!
      im[i] = im[j]!
      im[j] = ti
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const angle = (-2 * Math.PI) / len
    const wRe = Math.cos(angle)
    const wIm = Math.sin(angle)
    const half = len >> 1
    for (let i = 0; i < n; i += len) {
      let curRe = 1
      let curIm = 0
      for (let k = 0; k < half; k += 1) {
        const u = i + k
        const v = u + half
        const vr = re[v]! * curRe - im[v]! * curIm
        const vi = re[v]! * curIm + im[v]! * curRe
        re[v] = re[u]! - vr
        im[v] = im[u]! - vi
        re[u] = re[u]! + vr
        im[u] = im[u]! + vi
        const nextRe = curRe * wRe - curIm * wIm
        curIm = curRe * wIm + curIm * wRe
        curRe = nextRe
      }
    }
  }
}

function hannWindow(size: number): Float64Array {
  const win = new Float64Array(size)
  for (let i = 0; i < size; i += 1) {
    win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (size - 1)))
  }
  return win
}

// ---------------------------------------------------------------------------
// Basic measurements
// ---------------------------------------------------------------------------

export function computePeakDb(mono: Float32Array): number {
  let peak = 0
  for (let i = 0; i < mono.length; i += 1) {
    const v = Math.abs(mono[i]!)
    if (v > peak) peak = v
  }
  return peak > 0 ? 20 * Math.log10(peak) : -96
}

/** Approximate integrated loudness using RMS in dBFS (labelled as LUFX approx). */
export function computeRmsDb(mono: Float32Array): number {
  if (mono.length === 0) return -96
  let sum = 0
  for (let i = 0; i < mono.length; i += 1) {
    const v = mono[i]!
    sum += v * v
  }
  const rms = Math.sqrt(sum / mono.length)
  return rms > 0 ? 20 * Math.log10(rms) : -96
}

export function computeZeroCrossingRate(mono: Float32Array): number {
  if (mono.length < 2) return 0
  let crossings = 0
  for (let i = 1; i < mono.length; i += 1) {
    if ((mono[i - 1]! >= 0 && mono[i]! < 0) || (mono[i - 1]! < 0 && mono[i]! >= 0)) crossings += 1
  }
  return crossings / (mono.length - 1)
}

export function computeStereoWidthFromEnergy(midEnergy: number, sideEnergy: number): number | null {
  if (midEnergy + sideEnergy <= 0) return null
  const ratio = Math.sqrt(sideEnergy / (midEnergy + sideEnergy))
  return Math.max(0, Math.min(1, ratio))
}

// ---------------------------------------------------------------------------
// Onset envelope, BPM, transients
// ---------------------------------------------------------------------------

const ENVELOPE_RATE = 100

/** RMS energy envelope at 100 Hz plus half-wave rectified onset strength. */
export function onsetEnvelope(mono: Float32Array, sampleRate: number): { rate: number; energy: Float32Array; onset: Float32Array } {
  const hop = Math.max(1, Math.round(sampleRate / ENVELOPE_RATE))
  const frames = Math.floor(mono.length / hop)
  const energy = new Float32Array(frames)
  for (let f = 0; f < frames; f += 1) {
    let sum = 0
    const start = f * hop
    for (let i = 0; i < hop; i += 1) {
      const v = mono[start + i]!
      sum += v * v
    }
    energy[f] = Math.sqrt(sum / hop)
  }
  // Normalise energy to remove level dependence
  let max = 0
  for (let i = 0; i < frames; i += 1) max = Math.max(max, energy[i]!)
  const norm = max > 0 ? 1 / max : 1
  const onset = new Float32Array(frames)
  const smooth = new Float32Array(frames)
  let prev = 0
  for (let i = 0; i < frames; i += 1) {
    const cur = energy[i]! * norm
    smooth[i] = cur
    const diff = cur - prev
    onset[i] = diff > 0 ? diff : 0
    prev = cur
  }
  // Log-compress the onset envelope for robust autocorrelation
  for (let i = 0; i < frames; i += 1) {
    onset[i] = Math.log1p(onset[i]! * 10)
  }
  const rate = sampleRate / hop
  return { rate, energy: smooth, onset }
}

export interface BpmEstimate {
  bpm: number | null
  confidence: number | null
  onsetStrength: number
}

export function estimateBpm(mono: Float32Array, sampleRate: number, durationSec: number): BpmEstimate {
  const { rate, onset } = onsetEnvelope(mono, sampleRate)
  let onsetSum = 0
  for (let i = 0; i < onset.length; i += 1) onsetSum += onset[i]!
  const onsetStrength = onset.length > 0 ? onsetSum / onset.length : 0
  if (durationSec < 1.2 || onset.length < rate * 1.2) {
    return { bpm: null, confidence: onsetStrength > 0.02 ? 0.1 : null, onsetStrength }
  }
  const minLag = Math.max(1, Math.floor((rate * 60) / 200)) // 200 BPM
  const maxLag = Math.min(onset.length - 2, Math.ceil((rate * 60) / 55)) // 55 BPM
  if (maxLag <= minLag) return { bpm: null, confidence: null, onsetStrength }

  const lagCount = maxLag - minLag + 1
  const scores = new Float64Array(lagCount)
  let sumScores = 0
  for (let lag = minLag; lag <= maxLag; lag += 1) {
    let acc = 0
    const n = onset.length - lag
    for (let i = 0; i < n; i += 1) acc += onset[i]! * onset[i + lag]!
    const mean = acc / n
    let combined = mean
    const doubleLag = lag * 2
    if (doubleLag <= maxLag) {
      let acc2 = 0
      const n2 = onset.length - doubleLag
      for (let i = 0; i < n2; i += 1) acc2 += onset[i]! * onset[i + doubleLag]!
      combined += 0.5 * (acc2 / n2)
    }
    scores[lag - minLag] = combined
    sumScores += combined
  }
  const meanScore = sumScores / lagCount
  let variance = 0
  for (let i = 0; i < lagCount; i += 1) {
    const d = scores[i]! - meanScore
    variance += d * d
  }
  const stdScore = Math.sqrt(variance / lagCount)

  // Smooth neighbourhood peak selection
  let bestIdx = -1
  let bestScore = -Infinity
  for (let i = 0; i < lagCount; i += 1) {
    const prev = i > 0 ? scores[i - 1]! : scores[i]!
    const next = i < lagCount - 1 ? scores[i + 1]! : scores[i]!
    if (scores[i]! < prev || scores[i]! < next) continue
    if (scores[i]! > bestScore) {
      bestScore = scores[i]!
      bestIdx = i
    }
  }
  if (bestIdx < 0 || bestScore <= 0 || !Number.isFinite(bestScore)) {
    return { bpm: null, confidence: null, onsetStrength }
  }
  const bestLag = bestIdx + minLag
  // Parabolic interpolation for sub-frame precision
  let refinedLag = bestLag
  if (bestIdx > 0 && bestIdx < lagCount - 1) {
    const y0 = scores[bestIdx - 1]!
    const y1 = scores[bestIdx]!
    const y2 = scores[bestIdx + 1]!
    const denom = y0 - 2 * y1 + y2
    if (Math.abs(denom) > 1e-9) {
      const delta = (0.5 * (y0 - y2)) / denom
      if (Math.abs(delta) < 1) refinedLag = bestLag + delta
    }
  }
  let bpm = (60 * rate) / refinedLag
  // Normalise tempo into a musically common range
  while (bpm < 75) bpm *= 2
  while (bpm > 170) bpm /= 2
  const ratio = meanScore > 0 ? bestScore / meanScore : 0
  const z = stdScore > 0 ? (bestScore - meanScore) / stdScore : 0
  const confidence = Math.max(0, Math.min(1, Math.max((ratio - 1.5) / 2.5, z / 6)))
  if (confidence < 0.12 || !Number.isFinite(bpm)) {
    return { bpm: null, confidence: Number(confidence.toFixed(3)), onsetStrength }
  }
  return { bpm: Math.round(bpm * 10) / 10, confidence: Number(confidence.toFixed(3)), onsetStrength }
}

/** Peak-picks transients (onset times in seconds) for drum slicing. */
export function detectTransients(
  mono: Float32Array,
  sampleRate: number,
  options: { threshold?: number; minSpacingSec?: number } = {}
): TransientResult {
  const { rate, onset } = onsetEnvelope(mono, sampleRate)
  const minSpacingFrames = Math.max(1, Math.round((options.minSpacingSec ?? 0.06) * rate))
  const frames = onset.length
  if (frames < 3) return { times: [], strengths: [] }
  let sum = 0
  for (let i = 0; i < frames; i += 1) sum += onset[i]!
  const mean = sum / frames
  let variance = 0
  for (let i = 0; i < frames; i += 1) {
    const d = onset[i]! - mean
    variance += d * d
  }
  const std = Math.sqrt(variance / frames)
  const threshold = mean + (options.threshold ?? 1.2) * std
  const times: number[] = []
  const strengths: number[] = []
  let lastPeakFrame = -Infinity
  for (let i = 1; i < frames - 1; i += 1) {
    const v = onset[i]!
    if (v < threshold || v < onset[i - 1]! || v < onset[i + 1]!) continue
    if (i - lastPeakFrame < minSpacingFrames) {
      // Keep the louder of two close candidates
      if (strengths.length > 0 && v > (strengths[strengths.length - 1] ?? 0)) {
        strengths[strengths.length - 1] = v
        times[times.length - 1] = i / rate
        lastPeakFrame = i
      }
      continue
    }
    times.push(i / rate)
    strengths.push(v)
    lastPeakFrame = i
  }
  return { times, strengths }
}

// ---------------------------------------------------------------------------
// Spectral stats, chroma and key estimation
// ---------------------------------------------------------------------------

const PITCH_CLASSES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const

const KRUMHANSL: Record<'major' | 'minor', number[]> = {
  major: [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
  minor: [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]
}

function pearson(a: number[], b: number[]): number {
  const n = a.length
  let sumA = 0
  let sumB = 0
  for (let i = 0; i < n; i += 1) {
    sumA += a[i]!
    sumB += b[i]!
  }
  const meanA = sumA / n
  const meanB = sumB / n
  let num = 0
  let denA = 0
  let denB = 0
  for (let i = 0; i < n; i += 1) {
    const da = a[i]! - meanA
    const db = b[i]! - meanB
    num += da * db
    denA += da * da
    denB += db * db
  }
  if (denA <= 0 || denB <= 0) return 0
  return num / Math.sqrt(denA * denB)
}

export interface KeyEstimate {
  key: string | null
  confidence: number | null
  rootNote: string | null
}

export function estimateKey(chroma: Float64Array): KeyEstimate {
  let total = 0
  for (let i = 0; i < 12; i += 1) total += chroma[i]!
  if (total <= 1e-6) return { key: null, confidence: null, rootNote: null }
  const chromaArr = Array.from(chroma)
  let best = { key: null as string | null, score: -Infinity, second: -Infinity, root: null as string | null }
  for (let tonic = 0; tonic < 12; tonic += 1) {
    for (const mode of ['major', 'minor'] as const) {
      const profile = KRUMHANSL[mode]
      const rotated = new Array<number>(12)
      for (let i = 0; i < 12; i += 1) rotated[i] = profile[(i - tonic + 12) % 12]!
      const score = pearson(chromaArr, rotated)
      const key = `${PITCH_CLASSES[tonic]} ${mode}`
      if (score > best.score) {
        best = { key, score, second: best.score, root: PITCH_CLASSES[tonic]! }
      } else if (score > best.second) {
        best.second = score
      }
    }
  }
  if (best.key === null || !Number.isFinite(best.score) || best.score <= 0.45) {
    return { key: null, confidence: null, rootNote: best.root }
  }
  const margin = Math.max(0, best.score - Math.max(0, best.second === -Infinity ? 0 : best.second))
  const confidence = Math.max(0, Math.min(1, margin / 0.18)) * Math.min(1, best.score)
  // Strongest chroma bin is a better single root-note hint for pitched one-shots.
  let maxBin = 0
  for (let i = 1; i < 12; i += 1) if (chroma[i]! > chroma[maxBin]!) maxBin = i
  return {
    key: best.key,
    confidence: Number(confidence.toFixed(3)),
    rootNote: maxBin === 0 && chroma[0]! <= 1e-6 ? null : PITCH_CLASSES[maxBin]!
  }
}

interface SpectralStats {
  centroid: number
  rolloff: number
  flatness: number
  lowRatio: number
  midRatio: number
  highRatio: number
  chroma: Float64Array
}

function spectralScan(mono: Float32Array, sampleRate: number): SpectralStats | null {
  const frameSize = 2048
  if (mono.length < frameSize) return null
  const hop = Math.max(256, Math.floor(mono.length / 600))
  const available = Math.floor((mono.length - frameSize) / hop) + 1
  const maxFrames = Math.min(available, 400)
  const stride = Math.max(1, Math.floor(available / maxFrames))
  const win = hannWindow(frameSize)
  const re = new Float64Array(frameSize)
  const im = new Float64Array(frameSize)
  const chroma = new Float64Array(12)

  let centroidSum = 0
  let rolloffSum = 0
  let flatnessSum = 0
  let lowSum = 0
  let midSum = 0
  let highSum = 0
  let framesUsed = 0
  const bins = frameSize / 2
  const binHz = sampleRate / frameSize
  const mag = new Float64Array(bins)

  for (let f = 0; f < available; f += stride) {
    const offset = f * hop
    let frameEnergy = 0
    for (let i = 0; i < frameSize; i += 1) {
      const sample = mono[offset + i] ?? 0
      frameEnergy += sample * sample
      re[i] = sample * win[i]!
      im[i] = 0
    }
    if (frameEnergy < 1e-9) continue
    fftInPlace(re, im)
    let sumMag = 0
    let sumMag2 = 0
    let logSum = 0
    let low = 0
    let mid = 0
    let high = 0
    for (let k = 0; k < bins; k += 1) {
      const m = Math.sqrt(re[k]! * re[k]! + im[k]! * im[k]!)
      mag[k] = m
      sumMag += m
      sumMag2 += m * m
      logSum += Math.log(m + 1e-12)
      if (k > 0) {
        const hz = k * binHz
        const power = m * m
        if (hz < 200) low += power
        else if (hz < 2000) mid += power
        else high += power
      }
    }
    if (sumMag <= 1e-9) continue
    let weighted = 0
    for (let k = 1; k < bins; k += 1) weighted += k * binHz * mag[k]!
    const centroid = weighted / sumMag
    // 85% rolloff
    const target = sumMag * 0.85
    let acc = 0
    let rolloffBin = bins - 1
    for (let k = 0; k < bins; k += 1) {
      acc += mag[k]!
      if (acc >= target) {
        rolloffBin = k
        break
      }
    }
    const flatness = Math.exp(logSum / bins) / (sumMag2 / bins + 1e-12)
    const bandTotal = low + mid + high || 1
    // Chroma accumulation: only bins within musical range 55 Hz – 5 kHz
    for (let k = 1; k < bins; k += 1) {
      const hz = k * binHz
      if (hz < 55 || hz > 5000) continue
      const midi = Math.round(69 + 12 * Math.log2(hz / 440))
      if (midi < 0 || midi > 127) continue
      chroma[((midi % 12) + 12) % 12] += mag[k]!
    }
    centroidSum += centroid
    rolloffSum += rolloffBin * binHz
    flatnessSum += Math.min(1, flatness)
    lowSum += low / bandTotal
    midSum += mid / bandTotal
    highSum += high / bandTotal
    framesUsed += 1
  }
  if (framesUsed === 0) return null
  return {
    centroid: centroidSum / framesUsed,
    rolloff: rolloffSum / framesUsed,
    flatness: flatnessSum / framesUsed,
    lowRatio: lowSum / framesUsed,
    midRatio: midSum / framesUsed,
    highRatio: highSum / framesUsed,
    chroma
  }
}

// ---------------------------------------------------------------------------
// Envelope shape + heuristic instrument classification
// ---------------------------------------------------------------------------

function envelopeShape(mono: Float32Array, sampleRate: number): { attackSec: number; tailRatio: number; peakIndex: number } {
  let peak = 0
  let peakIndex = 0
  for (let i = 0; i < mono.length; i += 1) {
    const v = Math.abs(mono[i]!)
    if (v > peak) {
      peak = v
      peakIndex = i
    }
  }
  const attackSec = peak > 0 ? peakIndex / sampleRate : 0
  const third = Math.max(1, Math.floor(mono.length / 3))
  const rmsRange = (start: number, end: number): number => {
    let sum = 0
    const n = Math.max(1, end - start)
    for (let i = start; i < end; i += 1) {
      const v = mono[i] ?? 0
      sum += v * v
    }
    return Math.sqrt(sum / n)
  }
  const head = rmsRange(0, third)
  const tail = rmsRange(mono.length - third, mono.length)
  const tailRatio = head > 0 ? tail / head : 0
  return { attackSec, tailRatio, peakIndex }
}

function classifyInstrument(
  durationSec: number,
  centroid: number,
  lowRatio: number,
  midRatio: number,
  highRatio: number,
  flatness: number,
  zcr: number,
  attackSec: number,
  tailRatio: number,
  transientCount: number,
  isLoop: boolean,
  hasKey: boolean
): { instrument: string; confidence: number } {
  interface Candidate {
    label: string
    confidence: number
  }
  const candidates: Candidate[] = []
  const push = (label: string, confidence: number): void => {
    if (confidence > 0.2) candidates.push({ label, confidence: Math.min(0.92, confidence) })
  }

  if (transientCount >= 4 && isLoop && midRatio < 0.8) {
    push('drum loop', 0.5 + Math.min(0.2, transientCount / 100))
  }
  if (lowRatio > 0.62 && centroid < 400 && durationSec < 1.6) push('kick', 0.7 + lowRatio * 0.15)
  if (lowRatio > 0.5 && centroid < 320 && durationSec >= 1.2 && hasKey) push('808', 0.62)
  if (lowRatio > 0.45 && centroid < 800 && durationSec >= 0.5) push('bass', 0.58 + lowRatio * 0.15)
  if (centroid > 3500 && durationSec < 1.4 && tailRatio < 0.55) push('hi-hat', 0.62 + highRatio * 0.15)
  if (centroid > 1500 && centroid <= 4500 && fftBandNoise(flatness, zcr) && durationSec < 1.3) {
    push('snare', 0.5 + flatness * 0.25)
  }
  if (centroid > 1200 && centroid <= 5000 && durationSec < 1.3 && transientCount >= 2 && transientCount <= 5) {
    push('clap', 0.45)
  }
  if (centroid > 1800 && centroid <= 7000 && durationSec < 1.6) push('percussion', 0.4)
  if (durationSec > 2 && attackSec > 0.12 && tailRatio > 0.55 && centroid < 2600) push('pad', 0.55)
  if (durationSec > 1.5 && tailRatio > 0.5 && centroid >= 2500) push('atmos', 0.45)
  if (centroid >= 400 && centroid < 3500 && durationSec > 1 && isLoop && hasKey) push('melodic loop', 0.42)
  if (durationSec < 0.6 && transientCount <= 2) push('one shot', 0.35)
  if (centroid >= 500 && centroid < 3500 && durationSec < 2.5 && !isLoop) push('keys', 0.36)
  if (candidates.length === 0) return { instrument: 'unknown', confidence: 0.2 }
  candidates.sort((a, b) => b.confidence - a.confidence)
  const best = candidates[0]!
  return { instrument: best.label, confidence: Number(best.confidence.toFixed(3)) }
}

function fftBandNoise(flatness: number, zcr: number): boolean {
  return flatness > 0.012 || zcr > 0.09
}

// ---------------------------------------------------------------------------
// Public: full analysis of one decoded sample
// ---------------------------------------------------------------------------

export function analyzePcm(mono: Float32Array, sampleRate: number, options: PcmAnalysisOptions = {}): PcmAnalysisResult {
  const durationSec = sampleRate > 0 ? mono.length / sampleRate : 0
  const maxSeconds = options.maxAnalysisSeconds ?? 90
  const usable = Math.min(mono.length, Math.floor(maxSeconds * sampleRate))
  const slice = mono.subarray(0, usable)
  const peakDb = computePeakDb(slice)
  const rmsDb = computeRmsDb(slice)
  const zcr = computeZeroCrossingRate(slice)
  const spectral = spectralScan(slice, sampleRate)
  const keyEst = spectral ? estimateKey(spectral.chroma) : { key: null, confidence: null, rootNote: null }
  const bpmEst = estimateBpm(slice, sampleRate, durationSec)
  const shape = envelopeShape(slice, sampleRate)
  const transients = detectTransients(slice, sampleRate)
  const isLoop =
    durationSec >= 1.5 &&
    ((bpmEst.bpm !== null && (bpmEst.confidence ?? 0) >= 0.22) ||
      (durationSec >= 3 && transients.times.length >= 4))
  let sampleType: PcmAnalysisResult['sampleType'] = 'unknown'
  if (isLoop) sampleType = 'loop'
  else if (durationSec > 0 && durationSec <= 2.6) sampleType = 'one_shot'

  const centroid = spectral?.centroid ?? 0
  const instrument = classifyInstrument(
    durationSec,
    centroid,
    spectral?.lowRatio ?? 0,
    spectral?.midRatio ?? 1,
    spectral?.highRatio ?? 0,
    spectral?.flatness ?? 0,
    zcr,
    shape.attackSec,
    shape.tailRatio,
    transients.times.length,
    isLoop,
    keyEst.confidence !== null && keyEst.confidence > 0.15
  )

  return {
    bpm: bpmEst.bpm,
    bpmConfidence: bpmEst.confidence,
    estimatedKey: keyEst.key,
    keyConfidence: keyEst.confidence,
    instrument: instrument.instrument,
    instrumentConfidence: instrument.confidence,
    sampleType,
    rootNote: keyEst.rootNote,
    loudnessLufs: Math.round(rmsDb * 10) / 10,
    peakDb: Math.round(peakDb * 10) / 10,
    spectralCentroid: spectral ? Math.round(spectral.centroid) : null,
    spectralRolloff: spectral ? Math.round(spectral.rolloff) : null,
    spectralFlatness: spectral ? Number(spectral.flatness.toFixed(4)) : null,
    zeroCrossingRate: Number(zcr.toFixed(4)),
    stereoWidth: options.stereoWidth ?? null,
    isLoop,
    transientCount: transients.times.length,
    onsetStrength: Number(bpmEst.onsetStrength.toFixed(4))
  }
}

// ---------------------------------------------------------------------------
// Waveform peak helpers
// ---------------------------------------------------------------------------

export interface Peaks {
  peaks: Uint8Array
  rms: Uint8Array
}

/** Compresses samples into `buckets` peak and RMS values (0..255). */
export function computePeaks(samples: Float32Array, buckets: number): Peaks {
  const points = Math.max(1, Math.floor(buckets))
  const peaks = new Uint8Array(points)
  const rms = new Uint8Array(points)
  if (samples.length === 0) return { peaks, rms }
  const per = samples.length / points
  for (let b = 0; b < points; b += 1) {
    const start = Math.floor(b * per)
    const end = Math.min(samples.length, Math.max(start + 1, Math.floor((b + 1) * per)))
    let peak = 0
    let sum = 0
    for (let i = start; i < end; i += 1) {
      const v = samples[i]!
      const a = Math.abs(v)
      if (a > peak) peak = a
      sum += v * v
    }
    const r = Math.sqrt(sum / Math.max(1, end - start))
    peaks[b] = Math.min(255, Math.round(peak * 255))
    rms[b] = Math.min(255, Math.round(r * 255))
  }
  return { peaks, rms }
}

/** Chooses boundaries from detected transients for drum slicing. */
export function buildSliceSuggestions(
  onsets: number[],
  durationSec: number,
  minSliceSec = 0.08
): { index: number; startSec: number; endSec: number; confidence: number }[] {
  const usable = onsets
    .filter((t) => t > 0.015 && t < durationSec - 0.02)
    .sort((a, b) => a - b)
  const boundaries: number[] = [0]
  for (const t of usable) {
    if (t - boundaries[boundaries.length - 1]! >= minSliceSec) boundaries.push(t)
  }
  if (durationSec - boundaries[boundaries.length - 1]! < minSliceSec && boundaries.length > 1) {
    boundaries.pop()
  }
  boundaries.push(durationSec)
  const slices: { index: number; startSec: number; endSec: number; confidence: number }[] = []
  for (let i = 0; i < boundaries.length - 1; i += 1) {
    const startSec = Number(boundaries[i]!.toFixed(4))
    const endSec = Number(boundaries[i + 1]!.toFixed(4))
    const length = endSec - startSec
    const confidence = i === 0 ? 0.8 : Math.max(0.3, Math.min(0.95, 0.55 + Math.min(0.4, length)))
    slices.push({ index: i, startSec, endSec, confidence: Number(confidence.toFixed(2)) })
  }
  return slices
}
