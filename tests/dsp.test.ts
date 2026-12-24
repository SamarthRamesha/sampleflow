import { describe, expect, it } from 'vitest'
import { analyzePcm, buildSliceSuggestions, computePeaks, detectTransients, estimateBpm, fftInPlace } from '../src/main/audio/dsp'
import { chord, clickTrack, decayedSine, sine, whiteNoise } from './helpers'

describe('FFT', () => {
  it('finds the frequency peak of a sine wave', () => {
    const n = 1024
    const re = new Float64Array(n)
    const im = new Float64Array(n)
    const bin = 64
    for (let i = 0; i < n; i += 1) re[i] = Math.cos((2 * Math.PI * bin * i) / n)
    fftInPlace(re, im)
    let best = 0
    let bestMag = 0
    for (let k = 1; k < n / 2; k += 1) {
      const mag = Math.hypot(re[k]!, im[k]!)
      if (mag > bestMag) {
        bestMag = mag
        best = k
      }
    }
    expect(best).toBe(bin)
  })

  it('rejects non power-of-two sizes', () => {
    expect(() => fftInPlace(new Float64Array(10), new Float64Array(10))).toThrow()
  })
})

describe('waveform peaks', () => {
  it('compresses samples to 0..255 buckets including peaks and rms', () => {
    const samples = new Float32Array(1000)
    samples.fill(0.5)
    const { peaks, rms } = computePeaks(samples, 50)
    expect(peaks).toHaveLength(50)
    expect(rms).toHaveLength(50)
    expect(Math.max(...peaks)).toBe(128)
    expect(Math.max(...rms)).toBe(128)
  })

  it('handles silence without NaN', () => {
    const { peaks, rms } = computePeaks(new Float32Array(100), 10)
    expect(Array.from(peaks).every((v) => v === 0)).toBe(true)
    expect(Array.from(rms).every((v) => v === 0)).toBe(true)
  })
})

describe('BPM estimation', () => {
  it('estimates a 120 BPM click track within a small tolerance', () => {
    const sr = 22050
    const samples = clickTrack(120, 8, sr)
    const result = estimateBpm(samples, sr, 8)
    expect(result.bpm).not.toBeNull()
    expect(Math.abs((result.bpm ?? 0) - 120)).toBeLessThan(4)
    expect(result.confidence ?? 0).toBeGreaterThan(0.25)
  })

  it('estimates a 90 BPM click track', () => {
    const sr = 22050
    const samples = clickTrack(90, 10, sr)
    const result = estimateBpm(samples, sr, 10)
    expect(result.bpm).not.toBeNull()
    expect(Math.abs((result.bpm ?? 0) - 90)).toBeLessThan(4)
  })

  it('returns no tempo for very short samples', () => {
    const result = estimateBpm(sine(440, 0.4), 22050, 0.4)
    expect(result.bpm).toBeNull()
  })
})

describe('transient detection and slicing', () => {
  it('finds transients in a rhythmic signal', () => {
    const sr = 22050
    const track = clickTrack(120, 4, sr)
    const transients = detectTransients(track, sr)
    expect(transients.times.length).toBeGreaterThanOrEqual(6)
    expect(transients.times.length).toBeLessThanOrEqual(10)
  })

  it('builds contiguous slices covering the whole file', () => {
    const slices = buildSliceSuggestions([0.5, 1.0, 1.5], 2.0, 0.08)
    expect(slices.length).toBe(4)
    expect(slices[0]!.startSec).toBe(0)
    expect(slices[slices.length - 1]!.endSec).toBeCloseTo(2.0, 4)
    for (let i = 1; i < slices.length; i += 1) {
      expect(slices[i]!.startSec).toBeCloseTo(slices[i - 1]!.endSec, 6)
    }
  })

  it('merges boundaries that are too close together', () => {
    const slices = buildSliceSuggestions([0.5, 0.52, 1.0], 2.0, 0.08)
    expect(slices.length).toBe(3)
  })
})

describe('full sample analysis', () => {
  it('classifies a low decaying thump as kick-like and a one-shot', () => {
    const sr = 22050
    const kick = decayedSine(60, 0.5, sr, 22, 0.95)
    const result = analyzePcm(kick, sr)
    expect(result.sampleType).toBe('one_shot')
    expect(['kick', 'bass', 'one shot', '808']).toContain(result.instrument)
    expect(result.loudnessLufs).not.toBeNull()
    expect(result.peakDb).toBeLessThanOrEqual(0)
  })

  it('marks a rhythmic loop as loop and extracts tempo', () => {
    const sr = 22050
    const loop = clickTrack(120, 4, sr)
    const result = analyzePcm(loop, sr)
    expect(result.isLoop).toBe(true)
    expect(result.sampleType).toBe('loop')
    expect(result.transientCount).toBeGreaterThanOrEqual(4)
    if (result.bpm !== null) expect(Math.abs(result.bpm - 120)).toBeLessThan(5)
  })

  it('estimates a musical key and root note from a chord', () => {
    const sr = 22050
    // A minor triad: A3, C4, E4
    const pad = chord([220, 261.63, 329.63], 3, sr)
    const result = analyzePcm(pad, sr)
    expect(result.estimatedKey).not.toBeNull()
    expect(['A minor', 'C major']).toContain(result.estimatedKey)
    expect(result.rootNote).toBe('A')
    expect(result.keyConfidence ?? 0).toBeGreaterThan(0.05)
    expect(result.spectralCentroid).not.toBeNull()
  })

  it('handles noise without throwing and reports high-frequency content', () => {
    const sr = 22050
    const noise = whiteNoise(1.0, sr)
    const result = analyzePcm(noise, sr)
    expect(result.spectralCentroid ?? 0).toBeGreaterThan(2000)
    expect(result.stereoWidth).toBeNull()
    expect(Number.isFinite(result.loudnessLufs ?? 0)).toBe(true)
  })

  it('passes through stereo width and never exceeds confidence bounds', () => {
    const sr = 22050
    const result = analyzePcm(sine(300, 1.0, sr), sr, { stereoWidth: 0.42 })
    expect(result.stereoWidth).toBe(0.42)
    if (result.bpmConfidence !== null) {
      expect(result.bpmConfidence).toBeGreaterThanOrEqual(0)
      expect(result.bpmConfidence).toBeLessThanOrEqual(1)
    }
    expect(result.instrumentConfidence).toBeGreaterThanOrEqual(0)
    expect(result.instrumentConfidence).toBeLessThanOrEqual(1)
  })
})
