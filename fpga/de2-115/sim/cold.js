// node cold.js папка 0|1 — сверка холодного старта целиком: папка/out.m1 и out.scr против эмулятора
const { machine, traceFetches, fs } = require('./emu.js'); const [, , d, k] = process.argv;
const L = fs.readFileSync(d + '/out.m1', 'utf8').trim().split(/\r?\n/), S = fs.readFileSync(d + '/out.scr', 'utf8').split(/\r?\n/);
const N = S.filter((x) => /^F\d+$/.test(x)).length - 1, m = machine(+k, 0); let log = [], i = 0, bad = -1; traceFetches(m, log); m.cpu.tstates = 1; m.beginFrame();
const scr = [], inv = new Map(); for (let q = 15; q >= 0; q--) inv.set(m.pal[q] >>> 0, q);
for (let f = 0; f < N; f++) {
  m.runFrame();
  for (const [t, a] of log) { if (i >= L.length || bad >= 0) break; const [x, y] = L[i].split(' '); if (+x !== t || parseInt(y, 16) !== a) bad = i; else i++; }
  log.length = 0;
  if (f >= N - 2) for (let y = 0; y < m.H; y++) { let s = ''; for (let x = 0; x < m.W; x += 2) s += inv.get(m.fb[y * m.W + x] >>> 0).toString(16).toUpperCase(); scr.push(s); }
}
const V = S.filter((x) => x.length > 100); let diff = 0; scr.forEach((s, y) => { for (let x = 0; x < s.length; x++) if (((V[y] || '')[x] === '8' ? '0' : (V[y] || '')[x]) !== s[x]) diff++; });
console.log(`${k === '1' ? '128К' : '48К'}: кадров ${N}, команд совпало ${i} из ${L.length}, точек последних двух кадров не совпало ${diff} из ${scr.length * scr[0].length}`);
if (bad >= 0) console.log('первое расхождение:', L[bad]);
process.exit(bad >= 0 || diff || i !== L.length ? 1 : 0);
