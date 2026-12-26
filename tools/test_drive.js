// The sound of the disk drive: node tools/test_drive.js [out.wav]
// Boots TR-DOS on a «Байт» 128К and runs CAT and a program from a disk; checks that the drive is heard
// when it works and silent when it does not, and that listening changes nothing in the machine.
const fs = require('fs'), path = require('path');
const web = path.join(__dirname, '..', 'web') + '/';
for (const f of ['z80.js', 'gs.js', 'fdc.js', 'drivesound.js', 'printer.js', 'byte01.js', 'tzx.js']) (0, eval)(fs.readFileSync(web + f, 'utf8').replace(/if \(typeof module[^\n]*/g, '') + `\n//# sourceURL=${f}`);
const assert = require('assert');
const rd = (f) => new Uint8Array(fs.readFileSync(web + f));
const RATE = 48000, FR = 71680 / 3500000;

function machine(sound) {
  const m = new Byte01({ rom: rd('roms/Byte01.rom'), lineProm: rd('roms/DD9_RT5.rom'), frameProm: rd('roms/DD10_RT5.rom'), pentProm: rd('roms/DD11_RT5_pentagon.rom') });
  m.setPalette();
  m.setModel('byte128', { rom0: rd('roms/byte128/128p-0.rom'), rom1: rd('roms/byte128/128-1.rom'), dos: rd('roms/byte128/trdos504t.rom') });
  m.setPlis(true); m.sampleRate = RATE; m.skipDraw = true;
  const trd = Disk.sclToTrd(rd('disks/rc26e.scl'));
  Disk.addBoot(trd, rd('disks/rc26e.scl'));
  m.fdc.drives[0] = new Disk(trd, 'test.trd');
  m.heard = [];
  if (sound) {
    const s = m.fdc.sound = new DriveSound();
    m.audio = (buf) => {
      const l = new Float32Array(buf.length), r = new Float32Array(buf.length);
      s.mix(l, r, m.frameBase - m.frameT, m.frameBase, RATE, m.fdc.drives);
      m.heard.push(l);
    };
  }
  return m;
}
const loud = (f) => Math.sqrt(f.reduce((a, x) => a + x * x, 0) / f.length);
const state = (m) => require('crypto').createHash('sha1').update(m.ram).update(JSON.stringify([m.cpu.pc, m.cpu.sp, m.cpu.tstates, m.frameBase, m.fdc.cyl])).digest('hex');

const a = machine(true), b = machine(false), s = a.fdc.sound;
let moved = 0, log = [];
const note = s.note.bind(s);
s.note = (T, what, d, from, to, r) => { if (what === 'seek') { moved += Math.abs(to - from); log.push(`${from}→${to}/${r}`); } note(T, what, d, from, to, r); };
for (const m of [a, b]) { m.resetTrdos(); for (let i = 0; i < 700; i++) m.runFrame(); }
assert.equal(state(a), state(b), 'the sound changed the machine');
const level = a.heard.map(loud), peak = Math.max(...a.heard.map((f) => f.reduce((x, y) => Math.max(x, Math.abs(y)), 0)));
const from = level.findIndex((x) => x > 1e-3), to = level.length - 1 - [...level].reverse().findIndex((x) => x > 1e-3);
console.log(`heard from ${(from * FR).toFixed(2)} s to ${(to * FR).toFixed(2)} s, loudest sample ${peak.toFixed(2)}, tracks passed ${moved}, steps heard ${s.steps}`);
console.log('seeks: ' + log.slice(0, 30).join(' '));
assert(moved > 0 && s.steps > 0 && s.steps <= moved, 'steps');
assert(peak > 0.05 && peak < 1 && a.heard.every((f) => f.every(Number.isFinite)), 'level');
assert(level.slice(-50).every((x) => x < 1e-4), 'the motor did not stop');

// a long way at the slowest rate and a queue of steps that never piles up
const q = new DriveSound(), fr = 71680, n = Math.round(RATE * FR);
let T = 0;
const frame = () => { const l = new Float32Array(n), r = new Float32Array(n); q.mix(l, r, T, T += fr, RATE, [{}, null]); return l; };
frame();
q.note(T + 10, 'seek', 0, 0, 40, 0);
let frames = 0; while (q.steps < 40 && frames < 200) { frame(); frames++; }
assert(Math.abs(frames * FR - 0.24) < 0.05, `40 tracks at 6 ms took ${frames * FR} s`);
for (let i = 0; i < 200; i++) q.note(T + i, 'seek', 0, i & 1 ? 40 : 0, i & 1 ? 0 : 40, 0);
frames = 0; while (q.head[0].path.length && frames < 500) { frame(); frames++; }
assert(frames * FR < 1.5, `the queue lasted ${frames * FR} s`);
// skipped time (Turbo) is not played afterwards, and the head is where the emulated one is
T += fr * 100; q.note(T - fr * 50, 'seek', 0, 0, 33, 0); q.steps = 0; frame();
assert(q.steps === 0 && q.head[0].pos === 33, 'skipped seeks');
q.on = false; assert(loud(frame()) === 0, 'switched off');
console.log('drive: ok');

if (process.argv[2]) {
  const all = Float32Array.from(a.heard.flatMap((f) => [...f])), w = Buffer.alloc(44 + all.length * 2);
  w.write('RIFF', 0); w.writeUInt32LE(36 + all.length * 2, 4); w.write('WAVEfmt ', 8); w.writeUInt32LE(16, 16); w.writeUInt16LE(1, 20); w.writeUInt16LE(1, 22);
  w.writeUInt32LE(RATE, 24); w.writeUInt32LE(RATE * 2, 28); w.writeUInt16LE(2, 32); w.writeUInt16LE(16, 34); w.write('data', 36); w.writeUInt32LE(all.length * 2, 40);
  all.forEach((x, i) => w.writeInt16LE(Math.max(-1, Math.min(1, x)) * 32767 | 0, 44 + i * 2));
  fs.writeFileSync(process.argv[2], w);
}
