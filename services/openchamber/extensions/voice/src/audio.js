export const RATE = 16_000

/** Float chunks of any sample rate → 16-bit mono PCM at 16 kHz, averaging the samples it drops. */
export function toPcm16(chunks, sampleRate) {
  const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  const samples = new Float32Array(length)
  let offset = 0
  for (const chunk of chunks) {
    samples.set(chunk, offset)
    offset += chunk.length
  }
  const step = sampleRate / RATE
  const out = new Int16Array(Math.floor(length / step))
  for (let i = 0; i < out.length; i++) {
    const from = Math.floor(i * step)
    const to = Math.max(from + 1, Math.min(length, Math.floor((i + 1) * step)))
    let sum = 0
    for (let j = from; j < to; j++) sum += samples[j]
    out[i] = Math.max(-1, Math.min(1, sum / (to - from))) * 32767
  }
  return new Uint8Array(out.buffer)
}

export function loudness(chunk) {
  let sum = 0
  for (const sample of chunk) sum += sample * sample
  return Math.sqrt(sum / chunk.length)
}
