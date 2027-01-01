// ZX Spectrum Next, first stage: enough to run games in .nex files.
// enterNext(machine, rom48) turns the emulated computer into a Next by putting its own memory,
// ports, video and frame timing in place of the ones of «Байт»; leaveNext(machine) takes them away.
// Register and port descriptions: https://wiki.specnext.dev
//
// There: Z80N instructions (z80.js), 3.5/7/14/28 MHz, 1792K with 8K paging, the ULA screen,
// Layer 2 (256×192, 320×256, 640×256), tilemap, 128 sprites, palettes, line interrupt, simple DMA,
// three AYs (Turbo Sound), digital sound through the DACs, the CTC timers and the «hardware IM 2»
// interrupts, where every source has its own vector.
// the copper (it acts once a line).
// Not there: LoRes and NextZXOS. Instead of an SD card, the file calls of its system (RST 8)
// are answered from the files that came with the game: they are kept in memory.
(function (root) {
'use strict';

const LINE_T = 224, LINES = 312, FRAME_T = LINE_T * LINES; // in T-states at 3.5 MHz
const FIRST_LINE = 64;        // the line after the interrupt on which the 256×192 screen starts
const W = 640, H = 256;       // the picture: 320×256 with the border, two canvas pixels across for 640 mode
const PAGES = 224;            // 8K pages: 1792K

// 9-bit colour RRRGGGBBB -> pixel of ImageData
const RGB = new Uint32Array(512);
for (let c = 0; c < 512; c++) {
  const up = (v) => (v << 5) | (v << 2) | (v >> 1);
  RGB[c] = (0xff000000 | (up(c & 7) << 16) | (up((c >> 3) & 7) << 8) | up(c >> 6)) >>> 0;
}
// an 8-bit colour RRRGGGBB gets its ninth bit from the two blue ones
const nine = (v) => (v << 1) | ((v & 3) ? 1 : 0);
// the ULA colours: ink 0-7, bright 8-15, and the same again for paper at 16-31
const ULA = [0x00, 0x02, 0xa0, 0xa2, 0x14, 0x16, 0xb4, 0xb6, 0x00, 0x03, 0xe0, 0xe7, 0x1c, 0x1f, 0xfc, 0xff];
// palettes, as numbered by bits 6-4 of register #43
const PAL_ULA = 0, PAL_L2 = 1, PAL_SPR = 2, PAL_TILE = 3;

// Turbo Sound: three AY chips heard together. The register number given to write() carries the
// number of the chip in bits 4 and up
class TurboSound {
  constructor(AY) {
    this.chips = [new AY(1750000), new AY(1750000), new AY(1750000)];
    this.ch = [0, 0, 0];
    this.nx = null;                         // the Next, for its sound settings (registers #08, #09, panning); null: just add everything
    this.L = 0; this.R = 0;
  }
  reset() { for (const c of this.chips) c.reset(); this.ch.fill(0); }
  write(reg, v) { this.chips[reg >> 4].write(reg & 15, v); }
  sample(rate) {
    const out = this.ch, nx = this.nx;
    out.fill(0);
    let L = 0, R = 0;
    for (let i = 0; i < 3; i++) {
      const c = this.chips[i];
      c.sample(rate);
      for (let k = 0; k < 3; k++) out[k] += c.ch[k] * 0.75;
      if (!nx) continue;
      // as in the hardware: A is on the left, C on the right and B in the middle at full strength (#08 bit 5: A left,
      // B right, C in the middle); #09 makes a chip mono; bits of the chip-select byte say which ears hear it
      if (i && !(nx.reg[8] & 2)) continue;  // Turbo Sound is off: one chip only
      const a = c.ch[0] * 0.75, b = c.ch[1] * 0.75, k = c.ch[2] * 0.75;
      const mono = (nx.reg[9] >> (5 + i)) & 1, abc = nx.reg[8] & 0x20;
      let l, r;
      if (mono) l = r = a + b + k;
      else if (abc) { l = a + k; r = b + k; }
      else { l = a + b; r = k + b; }
      const pan = nx.pan[i];
      if (pan & 2) L += l;
      if (pan & 1) R += r;
    }
    this.L = L; this.R = R;
    return out[0] + out[1] + out[2];
  }
}

class Next {
  constructor(m, rom48) {
    this.m = m;
    this.rom = rom48;                       // 16K, 48 BASIC
    this.ram = new Uint8Array(PAGES * 8192);
    this.page = [];
    for (let i = 0; i < PAGES; i++) this.page.push(this.ram.subarray(i * 8192, (i + 1) * 8192));
    this.mmu = new Uint8Array(8);
    this.rd = new Array(8); this.wrp = new Array(8);   // what each 8K of the address space reads and writes
    this.pal = Array.from({ length: 8 }, () => new Uint16Array(256));
    this.patterns = new Uint8Array(16384);
    this.copper = new Uint8Array(2048);     // 1024 instructions of two bytes
    this.sprites = Array.from({ length: 128 }, () => new Uint8Array(5));
    this.line = { u: new Int32Array(W), l: new Int32Array(W), s: new Int32Array(W), top: new Uint8Array(W) };
    this.unknown = new Set();               // registers written that do nothing here
    this.files = new Map();                 // the «SD card»: name in lower case -> bytes
    this.handles = new Map();               // open files: number -> { name, data, at }
    this.onMissing = null;                  // told the name of a file the game asks for in vain
    this.opened = new Set();                // files the game has used: a snapshot needs them again
    this.written = new Set();               // files the game has made or changed: kept in a snapshot
    // the registers of the three sound chips, for reading back
    this.ays = new TurboSound(m.beforeNext.ay.constructor).chips;
    this.reset();
  }

  reset() {
    const reg = this.reg = new Uint8Array(256);
    reg[0x12] = 8; reg[0x13] = 11; reg[0x14] = 0xe3;
    reg[0x4a] = 0x00;                       // the fallback colour: NextZXOS leaves it black when it starts a game, games rely on that
    reg[0x4b] = 0xe3; reg[0x4c] = 0x0f;     // transparent index of sprites and of the tilemap
    reg[0x6e] = 0x2c; reg[0x6f] = 0x0c;     // tilemap at #6C00, its characters at #4C00
    for (const c of this.ays) c.reset();
    this.chip = 0; this.m.ay = this.ays[0];
    this.select = 0;
    this.mmu.set([255, 255, 10, 11, 4, 5, 0, 1]);
    this.p7ffd = 0; this.p1ffd = 0; this.pdffd = 0;
    this.p123b = 0; this.l2offset = 0;
    this.pan = [3, 3, 3];                   // which ears hear each of the three chips
    reg[0x08] = 0xce;                       // what the loader sets: Turbo Sound on, stereo ACB
    for (let n = 0; n < 8; n++) for (let i = 0; i < 256; i++) this.pal[n][i] = nine(i);
    for (const n of [0, 4]) for (let i = 0; i < 256; i++) this.pal[n][i] = nine(ULA[i & 15]);
    this.palIndex = 0; this.palHalf = false;
    // clip windows: Layer 2, sprites, ULA, tilemap: x1, x2, y1, y2
    this.clip = [[0, 255, 0, 191], [0, 255, 0, 191], [0, 255, 0, 191], [0, 159, 0, 255]];
    this.clipAt = [0, 0, 0, 0];
    this.patterns.fill(0);
    for (const s of this.sprites) s.fill(0);
    this.spriteNo = 0; this.spriteByte = 0; this.patternAt = 0;
    this.dma = { a: 0, b: 0, len: 0, aToB: true, aIo: false, bIo: false, aStep: 1, bStep: 1, wait: [], src: 0, dst: 0, done: 0 };
    this.mult = 1;
    this.copper.fill(0); this.copperAt = 0; this.copperPc = 0; this.copperMode = 0;
    this.nextLine = 0;                      // the next television line to draw
    this.lineIntDone = false;
    // timers: mode is the last control word, tc the time constant
    this.ctc = Array.from({ length: 8 }, () => ({ mode: 0, tc: 256, next: 256, wantTc: false, run: false, start: 0, base: 0, done: 0, seen: 0 }));
    this.ctcEnabled = 0;                    // which of them interrupt: a bit each
    this.ctcDue = Infinity;                 // when the next such interrupt comes, in 28 MHz clocks
    this.quiet = 0;                         // see plan()
    this.map();
  }

  // ---- memory ----
  map() {
    const special = this.p1ffd & 1;
    const layouts = [[0, 1, 2, 3], [4, 5, 6, 7], [4, 5, 6, 3], [4, 7, 6, 3]];
    for (let s = 0; s < 8; s++) {
      const p = special ? layouts[(this.p1ffd >> 1) & 3][s >> 1] * 2 + (s & 1) : this.mmu[s];
      if (p === 255 && s < 2) { this.rd[s] = this.rom.subarray(s * 8192, (s + 1) * 8192); this.wrp[s] = null; }
      else this.rd[s] = this.wrp[s] = this.page[p % PAGES];
    }
    // port #123B can lay Layer 2 over the bottom of the memory, for writing, reading or both
    const v = this.p123b;
    if (v & 5) {
      const third = v >> 6, bank = this.reg[v & 8 ? 0x13 : 0x12] + this.l2offset;
      const count = third === 3 ? 6 : 2, first = third === 3 ? 0 : third * 2;
      for (let s = 0; s < count; s++) {
        const p = this.page[(bank * 2 + first + s) % PAGES];
        if (v & 4) this.rd[s] = p;
        if (v & 1) this.wrp[s] = p;
      }
    }
  }
  paging(port, v) {
    if (this.p7ffd & 0x20) return;
    if (port === 0x7ffd) this.p7ffd = v;
    else if (port === 0xdffd) this.pdffd = v;
    else this.p1ffd = v;
    const bank = ((this.pdffd & 15) << 3) | (this.p7ffd & 7);
    this.mmu[0] = this.mmu[1] = 255;
    this.mmu[6] = (bank * 2) & 255; this.mmu[7] = (bank * 2 + 1) & 255;
    this.map();
  }

  // ---- registers ----
  setReg(r, v) {
    const reg = this.reg;
    this.quiet = 0;
    this.catchUp();                         // what is above the beam keeps the old settings
    switch (r) {
      // the four DACs of digital sound: #2C is the left one, #2E the right one, #2D both outer ones
      case 0x2c: this.sample(1, v); return;
      case 0x2d: this.sample(0, v); this.sample(3, v); return;
      case 0x2e: this.sample(2, v); return;
      case 0x60: this.copper[this.copperAt] = v; this.copperAt = (this.copperAt + 1) & 2047; return;
      case 0x61: this.copperAt = (this.copperAt & 0x700) | v; return;
      case 0x62: {
        this.copperAt = (this.copperAt & 255) | ((v & 7) << 8);
        const mode = v >> 6;
        if (mode !== this.copperMode) { this.copperMode = mode; if (mode === 1 || mode === 3) this.copperPc = 0; }
        reg[r] = v;
        return;
      }
      case 0x63:                            // whole instructions: written when the second byte comes
        if (this.copperAt & 1) { this.copper[this.copperAt - 1] = this.copperHigh; this.copper[this.copperAt] = v; }
        else this.copperHigh = v;
        this.copperAt = (this.copperAt + 1) & 2047;
        return;
      case 0x02: if (v & 3) { this.m.reset(false); } return;
      case 0x07: this.setSpeed(v & 3); break;
      case 0x18: case 0x19: case 0x1a: case 0x1b: {
        const w = r - 0x18;
        this.clip[w][this.clipAt[w]] = v; this.clipAt[w] = (this.clipAt[w] + 1) & 3;
        return;
      }
      case 0x1c: for (let w = 0; w < 4; w++) if (v & (1 << w)) this.clipAt[w] = 0; return;
      case 0x23: case 0x22: reg[r] = v; this.lineIntDone = false; return;
      case 0xc4:                            // the same two switches as in #22
        reg[0x22] = (reg[0x22] & ~6) | (v & 1 ? 0 : 4) | (v & 2 ? 2 : 0);
        return;
      case 0xc5: for (let n = 0; n < 8; n++) this.ctcAllow(n, v & (1 << n)); this.ctcPlan(); return;
      case 0xc9: {                          // writing 1 forgets a waiting interrupt
        const now = this.clock();
        for (let n = 0; n < 8; n++) if (v & (1 << n)) this.ctc[n].seen = this.ctcRounds(n, now);
        this.ctcPlan();
        return;
      }
      case 0x34: this.spriteNo = v & 127; return;
      case 0x35: case 0x36: case 0x37: case 0x38: case 0x39: this.sprites[this.spriteNo][r - 0x35] = v; return;
      case 0x75: case 0x76: case 0x77: case 0x78: case 0x79:
        this.sprites[this.spriteNo][r - 0x75] = v; this.spriteNo = (this.spriteNo + 1) & 127; return;
      case 0x40: this.palIndex = v; this.palHalf = false; return;
      case 0x41: this.pal[(reg[0x43] >> 4) & 7][this.palIndex] = nine(v); this.palHalf = false; this.nextColour(); return;
      case 0x43: reg[r] = v; this.palHalf = false; return;
      case 0x44: {
        const p = this.pal[(reg[0x43] >> 4) & 7];
        if (!this.palHalf) { this.palFirst = v; this.palHalf = true; return; }
        p[this.palIndex] = (this.palFirst << 1) | (v & 1) | ((v & 0x80) << 2); // bit 9: over everything
        this.palHalf = false; this.nextColour();
        return;
      }
      case 0x50: case 0x51: case 0x52: case 0x53: case 0x54: case 0x55: case 0x56: case 0x57:
        this.mmu[r - 0x50] = v; this.map(); return;
      case 0x69:
        this.p123b = (this.p123b & ~2) | (v & 0x80 ? 2 : 0);
        this.p7ffd = (this.p7ffd & ~8) | (v & 0x40 ? 8 : 0);
        return;
    }
    reg[r] = v;
    if (r === 0x12 || r === 0x13) this.map();
    if (![0x07, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17, 0x2f, 0x30, 0x31, 0x4a, 0x4b, 0x4c, 0x68, 0x6b, 0x6c, 0x6e, 0x6f, 0x70, 0x71].includes(r)) this.unknown.add(r);
  }
  // a byte for a DAC, at the moment the processor or the copper wrote it
  sample(dac, v) {
    const T = this.drawing ? this.copperT : this.m.cpu.tstates / this.mult;
    this.m.beepLog.push([T, 'dac', dac, v]);
  }
  nextColour() { if (!(this.reg[0x43] & 0x80)) this.palIndex = (this.palIndex + 1) & 255; }
  getReg(r) {
    switch (r) {
      case 0x00: return 0x0a;               // machine: ZX Spectrum Next
      case 0x01: return 0x32;               // core 3.2
      case 0x07: return (this.reg[7] & 3) * 0x11;
      case 0x0e: return 0;
      case 0x22: return this.reg[0x22];
      case 0xc4: return (this.reg[0x22] & 4 ? 0 : 1) | (this.reg[0x22] & 2);
      case 0xc5: return this.ctcEnabled;
      case 0xc9: {
        const now = this.clock();
        return this.ctc.reduce((bits, c, n) => bits | (this.ctcRounds(n, now) > c.seen ? 1 << n : 0), 0);
      }
      case 0x1e: return (this.activeLine() >> 8) & 1;
      case 0x1f: return this.activeLine() & 255;
      case 0x34: return this.spriteNo;
      case 0x40: return this.palIndex;
      case 0x41: return (this.pal[(this.reg[0x43] >> 4) & 7][this.palIndex] >> 1) & 255;
      case 0x50: case 0x51: case 0x52: case 0x53: case 0x54: case 0x55: case 0x56: case 0x57: return this.mmu[r - 0x50];
      case 0x69: return (this.p123b & 2 ? 0x80 : 0) | (this.p7ffd & 8 ? 0x40 : 0);
    }
    return this.reg[r];
  }
  // lines counted from the first line of the 256×192 screen, as registers #1E/#1F and #23 count them
  activeLine() { return (Math.floor(this.m.cpu.tstates / (LINE_T * this.mult)) - FIRST_LINE + LINES) % LINES; }

  // ---- CTC: eight timers on ports #183B-#1F3B, fed with 28 MHz whatever the processor speed ----
  clock() { return (this.m.frameBase + this.m.cpu.tstates / this.mult) * 8; }
  // clocks in one count of a timer
  ctcStep(c) { return c.mode & 0x20 ? 256 : 16; }
  // A time constant written to a running channel waits in c.next until the count reaches zero, as in the
  // hardware (ctc_chan.vhd). Music that bends its notes this way writes it in every interrupt: were the
  // channel started again, each period would grow by the way to the interrupt routine, and the note would fall
  ctcSettle(n, now) {
    const c = this.ctc[n];
    if (!c.run || c.next === c.tc) return;
    if (!(c.mode & 0x40)) {
      const period = this.ctcStep(c) * c.tc;
      if (now < c.start + period) return;
      c.start += period;
    } else {
      if (!n || this.ctcRounds(n - 1, now) - c.base < c.tc) return;
      c.base += c.tc;
    }
    c.done++; c.tc = c.next;
  }
  // how many times the channel has reached zero, restarts included: a counter counts the zeros of the
  // channel before it, and must not lose count when that one is started again
  ctcRounds(n, now) {
    const c = this.ctc[n];
    if (!c.run) return c.done;
    this.ctcSettle(n, now);
    if (!(c.mode & 0x40)) return c.done + Math.floor((now - c.start) / (this.ctcStep(c) * c.tc));
    return c.done + (n ? Math.floor(Math.max(0, this.ctcRounds(n - 1, now) - c.base) / c.tc) : 0);
  }
  // brings start (or base) and done up to the last zero, so that what changes now acts on the current period only
  ctcAdvance(n, now) {
    const c = this.ctc[n], rounds = this.ctcRounds(n, now), more = (rounds - c.done) * c.tc;
    if (c.mode & 0x40) c.base += more; else c.start += more * this.ctcStep(c);
    c.done = rounds;
  }
  // when the channel reaches zero for the given time, if nothing is written to it before
  ctcWhen(n, round) {
    const c = this.ctc[n];
    if (!c.run) return Infinity;
    const left = round - c.done, counts = left > 1 ? c.tc + (left - 1) * c.next : left * c.tc;
    if (!(c.mode & 0x40)) return c.start + counts * this.ctcStep(c);
    return n ? this.ctcWhen(n - 1, c.base + counts) : Infinity;
  }
  // how far the channel has counted from its last zero
  ctcCount(n, now) {
    const c = this.ctc[n];
    this.ctcSettle(n, now);
    if (!(c.mode & 0x40)) return Math.floor((now - c.start) / this.ctcStep(c)) % c.tc;
    return n ? Math.max(0, this.ctcRounds(n - 1, now) - c.base) % c.tc : 0;
  }
  ctcRead(n) {
    const c = this.ctc[n];
    return (c.run ? c.tc - this.ctcCount(n, this.clock()) : c.next) & 255;
  }
  ctcWrite(n, v) {
    const c = this.ctc[n], now = this.clock();
    if (c.wantTc) {                         // the time constant
      c.wantTc = false;
      if (c.run) { this.ctcAdvance(n, now); c.next = v || 256; }
      else {                                // the channel starts
        c.tc = c.next = v || 256; c.run = true; c.seen = c.done;
        c.start = now;
        c.base = n ? this.ctcRounds(n - 1, now) : 0;
      }
    } else if (v & 1) {                     // a control word
      if (v & 2) { c.seen = c.done = this.ctcRounds(n, now); c.run = false; }
      else if (c.run && (v ^ c.mode) & 0x60) {  // another mode on the go: the count stays where it is
        const rounds = this.ctcRounds(n, now), count = this.ctcCount(n, now), part = (now - c.start) % this.ctcStep({ mode: v });
        c.done = rounds;
        c.start = now - part - count * this.ctcStep({ mode: v });
        c.base = (n ? this.ctcRounds(n - 1, now) : 0) - count;
      }
      c.mode = v;
      c.wantTc = !!(v & 4);
      this.ctcAllow(n, v & 0x80);
    }
    this.ctcPlan();
  }
  ctcAllow(n, on) {
    const bit = 1 << n;
    if (on && !(this.ctcEnabled & bit)) this.ctc[n].seen = this.ctcRounds(n, this.clock()); // old zeros do not count
    this.ctcEnabled = on ? this.ctcEnabled | bit : this.ctcEnabled & ~bit;
  }
  ctcPlan() {
    let due = Infinity;
    for (let n = 0; n < 8; n++) {
      const c = this.ctc[n];
      if (!c.run || !(this.ctcEnabled & (1 << n))) continue;
      due = Math.min(due, this.ctcWhen(n, c.seen + 1));
    }
    this.ctcDue = due;
    this.quiet = 0;
  }
  // The processor makes up to 100 thousand instructions in a frame, and only a few hundred times there is
  // something to do between two of them. This finds the T-state until which there is nothing: no new line to
  // draw, no interrupt. Whatever can bring something nearer (a register, a timer) puts 0 here. An interrupt
  // that waits until the program allows it also gives 0
  plan() {
    const m = this.m, t = m.cpu.tstates, lineT = LINE_T * this.mult, control = this.reg[0x22];
    let q = (this.nextLine + 1) * lineT;
    if (!(control & 4) && !m.irqDone && t < m.intLen) q = 0;
    if ((control & 2) && !this.lineIntDone) {
      const from = ((((control & 1) << 8) | this.reg[0x23]) + FIRST_LINE) % LINES * lineT;
      if (t < from) q = Math.min(q, from); else if (t < from + lineT) q = 0;
    }
    if (this.ctcDue !== Infinity) q = Math.min(q, (this.ctcDue / 8 - m.frameBase) * this.mult);
    this.quiet = q;
  }
  ctcInterrupt() {
    const now = this.clock();
    for (let n = 0; n < 8; n++) {
      const c = this.ctc[n];
      if (!(this.ctcEnabled & (1 << n))) continue;
      const rounds = this.ctcRounds(n, now);
      if (rounds <= c.seen) continue;
      c.seen = rounds;
      this.m.cpu.irq(this.vector(3 + n));
      break;
    }
    this.ctcPlan();
  }
  // what the interrupting source puts on the bus: its own vector, if register #C0 says so
  vector(source) { return this.reg[0xc0] & 1 ? (this.reg[0xc0] & 0xe0) | (source << 1) : 0xff; }

  setSpeed(s) {
    const mult = 1 << s, m = this.m;
    this.catchUp();
    m.cpu.tstates = Math.floor(m.cpu.tstates * mult / this.mult);
    this.mult = mult;
    m.frameT = FRAME_T * mult;
    m.intLen = 32 * mult;
  }

  // ---- ports ----
  in(port) {
    const m = this.m, low = port & 255;
    if (port === 0x243b) return this.select;
    if (port === 0x253b) return this.getReg(this.select);
    if (port === 0x123b) return this.p123b;
    if (port === 0x303b) return 0;
    if ((port & 0xf8ff) === 0x183b) return this.ctcRead((port >> 8) & 7);
    if (!(port & 1)) return m.readKbd(port >> 8) | 0xa0;
    if ((port & 0xc007) === 0xc005) return m.ay.r[m.ay.sel];
    if (low === 0x1f) return m.kempston;
    if (low === 0x6b || low === 0x0b) return 0x3a;
    return 0xff;
  }
  out(port, v) {
    const m = this.m, low = port & 255, T = m.cpu.tstates / this.mult;
    if (port === 0x243b) { this.select = v; return; }
    if (port === 0x253b) { this.setReg(this.select, v); return; }
    if (port === 0x123b) {
      this.catchUp();
      if (v & 0x10) this.l2offset = v & 7; else this.p123b = v;
      this.map();
      return;
    }
    if (port === 0x303b) {
      this.spriteNo = v & 127; this.spriteByte = 0;
      this.patternAt = ((v & 63) * 256 + (v & 128)) & 0x3fff;
      return;
    }
    if ((port & 0xf8ff) === 0x183b) { this.ctcWrite((port >> 8) & 7, v); return; }
    if (low === 0x57) { this.spriteData(v); return; }
    if (low === 0x5b) { this.patterns[this.patternAt] = v; this.patternAt = (this.patternAt + 1) & 0x3fff; return; }
    if (low === 0x6b || low === 0x0b) { this.dmaWrite(v, low === 0x0b); return; }
    if (!(port & 1)) {
      const b = v & 7;
      if (b !== m.border) { this.catchUp(); m.border = b; }
      const s = (v >> 4) & 1;
      if (s !== m.beeper) { m.beeper = s; m.beepLog.push([T, 'b', s]); }
      return;
    }
    if ((port & 0xc007) === 0xc005) {                   // #FFFD: a register number, or which chip
      if ((v & 0x9c) === 0x9c) {            // a chip-select byte: which chip, and which ears hear it
        if (this.reg[8] & 2) { this.chip = [0, 2, 1, 0][v & 3]; m.ay = this.ays[this.chip]; this.pan[this.chip] = (v >> 5) & 3; }
      }
      else m.ay.sel = v & 15;
      return;
    }
    if ((port & 0xc007) === 0x8005) { m.ay.write(m.ay.sel, v); m.beepLog.push([T, 'ay', (this.chip << 4) | m.ay.sel, v]); return; }
    if ((port & 0xc003) === 0x4001) { this.catchUp(); this.paging(0x7ffd, v); return; }
    if ((port & 0xf003) === 0xd001) { this.paging(0xdffd, v); return; }
    if ((port & 0xf003) === 0x1001) { this.paging(0x1ffd, v); return; }
    const dac = { 0x0f: 0, 0x1f: 1, 0x4f: 2, 0x5f: 3, 0xfb: 4, 0xdf: 4 }[low];
    if (dac !== undefined) m.beepLog.push([T, 'dac', dac, v]);
  }
  spriteData(v) {
    const s = this.sprites[this.spriteNo];
    s[this.spriteByte++] = v;
    // four bytes, or five if the fourth says that one more follows
    if (this.spriteByte >= 5 || (this.spriteByte === 4 && !(s[3] & 0x40))) {
      if (this.spriteByte === 4) s[4] = 0;
      this.spriteByte = 0; this.spriteNo = (this.spriteNo + 1) & 127;
    }
  }

  // ---- DMA: the whole block is moved at once ----
  dmaWrite(v, zilog) {
    const d = this.dma;
    if (d.wait.length) { d.wait.shift()(v); return; }
    const word = (name) => [(x) => { d[name] = (d[name] & 0xff00) | x; }, (x) => { d[name] = (d[name] & 0xff) | (x << 8); }];
    const follow = (bits, handlers) => handlers.forEach((h, i) => { if (v & (1 << bits[i])) d.wait.push(h); });
    const timing = (t) => { if (t & 0x20) d.wait.unshift(() => {}); };   // a prescaler byte follows
    if (!(v & 0x80) && (v & 3)) {                       // WR0: direction, address A, length
      d.aToB = !!(v & 4);
      follow([3, 4, 5, 6], [...word('a'), ...word('len')]);
    } else if ((v & 0x87) === 0x04 || (v & 0x87) === 0x00) { // WR1, WR2: what ports A and B are
      const side = v & 4 ? 'a' : 'b';
      d[side + 'Io'] = !!(v & 8);
      d[side + 'Step'] = [-1, 1, 0, 0][(v >> 4) & 3];
      if (v & 0x40) d.wait.push(timing);
    } else if ((v & 0x83) === 0x80) {                   // WR3
      follow([3, 4], [() => {}, () => {}]);
      if (v & 0x40) this.dmaRun(zilog);
    } else if ((v & 0x83) === 0x81) {                   // WR4: address B
      follow([2, 3], word('b'));
    } else if ((v & 0x83) === 0x83) {                   // WR6: commands
      if (v === 0xcf) { d.src = d.aToB ? d.a : d.b; d.dst = d.aToB ? d.b : d.a; d.done = 0; }
      else if (v === 0xd3) d.done = 0;
      else if (v === 0x87) this.dmaRun(zilog);
      else if (v === 0xbb) d.wait.push(() => {});
    }
  }
  dmaRun(zilog) {
    const d = this.dma, cpu = this.m.cpu;
    const from = d.aToB ? 'a' : 'b', to = d.aToB ? 'b' : 'a';
    const n = d.len + (zilog ? 1 : 0);
    for (let i = d.done; i < n; i++) {
      const v = d[from + 'Io'] ? this.in(d.src) : this.m.read(d.src);
      if (d[to + 'Io']) this.out(d.dst, v); else this.m.write(d.dst, v);
      d.src = (d.src + d[from + 'Step']) & 0xffff;
      d.dst = (d.dst + d[to + 'Step']) & 0xffff;
    }
    cpu.tstates += (n - d.done) * 4;
    d.done = n;
  }

  // ---- video: one television line at a time ----
  catchUp() {
    if (this.drawing) return;               // a register written by the copper
    const upTo = Math.min(LINES, Math.floor(this.m.cpu.tstates / (LINE_T * this.mult)));
    while (this.nextLine < upTo) this.drawLine(this.nextLine++);
  }
  // The copper: «wait for a line» and «put a value into a register». It runs here at the start of
  // each line, so changes in the middle of a line show from its beginning
  runCopper(n) {
    if (!this.copperMode) return;
    const line = (n - FIRST_LINE + LINES) % LINES;
    if (this.copperMode === 3 && line === 0) this.copperPc = 0;
    this.drawing = true;
    this.copperT = n * LINE_T;
    for (let k = 0; k < 1024; k++) {
      const hi = this.copper[this.copperPc * 2], lo = this.copper[this.copperPc * 2 + 1];
      if (hi & 0x80) {
        if ((((hi & 1) << 8) | lo) !== line) break;
        this.copperT = n * LINE_T + Math.min(LINE_T - 1, ((hi >> 1) & 63) * 4); // 8 pixels = 4 T
      }
      else if (hi) this.setReg(hi, lo);
      this.copperPc = (this.copperPc + 1) & 1023;
      if (!this.copperPc && this.copperMode !== 3) break;
    }
    this.drawing = false;
  }
  drawLine(n) {
    this.runCopper(n);                      // it changes registers, so it runs on unseen frames too
    const y = n - (FIRST_LINE - 32);        // row of the 320×256 picture
    if (y < 0 || y >= H || this.m.skipDraw) return;
    const { u, l, s, top } = this.line, reg = this.reg;
    u.fill(-1); l.fill(-1); s.fill(-1); top.fill(0);
    if (!(reg[0x68] & 0x80)) this.ulaLine(y, u);
    if (reg[0x6b] & 0x80) this.tileLine(y, u);          // the tilemap shares the layer of the ULA
    if (this.p123b & 2) this.layer2Line(y, l, top);
    if (reg[0x15] & 1) this.spriteLine(y, s);
    // which layer is in front: bits 4-2 of register #15, listed from the top one
    const order = [[s, l, u], [l, s, u], [s, u, l], [l, u, s], [u, s, l], [u, l, s], [s, u, l], [s, u, l]][(reg[0x15] >> 2) & 7];
    const back = RGB[nine(reg[0x4a])];
    const fb = this.m.fb, o = y * W;
    const [first, second, third] = order;
    for (let x = 0; x < W; x++) {
      let c = top[x] ? l[x] : first[x];
      if (c < 0) c = second[x];
      if (c < 0) c = third[x];
      fb[o + x] = c < 0 ? back : RGB[c];
    }
  }
  ulaLine(y, out) {
    const reg = this.reg, m = this.m;
    const pal = this.pal[reg[0x43] & 2 ? 4 : PAL_ULA], clear = reg[0x14];
    const put = (x, i) => { const c = pal[i] & 511; if ((c >> 1) !== clear) out[x] = c; };
    const border = 16 + m.border, sy = y - 32;
    if (sy < 0 || sy >= 192) { for (let x = 0; x < W; x++) put(x, border); return; }
    for (let x = 0; x < 64; x++) { put(x, border); put(W - 1 - x, border); }
    const [x1, x2, y1, y2] = this.clip[2];
    if (sy < y1 || sy > y2) return;
    const scr = this.page[this.p7ffd & 8 ? 14 : 10];
    const off = ((sy & 0xc0) << 5) | ((sy & 7) << 8) | ((sy & 0x38) << 2), at = 0x1800 + ((sy >> 3) << 5);
    const flash = (m.frames >> 4) & 1;
    for (let col = 0; col < 32; col++) {
      const bits = scr[off + col], a = scr[at + col], bright = (a & 0x40) >> 3;
      const swap = (a & 0x80) && flash;
      const ink = (a & 7) | bright, paper = 16 + (((a >> 3) & 7) | bright);
      for (let k = 0; k < 8; k++) {
        const sx = col * 8 + k;
        if (sx < x1 || sx > x2) continue;
        const i = (((bits >> (7 - k)) & 1) ^ (swap ? 1 : 0)) ? ink : paper;
        put(64 + sx * 2, i); put(65 + sx * 2, i);
      }
    }
  }
  // 40 or 80 columns by 32 rows of 8×8 characters, over the border too
  tileLine(y, out) {
    const reg = this.reg, control = reg[0x6b];
    const [x1, x2, y1, y2] = this.clip[3];
    if (y < y1 || y > y2) return;
    const wide = control & 0x40, columns = wide ? 80 : 40, width = columns * 8;
    const bare = control & 0x20;               // no attribute byte in the map: #6C serves all
    const text = control & 0x08, many = control & 0x02, onTop = control & 0x01;
    const pal = this.pal[control & 0x10 ? 7 : PAL_TILE], ram = this.ram;
    const clear = reg[0x4c] & 15, clearColour = reg[0x14];
    // both live in bank 5 or bank 7; of bank 7 the hardware sees only the first 8K (page 14), so it wraps there
    const area = (r) => ({ base: (r & 0x80 ? 7 : 5) * 16384, off: (r & 0x3f) << 8, mask: r & 0x80 ? 0x1fff : 0x3fff });
    const map = area(reg[0x6e]), chars = area(reg[0x6f]);
    const byte = (a, n) => ram[a.base + ((a.off + n) & a.mask)];
    const sx = ((reg[0x2f] & 3) << 8) | reg[0x30];
    const line = (y + reg[0x31]) & 255, rowStart = (line >> 3) * columns;
    const from = x1 * 2 * (wide ? 2 : 1), to = Math.min(width - 1, (x2 * 2 + 1) * (wide ? 2 : 1) + (wide ? 1 : 0));
    let cell = -1, tile = 0, attr = 0;
    for (let x = from; x <= to; x++) {
      const mx = (x + sx) % width;
      if (mx >> 3 !== cell) {
        cell = mx >> 3;
        const n = rowStart + cell;
        if (bare) { tile = byte(map, n); attr = reg[0x6c]; }
        else { tile = byte(map, n * 2); attr = byte(map, n * 2 + 1); }
        if (many) tile |= (attr & 1) << 8;
      }
      let px = mx & 7, py = line & 7, c;
      if (text) {
        const bit = (byte(chars, tile * 8 + py) >> (7 - px)) & 1;
        c = pal[(attr & 0xfe) | bit] & 511;
        if ((c >> 1) === clearColour) continue;
      } else {
        // mirrored and turned as the sprites are: a quarter turn clockwise, then the mirrors
        if (attr & 8) px = 7 - px;
        if (attr & 4) py = 7 - py;
        if (attr & 2) [px, py] = [py, 7 - px];
        const b = byte(chars, tile * 32 + py * 4 + (px >> 1));
        const i = px & 1 ? b & 15 : b >> 4;
        if (i === clear) continue;
        c = pal[(attr & 0xf0) | i] & 511;
      }
      // a character may ask to stay under the ULA picture
      const under = !onTop && !many && (attr & 1);
      if (wide) { if (!under || out[x] < 0) out[x] = c; }
      else {
        if (!under || out[x * 2] < 0) out[x * 2] = c;
        if (!under || out[x * 2 + 1] < 0) out[x * 2 + 1] = c;
      }
    }
  }
  layer2Line(y, out, top) {
    const reg = this.reg, pal = this.pal[reg[0x43] & 4 ? 5 : PAL_L2], clear = reg[0x14];
    const mode = (reg[0x70] >> 4) & 3, offset = (reg[0x70] & 15) << 4;
    const base = reg[0x12] * 16384, ram = this.ram, size = ram.length;
    const sx = reg[0x16] | ((reg[0x71] & 1) << 8), sy = reg[0x17];
    const [x1, x2, y1, y2] = this.clip[0];
    const put = (x, i) => {
      const c = pal[(i + offset) & 255];
      if (((c >> 1) & 255) === clear) return;
      out[x] = c & 511;
      if (c & 512) top[x] = 1;
    };
    if (mode === 0) {
      const row = y - 32;
      if (row < 0 || row >= 192 || row < y1 || row > y2) return;
      const line = base + ((row + sy) % 192) * 256;
      for (let x = Math.max(0, x1); x <= Math.min(255, x2); x++) {
        const i = ram[(line + ((x + sx) & 255)) % size];
        put(64 + x * 2, i); put(65 + x * 2, i);
      }
      return;
    }
    // 320×256 and 640×256 go over the border and are stored column by column
    if (y < y1 || y > y2) return;
    for (let x = x1 * 2; x <= Math.min(319, x2 * 2 + 1); x++) {
      const v = ram[(base + ((x + sx) % 320) * 256 + ((y + sy) & 255)) % size];
      if (mode === 1) { put(x * 2, v); put(x * 2 + 1, v); }
      else { put(x * 2, v >> 4); put(x * 2 + 1, v & 15); }
    }
  }
  spriteLine(y, out) {
    const reg = this.reg, pal = this.pal[reg[0x43] & 8 ? 6 : PAL_SPR];
    // the visible window, in sprite coordinates: (32, 32) is the corner of the 256×192 screen
    const [x1, x2, y1, y2] = this.clip[1];
    let left = 32 + x1, right = 32 + x2, up = 32 + y1, down = 32 + y2;
    if (reg[0x15] & 2) {
      if (reg[0x15] & 0x20) { left = x1 * 2; right = x2 * 2 + 1; up = y1; down = y2; }
      else { left = 0; right = 319; up = 0; down = 255; }
    }
    if (y < up || y > down) return;
    const zeroOnTop = reg[0x15] & 0x40;
    let anchor = null;
    for (let n = 0; n < 128; n++) {
      const a = this.sprites[n];
      const extended = a[3] & 0x40;
      const relative = extended && (a[4] & 0xc0) === 0x40;
      let sx, sy, flags, pattern, four, scaleX, scaleY, palette, visible;
      if (!relative) {
        four = extended ? !!(a[4] & 0x80) : false;
        sx = a[0] | ((a[2] & 1) << 8);
        sy = a[1] | (extended ? (a[4] & 1) << 8 : 0);
        flags = a[2] & 0x0e;
        pattern = ((a[3] & 63) << 1) | (four ? (a[4] >> 6) & 1 : 0);   // counted in 128 byte halves
        scaleX = extended ? (a[4] >> 3) & 3 : 0;
        scaleY = extended ? (a[4] >> 1) & 3 : 0;
        palette = a[2] >> 4;
        visible = !!(a[3] & 0x80);
        anchor = { sx, sy, flags, pattern, four, scaleX, scaleY, palette, visible, unified: !!(a[4] & 0x20) && !!extended };
      } else {
        if (!anchor) continue;
        const unified = anchor.unified;
        let dx = (a[0] << 24) >> 24, dy = (a[1] << 24) >> 24;
        flags = a[2] & 0x0e;
        if (unified) {                     // the parts turn, mirror and grow together with the anchor
          if (anchor.flags & 2) [dx, dy] = [-dy, dx];
          if (anchor.flags & 8) dx = -dx;
          if (anchor.flags & 4) dy = -dy;
          dx <<= anchor.scaleX; dy <<= anchor.scaleY;
          flags ^= anchor.flags;
          scaleX = anchor.scaleX; scaleY = anchor.scaleY;
        } else { scaleX = (a[4] >> 3) & 3; scaleY = (a[4] >> 1) & 3; }
        sx = (anchor.sx + dx) & 511; sy = (anchor.sy + dy) & 511;
        four = anchor.four;
        pattern = ((a[3] & 63) << 1) | (four ? (a[4] >> 5) & 1 : 0);
        if (a[4] & 1) pattern += anchor.pattern;
        palette = a[2] & 1 ? (anchor.palette + (a[2] >> 4)) & 15 : a[2] >> 4;
        visible = anchor.visible && !!(a[3] & 0x80);
      }
      if (!visible) continue;
      let row = (y - sy) & 511;
      if (row >= (16 << scaleY)) continue;
      row >>= scaleY;
      const rotate = flags & 2, mirrorX = flags & 8, mirrorY = flags & 4;
      const clearIndex = reg[0x4b];
      for (let k = 0; k < (16 << scaleX); k++) {
        const x = (sx + k) & 511;
        if (x < left || x > right || x > 319) continue;
        let px = k >> scaleX, py = row;
        if (mirrorX) px = 15 - px;
        if (mirrorY) py = 15 - py;
        if (rotate) [px, py] = [py, 15 - px];
        let i;
        if (four) {
          const b = this.patterns[(pattern * 128 + py * 8 + (px >> 1)) & 0x3fff];
          const nib = px & 1 ? b & 15 : b >> 4;
          if (nib === (clearIndex & 15)) continue;
          i = (palette << 4) | nib;
        } else {
          const b = this.patterns[((pattern >> 1) * 256 + py * 16 + px) & 0x3fff];
          if (b === clearIndex) continue;
          i = (b + (palette << 4)) & 255;
        }
        if (zeroOnTop && out[x * 2] >= 0) continue;
        out[x * 2] = out[x * 2 + 1] = pal[i] & 511;
      }
    }
  }

  // ---- the file calls of esxDOS: RST 8 followed by the number of the call ----
  addFile(name, data) { this.files.set(name.toLowerCase(), data); }
  open(name) {
    let n = 1;
    while (this.handles.has(n)) n++;
    this.handles.set(n, { name, at: 0 });
    return n;
  }
  // returns false if the call failed, with the error code in A
  esx(call) {
    const m = this.m, cpu = m.cpu;
    const fail = (code) => { cpu.a = code; return false; };
    const string = (a) => {
      let s = '';
      for (let i = 0; i < 260; i++) { const c = m.read((a + i) & 0xffff); if (!c || c === 255) break; s += String.fromCharCode(c); }
      return s;
    };
    const poke = (a, bytes) => bytes.forEach((v, i) => m.write((a + i) & 0xffff, v));
    const long = (v) => [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255];
    const give = (v) => { cpu.bc = (v >>> 16) & 0xffff; cpu.de = v & 0xffff; };
    const h = this.handles.get(cpu.a);
    const data = h && this.files.get(h.name);
    switch (call) {
      case 0x89: cpu.a = 0x40; return true;                   // which drive: C:
      case 0x9a: {                                            // open: IX = name, B = how
        const asked = string(cpu.ix), name = asked.split(/[\/:]/).pop().toLowerCase();
        const mode = cpu.b;
        if (!this.files.has(name)) {
          if (!(mode & 0x0c)) { if (this.onMissing && name) this.onMissing(asked); return fail(5); }
          this.files.set(name, new Uint8Array(0));
        } else if ((mode & 0x0c) === 0x0c) this.files.set(name, new Uint8Array(0)); // start afresh
        else if ((mode & 0x0c) === 0x04) return fail(18);     // «new file» but it is there
        this.opened.add(name);
        if (mode & 0x0e) this.written.add(name);
        cpu.a = this.open(name);
        return true;
      }
      case 0x9b: return this.handles.delete(cpu.a) || fail(13);
      case 0x9c: return !!h || fail(13);
      case 0x9d: {                                            // read: IX = where, BC = how many
        if (!h) return fail(13);
        const n = Math.max(0, Math.min(cpu.bc, data.length - h.at));
        for (let i = 0; i < n; i++) m.write((cpu.ix + i) & 0xffff, data[h.at + i]);
        h.at += n; cpu.bc = n; cpu.hl = (cpu.ix + n) & 0xffff;
        return true;
      }
      case 0x9e: {                                            // write
        if (!h) return fail(13);
        const n = cpu.bc;
        if (h.at + n > 16 << 20) return fail(9);
        let d = data;
        if (h.at + n > d.length) { d = new Uint8Array(h.at + n); d.set(data); this.files.set(h.name, d); }
        for (let i = 0; i < n; i++) d[h.at + i] = m.read((cpu.ix + i) & 0xffff);
        this.written.add(h.name);
        h.at += n; cpu.hl = (cpu.ix + n) & 0xffff;
        return true;
      }
      case 0x9f: {                                            // seek: BCDE, IXL = from where
        if (!h) return fail(13);
        const n = cpu.bc * 65536 + cpu.de, how = cpu.ix & 255;
        h.at = Math.max(0, Math.min(data.length, how === 1 ? h.at + n : how === 2 ? h.at - n : n));
        give(h.at);
        return true;
      }
      case 0xa0: if (!h) return fail(13); give(h.at); return true;
      case 0xa1:                                              // information on an open file
        if (!h) return fail(13);
        poke(cpu.ix, [0x40, 0, 0, 0, 0, 0, 0, ...long(data.length)]);
        return true;
      case 0xac: {                                            // information on a file by name
        const d = this.files.get(string(cpu.ix).split(/[\/:]/).pop().toLowerCase());
        if (!d) return fail(5);
        poke(cpu.de, [0x40, 0, 0, 0, 0, 0, 0, ...long(d.length)]);
        return true;
      }
      case 0xa9: return true;                                 // change folder: there is only one
    }
    return fail(5);
  }

  // ---- snapshots: the whole state of the Next in a file of our own (.nxs) ----
  async save() {
    const m = this.m, cpu = {}, machine = {};
    const next = {};
    for (const [k, v] of Object.entries(this)) if (!NOT_SAVED.includes(k) && typeof v !== 'function') next[k] = v;
    next.dma = Object.assign({}, this.dma, { wait: [] });
    for (const [k, v] of Object.entries(m.cpu)) if (k !== 'z80n' && (typeof v === 'number' || typeof v === 'boolean')) cpu[k] = v;
    for (const k of MACHINE) machine[k] = m[k];
    // the game's own files are not copied (some are 50 MB): only what it has written itself
    const state = {
      game: this.self, needs: [...this.opened].filter((f) => !this.written.has(f)),
      next, cpu, machine,
      ays: this.ays.map((c) => Object.assign({}, c)),
      synth: m.aySynth.chips.map((c) => Object.assign({}, c)),
      written: [...this.written].filter((f) => this.files.has(f)).map((f) => [f, this.files.get(f)]),
    };
    return squeeze(pack(state), new CompressionStream('gzip'));
  }
  async load(data) {
    let state;
    try { state = unpack(await squeeze(data, new DecompressionStream('gzip'))); }
    catch (e) { throw new Error('not a snapshot of the Next, or it is damaged'); }
    const missing = state.needs.filter((f) => !this.files.has(f));
    if (missing.length) { const err = new Error(`this snapshot is of the game ${state.game}. Open the game first, then the snapshot`); err.game = state.game; throw err; }
    const m = this.m;
    const { ram, ...rest } = state.next;
    this.ram.set(ram);                      // the 8K pages are views of this array
    Object.assign(this, rest);
    for (const c of this.ctc) { if (c.next === undefined) c.next = c.tc; c.done = c.done || 0; }   // snapshots before 1.0.4
    this.self = state.game;
    for (const [name, bytes] of state.written) this.files.set(name, bytes);
    this.written = new Set(state.written.map((w) => w[0]));
    this.opened = new Set([...state.needs, ...this.written]);
    this.ays.forEach((c, i) => Object.assign(c, state.ays[i]));
    m.aySynth.chips.forEach((c, i) => Object.assign(c, state.synth[i]));
    m.ay = this.ays[this.chip];
    Object.assign(m.cpu, state.cpu);
    Object.assign(m, state.machine);
    m.beepLog = []; m.midFrame = false; m.hit = null;
    this.map();
  }

  // ---- .nex ----
  // Loads the file into the machine (which has just been reset) and returns what it found.
  loadNex(d) {
    const text = (o) => String.fromCharCode(d[o], d[o + 1], d[o + 2], d[o + 3]);
    if (d.length < 512 || text(0) !== 'Next') throw new Error('not a .nex file');
    const flags = d[10];
    let at = 512;
    const take = (n) => { const part = d.subarray(at, at + n); at += n; return part; };
    const toBank = (bank, data) => this.ram.set(data.subarray(0, Math.max(0, this.ram.length - bank * 16384)), bank * 16384);
    const colours = !(flags & 0x80) && (flags & (1 | 4 | 64));
    if (colours) {
      const p = take(512);
      for (let i = 0; i < 256; i++) this.pal[PAL_L2][i] = (p[i * 2] << 1) | (p[i * 2 + 1] & 1);
    }
    if (flags & 1) { toBank(9, take(49152)); }
    if (flags & 2) { toBank(5, take(6912)); }
    for (const bit of [4, 8, 16]) if (flags & bit) take(12288);   // LoRes and Timex screens: not shown
    if (flags & 64) take(d[152] === 3 ? 0 : 81920);
    if (d[153]) this.copper.set(take(2048));                      // copper program: the game starts it itself
    const order = [5, 2, 0, 1, 3, 4, 6, 7];
    for (let b = 8; b < 112; b++) order.push(b);
    let banks = 0;
    for (const b of order) {
      if (!d[18 + b]) continue;
      const data = take(16384);
      if (data.length < 16384) throw new Error('the .nex file is cut off');
      toBank(b, data);
      banks++;
    }
    const m = this.m, cpu = m.cpu;
    if (!d[134]) {                          // what the real loader sets before it starts a game (unless the file says: keep registers)
      this.reg[0x12] = 9; this.reg[0x13] = 12;   // Layer 2 screens: banks 9 and 12
      this.reg[0x15] = 1;                        // sprites on
      this.reg[0x4b] = 0xe3;
    }
    m.border = d[11] & 7;
    const entry = d[139];
    this.mmu[6] = (entry * 2) & 255; this.mmu[7] = (entry * 2 + 1) & 255;
    this.map();
    cpu.sp = d[12] | (d[13] << 8);
    cpu.pc = d[14] | (d[15] << 8);
    cpu.iff1 = cpu.iff2 = 0; cpu.im = 1; cpu.iy = 0x5c3a; cpu.i = 0x3f;
    // a game may keep more data after its banks and ask for its own file to be left open
    const want = d[140] | (d[141] << 8);
    if (want && this.self) {
      this.opened.add(this.self);
      const n = this.open(this.self);
      this.handles.get(n).at = at;
      if (want < 0x4000) cpu.bc = n; else m.write(want, n);
    }
    return { banks, version: text(4), extra: d.length - at, pc: cpu.pc };
  }
}

// what would not fit into the speaker is rounded off instead of being cut flat
function soft(v) {
  const a = Math.abs(v);
  return a <= 0.8 ? v : Math.sign(v) * (0.8 + 0.2 * Math.tanh((a - 0.8) / 0.2));
}

// what a snapshot does not take from the Next object: the wiring, and the things kept separately
const NOT_SAVED = ['m', 'quiet', 'rom', 'page', 'rd', 'wrp', 'line', 'files', 'onMissing', 'self', 'opened', 'written', 'unknown', 'ays', 'drawing'];
const MACHINE = ['border', 'beeper', 'dac', 'frameBase', 'frames', 'frameT', 'intLen', 'irqDone'];
const ARRAYS = { Uint8Array, Uint16Array, Uint32Array, Int32Array, Float32Array, Float64Array };

// a snapshot: 4 bytes of length, that much JSON, then the contents of all the byte arrays in it
function pack(state) {
  const blobs = [];
  let size = 0;
  const json = new TextEncoder().encode(JSON.stringify(state, (k, v) => {
    if (v === Infinity) return { $inf: 1 };
    if (v instanceof Map) return { $map: [...v] };
    if (ArrayBuffer.isView(v)) {
      const bytes = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
      blobs.push(bytes); size += bytes.length;
      return { $array: v.constructor.name, at: size - bytes.length, bytes: bytes.length };
    }
    return v;
  }));
  const out = new Uint8Array(4 + json.length + size);
  new DataView(out.buffer).setUint32(0, json.length, true);
  out.set(json, 4);
  let at = 4 + json.length;
  for (const b of blobs) { out.set(b, at); at += b.length; }
  return out;
}
function unpack(d) {
  const length = new DataView(d.buffer, d.byteOffset).getUint32(0, true), from = 4 + length;
  return JSON.parse(new TextDecoder().decode(d.subarray(4, from)), (k, v) => {
    if (!v || typeof v !== 'object') return v;
    if (v.$inf) return Infinity;
    if (v.$map) return new Map(v.$map);
    if (v.$array) return new ARRAYS[v.$array](d.slice(from + v.at, from + v.at + v.bytes).buffer);
    return v;
  });
}
async function squeeze(data, stream) {
  return new Uint8Array(await new Response(new Blob([data]).stream().pipeThrough(stream)).arrayBuffer());
}

// the methods of the machine that a Next has its own way of doing
const OWN = {
  read(a) { return this.next.rd[a >> 13][a & 0x1fff]; },
  write(a, v) { const p = this.next.wrp[a >> 13]; if (p) p[a & 0x1fff] = v; },
  in(port) { return this.next.in(port); },
  out(port, v) { this.next.out(port, v); },
  nextreg(r, v) { this.next.setReg(r, v); },
  wait() { return 0; },
  renderTo() { this.next.catchUp(); },
  mapMem() { this.next.map(); },
  totalT() { return this.frameBase + this.cpu.tstates / this.next.mult; },
  nmiButton() { this.cpu.nmi(); },
  reset() {
    const n = this.next;
    n.handles.clear();
    n.reset();
    this.frameT = FRAME_T; this.intLen = 32;
    this.ay.reset(); this.aySynth.reset(); this.dac.fill(128); this.pit.reset();
    this.border = 7; this.beeper = 0; this.beepLog = []; this.screenMode = 0; this.config = 0;
    this.cpu.reset();
    this.holdKeysFrames = 0; this.midFrame = false; this.hit = null; this.skipBreak = false; this.irqDone = false;
    this.dosActive = false; this.auto = null;
  },
  beginFrame() {
    this.midFrame = true; this.irqDone = false; this.next.lineIntDone = false; this.next.nextLine = 0;
    this.beepLog = []; this.beepStart = this.beeper;
    this.pitStart = this.pit.ch.map((c) => Object.assign({}, c));
  },
  runFrame() {
    if (this.breaks.size || this.watches.length || this.tempBreak >= 0) { Object.getPrototypeOf(this).runFrame.call(this); return; }
    if (this.brk) return;
    if (!this.midFrame) this.beginFrame();
    const cpu = this.cpu, n = this.next;
    this.skipBreak = false;
    n.quiet = 0;
    while (cpu.tstates < this.frameT) {
      if (cpu.tstates >= n.quiet || cpu.pc === 8) { this.beforeInstr(); n.plan(); }
      cpu.step();
    }
    this.endFrame();
  },
  beforeInstr() {
    const cpu = this.cpu, n = this.next, lineT = LINE_T * n.mult;
    if (cpu.tstates >= (n.nextLine + 1) * lineT) n.catchUp();
    const control = n.reg[0x22];
    if (cpu.iff1 && !cpu.eiDelay) {
      if (!(control & 4) && !this.irqDone && cpu.tstates < this.intLen) { cpu.irq(n.vector(11)); this.irqDone = true; }
      else if ((control & 2) && !n.lineIntDone) {
        // it comes at the end of the line before the one asked for
        const line = ((((control & 1) << 8) | n.reg[0x23]) + FIRST_LINE) % LINES;
        const since = cpu.tstates - line * lineT;
        if (since >= 0 && since < lineT) { cpu.irq(n.vector(0)); n.lineIntDone = true; }
      }
    }
    if (n.ctcDue !== Infinity && cpu.iff1 && !cpu.eiDelay && n.clock() >= n.ctcDue) n.ctcInterrupt();
    // RST 8 asks the operating system for something; the carry flag tells that it failed
    if (cpu.pc === 8 && n.mmu[0] === 255) {
      const back = cpu.pop();
      cpu.pc = (back + 1) & 0xffff;
      if (n.esx(this.read(back))) cpu.f &= ~1; else cpu.f |= 1;
    }
  },
  execInstr() {
    const cpu = this.cpu;
    this.instrPC = cpu.pc;
    cpu.step();
  },
  endFrame() {
    const cpu = this.cpu, n = this.next;
    this.midFrame = false;
    n.catchUp();
    while (n.nextLine < LINES) n.drawLine(n.nextLine++);
    n.nextLine = 0;
    cpu.tstates -= this.frameT;
    this.frameBase += FRAME_T;
    this.frames++;
    // the sound is counted at 3.5 MHz whatever speed the processor runs at
    const frameT = this.frameT;
    this.frameT = FRAME_T;
    if (this.audio) {
      // three chips and the DACs together are louder than the speaker can take: turn it all down
      const left = this.mixAudio(), right = left.right;
      for (let i = 0; i < left.length; i++) { left[i] = soft(left[i] * 0.6); right[i] = soft(right[i] * 0.6); }
      this.audio(left);
    } else for (const e of this.beepLog) this.soundWrite(e);
    this.frameT = frameT;
    if (this.tape && this.tape.playing) this.tape.levelAt(this.frameBase);
  },
  saveSNA() { throw new Error('a Next keeps its snapshots in .nxs files'); },
};

// The processor of a Next never waits for the picture, so its bus cycles are plain sums: the same T-states as in z80.js
const BUS = {
  ts() { this.tstates++; },
  internal(a, n) { this.tstates += n; },
  rd(a) { a &= 0xffff; this.tstates += 3; return this.nx.rd[a >> 13][a & 0x1fff]; },
  wr(a, v) { a &= 0xffff; this.tstates += 3; const p = this.nx.wrp[a >> 13]; if (p) p[a & 0x1fff] = v; },
  imm() {
    const pc = this.pc;
    this.tstates += 3;
    this.pc = (pc + 1) & 0xffff;
    return this.nx.rd[pc >> 13][pc & 0x1fff];
  },
  fetch() {
    const pc = this.pc, r = this.r;
    this.tstates += 4;
    this.pc = (pc + 1) & 0xffff;
    this.r = (r & 0x80) | ((r + 1) & 0x7f);
    return this.nx.rd[pc >> 13][pc & 0x1fff];
  },
};

function enterNext(m, rom48) {
  if (m.next) return;
  m.cpld = null; m.cpldLive = false;
  // boards of «Байт» that are not in a Next: remembered for the way back
  m.beforeNext = { gs: m.gs, trdosOn: m.trdosOn, beta01: m.beta01, ay: m.ay, aySynth: m.aySynth };
  m.gs = null; m.trdosOn = false; m.beta01 = false;
  const cpu = m.cpu;
  cpu.bus = m;
  cpu.z80n = true;
  m.model = 'next';
  m.kvu = false;
  m.next = new Next(m, rom48);
  const own = Object.create(Object.getPrototypeOf(cpu));
  for (const name of Object.keys(BUS)) Object.defineProperty(own, name, { value: BUS[name], writable: true, configurable: true });
  Object.defineProperty(cpu, 'nx', { value: m.next, configurable: true });
  Object.setPrototypeOf(cpu, own);
  m.setWatches(m.watches);                  // they stand on the bus cycles
  m.aySynth = new TurboSound(m.beforeNext.ay.constructor);
  m.aySynth.nx = m.next;
  m.dacGain = 1.7;                          // on a Next the digital sound is as loud as the music
  Object.assign(m, OWN);
  m.W = W; m.H = H; m.fb = new Uint32Array(W * H); m.prevFb = null; m.swapLog = 0;
  m.info = Object.assign({}, m.info, { hz: (3500000 / FRAME_T).toFixed(2), frameT: FRAME_T, frameLines: LINES, lineT: LINE_T, W, H });
  m.reset(false);
}

// back to «Байт»: it comes out as «Байт-01», reset, ready for switching to any model
function leaveNext(m) {
  if (!m.next) return;
  for (const name of Object.keys(OWN)) delete m[name];
  Object.setPrototypeOf(m.cpu, Object.getPrototypeOf(Object.getPrototypeOf(m.cpu)));
  delete m.cpu.nx;
  m.setWatches(m.watches);
  m.cpu.z80n = false;
  m.next = null;
  m.dacGain = 1;
  Object.assign(m, m.beforeNext);
  m.model = 'byte01'; m.kvu = true; m.rom = m.rom01; m.noContention = false;
  m.analyzeProms(m.lineProm, m.baseFrameProm);
  m.fb = new Uint32Array(m.W * m.H); m.prevFb = null;
  m.reset(false);
}

root.enterNext = enterNext; root.leaveNext = leaveNext;
if (typeof module !== 'undefined') module.exports = { enterNext, leaveNext, Next };
})(typeof window !== 'undefined' ? window : globalThis);
