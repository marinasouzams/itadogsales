/**
 * Som de "venda nova" (caixa registradora), gerado no navegador — sem arquivo de áudio.
 * O navegador só libera som depois de um toque/clique na página: unlockSaleSound()
 * é chamado no primeiro clique e deixa o áudio pronto.
 */
let ctx: AudioContext | null = null

function audio(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AC) return null
  if (!ctx) ctx = new AC()
  return ctx
}

export function unlockSaleSound(): void {
  const a = audio()
  if (a && a.state === 'suspended') a.resume().catch(() => {})
}

function bell(a: AudioContext, at: number, freq: number, dur: number, gain: number) {
  for (const [mult, g] of [[1, 1], [2.76, 0.35], [5.4, 0.15]] as const) {
    const osc = a.createOscillator()
    const vol = a.createGain()
    osc.type = 'sine'
    osc.frequency.value = freq * mult
    vol.gain.setValueAtTime(0.0001, at)
    vol.gain.exponentialRampToValueAtTime(gain * g, at + 0.005)
    vol.gain.exponentialRampToValueAtTime(0.0001, at + dur)
    osc.connect(vol).connect(a.destination)
    osc.start(at)
    osc.stop(at + dur + 0.05)
  }
}

function drawer(a: AudioContext, at: number) {
  const len = Math.floor(a.sampleRate * 0.12)
  const buf = a.createBuffer(1, len, a.sampleRate)
  const data = buf.getChannelData(0)
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2
  const src = a.createBufferSource()
  const filter = a.createBiquadFilter()
  const vol = a.createGain()
  src.buffer = buf
  filter.type = 'bandpass'
  filter.frequency.value = 2500
  vol.gain.value = 0.25
  src.connect(filter).connect(vol).connect(a.destination)
  src.start(at)
}

/** Toca o "cha-ching". Devolve false se o navegador ainda não liberou o som. */
export function playSaleSound(): boolean {
  const a = audio()
  if (!a) return false
  const play = () => {
    const t = a.currentTime + 0.02
    drawer(a, t)
    bell(a, t + 0.08, 1318.5, 0.5, 0.18)
    bell(a, t + 0.2, 1760, 0.9, 0.2)
  }
  if (a.state === 'running') { play(); return true }
  a.resume().then(() => { if (a.state === 'running') play() }).catch(() => {})
  return false
}

const KEY = 'itadog.online.sound'
export function saleSoundEnabled(): boolean {
  try { return localStorage.getItem(KEY) !== 'off' } catch { return true }
}
export function setSaleSoundEnabled(on: boolean): void {
  try { localStorage.setItem(KEY, on ? 'on' : 'off') } catch { /* sem armazenamento */ }
}
