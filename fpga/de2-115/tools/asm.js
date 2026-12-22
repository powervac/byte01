// Ассемблер для fw/fw.asm: команды собирает web/asm.js эмулятора, здесь метки, equ, org, db, dw, ds.  node asm.js вход выход.bin [размер]
const fs = require('fs'), path = require('path'), { assemble } = require(path.join(__dirname, '../../../web/asm.js'));
const REG = new Set("A B C D E F H L I R AF AF' BC DE HL SP IX IY NZ Z NC PO PE P M".split(' '));
const enc = (c) => { const u = c.codePointAt(0); if (u < 128) return u; if (u >= 0x410 && u <= 0x44f) return u - 0x350; if (c === 'Ё') return 0xa8; if (c === 'ё') return 0xb8; throw Error('знак ' + c); };
function build(text, size = 8192) {
  const sym = new Map(), out = Buffer.alloc(size); let top = 0;
  const lines = text.split(/\r?\n/).map((l, n) => {
    let q = false, s = ''; for (const c of l) { if (c === '"' ) q = !q; if (c === ';' && !q) break; s += c; }
    const lab = /^(\w+):/.exec(s) || /^(\w+)(?=\s+equ\s)/i.exec(s); if (lab) s = s.slice(lab[0].length);
    return { n: n + 1, lab: lab && lab[1], st: (q ? [s] : /"/.test(s) ? [s] : s.split(/\s+:\s+/)).map((x) => x.trim()).filter(Boolean) };
  });
  for (let pass = 1; pass <= 2; pass++) {
    let pc = 0;
    const val = (e) => { const r = e.replace(/'(.)'|#([0-9A-Fa-f]+)|\b([A-Za-z_]\w*)\b/g, (m, c, h, id) => { if (c) return enc(c); if (h) return parseInt(h, 16);
      if (sym.has(id)) return sym.get(id); if (pass === 1) return pc; throw Error('нет метки ' + id); });
      if (!/^[\d\s+*()-]+$/.test(r)) throw Error('выражение ' + e); return Function(`return (${r})`)(); };
    const hex = (v) => '#' + (v & 0xffff).toString(16).toUpperCase().padStart(2, '0');
    const put = (b) => { if (pc < size) { if (pc + b.length > size) throw Error('программа не помещается'); b.forEach((x, i) => { out[pc + i] = x; }); top = Math.max(top, pc + b.length); } pc += b.length; };
    for (const l of lines) for (const [i, s] of [...(l.lab ? [[-1, l.lab]] : []), ...l.st.entries()]) try {
      if (i < 0) { if (!/^equ\s/i.test(l.st[0] || '')) { if (pass === 1 && sym.has(s)) throw Error('метка повторяется'); if (pass === 2 && sym.get(s) !== pc) throw Error('метка съехала'); sym.set(s, pc); } continue; }
      const m = /^(\S+)\s*(.*)$/.exec(s), op = m[1].toLowerCase(), a = m[2];
      if (op === 'equ') { sym.set(l.lab, val(a)); continue; }
      if (op === 'org') { pc = val(a); continue; }
      if (op === 'ds') { pc += val(a); continue; }
      if (op === 'db') { put([].concat(...(a.match(/"[^"]*"|[^,]+/g)).map((x) => (x[0] === '"' ? [...x.slice(1, -1)].map(enc) : [val(x) & 255])))); continue; }
      if (op === 'dw') { put(a.split(',').flatMap((x) => { const v = val(x); return [v & 255, v >> 8 & 255]; })); continue; }
      const args = a ? a.match(/(?:'.'|[^,'])+(?:'(?=,|$))?/g).map((x) => { x = x.trim(); if (REG.has(x.toUpperCase())) return x;
        const p = /^\((.*)\)$/.exec(x); const inn = p ? p[1].trim() : x; if (p && REG.has(inn.toUpperCase())) return x;
        const ix = /^(ix|iy)\s*\+(.*)$/i.exec(inn); if (ix) return `(${ix[1]}+${hex(val(ix[2]))})`;
        return p ? `(${hex(val(inn))})` : (['bit', 'res', 'set', 'im'].includes(op) && x === a.split(',')[0].trim() ? String(val(x)) : hex(val(x))); }) : [];
      const r = assemble(op + ' ' + args.join(','), pc); if (r.error) throw Error(`${s} -> ${op} ${args}: ${r.error}`); put(r.bytes);
    } catch (e) { throw Error(`строка ${l.n}: ${e.message}`); }
  }
  return { bin: out, top, sym };
}
module.exports = { build };
if (require.main === module) { const [, , i, o] = process.argv; const r = build(fs.readFileSync(i, 'utf8')); fs.writeFileSync(o, r.bin); console.log(`${o}: ${r.top} байт из ${r.bin.length}`); }
