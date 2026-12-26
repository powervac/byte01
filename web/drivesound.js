// The sound of the disk drives: the spindle motor, the disk rubbing in its envelope, the steps of the
// head, the head magnet, the door. Everything is synthesized, there are no recordings.
// The controller (fdc.js) reports what the drive does; nothing here acts back on the machine.
// The emulated head gets to its track at once, a real one takes 6-30 ms per track, as the command
// asks. So the head here follows the emulated one with the speed of a real drive.
(function (root) {
'use strict';
const HZ = 3500000;                  // T-states per second
const REV = 700000;                  // one turn of the disk, 300 rpm
const IDLE = 15 * REV;               // the ВГ93 lets the head go after 15 idle turns, the motor stops with it
const STEP_MS = [6, 12, 20, 30];     // step rates of the ВГ93 at 1 MHz (bits 0-1 of the command)
const MAX_LAG = 0.5;                 // seconds the heard head may be behind the emulated one

// a part that rings when it is hit: [frequency, time to fade in seconds, loudness]
const STEP = [[105, 0.014, 0.50], [390, 0.007, 0.34], [1250, 0.0035, 0.26], [3300, 0.0015, 0.16]];
const MAGNET = [[170, 0.016, 0.42], [820, 0.007, 0.30], [2500, 0.003, 0.22]];

class Ring {
  constructor(parts, rate, pitch) {
    this.p = parts.map(([f, fade, loud]) => {
      const w = 2 * Math.PI * f * pitch / rate, r = Math.exp(-1 / (fade * rate));
      return { a: 2 * r * Math.cos(w), b: r * r, k: loud * Math.sin(w), y1: 0, y2: 0 };
    });
  }
  next(hit) {
    let s = 0;
    for (const p of this.p) { const y = p.a * p.y1 - p.b * p.y2 + hit * p.k; p.y2 = p.y1; p.y1 = y; s += y; }
    return s;
  }
}

class DriveSound {
  constructor() {
    this.on = true;
    this.volume = 0.5;               // 0 .. 1
    this.steps = 0;                  // steps heard so far (for the tests)
    this.rate = 0;
    this.log = [];                   // what happened since the last frame: [T, what, drive, ...]
    this.lastCmd = -1e12;            // when the controller last worked: the motor runs IDLE longer
    this.active = 0;                 // the drive in use
    this.disks = null;               // to notice a disk being put in or taken out
    this.end = 0;                    // T of the end of the last frame heard
    this.speed = 0; this.angle = 0; this.hum = 0; this.loaded = false;
    this.lp = this.lp2 = this.hp = 0; this.rnd = 1;
    this.head = [0, 1].map(() => ({ pos: 0, path: [], wait: 0 }));
    this.hits = [];                  // knocks to come: [samples left, strength]
  }
  // ---- from the controller ----
  note(T, what, drive, from, to, rate) {
    // nobody listens (Turbo, no sound): keep only the last second
    if (this.log.length > 500 && T - this.log[0][0] > HZ) this.log.splice(0, 250);
    this.log.push([T, what, drive & 1, from, to, rate]);
  }
  setRate(rate) {
    this.rate = rate;
    this.step = [1, 1.07].map((p) => new Ring(STEP, rate, p));   // two drives never sound quite the same
    this.magnet = new Ring(MAGNET, rate, 1);
  }
  noise() { let x = this.rnd; x ^= x << 13; x ^= x >>> 17; x ^= x << 5; this.rnd = x; return x / 2147483648; }

  apply(e, heard) {
    const [T, what, drive, from, to, r] = e;
    this.lastCmd = T; this.active = drive;
    if (what !== 'seek') return;
    const h = this.head[drive];
    if (!heard) { h.pos = to; h.path.length = 0; return; }
    if (!h.path.length) h.pos = from;                            // the machine was reset or a snapshot loaded
    const ms = STEP_MS[r];
    let left = 0, at = h.pos;
    for (const p of h.path) { left += Math.abs(p.to - at) * p.ms; at = p.to; }
    if (left > MAX_LAG * 1000) h.path.length = 0;                // far behind: go straight to the last track
    h.path.push({ to, ms });
  }

  // Adds the sound to one frame of samples. T0, T1: when the frame began and ended. rate: samples per
  // second. disks: what is in the drives
  mix(left, right, T0, T1, rate, disks) {
    if (this.rate !== rate) this.setRate(rate);
    const log = this.log, n = left.length;
    const gap = Math.abs(T0 - this.end) > (T1 - T0) * 3;         // time went by unheard, or the clock was reset
    this.end = T1;
    if (this.lastCmd > T1) this.lastCmd = -1e12;
    if (this.disks && !gap) disks.forEach((d, i) => {
      if (d === this.disks[i]) return;
      this.hits.push([0, 0.8], [Math.round(rate * 0.11), 1.3]);  // the disk goes in or out, then the door lever
    });
    this.disks = disks.slice(0, 2);
    let k = 0;
    while (k < log.length && log[k][0] < T0) this.apply(log[k++], !gap);
    if (gap) this.loaded = T0 - this.lastCmd < IDLE;
    const vol = this.on ? this.volume * 1.6 : 0;
    const up = 1 / (0.35 * rate), down = 1 / (0.7 * rate);
    const c1 = 1 - Math.exp(-2 * Math.PI * 700 / rate), c2 = 1 - Math.exp(-2 * Math.PI * 180 / rate);
    const c3 = 1 - Math.exp(-2 * Math.PI * 2600 / rate);
    for (let i = 0; i < n; i++) {
      const T = T0 + (T1 - T0) * i / n;
      while (k < log.length && log[k][0] <= T) this.apply(log[k++], true);
      const run = T - this.lastCmd < IDLE;
      let mag = 0;
      if (run !== this.loaded) { this.loaded = run; mag = run ? 0.7 : 0.45; }   // the head magnet
      for (const h of this.hits) if (h[0]-- === 0) mag += h[1];
      // the motor
      if (run) this.speed = Math.min(1, this.speed + up); else this.speed = Math.max(0, this.speed - down);
      let s = 0;
      const v = this.speed;
      if (v > 0) {
        this.angle += 5 * v / rate; if (this.angle >= 1) this.angle -= 1;       // 5 turns a second
        this.hum += 2 * Math.PI * 60 * v / rate; if (this.hum > 200 * Math.PI) this.hum -= 200 * Math.PI;
        const turn = 2 * Math.PI * this.angle, x = this.noise();
        this.lp += (x - this.lp) * c1; this.lp2 += (this.lp - this.lp2) * c2;   // 180 .. 700 Hz: the bearing
        this.hp += (x - this.hp) * c3;
        s = v * (0.016 * Math.sin(this.hum) + 0.011 * Math.sin(2 * this.hum + 0.7) + 0.005 * Math.sin(5 * this.hum)
          + (this.lp - this.lp2) * 0.085 * (1 + 0.25 * Math.sin(turn)));
        // the disk rubs in its envelope, once a turn harder; more with the head pressed to it
        if (disks[this.active]) {
          const rub = Math.pow(0.5 + 0.5 * Math.sin(turn + 1), 3) + 0.35 * Math.pow(0.5 + 0.5 * Math.sin(2 * turn), 2);
          s += v * (this.hp - this.lp) * 0.05 * (0.35 + rub) * (run ? 1 : 0.6);
        }
      }
      // the head: one knock for every track, every second one a little weaker (the phases of the motor)
      for (let d = 0; d < 2; d++) {
        const h = this.head[d];
        let hit = 0;
        if (h.wait > 0) h.wait--;
        else if (h.path.length) {
          const p = h.path[0];
          if (h.pos !== p.to) {
            h.pos += h.pos < p.to ? 1 : -1; this.steps++;
            hit = (h.pos & 1 ? 0.85 : 1) * (0.94 + 0.06 * this.noise());
            h.wait = Math.round(p.ms * rate / 1000) - 1;
          }
          if (h.pos === p.to) h.path.shift();
        }
        s += this.step[d].next(hit) * 0.6;
      }
      s = (s + this.magnet.next(mag) * 0.7) * vol;
      left[i] += s; right[i] += s;
    }
    while (k < log.length) this.apply(log[k++], true);
    log.length = 0;
    this.hits = this.hits.filter((h) => h[0] >= 0);
  }
}
root.DriveSound = DriveSound;
if (typeof module !== 'undefined') module.exports = { DriveSound };
})(typeof window !== 'undefined' ? window : globalThis);
