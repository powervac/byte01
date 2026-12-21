// The tape: node tools/test_tape.js
// Loads the same tape the ordinary way and with «Maximum available» and compares the results; also
// checks the pause, the list of blocks and winding to a block.
const fs = require('fs'), path = require('path'), assert = require('assert');
const web = path.join(__dirname, '..', 'web') + '/';
globalThis.window = undefined;
for (const f of ['z80.js', 'gs.js', 'fdc.js', 'printer.js', 'byte01.js', 'tzx.js']) (0, eval)(fs.readFileSync(web + f, 'utf8').replace(/if \(typeof module[^\n]*/g, '') + `\n//# sourceURL=${f}`);
const rd = (f) => new Uint8Array(fs.readFileSync(web + 'roms/' + f));
const { Byte01, Tape } = globalThis;

function machine(model, plis) {
  const m = new Byte01({ rom: rd('Byte01.rom'), lineProm: rd('DD9_RT5.rom'), frameProm: rd('DD10_RT5.rom'), pentProm: rd('DD11_RT5_pentagon.rom') });
  m.setPalette(); m.trdosOn = false;
  if (model === 'byte128') m.setModel(model, { rom0: rd('byte128/128p-0.rom'), rom1: rd('byte128/128-1.rom'), dos: rd('byte128/trdos504t.rom') });
  else m.setModel(model, { rom: rd('byte/byte_dd72_dd73.rom'), dd66: rd('byte/dd66_rt5.bin'), dd71: rd('byte/dd71_rt7.bin'), dos: rd('byte128/trdos504t.rom') });
  m.setPlis(!!plis);
  m.reset(true);
  run(m, 200);
  return m;
}
function run(m, n) { for (let i = 0; i < n; i++) m.runFrame(); }
const bytes = (...a) => Uint8Array.from(a.flat());
const word = (v) => [v & 255, v >> 8];
const sum = (a) => [...a, a.reduce((x, y) => x ^ y, 0)];
const header = (type, name, len, p1, p2) => sum([0, type, ...Buffer.from(name.padEnd(10)), ...word(len), ...word(p1), ...word(p2)]);
let seed = 7;
const rnd = (n) => Array.from({ length: n }, () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 16 & 255);
const tzxStd = (d, ms = 1000) => [0x10, ...word(ms), ...word(d.length), ...d];
const tzxTurbo = (d, k) => [0x11, ...word(2168 * k | 0), ...word(667 * k | 0), ...word(735 * k | 0), ...word(855 * k | 0), ...word(1710 * k | 0), ...word(3223), 8, ...word(1000), ...word(d.length), d.length >> 16, ...d];
const tzx = (...b) => bytes([...Buffer.from('ZXTape!'), 0x1a, 1, 20], ...b);

// a program in memory calls LD-BYTES: A = flag, IX = where, DE = how many; the carry is left at #8100
function loader(m, at, flag, to, len, entry = 0x0556) {
  bytes([0x31, 0, 0x7f, 0xdd, 0x21], word(to), [0x11], word(len), [0x3e, flag, 0x37, 0xcd], word(entry), [0x3e, 0, 0x17, 0x32, 0, 0x81, 0xf3, 0x76]).forEach((v, i) => m.write(at + i, v));
  m.cpu.pc = at; m.cpu.iy = 0x5c3a; m.cpu.halted = false; m.write(0x8100, 0x55);
}
const done = (m) => m.cpu.halted && m.read(0x8100) !== 0x55;
function load(m, limit) {
  let f = 0;
  const t0 = performance.now();
  while (!done(m) && f < limit) {
m.runFrame(); f++;
    const on = m.listening();
    m.fast.free = m.fast.boost && on;
  }
  m.fast.free = false;
  return { ok: done(m) && m.read(0x8100) === 1, f, ms: performance.now() - t0 };
}
const body = rnd(6000), good = sum([255, ...body]);
const has = (m, to = 0xa000) => body.every((v, i) => m.read(to + i) === v);

for (const [model, plis] of [['byte128', true], ['byte128', false], ['byte', false]]) {
  const name = model + (plis ? ' + CPLD' : '');
  for (const [kind, data] of [['standard', tzx(tzxStd(header(3, 'demo', 6000, 40960, 32768)), tzxStd(good))], ['turbo', tzx(tzxStd(header(3, 'demo', 6000, 40960, 32768)), tzxTurbo(good, 0.93))]]) {
    const res = [];
    for (const boost of [false, true]) {
      const m = machine(model, plis);
      m.tape = Tape.fromTzx(data, 't.tzx'); m.fast.boost = boost; m.skipDraw = boost;
      m.tape.seek(m.tape.marks[1].t, 0);
      loader(m, 0x8000, 255, 0xa000, 6000);
      const r = load(m, 3000);
      assert(r.ok, `${name}, ${kind}, boost ${boost}: not loaded, ${r.f} frames`);
      assert(has(m), `${name}, ${kind}, boost ${boost}: wrong bytes`);
      res.push(r);
    }
    console.log(`${name}, ${kind}: ${res[0].f} frames, ${res[0].ms.toFixed(0)} ms → ${res[1].f} frames, ${res[1].ms.toFixed(0)} ms`);
    if (kind !== 'standard' && plis) assert(Math.abs(res[0].f - res[1].f) <= 1, 'the shortcuts changed the timing');
  }
}
// what must not load: a wrong flag, a broken checksum, a block that is too short
for (const [what, d, len, flag] of [['checksum', [...good.slice(0, -1), good[good.length - 1] ^ 1], 6000, 255], ['short', good, 6500, 255], ['flag', good, 6000, 0]]) {
  const m = machine('byte128', true);
  m.tape = Tape.fromTzx(tzx(tzxStd(d)), 't'); m.fast.boost = true;
  loader(m, 0x8000, flag, 0x9000, len);
  const r = load(m, 800);
  assert(done(m) && !r.ok, what + ' should fail');
}
// LOAD "" from BASIC, the pause and the list of blocks
{
  const prog = [0, 10, ...word(14), 0xf4, 0xb0, 0x22, ...Buffer.from('33000'), 0x22, 0x2c, 0xb0, 0x22, 0x37, 0x22, 13];   // 10 POKE VAL "33000",VAL "7"
  prog.splice(2, 2, ...word(prog.length - 4));
  const tap = (d) => [...word(d.length), ...d];
  const file = bytes(tap(header(0, 'autorun', prog.length, 10, prog.length)), tap(sum([255, ...prog])), tap(header(3, 'pic', 6912, 16384, 32768)), tap(good));
  const t = new Tape(file, 'x.tap');
  assert.deepStrictEqual(t.marks.map((k) => k.label), ['Program: autorun', `data, ${prog.length} bytes`, 'Bytes: pic (screen)', 'data, 6000 bytes']);
  for (const boost of [false, true]) {
    const m = machine('byte128', true);
    m.tape = new Tape(file, 'x.tap'); m.fast.boost = boost;
    m.tape.hold(m.totalT());                                // paused: LOAD must wait
    const tap1 = (...c) => { for (const k of c) m.keyDown(k); run(m, 4); for (const k of c) m.keyUp(k); run(m, 8); };
    tap1('KeyJ'); tap1('ControlLeft', 'KeyP'); tap1('ControlLeft', 'KeyP'); tap1('Enter');
    run(m, 300);
    assert(!m.tape.playing && m.read(33000) !== 7, 'the pause does not hold the tape');
    m.tape.play(m.totalT());
    let f = 0; while (m.read(33000) !== 7 && f < 2000) { m.runFrame(); f++; }
    assert(m.read(33000) === 7, `LOAD "" did not work, boost ${boost}`);
    const at = m.tape.at(m.totalT());
    m.tape.hold(m.totalT()); run(m, 50);
    assert(Math.abs(m.tape.at(m.totalT()) - at) < 1, 'the tape crept while paused');
    console.log(`LOAD "" ${boost ? 'maximum' : 'ordinary'}: ${f} frames after ▶`);
  }
}
console.log('tape: ok');
