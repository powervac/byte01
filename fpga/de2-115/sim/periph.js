// node periph.js make папка | check папка — проверка AY, ВИ53, клавиатуры, кодека, VGA
const { fs, W } = require('./emu.js'), path = require('path'); const [, , cmd, dir] = process.argv, P = (n) => path.join(dir, n);
const src = fs.readFileSync(W + 'byte01.js', 'utf8');
const { AY, KEYMAP } = new Function(src.slice(src.indexOf('const K = (row'), src.indexOf('class PIT')) + src.slice(src.indexOf('const AY_VOL'), src.indexOf('// «Байт-01» with port #7FFD')) + ';return{AY,KEYMAP}')();
const SCAN = { ShiftLeft: 0x12, ShiftRight: 0x59, ControlLeft: 0x14, ControlRight: 0x114, KeyZ: 0x1a, KeyX: 0x22, KeyC: 0x21, KeyV: 0x2a, Period: 0x49, KeyA: 0x1c, KeyS: 0x1b, KeyD: 0x23, KeyF: 0x2b, KeyG: 0x34, Minus: 0x4e, Quote: 0x52, KeyQ: 0x15, KeyW: 0x1d, KeyE: 0x24, KeyR: 0x2d, KeyT: 0x2c, Digit1: 0x16, Digit2: 0x1e, Digit3: 0x26, Digit4: 0x25, Digit5: 0x2e, Digit0: 0x45, Digit9: 0x46, Digit8: 0x3e, Digit7: 0x3d, Digit6: 0x36, Backslash: 0x5d, BracketRight: 0x5b, KeyP: 0x4d, KeyO: 0x44, KeyI: 0x43, KeyU: 0x3c, KeyY: 0x35, Equal: 0x55, BracketLeft: 0x54, Enter: 0x5a, KeyL: 0x4b, KeyK: 0x42, KeyJ: 0x3b, KeyH: 0x33, Semicolon: 0x4c, Space: 0x29, KeyM: 0x3a, KeyN: 0x31, KeyB: 0x32, Comma: 0x41, Backspace: 0x66, ArrowLeft: 0x16b, ArrowDown: 0x172, ArrowUp: 0x175, ArrowRight: 0x174, Escape: 0x76, CapsLock: 0x58, Tab: 0x0d, Insert: 0x170, Home: 0x16c, End: 0x169, Backquote: 0x0e, AltLeft: 0x11, AltRight: 0x111 };
let seed = 7; const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff, (seed >> 8) % n);
function ayScript() {
  const o = []; for (let i = 0; i < 14; i++) o.push([0, i, i === 7 ? 0x38 : 0]);
  for (let k = 0; k < 60; k++) { for (let j = 0; j < 4; j++) { const r = rnd(14); o.push([0, r, r === 1 || r === 3 || r === 5 || r === 12 ? rnd(2) : r === 8 || r === 9 || r === 10 ? rnd(32) : rnd(256)]); } if (k % 4 === 0) o.push([0, 11, rnd(6)], [0, 13, k >> 2 & 15]); o.push([1, 100 + rnd(400), 0]); }
  return o;
}
if (cmd === 'make') {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(P('ay.txt'), ayScript().map((x) => x.join(' ')).join('\n') + '\n');
  fs.writeFileSync(P('keys.lst'), [...Object.values(SCAN), 0x73, 0x75, 0x72, 0x6b, 0x74, 0x70, 0x07].join('\n') + '\n');
} else {
  let bad = 0; const ok = (n, c, t) => { console.log((c ? 'верно  ' : 'ОШИБКА ') + n + (t ? ': ' + t : '')); if (!c) bad++; };
  const lines = (n) => fs.readFileSync(P(n), 'utf8').trim().split(/\r?\n/);
  { const ay = new AY(1750000); ay.no = 1; const L = lines('ay.out'); let i = 0, e = 0, n = 0; const VOL = [0, 0.0137, 0.0205, 0.0291, 0.0423, 0.0618, 0.0847, 0.1369, 0.1691, 0.2647, 0.3527, 0.4499, 0.5704, 0.6873, 0.8482, 1];
    for (const [k, x, y] of ayScript()) if (!k) { ay.write(x, y); if (+L[i++].split(' ')[1] !== ay.r[x]) e++; } else for (let j = 0; j < x; j++) { ay.tick(); const v = L[i++].split(' ').map(Number); n++;
      for (let c = 0; c < 3; c++) { const on = (ay.to[c] | ay.r[7] >> c) & (ay.no | ay.r[7] >> (c + 3)) & 1, w = on ? VOL[ay.r[8 + c] & 16 ? ay.envVal() : ay.r[8 + c] & 15] * 255 : 0; if (Math.abs(v[c] - w) > 1) { if (!e) console.log('AY шаг', n, 'канал', c, v[c], w); e++; } } }
    ok('AY, сверка с эмулятором', !e, `${n} шагов, ошибок ${e}`); }
  const L = lines('periph.out'), get = (p) => L.filter((x) => x.startsWith(p + ' ')).map((x) => x.slice(p.length + 1));
  // по описанию 8253: первый такт загружает N, выход при этом 1; режим 3 — (N+1)/2 тактов единица,
  // (N-1)/2 ноль; режим 2 — ноль, когда в счётчике 1; режим 0 — единица через N+1 тактов; режим 4 — ноль на такте N+1
  for (const [n, w] of [['m3n4', '11001100110011'], ['m3n5', '11100111001110011'], ['m2n3', '110110110110'], ['m0n4', '000011111'], ['m4n3', '111011111']]) ok('ВИ53 ' + n, get(n)[0] === w, get(n)[0] + (get(n)[0] === w ? '' : ' вместо ' + w));
  ok('ВИ53 чтение BCD', get('rd').join() === [0x99, 0x09, 0x97].join(), get('rd').join());
  let e = 0; const K = Object.fromEntries(get('key').map((x) => { const [c, ...r] = x.split(' '); return [c, r.join(' ')]; }));
  for (const [n, c] of Object.entries(SCAN)) { const w = KEYMAP[n].map(([r, b]) => r * 8 + b).sort((a, b) => a - b).join(' '); if (K[c] !== w) { console.log(n, K[c], 'вместо', w); e++; } }
  ok('клавиатура', !e && Object.keys(KEYMAP).length === Object.keys(SCAN).length && K[0] === '', Object.keys(SCAN).length + ' клавиш');
  ok('джойстик и F12', [0x73, 0x75, 0x72, 0x6b, 0x74, 0x70, 7].map((c) => K[c]).join() === 'j4,j3,j2,j1,j0,j4,f12', [0x73, 0x75, 0x72, 0x6b, 0x74, 0x70, 7].map((c) => K[c]).join());
  const by = get('b').map(Number), want = [0x1e00, 0x17, 0x217, 0x479, 0x679, 0x812, 0xa00, 0xc62, 0xe02, 0x1000, 0x1201].flatMap((x) => [0x34, x >> 8, x & 255]);
  ok('кодек, настройка I2C', by.join() === want.join() && L.filter((x) => x === 'i2c').length === 11 && L.includes('ack ok'), by.length + ' байт');
  const d = get('dac').slice(2); ok('кодек, выход', d.length > 3 && d.every((x) => x === 'L 4660' || x === 'R 35243'), d.slice(0, 2).join(', '));
  ok('кодек, вход и порог ленты', get('adc').join() === '23100 1,-9000 0', get('adc').join());
  for (const p of ['', '_pent']) { const rd = (n) => fs.readFileSync(path.join(dir + p, n), 'utf8').trim().split(/\r?\n/), a = rd('vga.a'), b = rd('vga.b'), t = rd('vga.t').map((x) => x.split(' '));
    let off = -1; const same = (o) => { let n = 0; for (let i = 0; i < 560 && i + o < b.length; i++, n++) if (b[i + o] !== a[(i >> 1) + 1]) return 0; return n; }; for (let o = 0; o < 6 && off < 0; o++) if (same(o) === 560) off = o;
    ok(`VGA${p} строки удвоены`, off >= 0, `${a[5].length} точек, проверено 560 строк`);
    const h = t.filter((x) => x[0] === 'h' && x[1] === '0').map((x) => +x[2]), v = t.filter((x) => x[0] === 'v'), hp = new Set(h.slice(4).map((x, i) => x - h[i + 3])), v0 = v.filter((x) => x[1] === '0').map((x) => +x[2]), v1 = v.filter((x) => x[1] === '1').map((x) => +x[2]);
    const fp = v0[2] - v0[1]; ok(`VGA${p} частоты`, hp.size === 1 && hp.has(896) && fp === (p ? 640 : 624) * 896, `${(28e6 / 896 / 1000)} кГц, ${(28e6 / fp).toFixed(2)} Гц, строк ${fp / 896}, период ${[...hp]}, кадровый импульс ${(v1.find((x) => x > v0[1]) - v0[1]) / 896} строк`); }
  process.exit(bad ? 1 : 0);
}
