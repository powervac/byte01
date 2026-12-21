// ПЭВМ «Байт-01» (БЭМЗ) — machine emulation
// The raster, CPU clock gating, INT and the picture pipeline are a pixel-by-pixel model of the
// «Байт» schematic driven by the two video PROMs (DD9/DD10 on Байт-01 = DD10/DD11 on «Байт»):
//  line counter DD2-DD4: 0x000..0x0FF, preset 0x140..0x1FF -> 448 px (7 MHz) = 224 T
//  frame counter DD5-DD7: +1 at the start of line blanking, load 0x128 -> 0x1F0 -> 312 lines
//  frame = 69888 T (50.08 Hz); INT = 33 T on line 0xF8; see analyzeProms() and README.md
(function (root) {
'use strict';
const Z80 = root.Z80;
const { FDC, Disk } = root;

const PALETTE = [
  [0,0,0],[0,0,0xc0],[0xc0,0,0],[0xc0,0,0xc0],[0,0xc0,0],[0,0xc0,0xc0],[0xc0,0xc0,0],[0xc0,0xc0,0xc0],
  [0,0,0],[0,0,0xff],[0xff,0,0],[0xff,0,0xff],[0,0xff,0],[0,0xff,0xff],[0xff,0xff,0],[0xff,0xff,0xff]];

// Keyboard: rows = address lines A8..A15, bits D0..D4 + D5,D7 (extended Байт keys)
const K = (row, bit) => [row, bit];
const CS = K(0, 0), SS = K(7, 1);
const KEYMAP = {
  ShiftLeft: [CS], ShiftRight: [CS], ControlLeft: [SS], ControlRight: [SS],
  KeyZ: [K(0,1)], KeyX: [K(0,2)], KeyC: [K(0,3)], KeyV: [K(0,4)], Period: [K(0,7)],          // Ю ПФ6
  KeyA: [K(1,0)], KeyS: [K(1,1)], KeyD: [K(1,2)], KeyF: [K(1,3)], KeyG: [K(1,4)],
  Minus: [K(1,5)], Quote: [K(1,7)],                                                         // ЛАТ, Э ПФ4
  KeyQ: [K(2,0)], KeyW: [K(2,1)], KeyE: [K(2,2)], KeyR: [K(2,3)], KeyT: [K(2,4)],
  Digit1: [K(3,0)], Digit2: [K(3,1)], Digit3: [K(3,2)], Digit4: [K(3,3)], Digit5: [K(3,4)],
  Digit0: [K(4,0)], Digit9: [K(4,1)], Digit8: [K(4,2)], Digit7: [K(4,3)], Digit6: [K(4,4)],
  Backslash: [K(4,5)], BracketRight: [K(4,7)],                                              // РУС, Ъ ПФ2
  KeyP: [K(5,0)], KeyO: [K(5,1)], KeyI: [K(5,2)], KeyU: [K(5,3)], KeyY: [K(5,4)],
  Equal: [K(5,5)], BracketLeft: [K(5,7)],                                                   // ЛАТ/РУС, Х ПФ1
  Enter: [K(6,0)], KeyL: [K(6,1)], KeyK: [K(6,2)], KeyJ: [K(6,3)], KeyH: [K(6,4)], Semicolon: [K(6,7)], // Ж ПФ3
  Space: [K(7,0)], KeyM: [K(7,2)], KeyN: [K(7,3)], KeyB: [K(7,4)], Comma: [K(7,7)],         // Б ПФ5
  // composite keys
  Backspace: [CS, K(4,0)], ArrowLeft: [CS, K(3,4)], ArrowDown: [CS, K(4,4)], ArrowUp: [CS, K(4,3)],
  ArrowRight: [CS, K(4,2)], Escape: [CS, K(7,0)], CapsLock: [CS, K(3,1)], Tab: [CS, SS],
  Insert: [CS, K(3,0)], Home: [CS, K(3,2)], End: [CS, K(3,3)], Backquote: [CS, K(4,1)],
  AltLeft: [SS, K(0,1)], AltRight: [SS, K(5,0)],
};

class PIT { // КР580ВИ53 as sound generator, clock 2 MHz
  constructor() { this.reset(); }
  reset() {
    this.ch = [0, 1, 2].map(() => ({ mode: 3, rw: 3, div: 5602, lsb: null, flip: false, phase: 0, out: 1 }));
  }
  writeCtl(v) {
    const n = v >> 6; if (n === 3) return;
    const c = this.ch[n]; const rw = (v >> 4) & 3;
    if (rw === 0) return; // latch
    c.rw = rw; c.mode = (v >> 1) & 7; if (c.mode > 5) c.mode -= 4; c.flip = false; c.armed = false; c.out = 1;
  }
  writeCh(n, v) {
    const c = this.ch[n];
    if (c.rw === 1) c.div = (c.div & 0xff00) | v;
    else if (c.rw === 2) c.div = (c.div & 0xff) | (v << 8);
    else { if (!c.flip) { c.lsb = v; c.flip = true; return; } c.div = c.lsb | (v << 8); c.flip = false; }
    c.armed = true;
  }
  level(n, dt) { // advance by dt microseconds*2 (2MHz ticks) and return output 0/1
    const c = this.ch[n];
    const d = c.div || 65536;
    if (!c.armed || (c.mode !== 3 && c.mode !== 2) || d < 2) return c.mode === 0 && c.armed ? 1 : 1;
    c.phase = (c.phase + dt) % d;
    if (c.mode === 3) return c.phase < d / 2 ? 1 : 0;
    return c.phase < 1 ? 0 : 1;
  }
}

// AY-3-8912 (128K model). Registers are written in time order during mixing (see mixAudio).
const AY_VOL = [0, 0.0137, 0.0205, 0.0291, 0.0423, 0.0618, 0.0847, 0.1369, 0.1691, 0.2647, 0.3527, 0.4499, 0.5704, 0.6873, 0.8482, 1];
const AY_MASK = [0xff, 0x0f, 0xff, 0x0f, 0xff, 0x0f, 0x1f, 0xff, 0x1f, 0x1f, 0x1f, 0xff, 0xff, 0x0f, 0xff, 0xff];
class AY {
  constructor(clock) { this.clock = clock; this.reset(); }
  reset() {
    this.r = new Uint8Array(16); this.sel = 0;
    this.ch = [0, 0, 0];                 // output of channels A, B, C in the last sample
    this.tc = [0, 0, 0]; this.to = [0, 0, 0]; this.nc = 0; this.lfsr = 1; this.no = 0;
    this.ec = 0; this.ep = 0; this.ehold = false; this.eatt = 0; this.half = 0; this.frac = 0;
  }
  write(reg, v) {
    reg &= 15; this.r[reg] = v & AY_MASK[reg];
    if (reg === 13) { this.ep = 0; this.ec = 0; this.ehold = false; this.eatt = (v & 4) ? 15 : 0; }
  }
  envVal() { return this.ehold ? this.eheld : (this.eatt ? this.ep : 15 - this.ep); }
  envStep() {
    if (this.ehold) return;
    if (++this.ep < 16) return;
    const sh = this.r[13];
    if (!(sh & 8)) { this.ehold = true; this.eheld = 0; return; }
    if (sh & 1) { this.ehold = true; this.eheld = ((sh >> 2) ^ (sh >> 1)) & 1 ? 15 : 0; return; }
    if (sh & 2) this.eatt ^= 15;
    this.ep = 0;
  }
  // one step of the generators, at clock/8
  tick() {
    const r = this.r;
    for (let c = 0; c < 3; c++) {
      const per = (r[c * 2] | (r[c * 2 + 1] << 8)) || 1;
      if (++this.tc[c] >= per) { this.tc[c] = 0; this.to[c] ^= 1; }
    }
    this.half ^= 1;
    if (!this.half) { // clock/16
      if (++this.nc >= ((r[6] & 31) || 1)) {
        this.nc = 0;
        const bit = (this.lfsr ^ (this.lfsr >> 3)) & 1;
        this.lfsr = (this.lfsr >> 1) | (bit << 16); this.no = this.lfsr & 1;
      }
      if (++this.ec >= ((r[11] | (r[12] << 8)) || 1)) { this.ec = 0; this.envStep(); }
    }
  }
  // one output sample: the average level over exactly its duration. A step of the generators rarely
  // ends where a sample does, so it is shared between the two samples in proportion
  sample(rate) {
    const r = this.r, span = this.clock / 8 / rate;
    let need = span, a0 = 0, a1 = 0, a2 = 0;
    while (need > 1e-9) {
      if (this.frac <= 1e-9) { this.tick(); this.frac = 1; }  // frac: what is left of this step
      const part = Math.min(this.frac, need);
      this.frac -= part; need -= part;
      const mix = r[7];
      for (let c = 0; c < 3; c++) {
        const on = ((this.to[c] | (mix >> c)) & (this.no | (mix >> (c + 3))) & 1);
        if (!on) continue;
        const v = AY_VOL[(r[8 + c] & 16) ? this.envVal() : (r[8 + c] & 15)] * part;
        if (c === 0) a0 += v; else if (c === 1) a1 += v; else a2 += v;
      }
    }
    this.ch[0] = a0 / span; this.ch[1] = a1 / span; this.ch[2] = a2 / span;
    return (a0 + a1 + a2) / span;         // all three together
  }
}

// «Байт-01» with port #7FFD: the page of its RAM behind each Spectrum 128 page 0..7. With #7FFD = 0
// the map is the usual one of «Байт-01»: 5 = its screen (page 1), 2 = #8000 (page 4), 0 = #C000 (page 5),
// 7, the shadow screen = its second screen (page 3). Pages 4 and 6 share RAM with its own TR-DOS (6, 7)
const PAGE_7FFD = [5, 0, 4, 2, 6, 1, 7, 3];
const hex4 = (v) => v.toString(16).toUpperCase().padStart(4, '0');

// The sound is worked out OVER times finer than it is played, and then brought down through a low-pass
// filter. Without it the sharp edges of square waves turn into whistles and hiss that are not in the music
const OVER = 4;
// the filter: a windowed sinc cutting at 0.43 of the playing rate (about 20 kHz)
const FIR = (() => {
  const n = 128, cut = 0.43 / OVER, h = new Float32Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const x = i - (n - 1) / 2, w = 0.42 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)) + 0.08 * Math.cos(4 * Math.PI * i / (n - 1));
    h[i] = Math.sin(2 * Math.PI * cut * x) / (Math.PI * x) * w;
    sum += h[i];
  }
  return h.map((v) => v / sum);
})();
// takes OVER times as many samples as it gives; tail keeps the end of the piece before
function decimate(fine, tail) {
  const taps = FIR.length, all = new Float32Array(taps + fine.length);
  all.set(tail); all.set(fine, taps);
  const out = new Float32Array(fine.length / OVER);
  for (let i = 0; i < out.length; i++) {
    const at = i * OVER + OVER;
    let v = 0;
    for (let k = 0; k < taps; k++) v += all[at + k] * FIR[k];
    out[i] = v;
  }
  tail.set(all.subarray(all.length - taps));
  return out;
}

class Byte01 {
  constructor(opts) {
    this.rom = opts.rom;           // 16K
    this.rom01 = opts.rom;
    this.model = 'byte01';         // 'byte01' | 'byte'
    this.compat = false;           // кнопка «Совмест.» («Байт»)
    this.gate1f = false;           // DD29.2: set by reading port #1F, cleared by reset
    this.p7ffd = 0;                // «Байт» 128К: memory port #7FFD
    this.pagingA0 = true;          // its decoder also checks A0 (off: only A15 and A1, as real hardware)
    this.port7ffd = false;         // «Байт-01» with port #7FFD added: paging at #C000 and a shadow screen
    this.dosActive = false;        // Beta Disk: shadow TR-DOS ROM paged in
    this.trdosOn = true;           // «Байт», «Байт» 128К: the Beta Disk controller is installed
    this.beta01 = false;           // «Байт-01»: standard Beta Disk instead of its own TR-DOS (КВУ)
    this.ayOn = true;              // the AY-3-8910/8912 sound chip is installed
    this.soundDrive = true;        // SounDrive: four 8-bit DACs, ports #0F, #1F, #4F, #5F
    this.covox = true;             // LPT Covox: one 8-bit DAC, port #FB
    this.dac = new Uint8Array(5).fill(128); // what the DACs hold: SounDrive A-D, Covox
    this.gs = null;                // General Sound card (gs.js), if installed
    this.stereo = 'acb';           // 'acb' | 'abc' (AY: left, centre, right) | 'mono'
    this.mix = 0.3;                // how much the sides are mixed: 0 = fully apart, 1 = mono
    this.ay = new AY(1750000);     // live registers (for reading back)
    this.aySynth = new AY(1750000); // sound generation, fed in time order from beepLog
    const dd10 = opts.lineProm, dd11 = opts.frameProm;
    this.ram = new Uint8Array(8 * 16384);
    this.pages = [];
    for (let i = 0; i < 8; i++) this.pages.push(this.ram.subarray(i * 16384, (i + 1) * 16384));
    this.vram = this.pages[1];     // the RAM page the video controller reads
    this.cpu = new Z80(this);
    this.fdc = new FDC(this);
    this.pit = new PIT();
    this.kbd = new Uint8Array(8).fill(0xff);
    this.kempston = 0;
    this.printer = root.Printer ? new root.Printer() : null; // printer.js
    this.kvu = true;               // КВУ + адаптер подключены
    this.soundOn = true;
    this.oneT = false;             // test mode: every instruction takes one T-state
    this.cpld = null;              // the ATF1504 firmware (cpld.js), if asked to run through it
    this.cpldLive = false;         // it is in the circuit right now
    this.intHz = 0;                // interrupts per second from a timer of their own; 0 = from the video, as built
    this.baseFrameProm = dd11;
    this.pentProm = opts.pentProm || null; // frame PROM with the «Пентагон» frame, 320 lines
    this.analyzeProms(dd10, dd11);
    this.fb = new Uint32Array(this.W * this.H);
    this.noFlicker = true;         // blend the two screens when they are swapped every frame
    this.swapped = false;          // the screen (#7FFD bit 3) was swapped during this frame
    this.swapLog = 0;              // the same for the last 8 frames, one bit each
    this.skipDraw = false;         // Turbo: run the frame without painting it
    this.frames = 0;
    this.frameBase = 0;            // total T at frame start
    this.tape = null;
    // Loading from tape. boost = «Maximum available», see boostInstr(); free = no slowing down of the
    // memory meanwhile; reads = how often the tape input was read (the UI sees that a program is
    // loading), T = when; row, rows = keyboard row asked for with it and how
    // often it changed; effects = writes to memory and ports; loop = the last turn of a loader;
    // quiet = frames since a program last read the tape
    this.fast = { boost: false, free: false, reads: 0, T: 0, row: 0, rows: 0, effects: 0, loop: null, quiet: 1e9 };
    this.audio = null;
    // the shadow monitor: hardware breakpoints, invisible to the programs
    this.breaks = new Set();       // stop before the instruction at these addresses
    this.watches = [];             // stop on access: { type: 'r' | 'w' | 'in' | 'out', addr }
    this.tempBreak = -1;           // «step over», «run to cursor»
    this.brk = null;               // why the machine stands, null = it runs
    this.reset();
  }

  // ---- video controller: built from the PROMs exactly as wired on the schematic ----
  analyzeProms(line, frame) {
    this.lineProm = line; this.frameProm = frame;
    // Line counter DD2 (14 MHz, /2 -> 7 MHz pixel), DD3/DD4 (74169, sync load 0x14 when the
    // registered DD10 D1 «предустановка» is low and DD2 wraps). One address = one 7 MHz pixel.
    const hseq = []; {
      let a = 0, prev = 0x1ff;
      do {
        hseq.push(a);
        const pe = !(line[prev] & 2);              // DD22 Q2 = D1 of the previous pixel
        let n = (a + 1) & 0x1ff;
        if ((a & 15) === 15 && pe) n = 0x140;       // DD3 <- 8 (Q3=1), DD4 <- 2 (Q1=1)
        prev = a; a = n;
      } while (a !== 0 && hseq.length < 1024);
    }
    const HP = hseq.length;                         // 448 px = 224 T
    this.HP = HP; this.lineT = HP >> 1;
    const hidx = new Int16Array(512).fill(-1); hseq.forEach((a, i) => { hidx[a] = i; });
    const reg = (bit, i) => (line[hseq[(i + HP - 1) % HP]] >> bit) & 1; // DD22/DD23: previous pixel
    // frame counter DD5..DD7 is clocked by «142» rising = registered D7 falling (start of line blank)
    let hInc = 0; for (let i = 0; i < HP; i++) if (!reg(7, i) && reg(7, i - 1 + (i ? 0 : HP))) { hInc = i; break; }
    // async load by DD22 Q5 (registered DD11 D1 low): DD5 <- 0, DD6 <- 1111, DD7 keeps bit 8
    const vseq = []; {
      let c = 0;
      do {
        vseq.push(c);
        c = (c + 1) & 0x1ff;
        if (!(frame[c] & 2)) c = (c & 0x100) | 0xf0;
      } while (c !== 0 && vseq.length < 1024);
    }
    // INT: DD80.2 clocked low by ССИ (registered D0) rising, set by «142» low (registered D7 = 1);
    // gated through DD14.3 by «75» = DD11 D7 (low on the INT line only)
    let iStart = 0; for (let i = 0; i < HP; i++) if (reg(0, i) && !reg(0, (i + HP - 1) % HP)) { iStart = i; break; }
    let iEnd = iStart; while (!reg(7, iEnd % HP)) iEnd++; iEnd %= HP;
    const intCnt = vseq.find(c => !(frame[c] & 0x80));
    // TV line n = counter value constant from pixel hInc of one row to hInc-1 of the next.
    // Frame origin (T = 0) = the T-state at which /INT falls.
    const n0 = vseq.indexOf(intCnt);
    const NL = vseq.length;                         // 312
    this.vcnt = Int16Array.from({ length: NL }, (_, n) => vseq[(n0 + n) % NL]);
    this.NL = NL;
    this.FP = NL * HP;                              // pixels per frame
    this.frameT = this.FP >> 1;                     // 69888
    this.jAddr = Int16Array.from({ length: HP }, (_, j) => hseq[(hInc + j) % HP]);
    this.Q0 = (iStart - hInc + HP) % HP;            // pixel of T=0 inside TV line 0
    this.intLen = ((iEnd - iStart + HP) % HP) >> 1; // 33
    // contention: CLK = DD2 Q1 (= address bit 0, high on odd pixels). While CLK is high and
    // /MREQ inactive, A15..14 = 01 and «23» (registered DD10 D5, pulled low by DD9 on lines where
    // DD11 D4 = 1) is high, DD26.2/DD26.3 hold CLK high. The T-state ends one pixel after the
    // first even-address pixel at which «23» is low.
    const FP = this.FP, blk = new Uint8Array(FP);
    for (let q = 0; q < FP; q++) {
      const pq = (q + FP - 1) % FP, n = (pq / HP) | 0, a = this.jAddr[pq % HP];
      blk[q] = (line[a] & 0x20) && !(frame[this.vcnt[n]] & 0x10) ? 1 : 0;
    }
    const FT = this.frameT, cd = new Uint8Array(FT);
    for (let T = 0; T < FT; T++) {
      const p = this.Q0 + 2 * T;
      let e = p + 1, k = 0;
      while (blk[e % FP] && k < 64) { e += 2; k++; }
      cd[T] = (e - p - 1) >> 1;
    }
    this.cdel = cd;
    // per-pixel events of the video data path
    const ev = new Uint8Array(HP);
    for (let j = 0; j < HP; j++) {
      const a = this.jAddr[j], pa = this.jAddr[(j + HP - 1) % HP], ppa = this.jAddr[(j + HP - 2) % HP];
      const d6 = (line[pa] >> 6) & 1, d6p = (line[ppa] >> 6) & 1;          // DD23 Q0 «24»
      if ((a & 7) === 0) ev[j] |= 1;                // DD26.1 rises: DD30 <- DD27, DD31 <- DD28, DD29.1 clocks
      if (d6 && !d6p && a < 0x100) ev[j] |= 2;      // DD27 attribute latch (C = «24» rising)
      if (!d6 && d6p && a < 0x100) ev[j] |= 4;      // DD28 pixel latch (C = /«24» rising)
      if (pa & 0x100) ev[j] |= 8;                   // «174» = registered A8 (D input of DD29.1)
      if ((line[pa] >> 7) & 1) ev[j] |= 16;         // DD23 Q3: not line-blanked
    }
    this.jEv = ev;
    // visible raster: lines with DD11 D6 = 1, pixels with registered D7 = 1
    const vis = []; for (let j = 0; j < HP; j++) if (ev[j] & 16) vis.push(j);
    this.xOf = new Int16Array(HP).fill(-1);
    this.xStart = vis[0]; vis.forEach((j, k) => { this.xOf[j] = k; });
    this.W = vis.length * 2;
    this.rowOf = new Int16Array(NL).fill(-1);
    let firstVis = 0; for (let n = 0; n < NL; n++) if ((frame[this.vcnt[n]] & 0x40) && !(frame[this.vcnt[(n + NL - 1) % NL]] & 0x40)) { firstVis = n; break; }
    let rows = 0; for (let k = 0; k < NL; k++) { const n = (firstVis + k) % NL; if (frame[this.vcnt[n]] & 0x40) this.rowOf[n] = rows++; }
    this.H = rows;
    const dispLines = vseq.filter(c => frame[c] & 0x20).length;
    this.info = { lineT: this.lineT, frameLines: NL, frameT: FT, intLine: intCnt, intLen: this.intLen,
      dispLines, hz: (3500000 / FT).toFixed(2), W: this.W, H: this.H };
  }

  // contention delay for a T-state starting at t whose address is a (called by the Z80 core)
  wait(t, a) {
    // noContention: only with the CPLD mod, see setPlis()
    if (this.noContention || this.fast.free || (a & 0xc000) !== 0x4000) return 0;
    const FT = this.frameT;
    return this.cdel[t >= FT ? (t - FT) % FT : t < 0 ? 0 : t];
  }

  // render pixels up to the one that coincides with T-state t of the current frame
  renderTo(t) {
    let qEnd = this.Q0 + 2 * Math.min(t, this.frameT);
    let q = this.rq;
    if (q >= qEnd) return;
    // a frame nobody sees: only the beam moves on. The registers of the video path fill themselves
    // again within one character cell, long before the next visible line
    if (this.skipDraw && !this.cpldLive) { this.rq = qEnd; return; }
    const HP = this.HP, fb = this.fb, W = this.W, frame = this.frameProm, pal = this.pal;
    const ev = this.jEv, jAddr = this.jAddr, xOf = this.xOf;
    const draw = !this.skipDraw;                   // Turbo does not paint the frames nobody sees
    const scr = this.vram;
    const flash = (this.frames >> 4) & 1;          // DD8 Q1
    const m512 = this.screenMode & 0x80;
    let n = (q / HP) | 0, j = q - n * HP;
    let cnt = this.vcnt[n % this.NL], fv = frame[cnt], row = this.rowOf[n % this.NL];
    while (q < qEnd) {
      const e = ev[j];
      if (e & 1) {                                 // 8-pixel boundary
        this.sr = this.pixLatch; this.sr2 = this.pixLatch2; this.attr = this.attrLatch;
        this.win = (e & 8) ? 0 : 1;                // DD29.1 /Q
        this.bit = 7;
      }
      if (this.cpldLive) {                         // the firmware fills DD27 and DD28 itself
        if ((jAddr[(j + 1) % HP] & 7) === 0) this.cpld.run(2 * (q + 1 - this.Q0));
      } else if (e & 6) {
        const y = cnt & 0xff, col = jAddr[j] >> 3;
        if (e & 2) this.attrLatch = scr[0x1800 + ((y >> 3) << 5) + col];
        if (e & 4) {
          const off = ((y & 0xc0) << 5) | ((y & 7) << 8) | ((y & 0x38) << 2) | col;
          this.pixLatch = scr[off]; this.pixLatch2 = scr[0x2000 + off];
        }
      }
      if (draw && row >= 0) {
        const x = xOf[j];
        if (x >= 0) {
          const o = row * W + x * 2;
          const b = this.bit;
          if (this.win && (fv & 0x20)) {           // 117: picture -> mux inputs 2/3 (ink/paper)
            if (m512) {
              const a = this.screenMode & 0x7f, br = (a & 0x40) >> 3;
              const ci = pal[(a & 7) | br], cp = pal[((a >> 3) & 7) | br];
              // 14 MHz pixels: first half of the cell = byte of bank #4000, second = bank #6000
              const k = 7 - b, src = k < 4 ? this.sr : this.sr2, sh = 7 - 2 * (k & 3);
              fb[o] = (src >> sh) & 1 ? ci : cp; fb[o + 1] = (src >> (sh - 1)) & 1 ? ci : cp;
            } else {
              const at = this.attr, br = (at & 0x40) >> 3;
              let px = (this.sr >> b) & 1;
              if ((at & 0x80) && flash) px ^= 1;
              const c = pal[px ? (at & 7) | br : ((at >> 3) & 7) | br];
              fb[o] = c; fb[o + 1] = c;
            }
          } else {                                 // DD21.2: border (DD11 D6 & registered D7) or black
            const c = (fv & 0x40) && (e & 16) ? pal[this.border] : pal[0];
            fb[o] = c; fb[o + 1] = c;
          }
        }
      }
      this.bit = (this.bit - 1) & 7;
      q++; j++;
      if (j === HP) { j = 0; n++; cnt = this.vcnt[n % this.NL]; fv = frame[cnt]; row = this.rowOf[n % this.NL]; }
    }
    this.rq = q;
  }

  reset(toBasic) {
    this.config = 0; this.p7ffd = 0; this.dosActive = false; this.gate1f = false;
    if (this.model === 'byte128' && toBasic) this.p7ffd = 0x10; // straight into 48 BASIC (ROM 1)
    this.mapMem();
    this.ay.reset(); this.aySynth.reset();
    this.dac.fill(128);
    if (this.gs) this.gs.reset();
    if (this.printer) this.printer.restart();
    this.border = 0; this.beeper = 0; this.screenMode = 0;
    this.beepLog = [];
    this.cpu.reset();
    this.fdc.reset();
    this.pit.reset();
    this.trdosActive = false;
    this.holdKeysFrames = toBasic && this.model === 'byte01' ? 40 : 0; // hold «ЫВА» to get BASIC
    this.t = 0;
    this.rq = this.Q0; this.sr = this.sr2 = this.pixLatch = this.pixLatch2 = 0;
    this.attr = this.attrLatch = 0; this.win = 0; this.bit = 7;
    this.midFrame = false; this.hit = null; this.skipBreak = false;
    this.intAt = undefined; this.irqDone = false;
    if (this.cpld) this.cpld.restart();
  }
  // Automatic TR-DOS start for a TRD/SCL disk: the machine boots from the system disk (no TR-DOS
  // ROM on Байт-01), picks «2» (TR-DOS + Байт BASIC) in the menu, then the user's disk goes to A:
  // and RANDOMIZE USR 15616 is typed. The emulator is deterministic, so the frame numbers below
  // (measured) always hit the same machine state.
  bootTrdos(sysDisk, userDisk, done) {
    this.fdc.drives[0] = sysDisk;
    this.reset(false);
    this.releaseAll();
    const ev = [[400, 'Digit2'], [520, 'Space'], [900, 'KeyT'], [915, 'Tab'], [930, 'KeyL'],
      [945, 'Digit1'], [953, 'Digit5'], [961, 'Digit6'], [969, 'Digit1'], [977, 'Digit6'], [985, 'Enter']];
    this.auto = { f: 0, ev, userDisk, done, end: 1040 };
  }
  autoStep() {
    const a = this.auto, f = a.f++;
    if (f === 880) this.fdc.drives[0] = a.userDisk;
    for (const [fr, k] of a.ev) {
      const ks = k.split('+');
      if (fr === f) ks.forEach(c => this.keyDown(c));
      if (fr + 4 === f) ks.forEach(c => this.keyUp(c));
    }
    if (f >= a.end) { this.auto = null; if (a.done) a.done(); }
  }
  // «Байт» (1989–96): 48K, no adapter/КВУ, ROM DD72+DD73, compatibility ROMs DD66/DD71.
  // «Байт-01»: 128K adapter with config #F0, 512×192, КВУ. Video PROMs are the same files.
  // «Байт» 128К: «Байт» with a 128K expansion: port #7FFD, Spectrum 128 ROM (ROM 0 = 128 editor,
  // ROM 1 = 48 BASIC), Beta Disk with shadow TR-DOS 5.04T ROM and ВГ93 at #1F/#3F/#5F/#7F/#FF, AY-3-8912.
  // Video and contention stay those of «Байт» (PROMs DD10/DD11, contended window #4000-#7FFF).
  setModel(model, roms) {
    this.useRoms(model, roms);
    this.screenMode = 0;
    this.reset(false);
  }
  useRoms(model, roms) {
    this.model = model;
    if (model === 'byte') { this.rom = roms.rom; this.dd66 = roms.dd66; this.dd71 = roms.dd71; this.dosRom = roms.dos; this.kvu = false; }
    else if (model === 'byte128') { this.rom0 = roms.rom0; this.rom1 = roms.rom1; this.dosRom = roms.dos; this.kvu = false; }
    else { this.rom = this.rom01; this.kvu = true; }
    this.compat = false;
  }
  // does the machine have port #7FFD now
  get paged() { return this.model === 'byte128' || (this.model === 'byte01' && this.port7ffd); }
  // Change the machine while it runs: the processor, the memory and the chips keep their state.
  // Where that can't work (the running code needs something the new machine doesn't have) it resets.
  // Returns '' if the program goes on, otherwise the reason for the reset.
  switchModel(model, roms, port7ffd) {
    const was = this.model, cpu = this.cpu;
    let why = '';
    if (this.auto) why = 'TR-DOS was still starting';
    else if (was === 'byte01' && model !== 'byte01' && this.config) why = 'the own TR-DOS or CP/M of Byte-01 was running';
    // the 128 menu and 128 BASIC live in ROM 0; a game with its own interrupts (IM 2) doesn't need it
    else if (was === 'byte128' && model !== 'byte128' && !this.dosActive && !(this.p7ffd & 0x10) && (cpu.pc < 0x4000 || cpu.im !== 2)) why = 'the 128 menu or 128 BASIC was running';
    this.port7ffd = port7ffd;
    if (why) { this.setModel(model, roms); return why; }
    // «Байт» 128К numbers its RAM pages as the Spectrum 128 does, the other models are wired
    // differently: move the contents so that every program finds its bytes where it left them
    if ((was === 'byte128') !== (model === 'byte128')) {
      const old = this.ram.slice();
      PAGE_7FFD.forEach((phys, n) => {
        const [from, to] = model === 'byte128' ? [phys, n] : [n, phys];
        this.ram.set(old.subarray(from * 16384, (from + 1) * 16384), to * 16384);
      });
    }
    // coming from a 48K machine to the 128K one: 48 BASIC ROM and page 0 at #C000
    const paged = was === 'byte128' || (was === 'byte01' && this.paged);
    if (!paged) this.p7ffd = model === 'byte128' ? 0x10 : 0;
    this.useRoms(model, roms);
    if (model !== 'byte01') { this.config = 0; this.trdosActive = false; this.screenMode = 0; }
    this.gate1f = false; this.holdKeysFrames = 0;
    this.mapMem();
    return '';
  }
  // The CPLD mod (cpld/byte_nowait.v) with its switch on «Пентагон»: no contention, and the second
  // frame PROM (71680 T). Off = the switch on «обычный», i.e. the unmodified machine. Only the effect
  // is emulated, not the CPLD signals. The real switch requires a reset; here the program goes on:
  // called between two frames, only the timing changes and the video starts the next frame afresh.
  setPlis(on) {
    if (!!this.noContention === !!on) return;
    this.noContention = on;
    this.analyzeProms(this.lineProm, on ? this.pentProm : this.baseFrameProm);
    this.fb = new Uint32Array(this.W * this.H);
    this.rq = this.Q0;
  }
  // The standard TR-DOS (Beta Disk: shadow ROM, ports #1F-#FF): an add-on board for «Байт» and «Байт»
  // 128К. «Байт-01» by default uses its own one instead: loaded from the system disk, КВУ ports.
  get beta() { return !!this.dosRom && (this.model === 'byte01' ? this.beta01 : this.trdosOn); }
  // Run video memory through the firmware of the CPLD mod. It only exists in the machine the
  // firmware was made for: «Байт» 128К with the «Пентагон» switch on
  setCpld(board) {
    this.cpld = board;
    if (!board) this.wireCpld();
  }
  wireCpld() {
    const on = !!(this.cpld && this.noContention && this.model === 'byte128' && !this.oneT);
    if (on === this.cpldLive) return;
    this.cpldLive = on;
    this.cpu.bus = on ? this.cpld.bus : this;
    if (on) this.cpld.restart();
  }
  setAy(on) {
    this.ayOn = on;
    this.ay.reset(); this.aySynth.reset();
    this.beepLog = this.beepLog.filter(e => e[1] !== 'ay');
  }
  setDac(device, on) {               // device: 'soundDrive' or 'covox'
    this[device] = on;
    this.dac.fill(128);
    this.beepLog = this.beepLog.filter(e => e[1] !== 'dac');
  }
  // bring the General Sound card up to the present moment
  gsSync() { this.gs.sync(this.totalT(), this.frameBase); }
  // which DAC a write to port #xxPP goes to, or -1
  dacPort(p) {
    if (this.covox && p === 0xfb) return 4;
    if (!this.soundDrive) return -1;
    // on «Байт-01» #0F and #4F belong to the screen control port
    if (this.model === 'byte01' && (p & 0x35) === 0x05) return -1;
    return p === 0x0f ? 0 : p === 0x1f ? 1 : p === 0x4f ? 2 : p === 0x5f ? 3 : -1;
  }
  // reset with the TR-DOS ROM paged in (as the «reset to TR-DOS» of Beta Disk machines)
  resetTrdos() {
    this.reset(false);
    if (!this.beta) return;
    this.p7ffd = 0x10; this.dosActive = true; this.mapMem();
  }
  nmiButton() { if (!(this.config & 0x20)) this.cpu.nmi(); }

  mapMem() {
    if (this.model === 'byte128') {
      const p = this.p7ffd;
      this.slots = [null, this.pages[5], this.pages[2], this.pages[p & 7]];
      this.vram = this.pages[(p & 8) ? 7 : 5];
      this.romWP = true;
      return;
    }
    this.vram = this.pages[1];
    const c = this.config;
    let s0 = null, s1 = this.pages[1], s2 = this.pages[4], s3 = this.pages[5];
    // bit 1 switches both lower banks: #4000 to page 3 and the RAM at #0000 to page 2. The CP/M games
    // menu lives there (#33) while it copies the Spectrum ROM into page 0 (#31)
    if (c & 1) s0 = this.pages[(c & 2) ? 2 : 0];
    if (c & 2) s1 = this.pages[3];
    if (this.model === 'byte01' && this.port7ffd) {  // #F0 bits 3 and 4 below still take over #C000
      s3 = this.pages[PAGE_7FFD[this.p7ffd & 7]];
      if (this.p7ffd & 8) this.vram = this.pages[PAGE_7FFD[7]];
    }
    if (c & 0x10) { s2 = this.pages[6]; s3 = this.pages[7]; }
    if (c & 0x40) s0 = this.pages[6];
    if (c & 8) { s0 = this.pages[4]; s1 = this.pages[5]; s2 = this.pages[6]; s3 = this.pages[7]; }
    // bit 7 «УПР TRDOS»: Beta-Disk-like paging — TR-DOS (loaded from the system disk into page 7)
    // replaces 0000-3FFF while the CPU executes it (entered via #3Dxx, left on a fetch from #4000+)
    if ((c & 0x80) && this.trdosActive) s0 = this.pages[7];
    this.slots = [s0, s1, s2, s3];
    // In TR-DOS mode the RAM at 0000-3FFF stands in for the BASIC and TR-DOS ROMs and must not be
    // writable: scrolling a long LIST copies a screen line to #38E0, which overwrote BASIC and hung it
    this.romWP = !!(c & 0x84);
  }

  trdosCheck(pc) {
    if (!this.trdosActive) { if ((pc & 0xff00) === 0x3d00) { this.trdosActive = true; this.mapMem(); } }
    else if (pc >= 0x4000) { this.trdosActive = false; this.mapMem(); }
  }

  totalT() { return this.frameBase + this.cpu.tstates; }

  read(a) {
    const s = this.slots[a >> 14];
    if (s) return s[a & 0x3fff];
    if (this.dosActive) return this.dosRom[a];
    if (this.model === 'byte128') return ((this.p7ffd & 0x10) ? this.rom1 : this.rom0)[a];
    // «Байт», compatibility mode: DD66 (РТ5) maps every 128-byte block of the ROM, with the
    // «Совмест.» button on its A8 (pressed = 0), either to the main ROM or to a block of DD71 (РТ7, 2K)
    if (this.gate1f) {
      const d66 = this.dd66[((a >> 7) & 0xff) | (this.compat ? 0 : 0x100)];
      if (!(d66 & 0x10)) return this.dd71[((d66 & 15) << 7) | (a & 0x7f)];
    }
    return this.rom[a];
  }
  write(a, v) {
    this.fast.effects++;
    const sl = a >> 14;
    const s = this.slots[sl];
    if (!s) return;               // ROM
    if (sl === 0 && this.romWP) return;
    if (s === this.vram && (a & 0x3fff) < 0x1b00) this.renderTo(this.cpu.tstates);
    s[a & 0x3fff] = v;
  }

  in(port) {
    const p = port & 0xff;
    if (this.dosActive) {
      if ((p & 0x83) === 0x03) return this.fdc.read((p >> 5) & 3); // ВГ93 #1F/#3F/#5F/#7F
      if ((p & 0x83) === 0x83) return this.fdc.readBeta();           // #FF
    }
    if (this.gs && (p === 0xb3 || p === 0xbb)) { this.gsSync(); return this.gs.hostRead(p); }
    if (this.kvu) {
      if ((p & 0x9f) === 0x08) return this.fdc.read((p >> 5) & 3);
      if (p === 0x10 && this.printer) return this.printer.read();
      if ((p & 0xf0) === 0x10 && (p & 0x0f) < 4) return 0xff; // ВВ55/ВИ53/ВВ51 of the interface block
    }
    if (this.ayOn && (port & 0xc002) === 0xc000) return this.ay.r[this.ay.sel];         // AY #FFFD
    if ((p & 0x75) === 0x15) { // #1F
      if (this.model === 'byte') { this.gate1f = true; return 0xff; }
      return this.kempston;
    }
    if (!(p & 1)) return this.readKbd(port >> 8);
    return 0xff;
  }
  readKbd(hi) {
    let v = 0xff;
    for (let r = 0; r < 8; r++) if (!(hi & (1 << r))) v &= this.kbd[r];
    if (this.holdKeysFrames > 0 && !(hi & 2)) v &= ~0x0e; // Ы В А
    v &= ~0x40;
    const f = this.fast;
    f.reads++; f.T = this.cpu.tstates;
    if (hi !== f.row) { f.row = hi; f.rows++; }
    if (this.tape && this.tape.ear(this.totalT(), this.cpu.pc, this.model === 'byte128' && !(this.p7ffd & 0x20))) v |= 0x40;
    return v;
  }
  // #7FFD: A15=0, A1=0, and with «pagingA0» also A0=1. Without A0 the even ports of the border
  // switch memory too (OUT (#00),A in old 48K games) and such games crash; some programs, though,
  // page through even ports like #FC and need the loose decoding. True if the port was this one
  paging(port, v) {
    if ((port & 0x8002) !== 0 || (this.pagingA0 && !(port & 1))) return false;
    if (!(this.p7ffd & 0x20)) {
      if ((v ^ this.p7ffd) & 8) { this.renderTo(this.cpu.tstates); this.swapped = true; }
      this.p7ffd = v; this.mapMem();
    }
    return true;
  }
  out(port, v) {
    this.fast.effects++;
    const p = port & 0xff;
    if (this.dosActive) {
      if ((p & 0x83) === 0x03) { this.fdc.write((p >> 5) & 3, v); return; }
      if ((p & 0x83) === 0x83) { this.fdc.writeBeta(v); return; }
    }
    if (this.gs && (p === 0xb3 || p === 0xbb)) { this.gsSync(); this.gs.hostWrite(p, v); return; }
    const dac = this.dacPort(p);
    if (dac >= 0) { this.beepLog.push([this.cpu.tstates, 'dac', dac, v]); return; }
    if (this.model === 'byte128' && this.paging(port, v)) return;
    if (this.kvu) {
      if (p === 0xf0) { this.config = v; this.mapMem(); return; }
      if ((p & 0x9f) === 0x08) { this.fdc.write((p >> 5) & 3, v); return; }
      if ((p & 0x9f) === 0x09) { this.fdc.writeSys(v); return; }
      // the printer's ВВ55, #10/#30/#50/#70. These ports are even, so #30-#70 also colour the border below
      if ((p & 0x9f) === 0x10 && this.printer) this.printer.write((p >> 5) & 3, v);
      if ((p & 0xf0) === 0x10 && (p & 0x0f) < 4) return;
    }
    if ((p & 0x35) === 0x05 && this.model === 'byte01') { this.renderTo(this.cpu.tstates); this.screenMode = v; return; }
    // after the ports of «Байт-01»: OUT (#09),A of its disk controller would look like #7FFD
    if (this.model === 'byte01' && this.port7ffd && this.paging(port, v)) return;
    if (this.ayOn && (port & 0xc002) === 0xc000) { this.ay.sel = v & 15; return; }      // AY #FFFD
    if (this.ayOn && (port & 0xc002) === 0x8000) {                                         // AY #BFFD
      this.ay.write(this.ay.sel, v); this.beepLog.push([this.cpu.tstates, 'ay', this.ay.sel, v]); return;
    }
    if ((p & 0x15) === 0x04) { // КР580ВИ53 #8E/#AE/#CE/#EE
      const n = (p >> 5) & 3;
      this.beepLog.push([this.cpu.tstates, 'pit', n, v]);
      return;
    }
    if (!(p & 1)) {
      const b = v & 7;
      if (b !== this.border) { this.renderTo(this.cpu.tstates); this.border = b; }
      const s = (v >> 4) & 1;
      if (s !== this.beeper) { this.beeper = s; this.beepLog.push([this.cpu.tstates, 'b', s]); }
    }
  }

  keyDown(code) { const k = KEYMAP[code]; if (!k) return false; for (const [r, b] of k) this.kbd[r] &= ~(1 << b); return true; }
  keyUp(code) { const k = KEYMAP[code]; if (!k) return false; for (const [r, b] of k) this.kbd[r] |= (1 << b); return true; }
  releaseAll() { this.kbd.fill(0xff); }

  // Run to the end of the frame, or until a breakpoint (then this.brk says why)
  runFrame() {
    if (this.brk) return;
    if (!this.midFrame) this.beginFrame();
    const cpu = this.cpu;
    if (this.fast.boost && !this.next && !this.oneT && !this.cpldLive && this.tape && !this.breaks.size && !this.watches.length && this.tempBreak < 0) {
      this.skipBreak = false;
      this.fast.loop = null;
      while (cpu.tstates < this.frameT) { this.beforeInstr(); this.boostInstr(); }
      this.endFrame();
      return;
    }
    while (cpu.tstates < this.frameT) {
      this.beforeInstr();
      // the instruction the machine stands on must not stop it again
      if (!this.skipBreak && !cpu.halted && (cpu.pc === this.tempBreak || this.breaks.has(cpu.pc))) {
        this.stop(cpu.pc === this.tempBreak ? 'stopped' : 'breakpoint at #' + hex4(cpu.pc));
        return;
      }
      this.skipBreak = false;
      this.execInstr();
      if (this.hit) { this.stop(this.hit); break; }
    }
    if (cpu.tstates >= this.frameT) this.endFrame();
  }
  // ---- the fastest tape loading ----
  // Is a program loading from the tape? Asked after every frame. A loader reads the port hundreds of
  // times in a frame with the same high byte of the address; a game looking at the keyboard goes
  // through its rows. After the last block there is nothing left to load
  listening() {
    const f = this.fast;
    f.quiet = f.reads > 100 && f.rows < f.reads / 10 ? 0 : f.quiet + 1;
    f.reads = f.rows = 0;
    return f.quiet < 150 && !!this.tape && this.tape.playing && !this.tape.over(this.totalT());   // 150 frames: a program unpacks what it has loaded
  }
  // One instruction, with shortcuts that give the same result as running the program in full:
  // - the loader of the ROM with a block of standard speed: the bytes go straight into memory;
  // - other loaders: they spend their time counting in tiny loops until the signal changes, and the
  //   moment of the change is known, so the empty turns of these loops are skipped (T-states, R and
  //   the counter move on exactly as if they had been run).
  boostInstr() {
    const cpu = this.cpu, pc = cpu.pc, tape = this.tape;
    if (pc === 0x056c && tape.playing && this.loadBlock()) return;
    this.execInstr();
    const back = pc - cpu.pc;
    if (back === 1 && this.read(pc) === 0x20) {            // DEC r; JR NZ, to the DEC: a delay
      const op = this.read(cpu.pc), reg = { 0x3d: 'a', 0x05: 'b', 0x0d: 'c', 0x15: 'd', 0x1d: 'e', 0x25: 'h', 0x2d: 'l' }[op];
      if (reg) this.skipTurns(cpu[reg] - 1, 16, 2, reg);
    } else if (back === 0 && this.read(pc) === 0x10) this.skipTurns(cpu.b - 1, 13, 1, 'b');   // DJNZ to itself
    else if (back > 4 && back < 64 && tape.playing) this.skipEdgeLoop();                      // a jump back: a new turn
  }
  // n turns of a delay loop at once, but not past the end of the frame (the interrupt is there)
  skipTurns(n, T, r, reg) {
    const cpu = this.cpu;
    // in slowed down memory the turns are not equal: run them one by one
    if (!this.noContention && !this.fast.free && (cpu.pc & 0xc000) === 0x4000) return;
    n = Math.min(n, Math.floor((this.frameT - 40 - cpu.tstates) / T));
    if (n <= 0) return;
    cpu[reg] -= n; cpu.tstates += n * T;
    cpu.r = (cpu.r & 0x80) | ((cpu.r + n * r) & 0x7f);
  }
  // A loop has come to its beginning. If the turn before read the tape once and changed nothing but
  // the counter in B, the next turns will do the same until the level changes or the counter runs out
  skipEdgeLoop() {
    const cpu = this.cpu, was = this.fast.loop, T = cpu.tstates;
    const now = this.fast.loop = { T, b: cpu.b, r: cpu.r, reads: this.fast.reads, fx: this.fast.effects,
      state: [cpu.pc, cpu.af, cpu.c, cpu.de, cpu.hl, cpu.ix, cpu.iy, cpu.sp] };
    if (!was || now.reads !== was.reads + 1 || now.fx !== was.fx) return;
    for (let i = 0; i < 8; i++) if (now.state[i] !== was.state[i]) return;
    const step = now.b - was.b, dt = T - was.T;
    if ((step !== 1 && step !== -1) || dt < 20 || !(this.noContention || this.fast.free)) return;
    const edge = this.tape.nextChange() - this.frameBase - (T + this.fast.T - was.T);  // from the next reading to the change
    const n = Math.min(Math.ceil(edge / dt), step > 0 ? 254 - now.b : now.b - 2, Math.floor((this.frameT - 40 - T) / dt));
    if (!(n > 0)) return;
    cpu.b = now.b = now.b + step * n;
    cpu.r = now.r = (cpu.r & 0x80) | ((cpu.r + n * ((now.r - was.r) & 0x7f)) & 0x7f);
    cpu.tstates = now.T = T + n * dt;
    this.fast.reads += n; now.reads = this.fast.reads;
  }
  // LD-BYTES of the 48K ROM has come to its CALL LD-EDGE-2 at #056C: A' = the flag byte asked for,
  // carry' = load (not verify), IX = where to, DE = how many. Returns false if it has to run as usual
  loadBlock() {
    const cpu = this.cpu, tape = this.tape, need = cpu.de;
    const same = (a, bytes) => bytes.every((v, i) => this.read(a + i) === v);
    if (!need || !same(0x056c, [0xcd, 0xe7, 0x05, 0x30, 0xfa]) || !same(0x05df, [0x7c, 0xfe, 0x01, 0xc9])) return false;
    const now = this.totalT(), b = tape.romBlock(now);
    if (!b) return false;
    const d = b.data, fail = (a) => { cpu.a = a; cpu.f = a ? 0 : 0x40; cpu.pc = 0x05e2; };   // RET with carry off
    tape.seek(b.end, now);
    this.fast.reads += 1000;
    let h = d[0];
    if (d[0] !== cpu.a_) { fail(d[0] ^ cpu.a_); return true; }
    const load = cpu.f_ & 1;
    for (let i = 1; i <= need; i++) {
      if (i >= d.length) { fail(0); return true; }           // the block is shorter than asked: the signal is lost
      if (load) this.write(cpu.ix, d[i]);
      else if (this.read(cpu.ix) !== d[i]) { fail(this.read(cpu.ix) ^ d[i] || 1); return true; }
      h ^= d[i];
      cpu.ix = (cpu.ix + 1) & 0xffff; cpu.de = need - i;
    }
    if (need + 1 >= d.length) { fail(0); return true; }
    cpu.l = d[need + 1]; cpu.h = h ^ cpu.l; cpu.b = 0xb0;
    cpu.pc = 0x05df;                                         // the ROM checks the parity in H and returns
    return true;
  }
  stop(why) { this.brk = why; this.hit = null; this.tempBreak = -1; }
  resume() { this.brk = null; this.skipBreak = true; }
  // one instruction, for the monitor; a halted processor runs up to the interrupt that wakes it
  stepInstr() {
    const cpu = this.cpu;
    let n = 0;
    do {
      if (!this.midFrame) this.beginFrame();
      this.beforeInstr();
      this.execInstr();
      if (cpu.tstates >= this.frameT) this.endFrame();
    } while (cpu.halted && cpu.iff1 && ++n < 40000);
    this.hit = null;
  }
  beginFrame() {
    if (this.auto) this.autoStep();
    this.wireCpld();
    this.midFrame = true;
    if (!this.intHz) this.irqDone = false;
    if (!this.prevFb || this.prevFb.length !== this.fb.length) this.prevFb = new Uint32Array(this.fb.length);
    if (!this.skipDraw) this.prevFb.set(this.fb);
    this.swapped = false;
    this.beepLog = [];
    this.beepStart = this.beeper;
    if (this.gs) { this.gs.log.length = 0; this.gsStart = [this.gs.left, this.gs.right]; }
    this.pitStart = this.pit.ch.map(c => Object.assign({}, c));
  }
  // the interrupt and the TR-DOS paging, both happen before the next opcode is read
  beforeInstr() {
    const cpu = this.cpu;
    // /INT is sampled at the start of the last T-state of an instruction
    let ts = cpu.tstates - 1;                    // T-states since /INT went low
    if (this.intHz) {                            // the timer runs on regardless of the frames
      const now = this.frameBase + ts, period = 3500000 / this.intHz;
      if (!(this.intAt <= now + period)) this.intAt = now + period;
      while (now >= this.intAt + this.intLen) { this.intAt += period; this.irqDone = false; }
      ts = now - this.intAt;
    }
    // in the test mode a short handler would be back while /INT is still low: take it only once
    if (ts >= 0 && ts < this.intLen && cpu.iff1 && !cpu.eiDelay && !(this.oneT && this.irqDone)) { cpu.irq(); this.irqDone = true; }
    if (this.config & 0x80) this.trdosCheck(cpu.pc);
    else if (this.beta) { // Beta Disk: DOS ROM on an M1 at #3Dxx with the 48K BASIC ROM, off at #4000+
      const pc = cpu.pc;
      if (!this.dosActive) { if ((pc & 0xff00) === 0x3d00 && !this.slots[0] && (this.model !== 'byte128' || (this.p7ffd & 0x10))) this.dosActive = true; }
      else if (pc >= 0x4000) this.dosActive = false;
    }
  }
  execInstr() {
    const cpu = this.cpu, before = cpu.tstates;
    this.instrPC = cpu.pc;
    cpu.step();
    if (this.oneT) cpu.tstates = before + 1;
  }
  endFrame() {
    const cpu = this.cpu, FT = this.frameT;
    this.midFrame = false;
    if (this.gs) {
      // a card nobody has spoken to stands still while the tape is loading at full speed
      if (this.fast.free && !this.gs.used) this.gs.last = this.totalT(); else this.gsSync();
    }
    this.renderTo(FT);
    if (this.cpldLive) this.cpld.endFrame();
    this.swapLog = ((this.swapLog << 1) | (this.swapped ? 1 : 0)) & 0xff;
    this.rq -= this.FP;
    cpu.tstates -= FT;
    this.frameBase += FT;
    this.frames++;
    if (this.holdKeysFrames > 0) this.holdKeysFrames--;
    this.fdc.tick();
    if (this.audio) this.audio(this.mixAudio());
    else for (const e of this.beepLog) this.soundWrite(e); // no sound, but the chips keep their state
    if (this.tape && this.tape.playing) this.tape.levelAt(this.frameBase);
  }
  // Watchpoints sit on the processor's data cycles; without any, nothing is added to them
  setWatches(list) {
    this.watches = list;
    const cpu = this.cpu;
    for (const f of ['rd', 'wr', 'ioIn', 'ioOut']) delete cpu[f];
    if (!list.length) return;
    const proto = Object.getPrototypeOf(cpu);
    const check = (type, a, v) => {
      // a port given as one byte matches every address with this low byte
      const port = type === 'in' || type === 'out';
      if (!list.some((w) => w.type === type && (port && w.addr < 0x100 ? (a & 0xff) === w.addr : a === w.addr))) return;
      const what = { r: 'read of', w: 'write to', in: 'IN from port', out: 'OUT to port' }[type];
      this.hit = `${what} #${hex4(a)} = #${v.toString(16).toUpperCase().padStart(2, '0')}, by the instruction at #${hex4(this.instrPC)}`;
    };
    // operands are read through rd() too, but they are part of the instruction, not data
    cpu.rd = (a) => { const own = (a & 0xffff) === cpu.pc; const v = proto.rd.call(cpu, a); if (!own) check('r', a & 0xffff, v); return v; };
    cpu.wr = (a, v) => { proto.wr.call(cpu, a, v); check('w', a & 0xffff, v & 0xff); };
    cpu.ioIn = (p) => { const v = proto.ioIn.call(cpu, p); check('in', p & 0xffff, v); return v; };
    cpu.ioOut = (p, v) => { proto.ioOut.call(cpu, p, v); check('out', p & 0xffff, v & 0xff); };
  }

  // The picture to show. Programs that swap the two screens every frame count on the eye mixing
  // them; a monitor running at 60 or 120 Hz shows our ~49 frames unevenly and the mix turns into
  // jerking, so in that case (6 of the last 8 frames swapped) the average of two frames is shown
  picture() {
    let n = 0;
    for (let b = this.swapLog; b; b >>= 1) n += b & 1;
    const a = this.fb, p = this.prevFb;
    if (!this.noFlicker || n < 6 || !p || p.length !== a.length) return a;
    if (!this.mixFb || this.mixFb.length !== a.length) this.mixFb = new Uint32Array(a.length);
    const m = this.mixFb;
    for (let i = 0; i < a.length; i++) m[i] = (((a[i] & 0xfefefefe) >>> 1) + ((p[i] & 0xfefefefe) >>> 1) + (a[i] & p[i] & 0x01010101)) >>> 0;
    return m;
  }

  // apply one logged AY or ВИ53 register write to the sound generators
  soundWrite(e) {
    if (e[1] === 'ay') this.aySynth.write(e[2], e[3]);
    else if (e[1] === 'dac') this.dac[e[2]] = e[3];
    else if (e[1] === 'pit') { if (e[2] === 3) this.pit.writeCtl(e[3]); else this.pit.writeCh(e[2], e[3]); }
  }

  // ---- audio: beeper + 3 channels of КР580ВИ53 ----
  mixAudio() {
    const rate = this.sampleRate || 44100;
    const FT = this.frameT;
    const n = Math.round(rate * FT / 3500000 + (this.audioFrac || 0));
    this.audioFrac = (rate * FT / 3500000 + (this.audioFrac || 0)) - n;
    const N = n * OVER;
    const out = new Float32Array(N), right = new Float32Array(N); // fine samples, left and right
    // stereo: a «side» source is loud in its own ear and quiet in the other; mono: both ears the same
    const mix = this.stereo === 'mono' ? 1 : this.mix, near = 2 - mix, far = mix;
    const [ayL, ayC, ayR] = this.stereo === 'abc' ? [0, 1, 2] : [0, 2, 1];
    const log = this.beepLog;
    let li = 0, beep = this.beepStart;
    const gsLog = this.gs ? this.gs.log : [];
    let gi = 0, [gsL, gsR] = (this.gs && this.gsStart) || [0, 0];
    const pit = this.pit;
    // replay PIT writes in time order (state is rebuilt from frame start)
    pit.ch.forEach((c, i) => Object.assign(c, this.pitStart[i]));
    // The sound chips have their own clocks: their pitch follows the speed the samples are played
    // at (toneRate), even when «60 fps» runs the computer faster and a frame gives fewer samples
    const tone = (this.toneRate || rate) * OVER;
    const tickPerSample = 2000000 / tone;
    // tape signal is heard through the speaker while it plays (as the EAR input on the Spectrum)
    const tapeOn = this.tape && this.tapeSound !== false && this.tape.playing, tape0 = this.frameBase - FT;
    for (let i = 0; i < N; i++) {
      const T = i * FT / N;
      while (li < log.length && log[li][0] <= T) {
        const e = log[li++];
        if (e[1] === 'b') beep = e[2];
        else this.soundWrite(e);
      }
      while (gi < gsLog.length && gsLog[gi][0] <= T) { gsL = gsLog[gi][1]; gsR = gsLog[gi][2]; gi++; }
      // in the middle: speaker, ВИ53, Covox, tape
      let v = beep ? 0.35 : 0;
      for (let ch = 0; ch < 3; ch++) v += pit.level(ch, tickPerSample) * 0.15;
      const loud = this.dacGain || 1;
      v += (this.dac[4] - 128) / 128 * 0.4 * loud;
      if (tapeOn) { const lv = this.tape.levelOf(tape0 + T); if (lv >= 0) v += lv ? 0.2 : -0.2; }
      // AY: one channel on each side and one in the middle
      this.aySynth.sample(tone);
      const a = this.aySynth.ch, centre = a[ayC], hw = this.aySynth.nx;
      // SounDrive: A, B left, C, D right. General Sound: channels 1, 2 left, 3, 4 right
      const d = this.dac, sdL = (d[0] + d[1] - 256) / 128 * 0.15 * loud, sdR = (d[2] + d[3] - 256) / 128 * 0.15 * loud;
      // on a Next the chips are mixed as in the hardware (see TurboSound): the ears are ready-made
      const sideL = (hw ? 0 : a[ayL] * 0.25) + sdL + gsL * 0.45, sideR = (hw ? 0 : a[ayR] * 0.25) + sdR + gsR * 0.45;
      const mid = v + (hw ? 0 : centre * 0.25);
      const hwL = hw ? this.aySynth.L * 0.3 : 0, hwR = hw ? this.aySynth.R * 0.3 : 0;
      out[i] = this.soundOn ? mid + hwL + (sideL * near + sideR * far) : 0;
      right[i] = this.soundOn ? mid + hwR + (sideL * far + sideR * near) : 0;
    }
    // writes that came after the last sample
    while (li < log.length) this.soundWrite(log[li++]);
    const tails = this.firTails || (this.firTails = [new Float32Array(FIR.length), new Float32Array(FIR.length)]);
    const left = decimate(out, tails[0]);
    left.right = decimate(right, tails[1]);   // the right channel goes along with the left one
    return left;
  }

  setPalette(fmtRGBA) { // little-endian ABGR for ImageData
    this.pal = PALETTE.map(([r, g, b]) => (0xff000000 | (b << 16) | (g << 8) | r) >>> 0);
  }

  // ---- snapshots ----
  // SNA: 48K = 27 bytes of registers + 48K, PC is on the stack. 128K = the same, then PC, port #7FFD,
  // TR-DOS flag and the remaining RAM pages. «Байт-01» has its own ports: 4 more bytes at the end
  // (#B1, config, screen mode, TR-DOS), so its snapshots open only here.
  static snapshotModel(d) {      // 'byte01', 'byte01p', 'byte128', or null (48K — loads into any model)
    const mark = d.length === 131107 || d.length === 147491 ? d[d.length - 4] : 0; // our 4 extra bytes
    if (mark === 0xb1) return 'byte01';
    if (mark === 0xb2) return 'byte01p';
    return d.length === 131103 || d.length === 147487 ? 'byte128' : null;
  }
  saveSNA() {
    const c = this.cpu, b01 = this.model === 'byte01', is128 = this.model !== 'byte';
    const pc = c.halted ? (c.pc - 1) & 0xffff : c.pc;       // a halted CPU executes HALT again
    const sp = is128 ? c.sp : (c.sp - 2) & 0xffff;
    const head = [c.i, c.l_, c.h_, c.e_, c.d_, c.c_, c.b_, c.f_, c.a_, c.l, c.h, c.e, c.d, c.c, c.b,
      c.iy & 255, c.iy >> 8, c.ix & 255, c.ix >> 8, c.iff2 ? 4 : 0, c.r, c.f, c.a, sp & 255, sp >> 8, c.im, this.border];
    if (!is128) {
      const o = new Uint8Array(49179);
      o.set(head);
      [1, 2, 3].forEach(k => o.set(this.slots[k], 27 + (k - 1) * 16384));
      // push PC in the saved copy only, the running machine is not touched
      [pc & 255, pc >> 8].forEach((v, k) => { const a = (sp + k) & 0xffff; if (a >= 0x4000) o[27 + a - 0x4000] = v; });
      return o;
    }
    const p7ffd = b01 && !this.port7ffd ? 0 : this.p7ffd, top = p7ffd & 7;
    const rest = [0, 1, 2, 3, 4, 5, 6, 7].filter(n => n !== 5 && n !== 2 && n !== top);
    const o = new Uint8Array(49183 + rest.length * 16384 + (b01 ? 4 : 0));
    o.set(head);
    [5, 2, top].forEach((n, k) => o.set(this.pages[n], 27 + k * 16384));
    o.set([pc & 255, pc >> 8, p7ffd, this.dosActive ? 1 : 0], 49179);
    rest.forEach((n, k) => o.set(this.pages[n], 49183 + k * 16384));
    if (b01) o.set([this.port7ffd ? 0xb2 : 0xb1, this.config, this.screenMode, this.trdosActive ? 1 : 0], o.length - 4);
    return o;
  }
  loadSNA(d) {
    this.reset(); this.config = 0; this.mapMem();
    const c = this.cpu, is128 = Byte01.snapshotModel(d) !== null && this.model !== 'byte';
    c.i = d[0]; c.l_ = d[1]; c.h_ = d[2]; c.e_ = d[3]; c.d_ = d[4]; c.c_ = d[5]; c.b_ = d[6]; c.f_ = d[7]; c.a_ = d[8];
    c.l = d[9]; c.h = d[10]; c.e = d[11]; c.d = d[12]; c.c = d[13]; c.b = d[14];
    c.iy = d[15] | (d[16] << 8); c.ix = d[17] | (d[18] << 8);
    c.iff1 = c.iff2 = (d[19] & 4) ? 1 : 0; c.r = d[20]; c.f = d[21]; c.a = d[22];
    c.sp = d[23] | (d[24] << 8); c.im = d[25] & 3; this.border = d[26] & 7;
    if (is128) {
      const top = d[49181] & 7;
      [5, 2, top].forEach((n, k) => this.pages[n].set(d.subarray(27 + k * 16384, 27 + (k + 1) * 16384)));
      [0, 1, 2, 3, 4, 5, 6, 7].filter(n => n !== 5 && n !== 2 && n !== top)
        .forEach((n, k) => this.pages[n].set(d.subarray(49183 + k * 16384, 49183 + (k + 1) * 16384)));
      c.pc = d[49179] | (d[49180] << 8);
      if (this.model === 'byte128') { this.p7ffd = d[49181]; this.dosActive = !!d[49182]; }
      else {
        [this.config, this.screenMode] = d.subarray(d.length - 3);
        this.trdosActive = !!d[d.length - 1];
        if (this.port7ffd) this.p7ffd = d[49181];
      }
      this.mapMem();
      return;
    }
    // a 48K snapshot on the 128K machine: 48 BASIC ROM, paging locked
    if (this.model === 'byte128') { this.p7ffd = 0x30; this.mapMem(); }
    for (let i = 0; i < 49152; i++) this.slots[1 + (i >> 14)][i & 0x3fff] = d[27 + i];
    c.pc = this.read(c.sp) | (this.read((c.sp + 1) & 0xffff) << 8); c.sp = (c.sp + 2) & 0xffff;
  }
  loadZ80(d) {
    this.reset(); this.config = 0; this.mapMem();
    const c = this.cpu;
    c.a = d[0]; c.f = d[1]; c.c = d[2]; c.b = d[3]; c.l = d[4]; c.h = d[5];
    let pc = d[6] | (d[7] << 8); c.sp = d[8] | (d[9] << 8); c.i = d[10];
    let b12 = d[12]; if (b12 === 255) b12 = 1;
    c.r = (d[11] & 0x7f) | ((b12 & 1) << 7); this.border = (b12 >> 1) & 7;
    c.e = d[13]; c.d = d[14]; c.c_ = d[15]; c.b_ = d[16]; c.e_ = d[17]; c.d_ = d[18]; c.l_ = d[19]; c.h_ = d[20];
    c.a_ = d[21]; c.f_ = d[22]; c.iy = d[23] | (d[24] << 8); c.ix = d[25] | (d[26] << 8);
    c.iff1 = d[27] ? 1 : 0; c.iff2 = d[28] ? 1 : 0; c.im = d[29] & 3;
    const unpack = (src, s, e, len) => {
      const o = new Uint8Array(len); let j = 0, i = s;
      while (i < e && j < len) {
        if (src[i] === 0xed && src[i + 1] === 0xed) { const n = src[i + 2], v = src[i + 3]; for (let k = 0; k < n && j < len; k++) o[j++] = v; i += 4; }
        else o[j++] = src[i++];
      }
      return o;
    };
    const put = (addr, data) => { for (let i = 0; i < data.length; i++) this.slots[(addr + i) >> 14][(addr + i) & 0x3fff] = data[i]; };
    if (pc !== 0) {
      const mem = (b12 & 0x20) ? unpack(d, 30, d.length, 49152) : d.subarray(30, 30 + 49152);
      put(0x4000, mem);
    } else {
      const hl = d[30] | (d[31] << 8);
      pc = d[32] | (d[33] << 8);
      let i = 32 + hl;
      const pageAddr = { 8: 0x4000, 4: 0x8000, 5: 0xc000 };
      while (i + 3 <= d.length) {
        const len = d[i] | (d[i + 1] << 8), pg = d[i + 2]; i += 3;
        const raw = len === 0xffff;
        const data = raw ? d.subarray(i, i + 16384) : unpack(d, i, i + len, 16384);
        i += raw ? 16384 : len;
        if (pageAddr[pg] !== undefined) put(pageAddr[pg], data);
      }
    }
    c.pc = pc;
  }
}

// ---- TAP player: generates EAR signal from .tap blocks ----
class Tape {
  constructor(data, name) {
    this.name = name; this.blocks = [];
    let i = 0;
    while (i + 2 <= data.length) {
      const len = data[i] | (data[i + 1] << 8); i += 2;
      this.blocks.push(data.subarray(i, i + len)); i += len;
    }
    this.build();
    this.playing = false; this.pos = 0; this.startT = 0; this.autoStart = true;
  }
  // What a block holds, for the list of blocks: the name if it is a header, otherwise its size
  static describe(d) {
    if (!d || !d.length) return 'empty block';
    if (d[0] === 0 && d.length === 19 && d[1] < 4) {
      const name = String.fromCharCode(...d.subarray(2, 12)).replace(/[^\x20-\x7e]/g, '?').trim();
      const len = d[12] | (d[13] << 8), start = d[14] | (d[15] << 8);
      return ['Program', 'Number array', 'Character array', 'Bytes'][d[1]] + ': ' + (name || '(no name)') +
        (d[1] === 3 ? (len === 6912 && start === 16384 ? ' (screen)' : ` (${start}, ${len})`) : '');
    }
    return `data, ${Math.max(0, d.length - 2)} bytes`;
  }
  build() { // pulse list as cumulative edge times
    const edges = []; let t = 0;
    const pulse = (len) => { t += len; edges.push(t); };
    this.marks = [];
    for (const b of this.blocks) {
      const mark = { t, label: Tape.describe(b), data: b, rom: b.length > 1 };
      this.marks.push(mark);
      const pilot = b[0] < 128 ? 8063 : 3223;
      for (let i = 0; i < pilot; i++) pulse(2168);
      mark.sync = t;
      pulse(667); pulse(735);
      for (const byte of b) for (let bit = 7; bit >= 0; bit--) { const l = (byte >> bit) & 1 ? 1710 : 855; pulse(l); pulse(l); }
      mark.end = t;
      t += 3500000; edges.push(t); // pause ~1s
      this.blockEnds = (this.blockEnds || []).concat([edges.length]);
    }
    this.edges = Float64Array.from(edges);
    this.length = t;
  }
  // WAV recording of a cassette: PCM 8/16/24/32-bit or float, any rate, mono/stereo.
  // The signal is turned into edges with a Schmitt trigger around a slowly moving centre line.
  static fromWav(data, name) {
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const tag = (o) => String.fromCharCode(data[o], data[o + 1], data[o + 2], data[o + 3]);
    if (tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('not a WAV file');
    let fmt = null, off = 12, pcm = null;
    while (off + 8 <= data.length) {
      const id = tag(off), len = dv.getUint32(off + 4, true), body = off + 8;
      if (id === 'fmt ') fmt = { code: dv.getUint16(body, true), ch: dv.getUint16(body + 2, true), rate: dv.getUint32(body + 4, true), bits: dv.getUint16(body + 14, true) };
      else if (id === 'data') pcm = [body, Math.min(len, data.length - body)];
      off = body + len + (len & 1);
    }
    if (!fmt || !pcm) throw new Error('the WAV has no fmt/data');
    const bps = fmt.bits >> 3, frame = bps * fmt.ch, n = Math.floor(pcm[1] / frame);
    const isFloat = fmt.code === 3;
    const sample = (o) => {
      if (isFloat) return fmt.bits === 64 ? dv.getFloat64(o, true) : dv.getFloat32(o, true);
      switch (bps) {
        case 1: return (data[o] - 128) / 128;
        case 2: return dv.getInt16(o, true) / 32768;
        case 3: return ((data[o] | (data[o + 1] << 8) | (data[o + 2] << 16)) << 8 >> 8) / 8388608;
        default: return dv.getInt32(o, true) / 2147483648;
      }
    };
    const x = new Float32Array(n);
    let peak = 1e-6;
    for (let i = 0; i < n; i++) {
      let v = 0; for (let c = 0; c < fmt.ch; c++) v += sample(pcm[0] + i * frame + c * bps);
      x[i] = v / fmt.ch; if (Math.abs(x[i]) > peak) peak = Math.abs(x[i]);
    }
    const k = 1 - Math.exp(-1 / (fmt.rate * 0.01));   // centre line: ~10 ms low-pass
    const hyst = peak * 0.06, tPer = 3500000 / fmt.rate;
    const edges = []; let centre = 0, level = 0;
    for (let i = 0; i < n; i++) {
      centre += (x[i] - centre) * k;
      if (!level && x[i] > centre + hyst) { level = 1; edges.push(i * tPer); }
      else if (level && x[i] < centre - hyst) { level = 0; edges.push(i * tPer); }
    }
    const t = Object.create(Tape.prototype);
    t.name = name; t.blocks = []; t.edges = Float64Array.from(edges); t.length = n * tPer;
    t.playing = false; t.pos = 0; t.startT = 0; t.autoStart = true;
    // a recording has no blocks; its parts begin where a long even tone (the leader) does
    t.marks = [];
    for (let i = 1, run = 0; i < edges.length; i++) {
      const d = edges[i] - edges[i - 1];
      if (d > 1200 && d < 3200) { if (++run === 600) t.marks.push({ t: edges[i - run], label: 'part ' + (t.marks.length + 1) }); }
      else run = 0;
    }
    t.wavInfo = `${fmt.rate} Hz, ${fmt.bits} bit, ${(n / fmt.rate).toFixed(1)} s`;
    return t;
  }
  play(T) {
    if (this.playing) return;
    this.playing = true; this.held = false;
    this.startT = T - (this.resumeAt || (this.pos > 0 ? this.edges[this.pos - 1] : 0));
    this.resumeAt = 0;
  }
  // The pause button: the tape stands still, even if a program waits for it, until play()
  hold(T) {
    if (this.playing) { this.levelAt(T); if (this.playing) this.resumeAt = this.at(T); }
    this.playing = false; this.held = true;
  }
  rewind() { this.playing = false; this.held = false; this.pos = 0; this.passed = 0; this.resumeAt = 0; }
  // where the tape stands, in T-states from its beginning
  at(T) { return this.playing ? Math.max(0, T - this.startT) : this.resumeAt || (this.pos > 0 ? this.edges[this.pos - 1] : 0); }
  // wind the tape to this place; if it was running, it runs on from there
  seek(t, T) {
    const e = this.edges;
    let lo = 0, hi = e.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (e[mid] <= t) lo = mid + 1; else hi = mid; }
    this.pos = lo; this.passed = t;
    if (this.playing) this.startT = T - t; else this.resumeAt = t;
  }
  // index of the block the tape is at (in the pause after a block that is the next one), -1 = none
  markAt(T) {
    const ms = this.marks || [], t = this.at(T);
    let i = ms.length - 1;
    while (i > 0 && ms[i].t > t) i--;
    if (i >= 0 && i + 1 < ms.length && ms[i].end && t >= ms[i].end) i++;
    return i;
  }
  // is everything on the tape behind
  over(T) {
    const k = this.marks && this.marks[this.marks.length - 1];
    return !!k && !!k.end && this.at(T) > k.end + 35000;
  }
  // the next block, if the loader of the ROM can read it
  romBlock(T) {
    const t = this.at(T), b = (this.marks || []).find((k) => (k.sync || k.t) > t);
    return b && b.rom ? b : null;
  }
  // when (in T-states of the machine) the level changes or the tape stops by itself
  nextChange() {
    let t = this.pos < this.edges.length ? this.edges[this.pos] : this.length;
    for (const s of this.stops || []) if (s.t > (this.passed || 0) && s.t < t) t = s.t;
    return this.startT + t;
  }
  levelAt(T, is128) {
    if (!this.playing) return this.held ? this.pos & 1 : 0;
    let rel = T - this.startT;
    // a TZX tape may stop by itself between the parts of a program; some of these places are for 48K only
    const halt = this.stops && this.stops.find((s) => s.t > (this.passed || 0) && s.t <= rel && !(s.only48 && is128));
    if (halt) rel = halt.t;
    while (this.pos < this.edges.length && this.edges[this.pos] <= rel) this.pos++;
    if (this.pos >= this.edges.length) { this.rewind(); return 0; }
    if (halt) { this.playing = false; this.resumeAt = this.passed = halt.t; }
    return this.pos & 1;
  }
  ear(T, pc, is128) {
    if (!this.playing && !this.held && this.autoStart && pc >= 0x0556 && pc < 0x0610 && this.pos < this.edges.length) this.play(T);
    return this.levelAt(T, is128);
  }
  levelOf(T) { // level at absolute T without moving the read position; -1 when not playing
    if (!this.playing) return -1;
    const rel = T - this.startT, e = this.edges;
    if (rel < 0) return -1;
    let lo = 0, hi = e.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (e[mid] <= rel) lo = mid + 1; else hi = mid; }
    return lo >= e.length ? -1 : lo & 1;
  }
  get progress() { return this.edges.length ? this.pos / this.edges.length : 0; }
}

root.Byte01 = Byte01; root.Tape = Tape; root.BYTE_KEYMAP = KEYMAP;
if (typeof module !== 'undefined') module.exports = { Byte01, Tape };
})(typeof window !== 'undefined' ? window : globalThis);
