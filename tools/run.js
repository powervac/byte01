// headless runner: node tools/run.js [frames] [disk] [basic]
globalThis.window = undefined;
require('../web/z80.js'); Object.assign(globalThis, require('../web/fdc.js'));
const { Byte01 } = require('../web/byte01.js');
const fs = require('fs'), zlib = require('zlib');
const W = __dirname + '/../web/';
const m = new Byte01({ rom: fs.readFileSync(W + 'roms/Byte01.rom'), lineProm: fs.readFileSync(W + 'roms/DD9_RT5.rom'), frameProm: fs.readFileSync(W + 'roms/DD10_RT5.rom') });
m.setPalette();
console.log(m.info);
const frames = +process.argv[2] || 100, disk = process.argv[3], basic = process.argv[4] === 'basic';
if (disk && disk !== '-') m.fdc.drives[0] = new Disk(new Uint8Array(fs.readFileSync(W + 'disks/' + disk)), disk);
m.reset(basic);
const trace = process.env.TRACE;
if (trace) { const o = m.out.bind(m); m.out = (p, v) => { if ((p & 0xff) !== 0xfe) console.log('OUT', (p&0xff).toString(16), v.toString(16), 'pc', m.cpu.pc.toString(16)); o(p, v); }; }
const keys = (process.env.KEYS||'').split(',').filter(Boolean).map(x=>x.split(':'));
if (process.env.TYPE) { let [f0, txt] = process.env.TYPE.split('|'); let f = +f0;
  const map = {' ':'Space','\n':'Enter'}; for (const ch of txt.replace(/\\n/g,'\n')) { keys.push([String(f), map[ch] || (/[0-9]/.test(ch) ? 'Digit'+ch : 'Key'+ch.toUpperCase())]); f += 8; } }
for (let f = 0; f < frames; f++) {
  for (const [fr, code] of keys) { if (+fr === f) m.keyDown(code); if (+fr + 4 === f) m.keyUp(code); }
  m.runFrame();
}
console.log('pc', m.cpu.pc.toString(16), 'cfg', m.config.toString(16), 'scr', m.screenMode.toString(16), 'sp', m.cpu.sp.toString(16));
// PNG
function png(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4); }
  const crc = (b) => { let c, t = []; for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } c = 0xffffffff; for (const x of b) c = t[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
fs.writeFileSync(process.env.OUT || '/private/tmp/claude-501/s/126513253651/scratchpad/screen.png', png(m.W, m.H, Buffer.from(m.fb.buffer)));
if (process.env.DUMP) {
  const fsx = require('fs');
  for (let p = 0; p < 8; p++) fsx.writeFileSync(`/private/tmp/claude-501/s/126513253651/scratchpad/page${p}.bin`, m.pages[p]);
  console.log('dumped pages, cfg', m.config.toString(16));
}
