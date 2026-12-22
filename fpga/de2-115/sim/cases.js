// Сверка с эмулятором.  node cases.js make папка [снимки .sna...]   — подготовить случаи
//                       node cases.js check папка                    — сравнить результаты
const { machine, traceFetches, fs } = require('./emu.js'); const path = require('path');
const [, , cmd, dir, ...sna] = process.argv;
function run(m, frames, keys) {
  for (let f = 0; f < frames; f++) {
    for (const [fr, code] of keys || []) { if (fr === f) m.keyDown(code); if (fr + 4 === f) m.keyUp(code); }
    m.skipDraw = f < frames - 2; m.runFrame();
  }
  m.releaseAll(); m.skipDraw = false;
}
const type = (f0, list) => list.map((k, i) => [f0 + 8 * i, k]);
const CASES = [
  ['48_boot5', 0, 0, 5], ['48_boot40', 0, 0, 40], ['48_ready', 0, 0, 200], ['48_ready_pent', 0, 1, 200],
  // 10 PRINT 1, 20 GO TO 10: печать
  ['48_print', 0, 0, 303, type(200, ['Digit1', 'Digit0', 'KeyP', 'Digit1', 'Enter', 'Digit2', 'Digit0', 'KeyG', 'Digit1', 'Digit0', 'Enter', 'KeyR', 'Enter'])],
  ['48_print_pent', 0, 1, 303, type(200, ['Digit1', 'Digit0', 'KeyP', 'Digit1', 'Enter', 'Digit2', 'Digit0', 'KeyG', 'Digit1', 'Digit0', 'Enter', 'KeyR', 'Enter'])],
  ['128_boot10', 1, 0, 10], ['128_boot60', 1, 0, 60], ['128_menu', 1, 0, 250], ['128_menu_pent', 1, 1, 250],
  // «Совмест.» после чтения #1F: кнопка отжата и нажата
  ['48_dd29', 0, 0, 200, null, null, 0], ['48_compat', 0, 0, 200, null, null, 1]].filter((c) => !process.env.ONLY || c[0].match(process.env.ONLY));
if (cmd === 'make') {
  const all = [...CASES, ...sna.flatMap((s, i) => [[`sna${i}`, 1, 0, 0, null, s], [`sna${i}_pent`, 1, 1, 0, null, s]])];
  const list = [];
  for (const [name, m128, pent, frames, keys, file, compat] of all) {
    const m = machine(m128, pent), d = path.join(dir, name), c = m.cpu; fs.mkdirSync(d, { recursive: true });
    if (file) { m.loadSNA(new Uint8Array(fs.readFileSync(file))); m.dosActive = false; m.runFrame(); }
    run(m, frames, keys);
    let sub = 0; if (compat !== undefined) { m.gate1f = true; m.compat = !!compat; }
    // начать после прерывания: первая команда не должна зависеть от того, что было до загрузки состояния
    m.frames = 0; m.frameBase = 0; m.beginFrame();
    do { m.beforeInstr(); m.execInstr(); } while (c.tstates < 60 || c.eiDelay || m.wait(c.tstates - 1, c.pc));
    if (c.halted) { c.pc = (c.pc - 1) & 0xffff; c.halted = false; }
    const w = (v) => [v & 255, v >> 8];
    const regs = [c.a, c.f, c.a_, c.f_, c.i, c.r, ...w(c.sp), ...w(c.pc), ...w(c.bc), ...w(c.de), ...w(c.hl), ...w(c.ix),
      c.c_, c.b_, c.e_, c.d_, c.l_, c.h_, ...w(c.iy), c.im | c.iff1 << 2 | c.iff2 << 3, ...m.ay.r, m.ay.sel];
    const io = m.border | (m.p7ffd & 63) << 3 | (m.gate1f ? 512 : 0);
    fs.writeFileSync(d + '/state.txt', [c.tstates, io, ...regs].join(' ') + '\n');
    const ram = Buffer.alloc(131072);
    if (m128) m.pages.forEach((p, i) => ram.set(p, i * 16384)); else [[1, 5], [4, 2], [5, 0]].forEach(([p, q]) => ram.set(m.pages[p], q * 16384));
    fs.writeFileSync(d + '/state.ram', ram);
    // эталон: два кадра
    const log = [], scr = []; traceFetches(m, log);
    const inv = new Map(); for (let i = 15; i >= 0; i--) inv.set(m.pal[i] >>> 0, i);
    for (let f = 0; f < 2; f++) { m.runFrame(); const o = []; for (let y = 0; y < m.H; y++) { let s = ''; for (let x = 0; x < m.W; x += 2) s += inv.get(m.fb[y * m.W + x] >>> 0).toString(16).toUpperCase(); o.push(s); } scr.push(o); }
    fs.writeFileSync(d + '/ref.json', JSON.stringify({ log, scr }));
    if (compat !== undefined) { for (const [, a] of log) if (a < 0x4000 && !(m.dd66[a >> 7 | (m.compat ? 0 : 256)] & 16)) sub++; console.log(name, 'команд из DD71:', sub); }
    list.push(`${name} ${m128} ${pent} ${compat || 0}`);
  }
  fs.writeFileSync(path.join(dir, 'list.txt'), list.join('\n') + '\n'); console.log(list.length + ' случаев');
} else {
  let bad = 0;
  for (const line of fs.readFileSync(path.join(dir, 'list.txt'), 'utf8').trim().split('\n')) {
    const name = line.split(' ')[0], d = path.join(dir, name), ref = JSON.parse(fs.readFileSync(d + '/ref.json'));
    if (!fs.existsSync(d + '/out.m1')) { console.log(name, 'нет результата'); bad++; continue; }
    const L = fs.readFileSync(d + '/out.m1', 'utf8').trim().split(/\r?\n/).map((x) => { const [a, b] = x.split(' '); return [+a, parseInt(b, 16)]; });
    let i = 0; while (i < L.length && i < ref.log.length && L[i][0] === ref.log[i][0] && L[i][1] === ref.log[i][1]) i++;
    const S = fs.readFileSync(d + '/out.scr', 'utf8').split(/\r?\n/), fr = []; for (const s of S) { if (s[0] === 'F' && s.length < 4) fr.push([]); else if (s && fr.length) fr[fr.length - 1].push(s); }
    let diff = 0, first = ''; for (let f = 0; f < 2; f++) for (let y = 0; y < ref.scr[f].length; y++) { const p = (fr[f] || [])[y] || '', q = ref.scr[f][y]; for (let x = 0; x < q.length; x++) if ((p[x] === '8' ? '0' : p[x]) !== q[x]) { if (!diff) first = ` первая: кадр ${f} строка ${y} точка ${x} ${p[x]} вместо ${q[x]}`; diff++; } }
    const okm = i === L.length && L.length > 1000; if (!okm || diff) bad++;
    console.log(`${name}: команд ${i}/${L.length} ${okm ? 'совпали' : 'РАСХОЖДЕНИЕ'}; точек не совпало ${diff} из ${ref.scr[0].length * ref.scr[0][0].length * 2}${first}`);
    if (!okm) for (let k = Math.max(0, i - 3); k < i + 4 && k < L.length; k++) console.log('   ', L[k][0], L[k][1].toString(16), '| эталон', ref.log[k] && ref.log[k][0], ref.log[k] && ref.log[k][1].toString(16));
  }
  process.exit(bad ? 1 : 0);
}
