// The CTC timers of the Next: node tools/test_ctc.js
// A model of device/ctc_chan.vhd of the Next, run clock by clock, against the arithmetic of web/next.js:
// random writes, and every zero must come on the same clock.
const assert = require('assert');
const { Next } = require('../web/next.js');

class Chan {                                // as in the hardware; a zero is returned by clock()
  constructor() { this.state = 'reset'; this.mode = 0; this.tcReg = 0; this.p = 0; this.t = 0; }
  write(v) {
    if (this.state === 'resetTc') { this.tcReg = v; this.t = v; this.p = 0; this.state = 'run'; return; }
    if (this.state === 'runTc') { this.tcReg = v; this.state = 'run'; return; }
    if (!(v & 1)) return;
    this.mode = v;
    if (v & 2) this.state = v & 4 ? 'resetTc' : 'reset';
    else if (v & 4) this.state = this.state === 'run' ? 'runTc' : 'resetTc';
  }
  clock(trigger) {
    if (this.state !== 'run' && this.state !== 'runTc') return false;
    this.p = (this.p + 1) & 255;
    const tick = this.mode & 0x40 ? trigger : this.mode & 0x20 ? this.p === 0 : !(this.p & 15);
    if (!tick) return false;
    this.t = (this.t - 1) & 255;
    if (this.t) return false;
    this.t = this.tcReg;
    return true;
  }
}
let seed = 1;
const rnd = (n) => (seed = (seed * 48271) % 2147483647) % n;

let zeros = 0;
for (let run = 0; run < 300; run++) {
  const n = Object.create(Next.prototype);
  n.ctc = Array.from({ length: 8 }, () => ({ mode: 0, tc: 256, next: 256, wantTc: false, run: false, start: 0, base: 0, done: 0, seen: 0 }));
  n.ctcEnabled = 0; n.ctcDue = Infinity;
  let now = 0, got = 0;
  n.clock = () => now;
  n.vector = (s) => s;
  n.m = { cpu: { irq: (s) => { got |= 1 << (s - 3); } } };
  const hw = [new Chan(), new Chan()], put = (k, v) => { hw[k].write(v); n.ctcWrite(k, v); };
  const scale = run & 1 ? 0x20 : 0;         // channel 0 is a timer, channel 1 a timer or a counter of its zeros
  const chained = run % 3 === 0 ? 0x40 : 0;
  put(0, 0x87 | scale); put(0, 1 + rnd(20)); put(1, 0x87 | chained); put(1, 1 + rnd(20));
  for (let i = 0; i < 20000; i++) {
    now++;
    const z0 = hw[0].clock(false), z1 = hw[1].clock(z0), want = (z0 ? 1 : 0) | (z1 ? 2 : 0);
    got = 0;
    while (now >= n.ctcDue) n.ctcInterrupt();
    assert.equal(got, want, `run ${run}, clock ${now}: zeros ${got}, in the hardware ${want}`);
    zeros += z0 + z1;
    for (const k of [0, 1]) assert.equal(n.ctcRead(k), hw[k].t, `run ${run}, clock ${now}: count of channel ${k}`);
    if (rnd(z0 || z1 ? 3 : 900) === 0) {    // mostly right after an interrupt, as music does
      const k = z1 ? 1 : z0 ? 0 : rnd(2), again = rnd(12) === 0 ? 2 : 0;
      put(k, 0x85 | again | (k ? chained : scale));
      if (rnd(2)) { now++; const a = hw[0].clock(false), b = hw[1].clock(a); got = 0; while (now >= n.ctcDue) n.ctcInterrupt(); assert.equal(got, (a ? 1 : 0) | (b ? 2 : 0)); }
      put(k, 1 + rnd(20));
    }
  }
}
console.log(`${zeros} zeros on the right clock`);
console.log('ctc: ok');
