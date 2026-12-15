/* Explosion effects: particles, screen shake / flash and synthesized sound (no audio files). */

const MAX_PARTICLES = 600;
const rand = (a, b) => a + Math.random() * (b - a);
const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ------------------------------ Sound ------------------------------------ */
class Sound {
  constructor() {
    this.ctx = null;
    this.muted = false;
    // Browsers only allow audio after the user touches the page.
    const unlock = () => this.init();
    for (const ev of ['pointerdown', 'pointerup', 'keydown', 'touchend']) window.addEventListener(ev, unlock, true);
  }

  init() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    if (!this.ctx) {
      this.ctx = new AC();
      const comp = this.ctx.createDynamicsCompressor();   // loud, but no clipping
      comp.threshold.value = -10;
      comp.ratio.value = 12;
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 1;
      this.master.connect(comp).connect(this.ctx.destination);

      const len = this.ctx.sampleRate * 2;
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

      // One continuous hiss whose volume follows the venting capacitors.
      const src = this.noiseSource(true);
      const band = this.filter('bandpass', 5200, 0.8);
      this.hissGain = this.ctx.createGain();
      this.hissGain.gain.value = 0;
      src.connect(band).connect(this.hissGain).connect(this.master);
      src.start();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  noiseSource(loop = false) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = loop;
    return src;
  }

  filter(type, freq, q = 0.7) {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return f;
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master) this.master.gain.value = muted ? 0 : 1;
  }

  hiss(level) {
    if (this.hissGain) this.hissGain.gain.setTargetAtTime(level * 0.45, this.ctx.currentTime, 0.06);
  }

  burst({ type, freq, end = freq, gain, time, delay = 0 }) {
    const t = this.ctx.currentTime + delay;
    const src = this.noiseSource();
    const f = this.filter(type, freq);
    f.frequency.setValueAtTime(freq, t);
    f.frequency.exponentialRampToValueAtTime(end, t + time);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + time);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random() * 0.5);
    src.stop(t + time);
  }

  /** Metallic creak while the can swells. */
  tick() {
    if (!this.ctx) return;
    this.burst({ type: 'bandpass', freq: rand(900, 2600), gain: 0.5, time: 0.05 });
  }

  /** Short, low-level crackle while a simulated integrated circuit overheats. */
  sizzle(level, dt = 1 / 60) {
    if (!this.ctx || level <= 0.02) return;
    this.sizzleAcc = (this.sizzleAcc || 0) + dt * (4 + 42 * level);
    while (this.sizzleAcc >= 1) {
      this.sizzleAcc -= 1;
      this.burst({ type: 'highpass', freq: rand(2800, 7200), gain: rand(0.08, 0.22) * (0.5 + level), time: rand(0.008, 0.025) });
      if (Math.random() < 0.12 * level) this.burst({ type: 'bandpass', freq: rand(850, 2100), gain: rand(0.12, 0.28), time: 0.025 });
    }
  }

  /** Throttled high-voltage arc crackle. level: 0 (weak) … 1 (strong); call every frame while arcing. */
  crackle(level = 0.5) {
    if (!this.ctx) return;
    const now = performance.now();
    if (now - (this.lastCrackle || 0) < 95 - 55 * level) return;
    this.lastCrackle = now;
    this.burst({ type: 'highpass', freq: rand(2500, 7500), gain: rand(0.25, 0.55) * (0.6 + level), time: rand(0.012, 0.04) });
    if (Math.random() < 0.55) this.burst({ type: 'bandpass', freq: rand(300, 1200), gain: 0.1 + rand(0.1, 0.3) * level, time: rand(0.02, 0.05) });
  }

  /** A brief synthesized pop when the simulated MCU latches into a failed state. */
  pop(size = 0.3) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.burst({ type: 'highpass', freq: 3200, gain: 1.1 + size, time: 0.045 });
    this.burst({ type: 'bandpass', freq: 1450, end: 260, gain: 0.7 + size, time: 0.16 });
    const osc = this.ctx.createOscillator();
    osc.frequency.setValueAtTime(165, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.18);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.45 + size * 0.6, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
    osc.connect(gain).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.22);
  }

  /** size: 0 (tiny ceramic) … 1 (big electrolytic). Bigger = deeper, louder, longer. */
  boom(size) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.burst({ type: 'highpass', freq: 1800, gain: 1.6 + size, time: 0.06 + size * 0.05 });             // crack
    this.burst({ type: 'lowpass', freq: 4200 - 2600 * size, end: 90, gain: 0.8 + 2 * size, time: 0.25 + 1.5 * size }); // blast
    this.burst({ type: 'lowpass', freq: 500, end: 60, gain: 1.2 * size, time: 0.6 + 1.8 * size, delay: 0.09 });        // rumble

    const osc = this.ctx.createOscillator();                                                             // chest thump
    osc.frequency.setValueAtTime(230 - 130 * size, t);
    osc.frequency.exponentialRampToValueAtTime(28, t + 0.2 + 0.6 * size);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.4 + 1.8 * size, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.25 + 0.8 * size);
    osc.connect(g).connect(this.master);
    osc.start(t);
    osc.stop(t + 0.3 + 0.8 * size);

    for (let i = 0; i < 4 + size * 10; i++) {                                                            // falling debris
      this.burst({ type: 'bandpass', freq: rand(2000, 6000), gain: rand(0.1, 0.4), time: 0.03, delay: rand(0.15, 0.5 + size) });
    }
  }
}

/* ----------------------------- Particles --------------------------------- */
class Effects {
  constructor() {
    this.sound = new Sound();
    this.clear();
  }

  clear() {
    this.particles = [];
    this.shake = 0;
    this.shakeX = 0;
    this.shakeY = 0;
    this.flash = 0;
    this.sound.hiss(0);
  }

  add(p) {
    if (this.particles.length >= MAX_PARTICLES) this.particles.shift();
    this.particles.push({ age: 0, vx: 0, vy: 0, rot: 0, spin: 0, ...p });
  }

  smoke(x, y, { size = 8, dark = 0, spread = 20, rise = 45 } = {}) {
    const shade = Math.round(rand(150, 205) - dark * 110);
    this.add({ kind: 'smoke', x: x + rand(-4, 4), y, vx: rand(-spread, spread), vy: -rand(rise * 0.5, rise),
      r: size * rand(0.7, 1.3), grow: size * 1.8, life: rand(1.2, 2.6), color: `${shade},${shade},${shade + 6}` });
  }

  /** Faint warm haze that drifts upward from hot parts. */
  heat(x, y, { size = 5, spread = 6, rise = 55 } = {}) {
    this.add({ kind: 'smoke', alpha: 0.1, x: x + rand(-4, 4), y, vx: rand(-spread, spread), vy: -rand(rise * 0.6, rise),
      r: size * rand(0.8, 1.3), grow: size * 1.2, life: rand(0.7, 1.3), color: '251,191,120' });
  }

  spark(x, y, speed) {
    const a = rand(0, Math.PI * 2), v = rand(speed * 0.3, speed);
    this.add({ kind: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - speed * 0.25,
      life: rand(0.25, 0.9), color: Math.random() < 0.5 ? '#fde047' : '#fb923c' });
  }

  explode(x, y, size, electrolytic) {
    const k = 0.35 + size;   // overall scale
    this.sound.boom(size);
    this.add({ kind: 'flash', x, y, r: 50 + 170 * size, life: 0.18 + 0.12 * size });
    this.add({ kind: 'ring', x, y, r: 60 + 240 * size, life: 0.3 + 0.3 * size });
    for (let i = 0; i < 14 + 30 * k; i++) {
      this.add({ kind: 'fire', x: x + rand(-10, 10), y: y + rand(-14, 8), vx: rand(-90, 90) * k, vy: rand(-140, 40) * k,
        r: rand(5, 14) * k, life: rand(0.18, 0.55) });
    }
    for (let i = 0; i < 25 + 90 * size; i++) this.spark(x, y, 150 + 420 * size);
    for (let i = 0; i < 16 + 34 * size; i++) this.smoke(x, y, { size: 7 + 16 * size, dark: rand(0.1, 0.8), spread: 30 + 90 * size, rise: 40 + 90 * size });
    const colors = electrolytic ? ['#cbd5e1', '#e2e8f0', '#1e40af', '#fef3c7'] : ['#f59e0b', '#b45309', '#94a3b8'];
    for (let i = 0; i < 8 + 34 * size; i++) {
      this.add({ kind: 'debris', x, y, vx: rand(-260, 260) * k, vy: rand(-420, -60) * k, rot: rand(0, 6), spin: rand(-14, 14),
        w: rand(3, 9) * (0.6 + size), h: rand(2, 5) * (0.6 + size), life: rand(0.9, 2.2), color: colors[i % colors.length] });
    }
    if (!calm) {
      this.shake = Math.max(this.shake, 3 + 22 * size);
      this.flash = Math.max(this.flash, 0.15 + 0.55 * size);
    }
    navigator.vibrate?.(Math.round(40 + 260 * size));
  }

  update(dt) {
    this.shake *= Math.exp(-7 * dt);
    this.flash = Math.max(0, this.flash - dt * 2.8);
    this.shakeX = this.shake > 0.3 ? rand(-this.shake, this.shake) : 0;
    this.shakeY = this.shake > 0.3 ? rand(-this.shake, this.shake) : 0;
    this.particles = this.particles.filter(p => {
      p.age += dt;
      if (p.kind === 'smoke') { p.vx *= Math.exp(-1.6 * dt); p.vy *= Math.exp(-0.7 * dt); p.r += p.grow * dt; }
      if (p.kind === 'spark' || p.kind === 'debris') p.vy += 620 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.spin * dt;
      return p.age < p.life;
    });
  }

  draw(ctx) {
    ctx.save();
    for (const p of this.particles) {
      const t = p.age / p.life, a = 1 - t;
      ctx.globalCompositeOperation = (p.kind === 'fire' || p.kind === 'flash') ? 'screen' : 'source-over';
      ctx.globalAlpha = 1;
      if (p.kind === 'smoke') {
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r);
        g.addColorStop(0, `rgba(${p.color},${(p.alpha ?? 0.6) * a})`);
        g.addColorStop(1, `rgba(${p.color},0)`);
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
      } else if (p.kind === 'fire' || p.kind === 'flash') {
        const r = p.r * (p.kind === 'flash' ? 0.5 + t : 1 + t);
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
        g.addColorStop(0, `rgba(255,250,200,${a})`);
        g.addColorStop(0.45, `rgba(251,146,60,${0.85 * a})`);
        g.addColorStop(1, 'rgba(220,38,38,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill();
      } else if (p.kind === 'ring') {
        ctx.strokeStyle = `rgba(100,116,139,${0.55 * a})`;
        ctx.lineWidth = 1 + 7 * a;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.r * t, 0, Math.PI * 2); ctx.stroke();
      } else if (p.kind === 'spark') {
        ctx.globalAlpha = a;
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 2.2;
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03); ctx.stroke();
      } else {
        ctx.save();
        ctx.globalAlpha = Math.min(1, a * 2);
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }
    }
    ctx.restore();
  }
}

export const fx = new Effects();
