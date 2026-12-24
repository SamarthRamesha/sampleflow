import { spawn } from 'node:child_process'
import * as fs from 'node:fs'
import { computePeaks, computeStereoWidthFromEnergy } from './dsp'
import type { SourceFormat } from '@shared/types'

export interface AudioTools {
  ffmpegPath: string | null
  ffprobePath: string | null
}

export interface DecodeOptions {
  waveformPoints: number
  maxAnalysisSeconds?: number
  tools?: AudioTools
}

export interface DecodedAudio {
  mono: Float32Array
  sampleRate: number
  durationSec: number
  channels: number
  bitDepth: number | null
  sampleRateMeta: number
  peaks: Uint8Array
  rms: Uint8Array
  stereoWidth: number | null
  source: 'native-wav' | 'native-aiff' | 'ffmpeg'
}

export interface ProbeInfo {
  durationSec: number | null
  sampleRate: number | null
  channels: number | null
  bitDepth: number | null
  bitrateKbps: number | null
}

const DEFAULT_MAX_ANALYSIS = 90
const STEREO_WINDOW_SECONDS = 30

// ---------------------------------------------------------------------------
// WAV
// ---------------------------------------------------------------------------

interface WavHeader {
  audioFormat: number
  channels: number
  sampleRate: number
  bitsPerSample: number
  blockAlign: number
  dataOffset: number
  dataSize: number
}

function parseWavHeader(fd: number, fileSize: number): WavHeader {
  const head = Buffer.alloc(12)
  if (fs.readSync(fd, head, 0, 12, 0) < 12) throw new Error('File is too small to be a WAV')
  if (head.toString('ascii', 0, 4) !== 'RIFF' || head.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('Not a RIFF/WAVE file')
  }
  let offset = 12
  let fmt: Partial<WavHeader> | null = null
  let dataOffset = -1
  let dataSize = 0
  const chunkHeader = Buffer.alloc(8)
  while (offset + 8 <= fileSize) {
    const read = fs.readSync(fd, chunkHeader, 0, 8, offset)
    if (read < 8) break
    const id = chunkHeader.toString('ascii', 0, 4)
    const size = chunkHeader.readUInt32LE(4)
    const bodyOffset = offset + 8
    if (id === 'fmt ') {
      const body = Buffer.alloc(Math.min(size, 40))
      fs.readSync(fd, body, 0, body.length, bodyOffset)
      let format = body.readUInt16LE(0)
      const channels = body.readUInt16LE(2)
      const sampleRate = body.readUInt32LE(4)
      const blockAlign = body.readUInt16LE(12)
      const bitsPerSample = body.readUInt16LE(14)
      if (format === 0xfffe && body.length >= 26) {
        format = body.readUInt16LE(24)
      }
      fmt = { audioFormat: format, channels, sampleRate, blockAlign, bitsPerSample }
    } else if (id === 'data') {
      dataOffset = bodyOffset
      dataSize = size === 0 || size === 0xffffffff ? fileSize - bodyOffset : Math.min(size, fileSize - bodyOffset)
      break
    }
    offset = bodyOffset + size + (size % 2)
  }
  if (!fmt || dataOffset < 0) throw new Error('WAV file is missing fmt or data chunk')
  if (fmt.channels! < 1 || fmt.sampleRate! < 1000) throw new Error('WAV header has invalid channel count or sample rate')
  if (fmt.blockAlign! < 1) fmt.blockAlign = fmt.channels! * Math.ceil(fmt.bitsPerSample! / 8)
  return {
    audioFormat: fmt.audioFormat!,
    channels: fmt.channels!,
    sampleRate: fmt.sampleRate!,
    bitsPerSample: fmt.bitsPerSample!,
    blockAlign: fmt.blockAlign!,
    dataOffset,
    dataSize
  }
}

function readWavSample(buf: Buffer, byteOffset: number, format: number, bits: number): number {
  if (format === 3) {
    if (bits === 32) return buf.readFloatLE(byteOffset)
    if (bits === 64) return buf.readDoubleLE(byteOffset)
    throw new Error(`Unsupported float bit depth ${bits}`)
  }
  if (bits === 8) return (buf[byteOffset]! - 128) / 128
  if (bits === 16) return buf.readInt16LE(byteOffset) / 32768
  if (bits === 24) {
    const v = buf[byteOffset]! | (buf[byteOffset + 1]! << 8) | (buf[byteOffset + 2]! << 16)
    return (v & 0x800000 ? v | ~0xffffff : v) / 8388608
  }
  if (bits === 32) return buf.readInt32LE(byteOffset) / 2147483648
  throw new Error(`Unsupported PCM bit depth ${bits}`)
}

export function decodeWavFile(filePath: string, options: DecodeOptions): DecodedAudio {
  const fd = fs.openSync(filePath, 'r')
  try {
    const fileSize = fs.fstatSync(fd).size
    const header = parseWavHeader(fd, fileSize)
    if (header.audioFormat !== 1 && header.audioFormat !== 3) {
      throw new Error(`Unsupported WAV encoding (format code ${header.audioFormat})`)
    }
    return decodePcmStream(fd, {
      dataOffset: header.dataOffset,
      dataSize: header.dataSize,
      channels: header.channels,
      sampleRate: header.sampleRate,
      bitsPerSample: header.bitsPerSample,
      blockAlign: header.blockAlign,
      bigEndian: false,
      isFloat: header.audioFormat === 3,
      source: 'native-wav',
      waveformPoints: options.waveformPoints,
      maxAnalysisSeconds: options.maxAnalysisSeconds ?? DEFAULT_MAX_ANALYSIS
    })
  } finally {
    fs.closeSync(fd)
  }
}

// ---------------------------------------------------------------------------
// AIFF
// ---------------------------------------------------------------------------

interface AiffHeader {
  channels: number
  sampleRate: number
  bitsPerSample: number
  frames: number
  dataOffset: number
  dataSize: number
  littleEndian: boolean
}

export function readExtendedFloat80(buf: Buffer, offset: number): number {
  const exponent = buf.readUInt16BE(offset) & 0x7fff
  const hi = buf.readUInt32BE(offset + 2)
  const lo = buf.readUInt32BE(offset + 6)
  if (exponent === 0 && hi === 0 && lo === 0) return 0
  const sign = buf.readUInt16BE(offset) & 0x8000 ? -1 : 1
  const mantissa = hi * 4294967296 + lo
  return sign * mantissa * Math.pow(2, exponent - 16383 - 63)
}

function parseAiffHeader(fd: number, fileSize: number): AiffHeader {
  const head = Buffer.alloc(12)
  if (fs.readSync(fd, head, 0, 12, 0) < 12) throw new Error('File is too small to be an AIFF')
  const form = head.toString('ascii', 0, 4)
  const type = head.toString('ascii', 8, 12)
  if (form !== 'FORM' || (type !== 'AIFF' && type !== 'AIFC')) throw new Error('Not an AIFF file')
  let offset = 12
  let comm: Partial<AiffHeader> | null = null
  let dataOffset = -1
  let dataSize = 0
  const chunkHeader = Buffer.alloc(8)
  while (offset + 8 <= fileSize) {
    if (fs.readSync(fd, chunkHeader, 0, 8, offset) < 8) break
    const id = chunkHeader.toString('ascii', 0, 4)
    const size = chunkHeader.readUInt32BE(4)
    const bodyOffset = offset + 8
    if (id === 'COMM') {
      const body = Buffer.alloc(Math.min(size, 40))
      fs.readSync(fd, body, 0, body.length, bodyOffset)
      const channels = body.readInt16BE(0)
      const frames = body.readUInt32BE(2)
      const bitsPerSample = body.readInt16BE(6)
      const sampleRate = readExtendedFloat80(body, 8)
      let littleEndian = false
      if (type === 'AIFC' && body.length >= 22) {
        const compression = body.toString('ascii', 18, 22)
        if (compression === 'sowt') littleEndian = true
        else if (compression !== 'NONE' && compression !== 'twos') {
          throw new Error(`Unsupported AIFC compression ${compression}`)
        }
      }
      comm = { channels, frames, bitsPerSample, sampleRate: Math.round(sampleRate), littleEndian }
    } else if (id === 'SSND') {
      if (fs.readSync(fd, chunkHeader, 0, 8, bodyOffset) < 8) throw new Error('Corrupt SSND chunk')
      const dataStart = bodyOffset + 8 + chunkHeader.readUInt32BE(0)
      dataOffset = dataStart
      dataSize = Math.min(size - 8 - chunkHeader.readUInt32BE(0), fileSize - dataStart)
      break
    }
    offset = bodyOffset + size + (size % 2)
  }
  if (!comm || dataOffset < 0) throw new Error('AIFF file is missing COMM or SSND chunk')
  if (comm.channels! < 1 || comm.sampleRate! < 1000) throw new Error('AIFF header has invalid values')
  return {
    channels: comm.channels!,
    sampleRate: comm.sampleRate!,
    bitsPerSample: comm.bitsPerSample!,
    frames: comm.frames!,
    dataOffset,
    dataSize,
    littleEndian: comm.littleEndian ?? false
  }
}

export function decodeAiffFile(filePath: string, options: DecodeOptions): DecodedAudio {
  const fd = fs.openSync(filePath, 'r')
  try {
    const fileSize = fs.fstatSync(fd).size
    const header = parseAiffHeader(fd, fileSize)
    if (header.bitsPerSample < 8 || header.bitsPerSample > 32) {
      throw new Error(`Unsupported AIFF bit depth ${header.bitsPerSample}`)
    }
    const bytesPerSample = Math.ceil(header.bitsPerSample / 8)
    return decodePcmStream(fd, {
      dataOffset: header.dataOffset,
      dataSize: header.dataSize,
      channels: header.channels,
      sampleRate: header.sampleRate,
      bitsPerSample: header.bitsPerSample,
      blockAlign: header.channels * bytesPerSample,
      bigEndian: !header.littleEndian,
      isFloat: false,
      source: 'native-aiff',
      waveformPoints: options.waveformPoints,
      maxAnalysisSeconds: options.maxAnalysisSeconds ?? DEFAULT_MAX_ANALYSIS
    })
  } finally {
    fs.closeSync(fd)
  }
}

interface StreamConfig {
  dataOffset: number
  dataSize: number
  channels: number
  sampleRate: number
  bitsPerSample: number
  blockAlign: number
  bigEndian: boolean
  isFloat: boolean
  source: 'native-wav' | 'native-aiff'
  waveformPoints: number
  maxAnalysisSeconds: number
}

function decodePcmStream(fd: number, cfg: StreamConfig): DecodedAudio {
  const bytesPerSample = cfg.isFloat && cfg.bitsPerSample === 64 ? 8 : Math.ceil(cfg.bitsPerSample / 8)
  const totalFrames = Math.floor(cfg.dataSize / cfg.blockAlign)
  const durationSec = totalFrames / cfg.sampleRate
  const points = Math.max(8, cfg.waveformPoints)
  const peaks = new Uint8Array(points)
  const rmsOut = new Uint8Array(points)
  const maxMonoSamples = Math.floor(cfg.maxAnalysisSeconds * cfg.sampleRate)
  const mono = new Float32Array(Math.min(totalFrames, maxMonoSamples))
  const stereoFrames = Math.min(totalFrames, Math.floor(STEREO_WINDOW_SECONDS * cfg.sampleRate))
  let midEnergy = 0
  let sideEnergy = 0

  let peakAcc = 0
  let sumSqAcc = 0
  let countAcc = 0
  let currentBucket = 0
  const flushBucket = (): void => {
    if (countAcc === 0) return
    peaks[currentBucket] = Math.min(255, Math.round(peakAcc * 255))
    rmsOut[currentBucket] = Math.min(255, Math.round(Math.sqrt(sumSqAcc / countAcc) * 255))
  }

  const chunkFrames = Math.max(1, Math.floor((1 << 20) / cfg.blockAlign))
  const buffer = Buffer.alloc(chunkFrames * cfg.blockAlign)
  let frameIndex = 0
  let position = cfg.dataOffset
  let remaining = totalFrames

  while (remaining > 0) {
    const framesToRead = Math.min(chunkFrames, remaining)
    const bytesToRead = framesToRead * cfg.blockAlign
    const read = fs.readSync(fd, buffer, 0, bytesToRead, position)
    if (read < cfg.blockAlign) break
    const framesRead = Math.floor(read / cfg.blockAlign)
    for (let f = 0; f < framesRead; f += 1) {
      const base = f * cfg.blockAlign
      let sum = 0
      let first = 0
      let second = 0
      for (let c = 0; c < cfg.channels; c += 1) {
        const off = base + c * bytesPerSample
        let value: number
        if (cfg.isFloat) {
          value = cfg.bitsPerSample === 64 ? buffer.readDoubleLE(off) : buffer.readFloatLE(off)
          if (cfg.bigEndian) {
            // Float WAV/AIFF are little-endian in practice; fall back to LE read.
            value = cfg.bitsPerSample === 64 ? buffer.readDoubleLE(off) : buffer.readFloatLE(off)
          }
        } else if (cfg.bigEndian) {
          if (cfg.bitsPerSample === 8) value = (buffer[off]! - 128) / 128
          else if (cfg.bitsPerSample === 16) value = buffer.readInt16BE(off) / 32768
          else if (cfg.bitsPerSample === 24) {
            const v = (buffer[off]! << 16) | (buffer[off + 1]! << 8) | buffer[off + 2]!
            value = (v & 0x800000 ? v | ~0xffffff : v) / 8388608
          } else value = buffer.readInt32BE(off) / 2147483648
        } else {
          value = readWavSample(buffer, off, cfg.isFloat ? 3 : 1, cfg.bitsPerSample)
        }
        if (c === 0) first = value
        if (c === 1) second = value
        sum += value
      }
      const monoSample = sum / cfg.channels
      if (frameIndex < mono.length) mono[frameIndex] = monoSample
      if (frameIndex < stereoFrames && cfg.channels >= 2) {
        const mid = (first + second) / 2
        const side = (first - second) / 2
        midEnergy += mid * mid
        sideEnergy += side * side
      }
      const bucket = Math.min(points - 1, Math.floor((frameIndex * points) / totalFrames))
      if (bucket !== currentBucket) {
        flushBucket()
        currentBucket = bucket
        peakAcc = 0
        sumSqAcc = 0
        countAcc = 0
      }
      const abs = Math.abs(monoSample)
      if (abs > peakAcc) peakAcc = abs
      sumSqAcc += monoSample * monoSample
      countAcc += 1
      frameIndex += 1
    }
    remaining -= framesRead
    position += framesRead * cfg.blockAlign
    if (framesRead === 0) break
  }
  flushBucket()

  const stereoWidth = cfg.channels >= 2 ? computeStereoWidthFromEnergy(midEnergy, sideEnergy) : null
  return {
    mono,
    sampleRate: cfg.sampleRate,
    durationSec,
    channels: cfg.channels,
    bitDepth: cfg.bitsPerSample,
    sampleRateMeta: cfg.sampleRate,
    peaks,
    rms: rmsOut,
    stereoWidth,
    source: cfg.source
  }
}

// ---------------------------------------------------------------------------
// ffmpeg / ffprobe helpers
// ---------------------------------------------------------------------------

function runProcess(command: string, args: string[], maxBytes: number): Promise<{ stdout: Buffer; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    const chunks: Buffer[] = []
    let total = 0
    let stderr = ''
    let settled = false
    const fail = (error: Error): void => {
      if (settled) return
      settled = true
      reject(error)
    }
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      fail(new Error(`${command} timed out`))
    }, 30000)
    child.stdout.on('data', (chunk: Buffer) => {
      total += chunk.length
      if (total <= maxBytes) chunks.push(chunk)
    })
    child.stderr.on('data', (chunk: Buffer) => {
      if (stderr.length < 4000) stderr += chunk.toString()
    })
    child.on('error', (err) => {
      clearTimeout(timer)
      fail(err)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (settled) return
      if (code !== 0) {
        settled = true
        reject(new Error(stderr.trim().split('\n').slice(-2).join(' ') || `${command} exited with code ${code}`))
        return
      }
      settled = true
      resolve({ stdout: Buffer.concat(chunks), stderr })
    })
  })
}

export async function probeWithFfprobe(filePath: string, ffprobePath: string): Promise<ProbeInfo> {
  const { stdout } = await runProcess(
    ffprobePath,
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath],
    2_000_000
  )
  const json = JSON.parse(stdout.toString('utf8')) as {
    streams?: { codec_type?: string; sample_rate?: string; channels?: number; bits_per_sample?: number; duration?: string; bit_rate?: string }[]
    format?: { duration?: string; bit_rate?: string }
  }
  const audio = json.streams?.find((s) => s.codec_type === 'audio')
  const duration = Number(json.format?.duration ?? audio?.duration)
  const sampleRate = Number(audio?.sample_rate)
  const bitDepth = Number(audio?.bits_per_sample)
  const bitrate = Number(json.format?.bit_rate ?? audio?.bit_rate)
  return {
    durationSec: Number.isFinite(duration) && duration > 0 ? duration : null,
    sampleRate: Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : null,
    channels: audio?.channels && audio.channels > 0 ? audio.channels : null,
    bitDepth: Number.isFinite(bitDepth) && bitDepth > 0 ? bitDepth : null,
    bitrateKbps: Number.isFinite(bitrate) && bitrate > 0 ? Math.round(bitrate / 1000) : null
  }
}

export async function decodeWithFfmpeg(
  filePath: string,
  ffmpegPath: string,
  options: DecodeOptions
): Promise<DecodedAudio> {
  const maxSeconds = Math.min(options.maxAnalysisSeconds ?? DEFAULT_MAX_ANALYSIS, 300)
  const targetRate = 16000
  const { stdout } = await runProcess(
    ffmpegPath,
    [
      '-v', 'error',
      '-i', filePath,
      '-t', String(maxSeconds),
      '-ac', '2',
      '-ar', String(targetRate),
      '-f', 'f32le',
      'pipe:1'
    ],
    300 * 1024 * 1024
  )
  const interleaved = new Float32Array(stdout.buffer, stdout.byteOffset, Math.floor(stdout.byteLength / 4))
  const frames = Math.floor(interleaved.length / 2)
  if (frames < 16) throw new Error('ffmpeg decoded no audio frames')
  const mono = new Float32Array(frames)
  let midEnergy = 0
  let sideEnergy = 0
  const stereoFrames = Math.min(frames, STEREO_WINDOW_SECONDS * targetRate)
  for (let i = 0; i < frames; i += 1) {
    const l = interleaved[i * 2]!
    const r = interleaved[i * 2 + 1]!
    mono[i] = (l + r) / 2
    if (i < stereoFrames) {
      const mid = (l + r) / 2
      const side = (l - r) / 2
      midEnergy += mid * mid
      sideEnergy += side * side
    }
  }
  const { peaks, rms } = computePeaks(mono, options.waveformPoints)
  const stereoWidth = computeStereoWidthFromEnergy(midEnergy, sideEnergy)
  return {
    mono,
    sampleRate: targetRate,
    durationSec: frames / targetRate,
    channels: 2,
    bitDepth: null,
    sampleRateMeta: targetRate,
    peaks,
    rms,
    stereoWidth,
    source: 'ffmpeg'
  }
}

/** Decodes any supported audio file into PCM, waveform peaks and features. */
export async function decodeAudioFile(
  filePath: string,
  format: SourceFormat,
  options: DecodeOptions
): Promise<DecodedAudio> {
  if (format === 'wav') {
    try {
      return decodeWavFile(filePath, options)
    } catch (error) {
      if (options.tools?.ffmpegPath) {
        return decodeWithFfmpeg(filePath, options.tools.ffmpegPath, options)
      }
      throw error
    }
  }
  if (format === 'aiff') {
    try {
      return decodeAiffFile(filePath, options)
    } catch (error) {
      if (options.tools?.ffmpegPath) {
        return decodeWithFfmpeg(filePath, options.tools.ffmpegPath, options)
      }
      throw error
    }
  }
  if (format === 'midi') throw new Error('MIDI files are indexed without audio decoding')
  if (!options.tools?.ffmpegPath) {
    throw new Error(`ffmpeg is required to decode ${format.toUpperCase()} files`)
  }
  return decodeWithFfmpeg(filePath, options.tools.ffmpegPath, options)
}

// ---------------------------------------------------------------------------
// Native WAV slicing for Drum Lab export (no re-encoding, keeps original rate)
// ---------------------------------------------------------------------------

export function sliceWavToFile(filePath: string, startSec: number, endSec: number, outPath: string): void {
  const fd = fs.openSync(filePath, 'r')
  try {
    const fileSize = fs.fstatSync(fd).size
    const header = parseWavHeader(fd, fileSize)
    const bytesPerFrame = header.blockAlign
    const startFrame = Math.max(0, Math.floor(startSec * header.sampleRate))
    const endFrame = Math.max(startFrame + 1, Math.floor(endSec * header.sampleRate))
    const maxFrames = Math.floor(header.dataSize / bytesPerFrame)
    const frames = Math.max(0, Math.min(endFrame, maxFrames) - startFrame)
    const dataBytes = frames * bytesPerFrame
    const out = Buffer.alloc(44 + dataBytes)
    out.write('RIFF', 0, 'ascii')
    out.writeUInt32LE(36 + dataBytes, 4)
    out.write('WAVE', 8, 'ascii')
    out.write('fmt ', 12, 'ascii')
    out.writeUInt32LE(16, 16)
    out.writeUInt16LE(header.audioFormat, 20)
    out.writeUInt16LE(header.channels, 22)
    out.writeUInt32LE(header.sampleRate, 24)
    out.writeUInt32LE(header.sampleRate * bytesPerFrame, 28)
    out.writeUInt16LE(bytesPerFrame, 32)
    out.writeUInt16LE(header.bitsPerSample, 34)
    out.write('data', 36, 'ascii')
    out.writeUInt32LE(dataBytes, 40)
    fs.readSync(fd, out, 44, dataBytes, header.dataOffset + startFrame * bytesPerFrame)
    fs.writeFileSync(outPath, out)
  } finally {
    fs.closeSync(fd)
  }
}
