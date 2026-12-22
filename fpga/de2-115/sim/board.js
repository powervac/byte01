// Проверка платы целиком.  node board.js rom папка — тестовые ПЗУ;  node board.js check папка — сверка board.out
const fs = require('fs'), [, , cmd, dir] = process.argv, h = (s) => s.trim().split(/\s+/).map((x) => parseInt(x, 16));
const ay = (r, v) => h(`01 FD FF 3E ${r} ED 79 06 BF 3E ${v} ED 79`);
// #1F, ряды #FE, #7F, #BF -> первые 4 байта экрана; рамка = джойстик & 7; AY: тон в канале A; #7FFD = #21
const init = [...h('F3 31 FF FF 21 00 58 11 01 58 01 1F 00 36 07 ED B0'), ...ay('07', '3E'), ...ay('00', '40'), ...ay('01', '00'), ...ay('08', '0F'), ...h('01 FD 7F 3E 21 ED 79')];
const prog = [...init, ...h('DB 1F 32 00 40 E6 07 D3 FE 3E FE DB FE 32 01 40 3E 7F DB FE 32 02 40 3E BF DB FE 32 03 40 C3'), init.length & 255, init.length >> 8];
if (cmd === 'rom') {
  const d = [...prog, ...Array(16384 - prog.length).fill(0)];
  for (const n of ['rom_byte48', 'rom_128_0']) {
    const p = `${dir}/${n}.vhd`, s = fs.readFileSync(p, 'utf8'); let i = 0;
    const t = s.replace(/x"[0-9A-Fa-f]{2}"/g, () => `x"${d[i++].toString(16).padStart(2, '0')}"`); if (i !== 16384) throw Error(n + ' ' + i); fs.writeFileSync(p, t);
  }
} else {
  // SW: 0 48К, 1 «Пентагон», 3 моно, 4 AY выключен
  const T = [['b48', 'заводской 48К, стерео', 1, 1], ['b128', '128К «Пентагон», моно, без кодека', 10, 0], ['bmute', '128К, AY выключен', 16, 1]]; let bad = 0;
  const ok = (n, a, b) => { const g = JSON.stringify(a) === JSON.stringify(b); if (!g) bad++; console.log(`  ${g ? 'верно' : 'ОШИБКА'}: ${n}${g ? '' : ` — ${JSON.stringify(a)}, надо ${JSON.stringify(b)}`}`); };
  for (const [n, name, sw, cod] of T) {
    const L = fs.readFileSync(`${dir}/${n}/board.out`, 'utf8').split(/\r?\n/); console.log(name);
    const snd = { L: [], R: [] }, shots = [], led = []; let cur = null;
    for (const s of L) {
      if (/^[LR] /.test(s)) snd[s[0]].push(+s.slice(2)); else if (/^SHOT/.test(s)) shots.push(cur = []); else if (/^(LED|RST)/.test(s)) { led.push(s.split(' ')); cur = null; }
      else if (cur && /^[0-9A-F]{100,}$/.test(s)) cur.push(s);
    }
    const m128 = !(sw & 1), pent = !!(sw & 2), R = (v) => [...v].reverse().map(Number);
    let x0 = -1; const shot = (i) => { // экран: первая строка 256 точек, 32 байта; цвет 7 на 0
      const f = shots[i], bd = f[0][0], y = f.findIndex((s) => [...s].some((c) => c !== bd)), s = f[y];
      if (x0 < 0) x0 = [...s].findIndex((c) => c !== bd); const x = x0;   // край экрана виден на первом снимке: рамка синяя
      return { bd: +bd, bytes: [0, 1, 2, 3].map((b) => parseInt([...s.substr(x + 8 * b, 8)].map((c) => (c === '7' ? 1 : 0)).join(''), 2)), lines: f.length, width: s.length };
    };
    const a = shot(0), b = shot(1);
    ok('экран VGA: джойстик вправо, Shift, пробел, Enter, лента 1', [a.bd, ...a.bytes], [1, 0x01, 0xfe, 0xfe, 0xfe]);
    ok('экран VGA: джойстик вверх, клавиши отпущены, лента 0', [b.bd, ...b.bytes], [0, 0x08, 0xbf, 0xbf, 0xbf]);
    const e = R(led[1][1]), g = R(led[1][2]);
    ok('LEDR0–4: режимы и переключатели', e.slice(0, 5), [+m128, +pent, 0, sw >> 3 & 1, sw >> 4 & 1]);
    ok('LEDR12–17: порт #7FFD', e.slice(12), m128 ? [1, 0, 0, 0, 0, 1] : [0, 0, 0, 0, 0, 0]);
    ok('LEDG0–4: работает, PLL, лента, динамик, ошибка кодека', g.slice(0, 5), [1, 1, 1, 0, cod ? 0 : 1]);
    ok('LEDG0 погашен во время сброса', R(led[0][2])[0], 0);
    const span = (v) => Math.max(...v) - Math.min(...v), hz = (v) => { const m = (Math.max(...v) + Math.min(...v)) / 2; const c = v.map((x, i) => i && v[i - 1] < m && x >= m ? i : 0).filter(Boolean); return 28e6 / 512 / ((c[c.length - 1] - c[0]) / (c.length - 1)); };
    if (sw & 16) ok('звук: AY выключен, тишина', [span(snd.L) < 50, span(snd.R) < 50], [true, true]);
    else { ok('звук: тон AY 1709 Гц слева', Math.abs(hz(snd.L) - 1709) < 20, true); ok(sw & 8 ? 'звук: моно, справа то же' : 'звук: канал A справа не слышен', sw & 8 ? Math.abs(span(snd.R) - span(snd.L)) < 60 : span(snd.R) < 50, true); }
    console.log(`  размах L ${span(snd.L)}, R ${span(snd.R)}; строк ${a.lines}, точек ${a.width}`);
  }
  process.exit(bad ? 1 : 0);
}
