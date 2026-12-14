import { useEffect, useMemo, useRef, useState } from 'react';
import { Play, Pause, RotateCcw, RotateCw, Volume2, VolumeX, Repeat, Music } from 'lucide-react';
import { realUrl } from '../components/preview/Viewers';
import { blobRegistry, loadBlob } from '../store/DriveStore';
import { useActiveT as useT } from '../i18n';

const fmt = (t) => {
  if (!Number.isFinite(t)) return '0:00';
  const s = Math.floor(t % 60); const m = Math.floor(t / 60) % 60; const h = Math.floor(t / 3600);
  return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s).padStart(2, '0')}`;
};
const hash = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

/** A short generated tune (WAV) so sample audio files without media data can still be played. */
export function sampleWav(seedText, seconds = 12) {
  const rate = 22050;
  const n = rate * seconds;
  const buf = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buf);
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 2, true);
  const h = hash(seedText);
  const scale = [0, 2, 4, 7, 9, 12, 14, 16]; // major pentatonic-ish
  const root = 220 * 2 ** (((h % 7) - 3) / 12);
  const step = 0.375; // seconds per note
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const k = Math.floor(t / step);
    const local = t - k * step;
    const deg = scale[(h >> (k % 24)) % scale.length ^ (k % 3)] ?? 0;
    const f = root * 2 ** (deg / 12);
    const env = Math.min(1, local * 40) * Math.exp(-local * 5);
    const bass = Math.sin(2 * Math.PI * (root / 2) * t) * 0.12 * (k % 4 === 0 ? Math.exp(-local * 3) : 0.4 * Math.exp(-local * 3));
    const fade = Math.min(1, t / 0.3, (seconds - t) / 1.2);
    const s = (Math.sin(2 * Math.PI * f * t) * 0.5 + Math.sin(4 * Math.PI * f * t) * 0.12) * env + bass;
    v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s * 0.6 * fade)) * 32767, true);
  }
  return new Blob([buf], { type: 'audio/wav' });
}

/**
 * Biggest file decoded for a waveform. Decoding expands audio to 32-bit samples (about 10 MB per minute of stereo
 * 44.1 kHz), so a compressed file of this size can already need several hundred MB; bigger ones get the plain player.
 */
export const MAX_WAVEFORM_BYTES = 15 * 1024 * 1024;
export const waveformAllowed = (size) => (Number(size) || 0) <= MAX_WAVEFORM_BYTES;

/**
 * The bytes the waveform is drawn from: the same bytes the player uses (already in this browser, or downloaded
 * once into the shared store, which the player then plays from), never a second download. null above the limit.
 */
async function waveformBlob(item, url, real) {
  if (!real) return (await fetch(url)).blob(); // the generated sample tone (an in-memory blob: URL)
  const have = blobRegistry.peek(item.id)?.blob;
  if (have) return waveformAllowed(have.size) ? have : null;
  if (!waveformAllowed(item.size)) return null; // checked before reading: decoding would need many times that
  if (item.dataUrl) return (await fetch(item.dataUrl)).blob();
  return (await loadBlob(item.id))?.blob || null;
}

/** Peak amplitudes (0..1) for drawing a waveform. Returns null if the browser can't decode the file. */
async function peaksOf(blob, bars) {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx || !blob || !waveformAllowed(blob.size)) return null;
  const data = await blob.arrayBuffer();
  const ctx = new Ctx();
  try {
    const audio = await ctx.decodeAudioData(data);
    const ch = audio.getChannelData(0);
    const size = Math.floor(ch.length / bars) || 1;
    const out = [];
    for (let b = 0; b < bars; b++) {
      let max = 0;
      for (let i = b * size, end = Math.min(ch.length, (b + 1) * size); i < end; i += 16) max = Math.max(max, Math.abs(ch[i]));
      out.push(max);
    }
    const top = Math.max(...out, 0.01);
    return out.map((x) => x / top);
  } finally { ctx.close?.(); }
}

/**
 * The address the <audio> element plays, kept for as long as the same version of the file is open. In server mode
 * the player starts on the server address; drawing the waveform downloads the bytes, and the file's URL then turns
 * into a local blob: one. Swapping the element's src at that moment would reload it (playback stops and jumps back
 * to the start), so the first address stays. It changes only for another file or version, when there was none yet,
 * or for the generated sample tone (replaced by real bytes, or re-made under a new address).
 * prev: { key, url, real } | null → the same object when nothing changes.
 */
export function pinnedSrc(prev, key, url, real) {
  if (prev && prev.key === key && prev.url && (prev.real || url === prev.url)) return prev;
  return { key, url: url || null, real: !!real };
}

const BARS = 120;
const SPEEDS = [0.75, 1, 1.25, 1.5, 2];

export default function AudioPlayer({ item }) {
  const t = useT();
  const real = realUrl(item);
  // Created and revoked in the same effect (a useMemo URL would be revoked by StrictMode's extra cleanup).
  const [sampleUrl, setSampleUrl] = useState(null);
  useEffect(() => {
    if (real) { setSampleUrl(null); return undefined; }
    const u = URL.createObjectURL(sampleWav(item.name));
    setSampleUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [real, item.name]);
  const url = real || sampleUrl;
  // What the player plays: pinned (see pinnedSrc), so the waveform's download doesn't restart playback.
  const [pin, setPin] = useState(() => pinnedSrc(null, `${item.id}@${item.version ?? ''}`, url, real));
  const nextPin = pinnedSrc(pin, `${item.id}@${item.version ?? ''}`, url, real);
  if (nextPin !== pin) setPin(nextPin);
  const src = nextPin.url || undefined;

  const ref = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [dur, setDur] = useState(0);
  const [vol, setVol] = useState(1);
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [loop, setLoop] = useState(false);
  const [peaks, setPeaks] = useState(null);
  const [error, setError] = useState(false);

  useEffect(() => { setError(false); setTime(0); setPlaying(false); }, [item.id]);
  // Keyed on the file (and whether it has real bytes), not the URL: when the bytes finish downloading the player's
  // URL turns into a local one, and that mustn't decode the file a second time.
  const hasUrl = !!url;
  const hasReal = !!real;
  useEffect(() => {
    let alive = true;
    setPeaks(null);
    if (!hasUrl) return undefined;
    waveformBlob(item, url, real).then((b) => peaksOf(b, BARS)).then((p) => { if (alive) setPeaks(p); }).catch(() => { if (alive) setPeaks(null); });
    return () => { alive = false; };
  }, [item.id, item.version, hasReal, hasUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (ref.current) ref.current.volume = vol; }, [vol]);
  useEffect(() => { if (ref.current) ref.current.muted = muted; }, [muted]);
  useEffect(() => { if (ref.current) ref.current.playbackRate = speed; }, [speed]);

  const toggle = () => {
    const a = ref.current;
    if (!a) return;
    if (a.paused) a.play().catch(() => setError(true)); else a.pause();
  };
  const seek = (t) => { const a = ref.current; if (a && Number.isFinite(a.duration)) a.currentTime = Math.max(0, Math.min(a.duration, t)); };

  // Space toggles playback; J/L skip like video players. Arrow keys stay with the preview (next/previous file).
  useEffect(() => {
    const onKey = (e) => {
      if (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(document.activeElement?.tagName) && e.key === ' ') return;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName) || document.activeElement?.isContentEditable) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === ' ' || e.key === 'k') { e.preventDefault(); toggle(); }
      if (e.key === 'j') seek((ref.current?.currentTime || 0) - 10);
      if (e.key === 'l') seek((ref.current?.currentTime || 0) + 10);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const pct = dur ? time / dur : 0;
  const onWave = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    seek(((e.clientX - r.left) / r.width) * dur);
  };
  const onWaveKey = (e) => {
    if (e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); seek(time + 5); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); seek(time - 5); }
  };
  const fallbackBars = useMemo(() => Array.from({ length: BARS }, (_, i) => 0.25 + 0.6 * Math.abs(Math.sin(i * 0.37 + hash(item.name) % 7) * Math.cos(i * 0.11))), [item.name]);
  const bars = peaks || fallbackBars;

  return (
    <div className="viewer-center dark">
      <div className="audio-card">
        <div className="audio-art" aria-hidden="true"><Music size={40} strokeWidth={1.4} /></div>
        <div className="audio-title truncate">{item.name.replace(/\.[^.]+$/, '')}</div>
        <div className="audio-sub">{real ? item.ext.toUpperCase() : t('Sample audio · generated preview tone')}</div>

        <audio ref={ref} src={src} preload="metadata" loop={loop}
          onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)}
          onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)} onLoadedMetadata={(e) => { setDur(e.currentTarget.duration); e.currentTarget.playbackRate = speed; }}
          onDurationChange={(e) => setDur(e.currentTarget.duration)} onError={() => setError(true)} />

        {error ? <div className="banner warning">{t("This browser can't play this audio format. Download the file to listen to it.")}</div> : (
          <>
            <div className="audio-wave" role="slider" tabIndex={0} aria-label={t('Seek')} aria-valuemin={0} aria-valuemax={Math.round(dur)} aria-valuenow={Math.round(time)} aria-valuetext={t('{time} of {duration}', { time: fmt(time), duration: fmt(dur) })}
              onClick={onWave} onKeyDown={onWaveKey}>
              {bars.map((p, i) => <span key={i} className={i / BARS < pct ? 'on' : ''} style={{ height: `${Math.max(6, p * 100)}%` }} />)}
            </div>
            <div className="audio-times"><span>{fmt(time)}</span><span>{fmt(dur)}</span></div>
            <div className="audio-controls">
              <button className={`icon-btn on-dark ${loop ? 'active' : ''}`} onClick={() => setLoop(!loop)} aria-pressed={loop} aria-label={t('Repeat')} data-tip={t('Repeat')}><Repeat size={17} /></button>
              <button className="icon-btn on-dark" onClick={() => seek(time - 10)} aria-label={t('Back 10 seconds')} data-tip={t('Back 10s (J)')}><RotateCcw size={18} /></button>
              <button className="audio-play" onClick={toggle} aria-label={playing ? t('Pause') : t('Play')} data-tip={playing ? t('Pause (Space)') : t('Play (Space)')}>
                {playing ? <Pause size={26} fill="currentColor" /> : <Play size={26} fill="currentColor" />}
              </button>
              <button className="icon-btn on-dark" onClick={() => seek(time + 10)} aria-label={t('Forward 10 seconds')} data-tip={t('Forward 10s (L)')}><RotateCw size={18} /></button>
              <select className="audio-speed" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label={t('Playback speed')}>
                {SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}
              </select>
            </div>
            <div className="audio-volume">
              <button className="icon-btn on-dark" onClick={() => setMuted(!muted)} aria-label={muted ? t('Unmute') : t('Mute')}>{muted || vol === 0 ? <VolumeX size={17} /> : <Volume2 size={17} />}</button>
              <input type="range" min={0} max={1} step={0.05} value={muted ? 0 : vol} onChange={(e) => { setVol(Number(e.target.value)); setMuted(false); }} aria-label={t('Volume')} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
