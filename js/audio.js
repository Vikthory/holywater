// Audio reactivity: mic or dropped/played file -> AnalyserNode -> state.audio { level, bass, mid, high } (0..1, smoothed)
// plus beat detection: state.audio.beat (1 on a beat, decays to 0) and state.audio.beats (count).
const BANDS = { bass: [20, 150], mid: [150, 2000], high: [2000, 10000] };
const BEAT = { ratio: 1.35, floor: 0.06, minGap: 0.22, avgTau: 1, decayTau: 0.12 };

export function createAudio(state) {
  let ctx, analyser, dest, data, source, mediaStream, el, url, mode = 'off';
  const peak = { level: 0, bass: 0, mid: 0, high: 0 };
  let bassAvg = 0, sinceBeat = 1e9;

  function ensureCtx() {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.5;
      analyser.minDecibels = -85; analyser.maxDecibels = -15;
      data = new Uint8Array(analyser.frequencyBinCount);
      dest = ctx.createMediaStreamDestination();
    }
    return ctx.state === 'suspended' ? ctx.resume() : Promise.resolve();
  }

  function stop() {
    try { source?.disconnect(); } catch {}
    mediaStream?.getTracks().forEach(t => t.stop());
    if (el) { el.pause(); el.removeAttribute('src'); el.load(); }
    if (url) URL.revokeObjectURL(url);
    source = mediaStream = el = url = null;
    mode = 'off';
  }

  async function startMic() {
    await ensureCtx();
    const ms = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    stop();
    mediaStream = ms;
    source = ctx.createMediaStreamSource(ms);
    source.connect(analyser); source.connect(dest); // not to speakers: avoids feedback
    mode = 'mic';
  }

  async function playFile(file) {
    await ensureCtx();
    stop();
    url = URL.createObjectURL(file);
    el = new Audio(url);
    el.loop = true;
    source = ctx.createMediaElementSource(el);
    source.connect(analyser); source.connect(ctx.destination); source.connect(dest);
    mode = 'file';
    await el.play();
  }

  // dropped audio files (main.js only handles images)
  addEventListener('drop', e => {
    const f = [...(e.dataTransfer?.files || [])].find(f => f.type.startsWith('audio/'));
    if (!f) return;
    e.preventDefault();
    playFile(f).catch(err => console.error('audio', err));
  });

  const bandAvg = ([lo, hi]) => {
    const hz = ctx.sampleRate / 2 / data.length;
    const a = Math.max(1, Math.floor(lo / hz)), b = Math.min(data.length - 1, Math.ceil(hi / hz));
    let s = 0;
    for (let i = a; i <= b; i++) s += data[i];
    return s / ((b - a + 1) * 255);
  };

  function update(dt) {
    const a = state.audio, live = mode !== 'off' && analyser;
    if (live) analyser.getByteFrequencyData(data);
    const t = {};
    a.beat = (a.beat || 0) * Math.exp(-dt / BEAT.decayTau);
    if (a.beat < 1e-3) a.beat = 0;
    a.beats ||= 0;
    sinceBeat += dt;
    for (const k in BANDS) {
      t[k] = 0;
      if (live) {
        const v = bandAvg(BANDS[k]);
        if (k === 'bass') {
          // beat = raw bass jumps well above its ~1 s running average
          if (v > bassAvg * BEAT.ratio && v > BEAT.floor && sinceBeat >= BEAT.minGap) {
            a.beat = 1; a.beats++; sinceBeat = 0;
          }
          bassAvg += (v - bassAvg) * (1 - Math.exp(-dt / BEAT.avgTau));
        }
        // adaptive gain: slowly decaying running peak, with a floor so silence stays quiet
        peak[k] = Math.max(v, peak[k] * Math.exp(-dt * 0.25), 0.08);
        t[k] = Math.min(1, v / peak[k]) ** 2; // square for punch
      }
    }
    t.level = 0.5 * Math.max(t.bass, t.mid, t.high) + (t.bass + t.mid + t.high) / 6;
    for (const k in t) {
      const target = t[k];
      const rate = target > a[k] ? 25 : 4; // fast attack, slower release
      a[k] += (target - a[k]) * (1 - Math.exp(-dt * rate));
      if (a[k] < 1e-4) a[k] = 0;
    }
  }

  const api = {
    update, startMic, playFile, stop,
    get active() { return mode; },
    get stream() { return mode !== 'off' && dest ? dest.stream : null; },
  };
  state.audioCtl = api;
  return api;
}
