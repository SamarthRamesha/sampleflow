# Audio analysis

All analysis runs locally in the Electron main process. No network, no models, no external AI API at query time.

**Engine:** SAMPLEFLOW local heuristic engine **v1** (`ANALYSIS_VERSION = 1` in `src/main/audio/dsp.ts`). Results are estimates with confidence values; the UI states this next to the numbers.

## Decoding

| Format | Path | Notes |
| --- | --- | --- |
| WAV (PCM 8/16/24/32-bit, IEEE float 32/64, WAVE_FORMAT_EXTENSIBLE) | Native streaming parser | Reads header, then 1 MB chunks; computes peaks, RMS, stereo width and up to 90 s of analysis PCM in one pass. |
| AIFF / AIFC (`NONE`, `twos`, `sowt`) | Native streaming parser | 80-bit extended sample rate, big-endian PCM (little-endian for `sowt`). |
| MP3, FLAC, M4A/MP4/AAC, OGG | FFmpeg (`-ac 2 -ar 16000 -f f32le`, capped at 300 s) | Requires a local ffmpeg binary; auto-detected in `PATH`, `/opt/homebrew/bin`, `/usr/local/bin`, `/usr/bin`, or `SAMPLEFLOW_FFMPEG`. |
| MIDI | Indexed only | Metadata-only for now; no audio decoding. |

Analysis PCM is capped at **90 seconds** so very long files stay fast and memory-bounded.

## Waveform

`computePeaks(samples, points)` stores per-bucket peak and RMS as Uint8 (0–255). Default 240 points (configurable 120–400 in Settings for new scans). Peaks are saved in SQLite (`waveforms`) and fetched lazily per visible row; the renderer never decodes audio to draw.

## Features and algorithms

| Feature | Method | Confidence |
| --- | --- | --- |
| Loudness / peak | RMS in dBFS and sample peak dB | n/a (measured) |
| Stereo width | `sqrt(sideEnergy / (midEnergy + sideEnergy))` over the first 30 s for 2-channel audio | n/a (measured) |
| Onset envelope | RMS per 100 Hz frame, half-wave rectified difference, log-compressed | n/a |
| BPM | Autocorrelation of the onset envelope over lags for 55–200 BPM with harmonic (2×lag) weighting, parabolic lag interpolation, octave normalisation to 75–170 | Ratio of best lag score to mean + z-score; below 0.18 → `null` |
| Transients | Local maxima of onset strength above mean + 1.2σ, min spacing 60 ms | Count + times |
| Key | Chroma accumulated from FFT bins 55 Hz–5 kHz (Hann window, 2048 FFT), correlated with Krumhansl major/minor profiles for 12 tonics | Margin between best and second key, scaled by correlation |
| Root note | Strongest chroma bin | — |
| Spectral features | Average centroid, 85% rolloff, spectral flatness, band energy ratios (low <200 Hz, mid 200–2k, high >2k) over up to 400 sampled frames | — |
| Sample type | `loop` if duration ≥ 1.5 s with confident pulse or ≥ 4 transients over ≥ 3 s; `one_shot` if ≤ 2.6 s and not loop | — |
| Instrument guess | Rule table over centroid, band ratios, flatness, ZCR, attack time, tail ratio, transient count, loop flag, tonality: `kick`, `808`, `bass`, `hi-hat`, `snare`, `clap`, `percussion`, `pad`, `atmos`, `drum loop`, `melodic loop`, `one shot`, `keys`, `unknown` | Rule score, clamped ≤ 0.92 |

## Known limitations

- BPM on sustained pads, textures or free-time recordings is unreliable (low confidence or wrong value). Tempo is an estimate, not a DAW-grade beat grid.
- Key estimation is simple Krumhansl correlation; percussive or atonal samples can produce arbitrary keys with low confidence.
- Instrument classification is a heuristic and will confuse similar families (e.g. clap vs snare, bass vs 808).
- Transient detection finds onsets in the energy envelope; for Drum Lab this is **transient slicing**, not source separation.
- WAV analysis uses the file's native sample rate; compressed formats are decoded at 16 kHz stereo, so high-frequency features differ slightly.

## Provenance and future semantic search

Each analysis row stores `analysis_version` and `analyzed_at`. Any future estimator (better BPM, CLAP embeddings) should:

1. Introduce an `EmbeddingProvider` interface in the main process (`embedText`, `embedAudio`, model id, licence, vector dimensions).
2. Store vectors with model provenance and confidence per row (new table or column with migration v2).
3. Combine semantic similarity with the existing exact SQL filters (never replace them).
4. Work fully offline at query time with a commercially compatible model.

No semantic model is integrated yet. Natural-language retrieval is **planned**, not implemented.

## Drum Lab slicing

`detectTransients` → `buildSliceSuggestions(onsets, duration, minSliceSec = 0.08)`: boundaries start at 0, include onsets spaced ≥ 80 ms, end at duration. Each slice carries a heuristic confidence. Export writes 16-bit/float WAV slices via `sliceWavToFile` (native, no re-encode) or FFmpeg for compressed inputs.
