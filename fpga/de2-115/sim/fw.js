// Программа служебного процессора в модели: SD-карта (SPI), ОЗУ платы, меню.  node fw.js образ_карты
const fs = require('fs'), path = require('path'), W = path.join(__dirname, '../../../web/');
const { Z80 } = (() => { globalThis.window = undefined; const r = require(W + 'z80.js'); return r.Z80 ? r : globalThis; })();
const { Disk } = require(W + 'fdc.js'), { build } = require('../tools/asm.js');
const bin = build(fs.readFileSync(__dirname + '/../fw/fw.asm', 'utf8')).bin;
const RC = fs.readFileSync(W + 'disks/rc26e.scl');
// карта SD в режиме SPI: байт на входе — байт на выходе
class Card {
  constructor(img, { sdhc = true, cid = 1 } = {}) { this.img = img; this.sdhc = sdhc; this.cid = Buffer.alloc(16, cid); this.q = []; this.cmd = []; this.idle = true; this.acmd = false; this.n = 0; this.w = null; this.writes = 0; this.log = []; }
  xfer(b, cs) {
    if (cs) { this.q = []; this.cmd = []; return 0xff; }
    const o = this.q.length ? this.q.shift() : 0xff;
    if (this.w) { this.w.buf.push(b); if (this.w.buf[0] === 0xff) this.w.buf.shift(); else if (this.w.buf.length === 515) { if (this.w.buf[0] !== 0xfe) throw Error('начало блока'); Buffer.from(this.w.buf.slice(1, 513)).copy(this.img, this.w.at); this.log.push(this.w.at / 512); this.w = null; this.writes++; this.q = [0xe5, 0, 0, 0, 0xff]; } return o; }
    if (!this.cmd.length && (b & 0xc0) !== 0x40) return o;
    this.cmd.push(b); if (this.cmd.length < 6) return o;
    const c = this.cmd[0] & 63, a = Buffer.from(this.cmd.slice(1, 5)).readUInt32BE(); this.cmd = []; const ac = this.acmd; this.acmd = false; const at = this.sdhc ? a * 512 : a, r1 = this.idle ? 1 : 0;
    if (c === 0) { this.idle = true; this.n = 0; this.q = [0xff, 1]; } else if (c === 8) this.q = this.sdhc ? [0xff, 1, 0, 0, 1, 0xaa] : [0xff, 5];
    else if (c === 55) { this.acmd = true; this.q = [0xff, r1]; } else if (c === 41 && ac) { if (++this.n > 3) this.idle = false; this.q = [0xff, this.idle ? 1 : 0]; }
    else if (c === 58) this.q = [0xff, r1, this.sdhc ? 0xc0 : 0x80, 0xff, 0x80, 0]; else if (c === 16 || c === 13) this.q = [0xff, 0, 0];
    else if (c === 10) this.q = [0xff, 0, 0xff, 0xfe, ...this.cid, 1, 2]; else if (c === 17) { if (at + 512 > this.img.length || at % 512) this.q = [0xff, 0x20]; else this.q = [0xff, 0, 0xff, 0xff, 0xfe, ...this.img.subarray(at, at + 512), 1, 2]; }
    else if (c === 24) { this.q = [0xff, 0]; this.w = { at, buf: [] }; } else this.q = [0xff, 4];
    return o; }
}
class Svc {
  constructor(card) {
    Object.assign(this, { card, ram: Buffer.alloc(16384), scr: Buffer.alloc(768, 32), sram: Buffer.alloc(1 << 21, 0xa5), ad: 0, cnt: 0, ctl: 2, rx: 255, sq: 0, keys: 0, nc: [0, 0], mx: [0, 0], dirty: 0, rst: 0, t: 0, hl: 0 });
    const s = this; this.cpu = new Z80({ wait: () => 0, read: (a) => a & 0x4000 ? s.ram[a & 0x3fff] : bin[a & 0x1fff], write: (a, v) => { if (a & 0x8000) s.scr[a & 1023] = v; else if (a & 0x4000) s.ram[a & 0x3fff] = v; },
      in: (p) => s.in(p & 255), out: (p, v) => s.out(p & 255, v) }); }
  spi(b) { return this.card ? this.card.xfer(b, this.ctl >> 1 & 1) : 0xff; }
  inc() { this.ad = (this.ad + 1) & 0x1fffff; }
  in(p) { const m = this.mx; return p === 0 ? this.keys & 255 : p === 1 ? this.keys >> 8 : p === 2 ? Math.floor(this.time() / 65536) & 255 : p === 0x10 ? this.rx : p === 0x11 || p === 0x24 ? 0 : p === 0x23 ? this.sq : p === 0x43 ? RC[this.ra++] : p === 0x34 ? this.dirty : p === 0x35 ? m[0] & 255 : p === 0x36 ? m[0] >> 8 : p === 0x37 ? m[1] & 255 : p === 0x38 ? m[1] >> 8 : 255; }
  out(p, v) {
    if (p === 0) this.ctl = v; else if (p === 3) this.hl = v; else if (p === 0x10) this.rx = this.spi(v); else if (p === 0x20) this.ad = this.ad & 0x1fff00 | v; else if (p === 0x21) this.ad = this.ad & 0x1f00ff | v << 8;
    else if (p === 0x22) this.ad = this.ad & 0xffff | (v & 31) << 16; else if (p === 0x23) { this.sram[this.ad] = v; this.inc(); } else if (p === 0x27) { this.sq = this.sram[this.ad]; this.inc(); }
    else if (p === 0x25) this.cnt = this.cnt & 0xff00 | v; else if (p === 0x26) this.cnt = this.cnt & 255 | v << 8;
    else if (p >= 0x40 && p <= 0x42) { const k = (p & 3) * 8; this.ra = (this.ra || 0) & ~(255 << k) | v << k; }
    else if (p === 0x24 && v === 4) { for (let i = 0; i < this.cnt * 256; i++) { this.sram[this.ad] = RC[this.ra++]; this.inc(); } this.t0 = (this.t0 || 0) + this.cnt * 2560; }
    else if (p === 0x24) { const n = v === 3 ? this.cnt * 512 : 512; for (let i = 0; i < n; i++) { if (v === 1) this.sram[this.ad] = this.spi(255); else if (v === 2) this.spi(this.sram[this.ad]); else this.sram[this.ad] = 0; this.inc(); } this.t0 = (this.t0 || 0) + n * 9; }
    else if (p === 0x30 || p === 0x31) this.nc[p & 1] = v; else if (p === 0x32) this.rst = v; else if (p === 0x34) [0, 1].forEach((i) => { if (v >> i & 1) { this.dirty &= ~(1 << i); this.mx[i] = 0; } }); else throw Error('порт ' + p.toString(16)); }
  time() { return this.cpu.tstates + (this.t0 || 0); }
  run(ms) { const e = this.cpu.tstates + ms * 14000; while (this.cpu.tstates < e) this.cpu.step(); }
  press(k, ms = 60) { this.keys = K[k]; this.run(ms); this.keys = 0; this.run(40); }
  text() { const o = []; const d = new TextDecoder('windows-1251'); for (let y = 0; y < 24; y++) o.push((y === this.hl ? '█' : '|') + d.decode(this.scr.subarray(y * 32, y * 32 + 32)) + '|'); return o.join('\n'); }
  row(y) { return new TextDecoder('windows-1251').decode(this.scr.subarray(y * 32, y * 32 + 32)).trim(); }
  poke(drv, sec, buf) { buf.copy(this.sram, drv << 20 | sec << 8); this.dirty |= 1 << drv; this.mx[drv] = Math.max(this.mx[drv], sec); }
}
const K = { up: 1, down: 2, left: 4, right: 8, enter: 16, esc: 32, pgup: 64, pgdn: 128, f11: 256, s: 512, t: 1024, del: 2048 };
module.exports = { Card, Svc, Disk, K, W };
if (require.main === module) {
  let bad = 0; const ok = (n, c, x = '') => { console.log(c ? 'да ' : 'НЕТ', n, c ? '' : x); if (!c) bad++; };
  const scl = fs.readFileSync(W + 'disks/rc26e.scl'), trd = fs.readFileSync(W + 'disks/byte01.trd'), want = Buffer.from(Disk.sclToTrd(scl)); Disk.addBoot(want, RC);
  for (const f of process.argv.slice(2)) for (const sdhc of [true, false]) {
    const img = fs.readFileSync(f), card = new Card(img, { sdhc }), s = new Svc(card); console.log('---', path.basename(f), sdhc ? 'SDHC' : 'SDSC'); s.run(20); s.press('f11'); s.run(1500);
    if (sdhc) console.log(s.text());
    const go = (name) => { s.press('pgup'); s.press('pgup'); for (let i = 0; i < 20; i++) { if (s.row(s.hl).replace('/', '').startsWith(name)) return true; s.press('down'); } return false; };
    const same = (d, w) => { const g = s.sram.subarray(d << 20, (d << 20) + 0xfff00); for (let i = 0; i < g.length; i++) if (g[i] !== (w[i] || 0)) return `байт ${i}: ${g[i]} вместо ${w[i] || 0}`; return ''; };
    ok('SCL найден', go('rc26e.scl')); s.press('enter'); s.run(6000); ok('SCL в A: ' + s.row(21), !same(0, want) && s.nc[0] === 80, same(0, want) + ' ' + s.nc); const beforeB = Buffer.from(s.sram.subarray(0, 1 << 20));
    s.press('right'); ok('TRD найден', go('Диск')); s.press('enter'); s.run(6000); ok('TRD в B: ' + s.row(2), !same(1, trd) && s.nc[1] >= 80, same(1, trd) + ' ' + s.nc + s.row(21)); ok('диск A не задет', beforeB.equals(s.sram.subarray(0, 1 << 20)));
    s.press('s'); ok('без изменений не пишет: ' + s.row(21), card.writes === 0);
    // запись: сектора 5 и 700, потом сохранение и сверка файла на карте
    const x = Buffer.alloc(256, 0x5a), t2 = Buffer.from(trd); if (t2.length >= 701 * 256) { x.copy(t2, 5 * 256); x.copy(t2, 700 * 256); s.poke(1, 5, x); s.poke(1, 700, x); s.press('left'); s.press('right'); ok('звёздочка', s.row(2).endsWith('*'), s.row(2));
      go('short'); s.press('enter'); ok('вопрос: ' + s.row(21), /изменения/.test(s.row(21))); s.press('esc'); ok('отказ сохраняет диск', !same(1, t2));
      const old = Buffer.from(img); s.press('s'); s.run(8000); ok('сохранение: ' + s.row(21), /Сохранено/.test(s.row(21)) && s.dirty === 0); let diff = new Set(); for (let i = 0; i < img.length; i += 512) if (old.compare(img, i, i + 512, i, i + 512)) diff.add(i / 512); ok('на карте изменились ровно 2 сектора', diff.size === 2, [...diff]);
      if (process.env.OUT) fs.writeFileSync(process.env.OUT + '/' + path.basename(f, '.img') + (sdhc ? '_hc' : '_sc') + '.img', img);
      s.poke(1, 5, x); card.cid = Buffer.alloc(16, 9); const w0 = card.writes; s.press('s'); s.run(2000); ok('чужая карта: ' + s.row(21), card.writes === w0 && /Другая/.test(s.row(21))); card.cid = Buffer.alloc(16, 1); ok('старый список убран', s.row(4) === ''); s.press('esc'); s.press('f11'); s.run(1500); }
    s.press('left'); go('short'); s.press('enter'); s.run(6000); const sh = trd.subarray(0, 100000); ok('короткий TRD: ' + s.row(21), !same(0, sh), same(0, sh)); s.poke(0, 1000, x); s.press('s'); s.run(1500); ok('за концом файла не пишет: ' + s.row(21), /короче/.test(s.row(21)));
    go('cut'); s.press('enter'); s.press('enter'); s.run(4000); ok('обрезанный SCL: ' + s.row(21), /испорчен/.test(s.row(21)) && s.nc[0] === 0, s.row(21)); go('big'); s.press('enter'); s.run(1000); ok('большой TRD: ' + s.row(21), /поместится/.test(s.row(21)));
    go('empty'); s.press('enter'); s.run(500); ok('пустая папка: ' + s.row(4), s.row(4) === '/ ..' || s.row(4) === '/..', s.text()); s.press('enter'); s.run(1500); ok('назад', go('rc26e'));
    ok('папка', go('Игры')); s.press('enter'); s.run(4000); if (sdhc) console.log(s.text()); if (f.includes('32')) for (let i = 0; i < 13; i++) s.press('pgdn'); if (sdhc) console.log(s.text());
    s.press('t'); s.run(50); ok('сброс в TR-DOS, меню закрыто', s.rst === 3 && !(s.ctl & 1));
  }
  { // разные .scl: есть boot, пустой, почти полный по местам и по каталогу, 128 файлов — против addBoot эмулятора
    const mk = (n, size, boot) => { const h = [...Buffer.from('SINCLAIR'), n], d = []; for (let i = 0; i < n; i++) { h.push(...Buffer.from(i === boot ? 'boot    B' : ('f' + i).padEnd(8) + 'C'), 0, 128, 0, 1, size); d.push(Buffer.alloc(size * 256, i + 1)); } return Buffer.concat([Buffer.from(h), ...d, Buffer.alloc(4)]); };
    const vol = (f) => { const c = Math.ceil(f.length / 2048), v = Buffer.alloc((65 + 32 + c * 4 + 8) * 512); v.set([0xeb, 0, 0x90]); v.writeUInt16LE(512, 11); v[13] = 4; v.writeUInt16LE(1, 14); v[16] = 1; v.writeUInt16LE(512, 17); v.writeUInt16LE(64, 22); v.write('FAT16   ', 54); v.writeUInt16LE(0xaa55, 510);
      for (let i = 0; i < c; i++) v.writeUInt16LE(i + 1 < c ? i + 3 : 0xffff, 512 + (i + 2) * 2); const d = 65 * 512; v.write('TEST    SCL', d); v[d + 11] = 32; v.writeUInt16LE(2, d + 26); v.writeUInt32LE(f.length, d + 28); f.copy(v, 97 * 512); return v; };
    for (const [name, f] of [['boot есть', mk(5, 9, 3)], ['пустой', mk(0, 0)], ['127 файлов', mk(127, 2)], ['128 файлов', mk(128, 2)], ['мало места', mk(10, 247)], ['нет места', mk(10, 253)], ['ровно полный', mk(12, 212)]]) {
      const w = Buffer.from(Disk.sclToTrd(f)); if (!Disk.hasBoot(w)) Disk.addBoot(w, RC);
      const s = new Svc(new Card(vol(f))); s.run(20); s.press('f11'); s.run(500); s.press('enter'); s.run(5000); const g = s.sram.subarray(0, 655360); let k = 0; while (k < 655360 && g[k] === w[k]) k++; ok('SCL, ' + name + ': ' + s.row(21), k === 655360, 'байт ' + k); } }
  { const s = new Svc(null); s.run(20); s.press('f11'); s.run(3000); ok('без карты: ' + s.row(21), /Нет SD/.test(s.row(21))); s.press('esc'); s.run(50); ok('Esc закрывает', !(s.ctl & 1)); }
  { const e = Buffer.alloc(1 << 20); e.set([0xeb, 0x76, 0x90, ...Buffer.from('EXFAT   ')]); e[510] = 0x55; e[511] = 0xaa; const s = new Svc(new Card(e)); s.run(20); s.press('f11'); s.run(3000); ok('exFAT: ' + s.row(21), /exFAT/.test(s.row(21))); }
  console.log(bad ? `ошибок: ${bad}` : 'всё верно'); process.exitCode = bad ? 1 : 0;
}
