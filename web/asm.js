// One-instruction Z80 assembler for the monitor. It has no opcode table of its own: it asks the
// disassembler what every opcode looks like and finds the one that looks like the typed text.
// assemble('LD A,07', addr) -> { bytes: [0x3E, 0x07] } or { error: '…' }
// Numbers are hex (07, #07, 0x07, 07h). DB 3E 07 writes the bytes as they are.
(function (root) {
'use strict';
const disasm = typeof module !== 'undefined' ? require('./disasm.js').disasm : null;

const WORDS = new Set(['A', 'B', 'C', 'D', 'E', 'F', 'H', 'L', 'I', 'R', 'AF', "AF'", 'BC', 'DE', 'HL', 'SP', 'IX', 'IY',
  'IXH', 'IXL', 'IYH', 'IYL', 'NZ', 'Z', 'NC', 'PO', 'PE', 'P', 'M']);

// split an operand string into words, punctuation and numbers
function tokens(s) {
  return (s.match(/[(),+-]|[^\s(),+-]+/g) || []).map((t) => {
    if (WORDS.has(t)) return t;
    const m = /^(?:#|\$|0X)([0-9A-F]+)$/.exec(t) || /^([0-9A-F]+)H?$/.exec(t);
    return m ? { v: parseInt(m[1], 16), text: m[1] } : t;
  });
}

let table = null;
function build(dis) {
  table = new Map();                    // mnemonic -> list of forms
  const prefixes = [[], [0xcb], [0xed], [0xdd], [0xfd], [0xdd, 0xcb], [0xfd, 0xcb]];
  for (const pre of prefixes) {
    const indexed = pre.length === 2;   // DD CB d op: the displacement stands before the opcode
    const ops = [...Array(256).keys()];
    // of several codes with the same name take the documented one, which ends in 6
    if (indexed) ops.sort((a, b) => ((a & 7) !== 6) - ((b & 7) !== 6));
    for (const op of ops) {
      if (!pre.length && [0xcb, 0xed, 0xdd, 0xfd].includes(op)) continue;
      if (pre.length === 1 && (pre[0] === 0xdd || pre[0] === 0xfd) && [0xcb, 0xed, 0xdd, 0xfd].includes(op)) continue;
      // disassemble twice with different operand bytes: the numbers that change are operands
      const look = (fill) => {
        const code = indexed ? [...pre, fill, op] : [...pre, op, fill, fill];
        return dis((a) => code[a] ?? fill, 0);
      };
      const one = look(0x11), two = look(0x22);
      const [name, ...rest] = one.text.split(' ');
      if (name === 'DB') continue;
      const a = tokens(rest.join(' ')), b = tokens(two.text.split(' ').slice(1).join(' '));
      const form = a.map((t, i) => {
        if (typeof t === 'string') return t;
        if (t.v === b[i].v) return t.v;                             // fixed: BIT 3, RST #38, IM 1
        if (name === 'JR' || name === 'DJNZ') return { kind: 'rel' };
        if (a[i - 1] === '+' || a[i - 1] === '-') return { kind: 'disp' };
        return { kind: t.text.length > 2 ? 'word' : 'byte' };
      });
      if (!table.has(name)) table.set(name, []);
      table.get(name).push({ pre, op, indexed, form, len: one.len });
    }
  }
  // shortest code first: NOP is 00, not DD 00
  for (const list of table.values()) list.sort((x, y) => x.len - y.len);
}

function assemble(text, addr) {
  if (!table) build(disasm || root.disasm);
  const src = String(text).trim().toUpperCase().replace(/\s+/g, ' ');
  if (!src) return { error: 'type an instruction' };
  const sp = src.indexOf(' ');
  const name = sp < 0 ? src : src.slice(0, sp);
  let args = sp < 0 ? '' : src.slice(sp + 1).replace(/\s/g, '');
  if (name === 'DB') {
    const bytes = src.slice(2).split(/[\s,]+/).filter(Boolean).map((t) => tokens(t)[0]);
    if (!bytes.length || bytes.some((t) => !t || typeof t === 'string' || t.v > 255)) return { error: 'DB needs bytes, for example DB 3E 07' };
    return { bytes: bytes.map((t) => t.v) };
  }
  // the other common ways of writing the same thing
  if (['SUB', 'AND', 'XOR', 'OR', 'CP'].includes(name)) args = args.replace(/^A,/, '');
  if (['ADD', 'ADC', 'SBC'].includes(name) && args && !args.includes(',')) args = 'A,' + args;
  if (name === 'JP' && /^(HL|IX|IY)$/.test(args)) args = `(${args})`;
  const forms = table.get(name);
  if (!forms) return { error: 'unknown instruction ' + name };
  const got = tokens(args);
  let range = '';
  next: for (const f of forms) {
    // (IX) is short for (IX+0)
    const have = [...got];
    for (let i = 0; i < f.form.length; i++) {
      if (f.form[i] === '+' && f.form[i + 1]?.kind === 'disp' && have[i] === ')') have.splice(i, 0, '+', { v: 0 });
    }
    if (have.length !== f.form.length) continue;
    const operands = [];
    let disp = null;
    for (let i = 0; i < have.length; i++) {
      const want = f.form[i], t = have[i];
      if (f.form[i + 1]?.kind === 'disp') {                // the sign in front of a displacement
        if (t !== '+' && t !== '-') continue next;
        continue;
      }
      if (typeof want === 'string') { if (t !== want) continue next; continue; }
      if (typeof t === 'string') continue next;
      if (typeof want === 'number') { if (t.v !== want) continue next; continue; }
      let v = t.v;
      if (want.kind === 'byte') { if (v > 0xff) { range = 'the number must fit in one byte'; continue next; } operands.push(v); }
      else if (want.kind === 'word') { if (v > 0xffff) { range = 'the number is too big'; continue next; } operands.push(v & 255, v >> 8); }
      else if (want.kind === 'rel') {
        const d = ((v - (addr + f.len) + 0x8000) & 0xffff) - 0x8000;
        if (d < -128 || d > 127) { range = `${name} reaches only 127 bytes away; use JP`; continue next; }
        operands.push(d & 255);
      } else {
        if (have[i - 1] === '-') v = -v;
        if (v < -128 || v > 127) { range = 'the offset must be from -80 to +7F'; continue next; }
        disp = v & 255; if (!f.indexed) operands.push(disp);
      }
    }
    return { bytes: f.indexed ? [...f.pre, disp, f.op] : [...f.pre, f.op, ...operands] };
  }
  return { error: range || `can't assemble "${src}"` };
}

// Search pattern: an instruction where * stands for anything.
//   LD A,*      any value loaded into A        OUT (*),A    OUT to any port
//   CALL 3D*    any address starting with 3D   * HL         anything done with HL alone
//   LD *        every LD                       LD*          LD, LDI, LDIR…
// matcher('ld a,*') -> a function that takes the text of an instruction and says whether it fits
function matcher(query) {
  const src = String(query).trim().toUpperCase().replace(/\s+/g, ' ');
  if (!src) return null;
  const glob = (g) => new RegExp('^' + g.replace(/[.*+?^${}()|[\]\\]/g, (c) => (c === '*' ? '.*' : '\\' + c)) + '$');
  const split = (s) => { const sp = s.indexOf(' '); return sp < 0 ? [s, ''] : [s.slice(0, sp), s.slice(sp + 1).replace(/\s/g, '')]; };
  const [name, args] = split(src);
  const nameRe = glob(name);
  const operands = (s) => (s ? s.split(',') : []);
  // one token of the pattern against one token of the instruction
  const same = (want, have) => {
    if (typeof want === 'string' && want.includes('*')) {          // part of a number: 3D*, *FE
      const digits = want.replace(/^(#|\$|0X)/, '');
      return typeof have !== 'string' && glob(digits).test(have.text);
    }
    if (typeof want === 'string' || typeof have === 'string') return want === have;
    return want.v === have.v;
  };
  // a lone * takes one token or several: (*) fits (#5C51) and (IX+#05)
  const fits = (p, t) => {
    if (!p.length) return !t.length;
    if (p[0] === '*') {
      for (let n = 1; n <= t.length; n++) if (fits(p.slice(1), t.slice(n))) return true;
      return false;
    }
    if (!t.length) return false;
    if (p[0] === '+' && p[1] === '*' && t[0] === '-') return fits(p.slice(1), t.slice(1));
    return same(p[0], t[0]) && fits(p.slice(1), t.slice(1));
  };
  const want = operands(args).map(tokens);
  return (text) => {
    const [n, a] = split(text);
    if (!nameRe.test(n)) return false;
    if (args === '*' || (!args && name.includes('*'))) return true;  // whatever the operands are
    const have = operands(a).map(tokens);
    return have.length === want.length && want.every((w, i) => fits(w, have[i]));
  };
}

// Several instructions in a row, divided by «;»: LD A,3; LD (*),A -> one matcher for each
const sequence = (query) => String(query).split(';').map(matcher).filter(Boolean);

if (typeof module !== 'undefined') module.exports = { assemble, matcher, sequence };
else { root.assemble = assemble; root.matcher = matcher; root.sequence = sequence; }
})(typeof window !== 'undefined' ? window : globalThis);
