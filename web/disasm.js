// Z80 disassembler for the monitor: all opcodes, the undocumented ones included.
// disasm(read, addr) -> { len, text, over }; over = «step over» should run to the next instruction
// (CALL, RST, HALT, DJNZ and the repeating block instructions).
(function (root) {
'use strict';
const R = ['B', 'C', 'D', 'E', 'H', 'L', '(HL)', 'A'];
const RP = ['BC', 'DE', 'HL', 'SP'], RP2 = ['BC', 'DE', 'HL', 'AF'];
const CC = ['NZ', 'Z', 'NC', 'C', 'PO', 'PE', 'P', 'M'];
const ALU = ['ADD A,', 'ADC A,', 'SUB ', 'SBC A,', 'AND ', 'XOR ', 'OR ', 'CP '];
const ROT = ['RLC', 'RRC', 'RL', 'RR', 'SLA', 'SRA', 'SLL', 'SRL'];
const BLOCK = [['LDI', 'CPI', 'INI', 'OUTI'], ['LDD', 'CPD', 'IND', 'OUTD'], ['LDIR', 'CPIR', 'INIR', 'OTIR'], ['LDDR', 'CPDR', 'INDR', 'OTDR']];
const h2 = (v) => '#' + (v & 255).toString(16).toUpperCase().padStart(2, '0');
const h4 = (v) => '#' + (v & 0xffff).toString(16).toUpperCase().padStart(4, '0');

function disasm(read, addr) {
  let len = 0, over = false;
  const next = () => read((addr + len++) & 0xffff);
  const nn = () => { const l = next(); return h4(l | (next() << 8)); };
  const rel = () => { const d = (next() << 24) >> 24; return h4(addr + len + d); };
  const done = (text) => ({ len, text, over });

  let op = next(), xy = null;
  if (op === 0xdd || op === 0xfd) {
    const n = read((addr + 1) & 0xffff);
    // a prefix followed by another prefix does nothing by itself
    if (n === 0xdd || n === 0xfd || n === 0xed) return done('DB ' + h2(op));
    xy = op === 0xdd ? 'IX' : 'IY';
    op = next();
  }
  const disp = () => { const d = (next() << 24) >> 24; return `(${xy}${d < 0 ? '-' : '+'}${h2(Math.abs(d))})`; };

  if (op === 0xcb) {
    const mem = xy ? disp() : null;
    const o = next(), x = o >> 6, y = (o >> 3) & 7, z = o & 7;
    const what = mem || R[z], also = mem && z !== 6 && x !== 1 ? ',' + R[z] : '';
    return done(x === 0 ? `${ROT[y]} ${what}${also}` : `${['', 'BIT', 'RES', 'SET'][x]} ${y},${what}${also}`);
  }
  if (op === 0xed) {
    const o = next(), x = o >> 6, y = (o >> 3) & 7, z = o & 7, p = y >> 1, q = y & 1;
    if (x === 1) {
      if (z === 0) return done(y === 6 ? 'IN F,(C)' : `IN ${R[y]},(C)`);
      if (z === 1) return done(y === 6 ? 'OUT (C),0' : `OUT (C),${R[y]}`);
      if (z === 2) return done(`${q ? 'ADC' : 'SBC'} HL,${RP[p]}`);
      if (z === 3) { const a = nn(); return done(q ? `LD ${RP[p]},(${a})` : `LD (${a}),${RP[p]}`); }
      if (z === 4) return done('NEG');
      if (z === 5) return done(y === 1 ? 'RETI' : 'RETN');
      if (z === 6) return done('IM ' + [0, 0, 1, 2, 0, 0, 1, 2][y]);
      return done(['LD I,A', 'LD R,A', 'LD A,I', 'LD A,R', 'RRD', 'RLD', 'NOP', 'NOP'][y]);
    }
    if (x === 2 && y >= 4 && z < 4) { over = y >= 6; return done(BLOCK[y - 4][z]); }
    return done(`DB #ED,${h2(o)}`);
  }

  const x = op >> 6, y = (op >> 3) & 7, z = op & 7, p = y >> 1, q = y & 1;
  const hl = xy || 'HL';
  const rp = (i) => (i === 2 ? hl : RP[i]);
  const rp2 = (i) => (i === 2 ? hl : RP2[i]);
  let mem = null;                       // (IX+d) is read once and comes before an immediate value
  const r = (i, other) => {
    if (!xy) return R[i];
    if (i === 6) return mem || (mem = disp());
    if (other === 6) return R[i];       // next to (IX+d), H and L stay themselves
    return i === 4 ? xy + 'H' : i === 5 ? xy + 'L' : R[i];
  };

  if (x === 1) {
    if (op === 0x76) { over = true; return done('HALT'); }
    const to = r(y, z), from = r(z, y);
    return done(`LD ${to},${from}`);
  }
  if (x === 2) return done(ALU[y] + r(z));
  if (x === 0) {
    switch (z) {
      case 0:
        if (y === 0) return done('NOP');
        if (y === 1) return done("EX AF,AF'");
        if (y === 2) { over = true; return done('DJNZ ' + rel()); }
        if (y === 3) return done('JR ' + rel());
        return done(`JR ${CC[y - 4]},${rel()}`);
      case 1: return done(q ? `ADD ${hl},${rp(p)}` : `LD ${rp(p)},${nn()}`);
      case 2:
        if (p === 0) return done(q ? 'LD A,(BC)' : 'LD (BC),A');
        if (p === 1) return done(q ? 'LD A,(DE)' : 'LD (DE),A');
        if (p === 2) { const a = nn(); return done(q ? `LD ${hl},(${a})` : `LD (${a}),${hl}`); }
        { const a = nn(); return done(q ? `LD A,(${a})` : `LD (${a}),A`); }
      case 3: return done(`${q ? 'DEC' : 'INC'} ${rp(p)}`);
      case 4: return done('INC ' + r(y));
      case 5: return done('DEC ' + r(y));
      case 6: { const to = r(y); return done(`LD ${to},${h2(next())}`); }
      default: return done(['RLCA', 'RRCA', 'RLA', 'RRA', 'DAA', 'CPL', 'SCF', 'CCF'][y]);
    }
  }
  switch (z) {
    case 0: return done('RET ' + CC[y]);
    case 1:
      if (!q) return done('POP ' + rp2(p));
      return done(['RET', 'EXX', `JP (${hl})`, `LD SP,${hl}`][p]);
    case 2: return done(`JP ${CC[y]},${nn()}`);
    case 3:
      if (y === 0) return done('JP ' + nn());
      if (y === 2) return done(`OUT (${h2(next())}),A`);
      if (y === 3) return done(`IN A,(${h2(next())})`);
      return done([null, null, null, null, `EX (SP),${hl}`, 'EX DE,HL', 'DI', 'EI'][y]);
    case 4: over = true; return done(`CALL ${CC[y]},${nn()}`);
    case 5:
      if (!q) return done('PUSH ' + rp2(p));
      over = true; return done('CALL ' + nn());
    case 6: return done(ALU[y] + h2(next()));
    default: over = true; return done('RST ' + h2(y * 8));
  }
}

if (typeof module !== 'undefined') module.exports = { disasm };
else root.disasm = disasm;
})(typeof window !== 'undefined' ? window : globalThis);
