// TR-DOS: одни и те же сеансы в эмуляторе и в ядре.  node dos.js make папка [вид]  — готовит образы, клавиши и журнал выборок команд
const { machine, traceFetches, W, fs } = require('./emu.js'); const [, , , dir, view] = process.argv; const R = Buffer.from(Disk.sclToTrd(fs.readFileSync(W + 'disks/rc26e.scl')));
const RB = Buffer.from(R); Disk.addBoot(RB, fs.readFileSync(W + 'disks/rc26e.scl'));
const T = fs.readFileSync(W + 'disks/byte01.trd'), CS = [0, 0], SS = [7, 1], EN = [6, 0], K = { K: [6, 2], S: [1, 1], P: [5, 0], A: [1, 0], B: [7, 4], Q: [2, 0], 0: [4, 0], 1: [3, 0], 2: [3, 1], 3: [3, 2], 4: [3, 3], 5: [3, 4], 6: [4, 4], 7: [4, 3], 8: [4, 2], 9: [4, 1], X: [0, 2], J: [6, 3], N: [7, 3], C: [0, 3], ' ': [7, 0], Z: [0, 1], R: [2, 3], M: [7, 2], E: [2, 2] };
const typed = (from, list) => list.flatMap((k, i) => (Array.isArray(k[0]) ? k : [k]).map((q) => [from + i * 9, q[0], q[1], 4]));       // кадр, ряд, бит, сколько кадров
const nodos = Buffer.from(T); nodos.fill(0, 0, 0x1000);
const L = [
  { n: 'boot128', m128: 1, a: R, frames: 330, keys: [] },
  { n: 'boot48', m128: 0, a: R, frames: 330, keys: [] },
  { n: 'save', m128: 1, a: R, b: T, frames: 720, keys: typed(+process.env.K0 || 200, [K.S, [SS, K.P], K.A, [SS, K.P], EN]).concat(typed(540, [K.K, EN])) },
  { n: 'rcboot', m128: 1, a: RB, frames: 400, keys: [] },
  { n: 'rc', m128: 1, a: R, frames: 620, keys: typed(200, [K.R, [SS, K.P], [CS, K.R], [CS, K.C], K[' '], K[2], [SS, K.M], K[6], K.E, [SS, K.P], EN]) },
  { n: 'nodisk', m128: 1, frames: 330, keys: typed(150, [K.K, EN]) },
  { n: 'bad', m128: 1, a: nodos, frames: 330, keys: typed(200, [K.K, EN]) },
  { n: 'autorun', m128: 1, a: T, frames: 620, keys: [] },
  { n: 'format', m128: 1, a: R, frames: +process.env.FMT || 900, keys: typed(200, [[CS, SS], [SS, K['0']], [SS, K.P], K.X, [SS, K.P], EN]).concat(typed(300, [EN])) },
];
function text(m) { const f = m.rom1 || m.rom, g = new Map(); for (let c = 32; c < 128; c++) g.set(f.slice(0x3c00 + c * 8, 0x3c08 + c * 8).join(), String.fromCharCode(c)); const o = [];
  for (let y = 0; y < 24; y++) { let s = ''; for (let x = 0; x < 32; x++) { const b = []; for (let r = 0; r < 8; r++) b.push(m.read(0x4000 | (y & 0x18) << 8 | r << 8 | (y & 7) << 5 | x)); s += g.get(b.join()) || g.get(b.map((v) => v ^ 255).join()) || '~'; } o.push(s.trimEnd()); } return o.filter(Boolean).join('\n'); }
if (require.main === module && !dir) { console.log('node dos.js make папка [вид]'); process.exit(1); }
if (require.main === module) for (const c of L.filter((x) => !process.env.ONLY || process.env.ONLY.split(',').includes(x.n))) {
  const m = machine(c.m128, 0), d = `${dir}/${c.n}`; fs.mkdirSync(d, { recursive: true }); m.trdosOn = true; m.dosRom = fs.readFileSync(W + 'roms/byte128/trdos504t.rom');
  const img = [c.a, c.b].map((x) => x && Buffer.from(x)); m.fdc.drives = img.map((x) => (x ? new Disk(x, 'x.trd') : null)); const s0 = Buffer.alloc(1 << 21); img.forEach((x, i) => x && x.copy(s0, i << 20)); fs.writeFileSync(d + '/sram0.bin', s0);
  // #FF — просто буфер: Z80 защёлкивает его в конце последнего такта, уже после растяжки. Эмулятор читает порт до неё; здесь момент исправлен
  const inp = m.in; m.in = (p) => { if (!m.dosActive || (p & 0x83) !== 0x83) return inp(p); const w = m.wait(m.cpu.tstates, p & 0xffff); m.cpu.tstates += w; const v = inp(p); m.cpu.tstates -= w; return v; };
  m.resetTrdos(); m.cpu.tstates = 1; m.beginFrame(); m.skipDraw = true; const log = [], out = []; traceFetches(m, log);   const cmds = []; const fc = m.fdc.command.bind(m.fdc); m.fdc.command = (v) => { cmds.push(v.toString(16)); fc(v); };
 
  for (let f = 0; f < c.frames; f++) {
    if (f >= c.frames - 1) m.skipDraw = false;
    for (let r = 0; r < 8; r++) m.kbd[r] = 0xff; for (const [k, r, b, l] of c.keys) if (f >= k && f < k + l) m.kbd[r] &= ~(1 << b);
    m.runFrame(); const b = Buffer.alloc(log.length * 8); log.forEach(([t, a], i) => { b.writeUInt32LE(t, i * 8); b.writeUInt32LE(a, i * 8 + 4); }); out.push(b); log.length = 0;
    if (view && f % +view === 0) console.log(`== ${c.n} кадр ${f} dos=${m.dosActive}\n` + text(m));
  }
  const all = Buffer.concat(out); fs.writeFileSync(d + '/ref.bin', all); const s1 = Buffer.alloc(1 << 21); img.forEach((x, i) => x && x.copy(s1, i << 20)); fs.writeFileSync(d + '/sram1.bin', s1);
  fs.writeFileSync(d + '/run.txt', [c.m128, img[0] ? 80 : 0, img[1] ? 80 : 0, c.frames, c.keys.length].join(' ') + '\n' + c.keys.map((k) => k.join(' ')).join('\n') + '\n');
  console.log(`${c.n}: команд ${all.length / 8}, команд ВГ93 ${cmds.length} (${[...new Set(cmds)].join(' ')}), образ ${s0.equals(s1) ? 'не менялся' : 'изменён'}\n` + text(m));
}
