// FORMAT in TR-DOS: node tools/test_format.js [turbo]
// Types FORMAT "disk" on a «Байт» 128К with a disk full of rubbish and checks the result.
const fs = require('fs'), path = require('path'), assert = require('assert');
const web = path.join(__dirname, '..', 'web') + '/';
for (const f of ['z80.js', 'gs.js', 'fdc.js', 'drivesound.js', 'printer.js', 'byte01.js', 'tzx.js']) (0, eval)(fs.readFileSync(web + f, 'utf8').replace(/if \(typeof module[^\n]*/g, '') + `\n//# sourceURL=${f}`);
const rd = (f) => new Uint8Array(fs.readFileSync(web + f));
const m = new Byte01({ rom: rd('roms/Byte01.rom'), lineProm: rd('roms/DD9_RT5.rom'), frameProm: rd('roms/DD10_RT5.rom'), pentProm: rd('roms/DD11_RT5_pentagon.rom') });
m.setPalette();
const rom1 = rd('roms/byte128/128-1.rom');
m.setModel('byte128', { rom0: rd('roms/byte128/128p-0.rom'), rom1, dos: rd('roms/byte128/trdos504t.rom') });
m.setPlis(true); m.skipDraw = true; m.sampleRate = 48000;
m.fdc.sound = new DriveSound();
m.audio = (buf) => m.fdc.sound.mix(new Float32Array(buf.length), new Float32Array(buf.length), m.frameBase - m.frameT, m.frameBase, 48000, m.fdc.drives);
const disk = m.fdc.drives[0] = new Disk(new Uint8Array(655360).fill(0x5a), 'blank.trd');
const run = (n) => { while (n--) m.runFrame(); };
const press = (...k) => { for (const [r, b] of k) m.kbd[r] &= ~(1 << b); run(5); m.kbd.fill(0xff); run(12); };
const CS = [0, 0], SS = [7, 1], ENTER = [6, 0], ROWS = ['.zxcv', 'asdfg', 'qwert', '12345', '09876', 'poiuy', '.lkjh', '..mnb'];
const key = (c) => { const r = ROWS.findIndex((s) => s.includes(c)); return [r, ROWS[r].indexOf(c)]; };
// the screen as text, by the ROM font
const text = () => { const out = []; for (let y = 0; y < 24; y++) { let s = ''; for (let x = 0; x < 32; x++) { let c = '?';
  for (let ch = 32; ch < 128 && c === '?'; ch++) for (const inv of [0, 255]) { let ok = true; for (let l = 0; l < 8 && ok; l++) ok = (m.vram[((y & 24) << 8) | (l << 8) | ((y & 7) << 5) | x] ^ inv) === rom1[0x3d00 + (ch - 32) * 8 + l]; if (ok) { c = String.fromCharCode(ch); break; } }
  s += c; } if (s.trim()) out.push(s.trimEnd()); } return out.join('\n'); };
m.resetTrdos(); run(400);
if (process.env.V) console.log(text());
press(CS, SS); press(SS, key('0')); press(SS, key('p')); for (const c of 'disk') press(key(c)); press(SS, key('p'));
if (process.env.V) console.log(text());
press(ENTER); run(100); press(key(process.argv[2] === 'turbo' ? 't' : 'n')); // «Press T for TURBO-FORMAT, other key for FORMAT»
let f = 0; for (; f < 6000 && disk.data[0x8e7] !== 0x10; f += 50) run(50);
run(300);
console.log(text());
const s = disk.data.subarray(0x800, 0x900);
console.log(`${(f / 48.8).toFixed(0)} s; type #${s[0xe3].toString(16)}, files ${s[0xe4]}, free ${s[0xe5] | s[0xe6] << 8}, id #${s[0xe7].toString(16)}, name "${String.fromCharCode(...s.subarray(0xf5, 0xfd))}", rubbish left ${disk.data.filter((x) => x === 0x5a).length}, head on ${m.fdc.cyl[0]}`);
assert.equal(s[0xe7], 0x10, 'no TR-DOS signature'); assert.equal(s[0xe3], 0x16, 'not 80 tracks double sided');
assert.equal(s[0xe5] | s[0xe6] << 8, 2544, 'free sectors'); assert.equal(s[0xe4], 0);
assert(!disk.data.includes(0x5a), 'a part of the disk was not formatted');
console.log('format: ok');
