// Z80 CPU core, T-state accurate (documented + undocumented opcodes).
// Every T-state whose first (high) half has /MREQ inactive goes through ts(addr): the machine
// may stretch it (bus.wait(t, addr) returns extra T-states) — this is exactly the moment at which
// the «Байт» clock gate (DD26.2/DD26.3) can freeze CLK high.
//   memory read/write  : T1 = ts(addr), T2, T3
//   opcode fetch (M1)  : T1 = ts(PC), T2, T3 = ts(IR) (refresh address), T4
//   I/O                : 4 x ts(port)   (/MREQ stays high during the whole cycle)
//   internal cycles    : ts(address left on the bus), patterns as in Fuse
// bus: { read(a), write(a,v), in(port), out(port,v), wait(t,a) }
(function (root) {
'use strict';
const SZ = new Uint8Array(256), SZP = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  let p = 1, x = i; for (let b = 0; b < 8; b++) { p ^= x & 1; x >>= 1; }
  SZ[i] = (i & 0x80) | (i & 0x28) | (i === 0 ? 0x40 : 0);
  SZP[i] = SZ[i] | (p ? 4 : 0);
}
const CF = 1, NF = 2, PF = 4, XF = 8, HF = 16, YF = 32, ZF = 64, SF = 128;

class Z80 {
  constructor(bus) { this.bus = bus; this.reset(); }
  reset() {
    this.a = 0xff; this.f = 0xff; this.b = this.c = this.d = this.e = this.h = this.l = 0;
    this.a_ = this.f_ = this.b_ = this.c_ = this.d_ = this.e_ = this.h_ = this.l_ = 0;
    this.ix = this.iy = 0xffff; this.sp = 0xffff; this.pc = 0; this.i = 0; this.r = 0;
    this.iff1 = this.iff2 = 0; this.im = 0; this.halted = false; this.eiDelay = false;
    this.tstates = 0;
  }
  get bc() { return (this.b << 8) | this.c; } set bc(v) { this.b = (v >> 8) & 255; this.c = v & 255; }
  get de() { return (this.d << 8) | this.e; } set de(v) { this.d = (v >> 8) & 255; this.e = v & 255; }
  get hl() { return (this.h << 8) | this.l; } set hl(v) { this.h = (v >> 8) & 255; this.l = v & 255; }
  get af() { return (this.a << 8) | this.f; } set af(v) { this.a = (v >> 8) & 255; this.f = v & 255; }

  // ---- bus cycles ----
  ts(a) { this.tstates += this.bus.wait(this.tstates, a & 0xffff) + 1; }
  internal(a, n) { for (let k = 0; k < n; k++) this.ts(a); }
  get ir() { return (this.i << 8) | this.r; }
  incR() { this.r = (this.r & 0x80) | ((this.r + 1) & 0x7f); }
  rd(a) { a &= 0xffff; this.ts(a); this.tstates += 2; return this.bus.read(a); }
  wr(a, v) { a &= 0xffff; this.ts(a); this.tstates += 2; this.bus.write(a, v & 0xff); }
  fetch() {
    const pc = this.pc;
    this.ts(pc); this.tstates += 1;
    this.m1 = true;                  // /M1: the machine may need to know it is an opcode fetch
    const op = this.bus.read(pc);
    this.m1 = false;
    this.pc = (pc + 1) & 0xffff;
    this.ts(this.ir); this.tstates += 1; this.incR();
    return op;
  }
  imm() { const v = this.rd(this.pc); this.pc = (this.pc + 1) & 0xffff; return v; }
  imm16() { const l = this.imm(); return l | (this.imm() << 8); }
  rd16(a) { const l = this.rd(a); return l | (this.rd(a + 1) << 8); }
  wr16(a, v) { this.wr(a, v); this.wr(a + 1, v >> 8); }
  push(v) { this.sp = (this.sp - 1) & 0xffff; this.wr(this.sp, v >> 8); this.sp = (this.sp - 1) & 0xffff; this.wr(this.sp, v); }
  pop() { const l = this.rd(this.sp); this.sp = (this.sp + 1) & 0xffff; const h = this.rd(this.sp); this.sp = (this.sp + 1) & 0xffff; return l | (h << 8); }
  ioIn(port) { this.ts(port); this.ts(port); this.ts(port); const v = this.bus.in(port); this.ts(port); return v; }
  ioOut(port, v) { this.ts(port); this.ts(port); this.ts(port); this.bus.out(port, v); this.ts(port); }

  // ---- ALU ----
  add8(v, c) {
    const a = this.a, r = a + v + c;
    this.f = SZ[r & 255] | (r >> 8 & 1) | ((a ^ v ^ r) & HF) | (((a ^ ~v) & (a ^ r) & 0x80) >> 5);
    this.a = r & 255;
  }
  sub8(v, c) {
    const a = this.a, r = a - v - c;
    this.f = SZ[r & 255] | (r >> 8 & 1) | NF | ((a ^ v ^ r) & HF) | (((a ^ v) & (a ^ r) & 0x80) >> 5);
    this.a = r & 255;
  }
  cp8(v) {
    const a = this.a, r = a - v;
    this.f = (SZ[r & 255] & ~0x28) | (v & 0x28) | (r >> 8 & 1) | NF | ((a ^ v ^ r) & HF) | (((a ^ v) & (a ^ r) & 0x80) >> 5);
  }
  alu(op, v) {
    switch (op) {
      case 0: this.add8(v, 0); break; case 1: this.add8(v, this.f & 1); break;
      case 2: this.sub8(v, 0); break; case 3: this.sub8(v, this.f & 1); break;
      case 4: this.a &= v; this.f = SZP[this.a] | HF; break;
      case 5: this.a = (this.a ^ v) & 255; this.f = SZP[this.a]; break;
      case 6: this.a = (this.a | v) & 255; this.f = SZP[this.a]; break;
      case 7: this.cp8(v); break;
    }
  }
  inc8(v) { const r = (v + 1) & 255; this.f = (this.f & CF) | SZ[r] | (r === 0x80 ? PF : 0) | ((r & 15) === 0 ? HF : 0); return r; }
  dec8(v) { const r = (v - 1) & 255; this.f = (this.f & CF) | SZ[r] | NF | (r === 0x7f ? PF : 0) | ((v & 15) === 0 ? HF : 0); return r; }
  add16(a, b) {
    const r = a + b;
    this.f = (this.f & (SF | ZF | PF)) | ((r >> 16) & 1) | ((r >> 8) & 0x28) | (((a ^ b ^ r) >> 8) & HF);
    return r & 0xffff;
  }
  adc16(b) {
    const a = this.hl, c = this.f & 1, r = a + b + c;
    this.f = ((r >> 8) & 0xa8) | ((r & 0xffff) === 0 ? ZF : 0) | ((r >> 16) & 1) | (((a ^ b ^ r) >> 8) & HF) | ((((a ^ ~b) & (a ^ r)) >> 13) & PF);
    this.hl = r & 0xffff;
  }
  sbc16(b) {
    const a = this.hl, c = this.f & 1, r = a - b - c;
    this.f = ((r >> 8) & 0xa8) | NF | ((r & 0xffff) === 0 ? ZF : 0) | ((r >> 16) & 1) | (((a ^ b ^ r) >> 8) & HF) | ((((a ^ b) & (a ^ r)) >> 13) & PF);
    this.hl = r & 0xffff;
  }
  rot(op, v) {
    let r, c;
    switch (op) {
      case 0: c = v >> 7; r = ((v << 1) | c) & 255; break;
      case 1: c = v & 1; r = (v >> 1) | (c << 7); break;
      case 2: c = v >> 7; r = ((v << 1) | (this.f & 1)) & 255; break;
      case 3: c = v & 1; r = (v >> 1) | ((this.f & 1) << 7); break;
      case 4: c = v >> 7; r = (v << 1) & 255; break;
      case 5: c = v & 1; r = (v >> 1) | (v & 0x80); break;
      case 6: c = v >> 7; r = ((v << 1) | 1) & 255; break;
      case 7: c = v & 1; r = v >> 1; break;
    }
    this.f = SZP[r] | c;
    return r;
  }
  cond(c) {
    const f = this.f;
    switch (c) { case 0: return !(f & ZF); case 1: return !!(f & ZF); case 2: return !(f & CF); case 3: return !!(f & CF);
      case 4: return !(f & PF); case 5: return !!(f & PF); case 6: return !(f & SF); case 7: return !!(f & SF); }
  }

  // ---- register access; p = 0 (HL), 1 (IX), 2 (IY) ----
  gHL(p) { return p === 0 ? this.hl : p === 1 ? this.ix : this.iy; }
  sHL(p, v) { v &= 0xffff; if (p === 0) this.hl = v; else if (p === 1) this.ix = v; else this.iy = v; }
  getR(i, p) {
    switch (i) { case 0: return this.b; case 1: return this.c; case 2: return this.d; case 3: return this.e;
      case 4: return p ? this.gHL(p) >> 8 : this.h; case 5: return p ? this.gHL(p) & 255 : this.l; case 7: return this.a; }
  }
  setR(i, p, v) {
    switch (i) { case 0: this.b = v; break; case 1: this.c = v; break; case 2: this.d = v; break; case 3: this.e = v; break;
      case 4: if (p) this.sHL(p, (this.gHL(p) & 0xff) | (v << 8)); else this.h = v; break;
      case 5: if (p) this.sHL(p, (this.gHL(p) & 0xff00) | v); else this.l = v; break;
      case 7: this.a = v; break; }
  }
  getRP(i, p) { switch (i) { case 0: return this.bc; case 1: return this.de; case 2: return this.gHL(p); case 3: return this.sp; } }
  setRP(i, p, v) { switch (i) { case 0: this.bc = v; break; case 1: this.de = v; break; case 2: this.sHL(p, v); break; case 3: this.sp = v & 0xffff; break; } }
  // (HL) or (IX+d): pc+2:3, pc+2:1 x5
  memHL(p) {
    if (!p) return this.hl;
    const pa = this.pc, d = this.imm();
    this.internal(pa, 5);
    return (this.gHL(p) + ((d << 24) >> 24)) & 0xffff;
  }

  // ---- interrupts ----
  nmi() {
    this.halted = false; this.iff2 = this.iff1; this.iff1 = 0;
    this.ts(this.pc); this.tstates += 1; this.ts(this.ir); this.tstates += 1; this.incR();
    this.internal(this.ir, 1);
    this.push(this.pc); this.pc = 0x66;
  }
  // bus: the byte the interrupting device puts on the data bus, used in IM 2
  irq(bus = 0xff) {
    if (!this.iff1 || this.eiDelay) return false;
    this.halted = false;
    this.iff1 = this.iff2 = 0;
    // acknowledge: T1 T2 Tw Tw (address = PC, /MREQ inactive), T3 (refresh), T4
    this.internal(this.pc, 4); this.ts(this.ir); this.tstates += 1; this.incR();
    this.internal(this.ir, 1);
    this.push(this.pc);
    if (this.im === 2) this.pc = this.rd16((this.i << 8) | bus);
    else this.pc = 0x38;
    return true;
  }

  // ---- execute one instruction ----
  step() {
    this.eiDelay = false;
    if (this.halted) { this.ts(this.pc); this.tstates += 1; this.ts(this.ir); this.tstates += 1; this.incR(); return; }
    let op = this.fetch(), p = 0;
    while (op === 0xdd || op === 0xfd) { p = op === 0xdd ? 1 : 2; op = this.fetch(); }
    if (op === 0xcb) { if (p) this.execXYCB(p); else this.execCB(); }
    else if (op === 0xed) this.execED(this.fetch());
    else this.exec(op, p);
  }

  exec(op, p) {
    switch (op) {
      case 0x00: return;
      case 0x01: case 0x11: case 0x21: case 0x31: this.setRP(op >> 4, p, this.imm16()); return;
      case 0x02: this.wr(this.bc, this.a); return;
      case 0x12: this.wr(this.de, this.a); return;
      case 0x0a: this.a = this.rd(this.bc); return;
      case 0x1a: this.a = this.rd(this.de); return;
      case 0x03: case 0x13: case 0x23: case 0x33: this.internal(this.ir, 2); this.setRP(op >> 4, p, (this.getRP(op >> 4, p) + 1) & 0xffff); return;
      case 0x0b: case 0x1b: case 0x2b: case 0x3b: this.internal(this.ir, 2); this.setRP(op >> 4, p, (this.getRP(op >> 4, p) - 1) & 0xffff); return;
      case 0x09: case 0x19: case 0x29: case 0x39: this.internal(this.ir, 7); this.sHL(p, this.add16(this.gHL(p), this.getRP(op >> 4, p))); return;
      case 0x07: { const c = this.a >> 7; this.a = ((this.a << 1) | c) & 255; this.f = (this.f & 0xc4) | (this.a & 0x28) | c; return; }
      case 0x0f: { const c = this.a & 1; this.a = (this.a >> 1) | (c << 7); this.f = (this.f & 0xc4) | (this.a & 0x28) | c; return; }
      case 0x17: { const c = this.a >> 7; this.a = ((this.a << 1) | (this.f & 1)) & 255; this.f = (this.f & 0xc4) | (this.a & 0x28) | c; return; }
      case 0x1f: { const c = this.a & 1; this.a = (this.a >> 1) | ((this.f & 1) << 7); this.f = (this.f & 0xc4) | (this.a & 0x28) | c; return; }
      case 0x08: { let t = this.a; this.a = this.a_; this.a_ = t; t = this.f; this.f = this.f_; this.f_ = t; return; }
      case 0x10: {
        this.internal(this.ir, 1);
        const pa = this.pc, d = this.imm();
        this.b = (this.b - 1) & 255;
        if (this.b) { this.internal(pa, 5); this.pc = (this.pc + ((d << 24) >> 24)) & 0xffff; }
        return; }
      case 0x18: { const pa = this.pc, d = this.imm(); this.internal(pa, 5); this.pc = (this.pc + ((d << 24) >> 24)) & 0xffff; return; }
      case 0x20: case 0x28: case 0x30: case 0x38: {
        const pa = this.pc, d = this.imm();
        if (this.cond((op >> 3) & 3)) { this.internal(pa, 5); this.pc = (this.pc + ((d << 24) >> 24)) & 0xffff; }
        return; }
      case 0x22: this.wr16(this.imm16(), this.gHL(p)); return;
      case 0x2a: this.sHL(p, this.rd16(this.imm16())); return;
      case 0x32: this.wr(this.imm16(), this.a); return;
      case 0x3a: this.a = this.rd(this.imm16()); return;
      case 0x34: { const a = this.memHL(p), v = this.rd(a); this.internal(a, 1); this.wr(a, this.inc8(v)); return; }
      case 0x35: { const a = this.memHL(p), v = this.rd(a); this.internal(a, 1); this.wr(a, this.dec8(v)); return; }
      case 0x36: {
        if (!p) { this.wr(this.hl, this.imm()); return; }
        const d = this.imm(), pa = this.pc, n = this.imm();
        this.internal(pa, 2);
        this.wr((this.gHL(p) + ((d << 24) >> 24)) & 0xffff, n); return; }
      case 0x27: { // DAA
        let a = this.a, c = this.f & 1, h = this.f & HF, n = this.f & NF, d = 0;
        if (h || (a & 15) > 9) d = 6;
        if (c || a > 0x99) { d |= 0x60; c = 1; }
        const na = n ? (a - d) & 255 : (a + d) & 255;
        const nh = n ? (h && (a & 15) < 6 ? HF : 0) : ((a & 15) > 9 ? HF : 0);
        this.a = na; this.f = SZP[na] | c | n | nh; return; }
      case 0x2f: this.a ^= 255; this.f = (this.f & 0xc5) | (this.a & 0x28) | HF | NF; return;
      case 0x37: this.f = (this.f & 0xc4) | (this.a & 0x28) | CF; return;
      case 0x3f: this.f = ((this.f & 0xc5) | (this.a & 0x28) | ((this.f & 1) << 4)) ^ CF; return;
      case 0x76: this.halted = true; return;
      case 0xc3: this.pc = this.imm16(); return;
      case 0xc9: this.pc = this.pop(); return;
      case 0xcd: { const a = this.imm16(); this.internal((this.pc - 1) & 0xffff, 1); this.push(this.pc); this.pc = a; return; }
      case 0xd3: { const n = this.imm(); this.ioOut((this.a << 8) | n, this.a); return; }
      case 0xdb: { const n = this.imm(); this.a = this.ioIn((this.a << 8) | n); return; }
      case 0xd9: { let t;
        t = this.b; this.b = this.b_; this.b_ = t; t = this.c; this.c = this.c_; this.c_ = t;
        t = this.d; this.d = this.d_; this.d_ = t; t = this.e; this.e = this.e_; this.e_ = t;
        t = this.h; this.h = this.h_; this.h_ = t; t = this.l; this.l = this.l_; this.l_ = t; return; }
      case 0xe3: {
        const sp = this.sp, lo = this.rd(sp), hi = this.rd(sp + 1);
        this.internal((sp + 1) & 0xffff, 1);
        const v = this.gHL(p);
        this.wr(sp + 1, v >> 8); this.wr(sp, v & 255);
        this.internal(sp, 2);
        this.sHL(p, lo | (hi << 8)); return; }
      case 0xe9: this.pc = this.gHL(p); return;
      case 0xeb: { let t = this.d; this.d = this.h; this.h = t; t = this.e; this.e = this.l; this.l = t; return; }
      case 0xf3: this.iff1 = this.iff2 = 0; return;
      case 0xfb: this.iff1 = this.iff2 = 1; this.eiDelay = true; return;
      case 0xf9: this.internal(this.ir, 2); this.sp = this.gHL(p); return;
      case 0xc5: this.internal(this.ir, 1); this.push(this.bc); return;
      case 0xd5: this.internal(this.ir, 1); this.push(this.de); return;
      case 0xe5: this.internal(this.ir, 1); this.push(this.gHL(p)); return;
      case 0xf5: this.internal(this.ir, 1); this.push(this.af); return;
      case 0xc1: this.bc = this.pop(); return; case 0xd1: this.de = this.pop(); return;
      case 0xe1: this.sHL(p, this.pop()); return; case 0xf1: this.af = this.pop(); return;
    }
    const x = op >> 6, y = (op >> 3) & 7, z = op & 7;
    if (x === 1) {
      if (z === 6) { const a = this.memHL(p); this.setR(y, 0, this.rd(a)); return; }
      if (y === 6) { const a = this.memHL(p); this.wr(a, this.getR(z, 0)); return; }
      this.setR(y, p, this.getR(z, p)); return;
    }
    if (x === 2) {
      if (z === 6) { const a = this.memHL(p); this.alu(y, this.rd(a)); return; }
      this.alu(y, this.getR(z, p)); return;
    }
    if (x === 0) {
      if (z === 4) { this.setR(y, p, this.inc8(this.getR(y, p))); return; }
      if (z === 5) { this.setR(y, p, this.dec8(this.getR(y, p))); return; }
      if (z === 6) { this.setR(y, p, this.imm()); return; }
      return;
    }
    switch (z) { // x === 3
      case 0: this.internal(this.ir, 1); if (this.cond(y)) this.pc = this.pop(); return;
      case 2: { const a = this.imm16(); if (this.cond(y)) this.pc = a; return; }
      case 4: { const a = this.imm16(); if (this.cond(y)) { this.internal((this.pc - 1) & 0xffff, 1); this.push(this.pc); this.pc = a; } return; }
      case 6: this.alu(y, this.imm()); return;
      case 7: this.internal(this.ir, 1); this.push(this.pc); this.pc = y * 8; return;
    }
  }

  bitFlags(v, y, xy) {
    const r = v & (1 << y);
    this.f = (this.f & CF) | HF | (r ? (r & SF) : (ZF | PF)) | (xy & 0x28);
  }
  execCB() {
    const op = this.fetch(), x = op >> 6, y = (op >> 3) & 7, z = op & 7;
    if (z === 6) {
      const a = this.hl, v = this.rd(a);
      this.internal(a, 1);
      if (x === 1) { this.bitFlags(v, y, 0); return; }
      this.wr(a, x === 0 ? this.rot(y, v) : x === 2 ? v & ~(1 << y) : v | (1 << y));
      return;
    }
    const v = this.getR(z, 0);
    if (x === 1) { this.bitFlags(v, y, v); return; }
    this.setR(z, 0, x === 0 ? this.rot(y, v) : x === 2 ? v & ~(1 << y) : v | (1 << y));
  }
  execXYCB(p) { // DD CB d op: pc+2:3, pc+3:3, pc+3:1 x2, ii+d:3, ii+d:1, [ii+d:3]
    const d = this.imm(), pa = this.pc, op = this.imm();
    this.internal(pa, 2);
    const a = (this.gHL(p) + ((d << 24) >> 24)) & 0xffff;
    const x = op >> 6, y = (op >> 3) & 7, z = op & 7;
    const v = this.rd(a);
    this.internal(a, 1);
    if (x === 1) { this.bitFlags(v, y, a >> 8); return; }
    const r = x === 0 ? this.rot(y, v) : x === 2 ? v & ~(1 << y) : v | (1 << y);
    this.wr(a, r);
    if (z !== 6) this.setR(z, 0, r);
  }

  // The extra instructions of the Spectrum Next processor (Z80N), only with this.z80n set.
  // True if op is one of them. Times are the documented ones, 8 T of the two fetches included
  execZ80N(op) {
    const idle = (n) => this.internal(this.ir, n);
    const shift = this.b & 31;
    switch (op) {
      case 0x23: this.a = ((this.a << 4) | (this.a >> 4)) & 255; return true;           // SWAPNIB
      case 0x24: { let v = 0; for (let i = 0; i < 8; i++) v |= ((this.a >> i) & 1) << (7 - i); this.a = v; return true; } // MIRROR A
      case 0x27: this.f = SZP[this.a & this.imm()] | HF; return true;                    // TEST n
      case 0x28: this.de = (this.de << shift) & 0xffff; return true;                     // BSLA DE,B
      case 0x29: this.de = (((this.de << 16) >> 16) >> shift) & 0xffff; return true;     // BSRA
      case 0x2a: this.de = (this.de >>> shift) & 0xffff; return true;                    // BSRL
      case 0x2b: this.de = ~((~this.de & 0xffff) >>> shift) & 0xffff; return true;       // BSRF
      case 0x2c: { const n = this.b & 15, v = this.de; this.de = ((v << n) | (v >> (16 - n))) & 0xffff; return true; } // BRLC
      case 0x30: this.de = this.d * this.e; return true;                                 // MUL D,E
      case 0x31: this.hl = (this.hl + this.a) & 0xffff; return true;                     // ADD HL,A
      case 0x32: this.de = (this.de + this.a) & 0xffff; return true;
      case 0x33: this.bc = (this.bc + this.a) & 0xffff; return true;
      case 0x34: this.hl = (this.hl + this.imm16()) & 0xffff; idle(2); return true;      // ADD HL,nn
      case 0x35: this.de = (this.de + this.imm16()) & 0xffff; idle(2); return true;
      case 0x36: this.bc = (this.bc + this.imm16()) & 0xffff; idle(2); return true;
      case 0x8a: { const h = this.imm(), l = this.imm(); idle(3); this.push((h << 8) | l); return true; } // PUSH nn (high byte first)
      case 0x90: { const v = this.rd(this.hl); this.hl = (this.hl + 1) & 0xffff; this.ioOut(this.bc, v); idle(1); return true; } // OUTINB
      case 0x91: { const r = this.imm(), v = this.imm(); idle(6); this.bus.nextreg(r, v); return true; } // NEXTREG r,n
      case 0x92: { const r = this.imm(); idle(6); this.bus.nextreg(r, this.a); return true; }            // NEXTREG r,A
      case 0x93: {                                                                       // PIXELDN
        const v = this.hl;
        if ((v & 0x0700) !== 0x0700) this.hl = (v + 0x100) & 0xffff;
        else if ((v & 0xe0) !== 0xe0) this.hl = (v & 0xf8ff) + 0x20;
        else this.hl = ((v & 0xf81f) + 0x0800) & 0xffff;
        return true; }
      case 0x94: this.hl = (0x4000 + ((this.d & 0xc0) << 5) + ((this.d & 7) << 8) + ((this.d & 0x38) << 2) + (this.e >> 3)) & 0xffff; return true; // PIXELAD
      case 0x95: this.a = 0x80 >> (this.e & 7); return true;                             // SETAE
      case 0x98: { const v = this.ioIn(this.bc); this.pc = ((this.pc & 0xc000) + (v << 6)) & 0xffff; idle(1); return true; } // JP (C)
      case 0xa4: case 0xac: case 0xb4: case 0xbc: {                                      // LDIX LDDX LDIRX LDDRX
        const v = this.rd(this.hl), de = this.de;
        if (v !== this.a) this.wr(de, v); else idle(3);
        idle(2);
        this.hl = (this.hl + (op & 8 ? -1 : 1)) & 0xffff;
        this.de = (de + 1) & 0xffff; this.bc = (this.bc - 1) & 0xffff;
        if ((op & 0x10) && this.bc) { idle(5); this.pc = (this.pc - 2) & 0xffff; }
        return true; }
      case 0xa5: { this.wr(this.de, this.rd(this.hl)); this.l = (this.l + 1) & 255; this.d = this.inc8(this.d); return true; } // LDWS
      case 0xb7: {                                                                       // LDPIRX: fill with an 8 byte pattern
        const v = this.rd((this.hl & 0xfff8) | (this.e & 7)), de = this.de;
        if (v !== this.a) this.wr(de, v); else idle(3);
        idle(2);
        this.de = (de + 1) & 0xffff; this.bc = (this.bc - 1) & 0xffff;
        if (this.bc) { idle(5); this.pc = (this.pc - 2) & 0xffff; }
        return true; }
    }
    return false;
  }

  execED(op) {
    if (this.z80n && this.execZ80N(op)) return;
    const x = op >> 6, y = (op >> 3) & 7, z = op & 7;
    if (x === 1) {
      switch (z) {
        case 0: { const v = this.ioIn(this.bc); this.f = (this.f & CF) | SZP[v]; if (y !== 6) this.setR(y, 0, v); return; }
        case 1: this.ioOut(this.bc, y === 6 ? 0 : this.getR(y, 0)); return;
        case 2: this.internal(this.ir, 7); if (y & 1) this.adc16(this.getRP(y >> 1, 0)); else this.sbc16(this.getRP(y >> 1, 0)); return;
        case 3: { const a = this.imm16(); if (y & 1) this.setRP(y >> 1, 0, this.rd16(a)); else this.wr16(a, this.getRP(y >> 1, 0)); return; }
        case 4: { const v = this.a; this.a = 0; this.sub8(v, 0); return; }
        case 5: this.pc = this.pop(); this.iff1 = this.iff2; if (this.onReti && y === 1) this.onReti(); return;
        case 6: this.im = [0, 0, 1, 2, 0, 0, 1, 2][y]; return;
        case 7:
          switch (y) {
            case 0: this.internal(this.ir, 1); this.i = this.a; return;
            case 1: this.internal(this.ir, 1); this.r = this.a; return;
            case 2: this.internal(this.ir, 1); this.a = this.i; this.f = (this.f & CF) | SZ[this.a] | (this.iff2 ? PF : 0); return;
            case 3: this.internal(this.ir, 1); this.a = this.r; this.f = (this.f & CF) | SZ[this.a] | (this.iff2 ? PF : 0); return;
            case 4: { const a = this.hl, m = this.rd(a); this.internal(a, 4); this.wr(a, ((this.a << 4) | (m >> 4)) & 255); this.a = (this.a & 0xf0) | (m & 15); this.f = (this.f & CF) | SZP[this.a]; return; } // RRD
            case 5: { const a = this.hl, m = this.rd(a); this.internal(a, 4); this.wr(a, ((m << 4) | (this.a & 15)) & 255); this.a = (this.a & 0xf0) | (m >> 4); this.f = (this.f & CF) | SZP[this.a]; return; } // RLD
            default: return;
          }
      }
    }
    if (x === 2 && z <= 3 && y >= 4) {
      const inc = (y & 1) ? -1 : 1, rep = y >= 6;
      if (z === 0) { // LDI/LDD/LDIR/LDDR
        const v = this.rd(this.hl), de = this.de; this.wr(de, v);
        this.internal(de, 2);
        this.hl = (this.hl + inc) & 0xffff; this.de = (de + inc) & 0xffff; this.bc = (this.bc - 1) & 0xffff;
        const n = (v + this.a) & 255;
        this.f = (this.f & (SF | ZF | CF)) | (n & XF) | ((n << 4) & YF) | (this.bc ? PF : 0);
        if (rep && this.bc) { this.internal(de, 5); this.pc = (this.pc - 2) & 0xffff; }
      } else if (z === 1) { // CPI/CPD/CPIR/CPDR
        const hl = this.hl, v = this.rd(hl), r = (this.a - v) & 255, h = (this.a ^ v ^ r) & HF;
        this.internal(hl, 5);
        this.hl = (hl + inc) & 0xffff; this.bc = (this.bc - 1) & 0xffff;
        const n = (r - (h ? 1 : 0)) & 255;
        this.f = (this.f & CF) | NF | (SZ[r] & (SF | ZF)) | h | (n & XF) | ((n << 4) & YF) | (this.bc ? PF : 0);
        if (rep && this.bc && r !== 0) { this.internal(hl, 5); this.pc = (this.pc - 2) & 0xffff; }
      } else if (z === 2) { // INI/IND/INIR/INDR
        this.internal(this.ir, 1);
        const v = this.ioIn(this.bc), hl = this.hl; this.wr(hl, v);
        this.hl = (hl + inc) & 0xffff; this.b = (this.b - 1) & 255;
        this.f = SZ[this.b] | ((v & 0x80) ? NF : 0) | (this.f & CF);
        if (rep && this.b) { this.internal(hl, 5); this.pc = (this.pc - 2) & 0xffff; }
      } else { // OUTI/OUTD/OTIR/OTDR
        this.internal(this.ir, 1);
        const v = this.rd(this.hl); this.b = (this.b - 1) & 255; this.ioOut(this.bc, v);
        this.hl = (this.hl + inc) & 0xffff;
        this.f = SZ[this.b] | ((v & 0x80) ? NF : 0) | (this.f & CF);
        if (rep && this.b) { this.internal(this.bc, 5); this.pc = (this.pc - 2) & 0xffff; }
      }
      return;
    }
    // other ED xx: NOP (8 T)
  }
}
root.Z80 = Z80;
if (typeof module !== 'undefined') module.exports = Z80;
})(typeof window !== 'undefined' ? window : globalThis);
