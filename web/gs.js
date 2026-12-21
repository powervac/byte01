// General Sound: a sound card with its own Z80 (12 MHz), 32K ROM, 512K RAM and four 8-bit DACs
// with 6-bit volume. The Spectrum talks to it through ports #B3 (data) and #BB (command / status).
(function (root) {
const Z80 = root.Z80;
const INT_PERIOD = 320;            // 12 MHz / 37.5 kHz
const RATIO = 12 / 3.5;            // card T-states per Spectrum T-state

class GeneralSound {
  constructor(rom) {
    this.rom = rom;
    this.ram = new Uint8Array(512 * 1024);
    this.cpu = new Z80(this);
    this.dac = new Uint8Array(4);
    this.vol = new Uint8Array(4);
    this.log = [];                 // [Spectrum T-state within the frame, left level, right level]
    this.reset();
  }
  reset() {
    this.cpu.reset();
    this.ram.fill(0);
    this.page = 0;
    this.status = 0;               // bit 7: data byte waiting, bit 0: command waiting
    this.command = this.dataIn = this.dataOut = 0;
    this.dac.fill(128); this.vol.fill(0);
    this.nextInt = INT_PERIOD;
    this.used = false;             // a program has spoken to the card since the reset
    this.last = null;              // Spectrum time the card has been run up to
    this.budget = 0;
    this.left = this.right = 0;
    this.log.length = 0;
  }

  // run the card up to Spectrum time «now»; «frameStart» is the time the current frame began
  sync(now, frameStart) {
    let d = this.last === null ? 0 : now - this.last;
    if (d < 0 || d > 200000) d = 0;            // the Spectrum was reset or a snapshot loaded
    this.last = now;
    this.budget += d * RATIO;
    const cpu = this.cpu;
    while (this.budget > 0) {
      const t0 = cpu.tstates;
      if (cpu.tstates >= this.nextInt && cpu.irq()) this.nextInt += INT_PERIOD * Math.ceil((cpu.tstates - this.nextInt + 1) / INT_PERIOD);
      else cpu.step();
      this.budget -= cpu.tstates - t0;
      const l = this.output(0), r = this.output(2);
      if (l !== this.left || r !== this.right) {
        this.left = l; this.right = r;
        this.log.push([now - this.budget / RATIO - frameStart, l, r]);
      }
    }
  }
  output(i) {                      // one side, channels i and i + 1: -1 .. 1
    return ((this.dac[i] - 128) * this.vol[i] + (this.dac[i + 1] - 128) * this.vol[i + 1]) / (2 * 128 * 63);
  }

  // ---- Spectrum side ----
  hostRead(port) {
    this.used = true;
    if (port === 0xbb) return this.status | 0x7e;
    this.status &= 0x7f;
    return this.dataOut;
  }
  hostWrite(port, v) {
    this.used = true;
    if (port === 0xbb) { this.command = v; this.status |= 0x01; }
    else { this.dataIn = v; this.status |= 0x80; }
  }

  // ---- card side: the bus of its Z80 ----
  wait() { return 0; }
  read(a) {
    if (a < 0x4000) return this.rom[a];
    if (a < 0x8000) {              // the same RAM at any page; reading #6000-#7FFF feeds the DACs
      const v = this.ram[0xc000 + (a & 0x3fff)];
      if (a >= 0x6000) this.dac[(a >> 8) & 3] = v;
      return v;
    }
    if (!this.page) return this.rom[a & 0x7fff];
    return this.ram[(((this.page - 1) & 15) << 15) | (a & 0x7fff)];
  }
  write(a, v) {
    if (a < 0x4000) return;
    if (a < 0x8000) this.ram[0xc000 + (a & 0x3fff)] = v;
    else if (this.page) this.ram[(((this.page - 1) & 15) << 15) | (a & 0x7fff)] = v;
  }
  in(port) {
    switch (port & 0x0f) {
      case 1: return this.command;
      case 2: this.status &= 0x7f; return this.dataIn;
      case 3: this.status |= 0x80; this.dataOut = 0xff; return 0xff;
      case 4: return this.status;
      case 5: this.status &= 0xfe; return 0xff;
      case 10: this.status = (this.status & 0x7f) | ((this.page & 1) ? 0 : 0x80); return 0xff;
      case 11: this.status = (this.status & 0xfe) | ((this.vol[0] >> 5) & 1); return 0xff;
    }
    return 0xff;
  }
  out(port, v) {
    const p = port & 0x0f;
    if (p === 0) this.page = v & 0x3f;
    else if (p === 2) this.status &= 0x7f;
    else if (p === 3) { this.status |= 0x80; this.dataOut = v; }
    else if (p === 5) this.status &= 0xfe;
    else if (p >= 6 && p <= 9) this.vol[p - 6] = v & 0x3f;
    else if (p === 10) this.status = (this.status & 0x7f) | ((this.page & 1) ? 0 : 0x80);
    else if (p === 11) this.status = (this.status & 0xfe) | ((this.vol[0] >> 5) & 1);
  }
}
root.GeneralSound = GeneralSound;
if (typeof module !== 'undefined') module.exports = GeneralSound;
})(typeof window !== 'undefined' ? window : globalThis);
