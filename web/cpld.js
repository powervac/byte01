// The ATF1504 firmware (cpld/byte_nowait.v) running inside the emulator.
//
// The equations are not repeated here: compileCpld() reads them from the Verilog file and turns them
// into JavaScript, so a change in the firmware changes the emulator. CpldBoard connects them to the
// processor and to the video: every access to #4000-#7FFF and every byte the video shows then goes
// through the signals /RAS, /CAS, /WE and the two video latches, in steps of half a 14 MHz period.
//
// What this does not model: the delays of the real chips and anything electrical.
(function (root) {
'use strict';

// Only the Verilog this firmware uses: assign, always @(edge clk14) [if (x)] r <= e, lcell
function compileCpld(source) {
  const src = source.replace(/\/\/.*/g, '');
  const names = new Set();
  const js = (e) => e.trim()
    .replace(/1'b([01])/g, '$1')
    .replace(/\{8\{(~?)(\w+)\}\}/g, (_, not, n) => (not ? `(${n}?0:255)` : `(${n}?255:0)`))
    .replace(/\b[A-Za-z_]\w*\b/g, (n) => { names.add(n); return 's.' + n; });
  const comb = [...src.matchAll(/assign\s+(\w+)\s*=\s*([\s\S]*?);/g)]
    .map(([, n, e]) => ({ n, code: `s.${n} = (${js(e)}) & ${n === 'q' ? 255 : 1};` }));
  const seq = [...src.matchAll(/always @\((posedge|negedge) clk14\)\s*(?:if \((\w+)\)\s*)?(\w+)\s*<=\s*([\s\S]*?);/g)]
    .map(([, edge, cond, n, e]) => ({ edge, cond, n, e: js(e) }));
  const cells = [...src.matchAll(/lcell \w+ \(\.in\((\w+)\), \.out\((\w+)\)\);/g)].map(([, i, o]) => ({ i, o }));
  if (comb.length < 10 || !seq.length) throw new Error('byte_nowait.v: no logic found');
  for (const x of [...comb, ...seq]) names.add(x.n);
  for (const c of cells) { names.add(c.i); names.add(c.o); }
  // row47 is /RAS0 after the delay line of the board (DD14)
  const board = ['s.row47 = s.ras0;', ...cells.map((c) => `s.${c.o} = s.${c.i};`)];
  const all = comb.map((x) => x.code);
  // twice: the second pass sees the delayed /RAS
  const settle = new Function('s', [...all, ...board, ...all].join('\n'));
  // all flip-flops of an edge take their new values at once
  const edge = (name) => {
    const list = seq.filter((x) => x.edge === name);
    return new Function('s', [
      ...list.map((x, k) => `const v${k} = ${x.cond ? `s.${x.cond} ? ` : ''}(${x.e}) & 1${x.cond ? ` : s.${x.n}` : ''};`),
      ...list.map((x, k) => `s.${x.n} = v${k};`),
    ].join('\n'));
  };
  const q = comb.find((x) => x.n === 'q');
  // one object literal with every signal: far faster for the engine than adding them one by one
  const state = new Function(`return {${[...names].map((n) => n + ': 0').join(', ')}};`);
  return { state, settle, rise: edge('posedge'), fall: edge('negedge'), data: new Function('s', q.code) };
}

class CpldBoard {
  constructor(machine, source) {
    this.m = machine;
    this.logic = compileCpld(source);
    const m = machine;
    // what the processor is connected to while the firmware is in use
    this.bus = {
      read: (a) => ((a & 0xc000) === 0x4000 ? this.cycle(m.cpu.m1 ? 'm1' : 'rd', a, 0) : m.read(a)),
      write: (a, v) => { if ((a & 0xc000) === 0x4000) this.cycle('wr', a, v); else m.write(a, v); },
      in: (p) => m.in(p),
      out: (p, v) => m.out(p, v),
      wait: (t, a) => m.wait(t, a),
    };
    this.restart();
  }

  restart() {
    const s = this.s = this.logic.state();
    s.mode = 1; s.n_mreq = s.n_rd = s.n_rfsh = s.n_vsel = 1; s.md = 0xff;
    this.logic.settle(s);
    this.pos = 0;                  // periods of 14 MHz since the start of the frame
    this.op = null;                // the processor's memory cycle in progress
    this.cell = 0xff;              // what the memory chips have on their outputs
    this.reads = 0; this.writes = 0; this.badReads = 0; this.lostWrites = 0;
  }

  // the address the video counters give at this moment: the attribute or the pixels of a cell
  videoAddr(pixels) {
    const m = this.m, p = m.Q0 + (this.pos >> 1), n = (p / m.HP) | 0;
    const col = (m.jAddr[p - n * m.HP] >> 3) & 31, y = m.vcnt[n % m.NL] & 0xff;
    if (!pixels) return 0x1800 + ((y >> 3) << 5) + col;
    return ((y & 0xc0) << 5) | ((y & 7) << 8) | ((y & 0x38) << 2) | col;
  }

  // one period of 14 MHz
  step() {
    const s = this.s, L = this.logic, op = this.op;
    const d = op ? this.pos - op.start : -1;
    const was0 = s.cas0, wasA = s.lat_attr, wasP = s.lat_pix;
    L.rise(s);
    // the Z80 side: /MREQ goes low in the middle of the first T-state
    const mine = op && d >= 0 && d < op.len;
    const mreq = mine && d >= 3 && d < (op.kind === 'm1' ? 8 : 11) ? 0 : 1;
    s.cpuclk = (this.pos & 3) < 2 ? 1 : 0;
    s.n_mreq = mreq;
    s.n_rd = op && op.kind === 'wr' ? 1 : mreq;
    s.n_vsel = mine ? 0 : 1;
    L.settle(s);
    this.memory(was0, wasA, wasP);
    // the processor takes the byte: at the start of T3 in an opcode fetch, in the middle of T3 otherwise
    if (op && d === (op.kind === 'm1' ? 8 : 10)) op.got = s.q;
    const c1 = s.cas0, a1 = s.lat_attr, p1 = s.lat_pix;
    L.fall(s);
    L.settle(s);
    this.memory(c1, a1, p1);
    this.pos++;
  }

  // the memory chips and the video registers DD27, DD28 follow the new outputs
  memory(wasCas, wasAttr, wasPix) {
    const s = this.s, m = this.m, op = this.op;
    // a latch takes what was on the data lines at the moment of its edge
    if (!wasAttr && s.lat_attr) m.attrLatch = s.md;
    if (!wasPix && s.lat_pix) m.pixLatch = s.md;
    if (wasCas && !s.cas0) {       // /CAS falls: the chips take the column address
      const page = s.sel20 ? m.vram : m.slots[1];
      const a = s.sel20 ? this.videoAddr(s.sel24) : op ? op.addr & 0x3fff : 0;
      if (!s.we0) {
        const v = op && op.kind === 'wr' ? op.value : 0xff;
        page[a] = v;
        if (!s.sel20 && op && op.kind === 'wr') op.written = true;
      }
      this.cell = page[a];
    }
    const out = s.cas0 ? 0xff : this.cell;
    if (out !== s.md) { s.md = out; this.logic.data(s); }
  }

  run(to) { while (this.pos < to) this.step(); }

  // a memory cycle of the processor; the core calls us at its end (an opcode fetch: before refresh)
  cycle(kind, addr, value) {
    const m = this.m, T = m.cpu.tstates - (kind === 'm1' ? 2 : 3);
    m.renderTo(T);                 // the picture up to here (it moves the firmware along with it)
    this.run(4 * T);
    const right = m.slots[1][addr & 0x3fff];
    const op = this.op = { kind, addr, value, start: 4 * T, len: 12, got: 0xff, written: false };
    m.renderTo(T + 3);
    this.run(4 * T + 11);
    if (kind === 'wr') {
      this.writes++;
      if (!op.written) this.lostWrites++;
      return 0;
    }
    this.reads++;
    if (op.got !== right) this.badReads++;
    return op.got;
  }

  endFrame() {
    const len = 4 * this.m.frameT;
    this.pos -= len;
    if (this.op) this.op.start -= len;
  }
}

root.CpldBoard = CpldBoard;
if (typeof module !== 'undefined') module.exports = { CpldBoard, compileCpld };
})(typeof window !== 'undefined' ? window : globalThis);
