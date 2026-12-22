// Лента: штатная загрузка LD-BYTES из ПЗУ, блок 17 байт.  node tape.js make|check папка
// Фронты рядом с опросом порта (от -6 до +16 тактов) отодвигаются: момент выборки внутри команды IN эмулятор точно не считает.
const { machine, traceFetches, fs } = require('./emu.js'); const [, , cmd, dir] = process.argv; const FR = 9;
const DATA = [...'BYTE01 DE2-115 OK'].map((c) => c.charCodeAt(0));
for (const [n, m128] of [['tape48', 0], ['tape128', 1]]) {
  const d = `${dir}/${n}`;
  if (cmd === 'make') {
    fs.mkdirSync(d, { recursive: true }); const m = machine(m128, 0), c = m.cpu; for (let f = 0; f < 250; f++) { m.skipDraw = true; m.runFrame(); }
    if (m128) m.out(0x7ffd, 0x10);
    [0x38, 0xfe, 0x18, 0xfe].forEach((v, i) => m.write(0x8100 + i, v)); for (let i = 0; i < 17; i++) m.write(0x8000 + i, 0);
    c.halted = false; c.sp = 0x9000; m.write(0x8ffe, 0x00); m.write(0x8fff, 0x81); c.sp = 0x8ffe; c.pc = 0x556; c.ix = 0x8000; c.d = 0; c.e = 17; c.a = 0; c.f = 1;
    let pulses = null, next = 0, lvl = 0, base = null, edges = [];
    m.tape = { playing: false, over: () => true, levelAt() {}, levelOf: () => -1, nextChange: () => 1e12, ear(T) {
      if (!pulses) return Math.floor(T / 2168) & 1;
      while (next <= T - 6) { lvl ^= 1; edges.push(next); next += pulses.length ? pulses.shift() : 1e12; }
      if (next < T + 16) next = T + 18;
      return lvl; } };
    let g = 0; while (!(c.pc === 0x58f) && g++ < 4e6) { if (c.tstates >= m.frameT) { m.runFrame(); } else { m.beforeInstr(); m.execInstr(); } if (g > 3e6) break; }
    // дождаться пилот-тона: 0x58f — LD-SYNC; дальше ещё 8 импульсов, синхроимпульс и данные
    if (c.pc !== 0x58f) { console.log(n, 'пилот-тон не найден, PC', c.pc.toString(16)); process.exit(1); }
    const T = m.totalT(); lvl = Math.floor(T / 2168) & 1; const left = 2168 - T % 2168;
    m.frames = 0; m.frameBase = 0; m.beginFrame(); c.tstates = 0;
    do { m.beforeInstr(); m.execInstr(); } while (0);
    m.frameBase = 0; next = c.tstates + left; const bytes = [0, ...DATA]; bytes.push(bytes.reduce((x, y) => x ^ y));
    pulses = [...Array(8).fill(2168), 667, 735, ...bytes.flatMap((b) => [7, 6, 5, 4, 3, 2, 1, 0].flatMap((i) => (b >> i & 1 ? [1710, 1710] : [855, 855]))), 2000];
    const l0 = lvl, w = (v) => [v & 255, v >> 8];
    const regs = [c.a, c.f, c.a_, c.f_, c.i, c.r, ...w(c.sp), ...w(c.pc), ...w(c.bc), ...w(c.de), ...w(c.hl), ...w(c.ix), c.c_, c.b_, c.e_, c.d_, c.l_, c.h_, ...w(c.iy), c.im | c.iff1 << 2 | c.iff2 << 3, ...m.ay.r, m.ay.sel];
    fs.writeFileSync(d + '/state.txt', [c.tstates, m.border | (m.p7ffd & 63) << 3, ...regs].join(' ') + '\n');
    const ram = Buffer.alloc(131072); if (m128) m.pages.forEach((p, i) => ram.set(p, i * 16384)); else [[1, 5], [4, 2], [5, 0]].forEach(([p, q]) => ram.set(m.pages[p], q * 16384)); fs.writeFileSync(d + '/state.ram', ram);
    const log = []; traceFetches(m, log); for (let f = 0; f < FR; f++) m.runFrame();
    fs.writeFileSync(d + '/ref.json', JSON.stringify(log)); fs.writeFileSync(d + '/tape.txt', [l0, ...edges.map((e) => 2 * e)].join('\n') + '\n');
    const got = String.fromCharCode(...DATA.map((_, i) => m.read(0x8000 + i))), ok = log.findIndex(([, a]) => a === 0x8100), no = log.findIndex(([, a]) => a === 0x8102);
    console.log(n, `эмулятор: «${got}», ${ok >= 0 && no < 0 ? 'загружено' : 'ОШИБКА ЗАГРУЗКИ'}, кадр ${ok >= 0 ? (log[ok][0] / 139776).toFixed(1) : '-'}, фронтов ${edges.length}`);
  } else {
    const ref = JSON.parse(fs.readFileSync(d + '/ref.json')), L = fs.readFileSync(d + '/out.m1', 'utf8').trim().split(/\r?\n/).map((x) => { const [a, b] = x.split(' '); return [+a, parseInt(b, 16)]; });
    let i = 0; while (i < L.length && i < ref.length && L[i][0] === ref[i][0] && L[i][1] === ref[i][1]) i++;
    const fin = L.some(([, a]) => a === 0x8100) && !L.some(([, a]) => a === 0x8102);
    console.log(`${n}: команд ${i}/${L.length}, загрузка ${fin ? 'успешна, контрольная сумма верна' : 'НЕ ПРОШЛА'}`); if (i !== L.length || !fin) { console.log(L[i], ref[i]); process.exitCode = 1; }
  }
}
