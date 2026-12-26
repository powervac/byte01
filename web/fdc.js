// КР1818ВГ93 (WD1793) floppy controller for Байт-01 КВУ
// Disk image: flat array, geometry {cyl, heads, spt, ssize, first}
(function (root) {
'use strict';

class Disk {
  constructor(data, name) {
    this.name = name || 'disk';
    this.data = data;
    const n = data.length;
    if (/\.trd$/i.test(name) || n === 655360 || n === 640 * 1024) {
      this.spt = 16; this.ssize = 256; this.heads = 2; this.cyl = Math.ceil(n / (16 * 256 * 2));
    } else { // KDI / CP/M Байт-01: 5 x 1024, 2 sides, 80 cyl
      this.spt = 5; this.ssize = 1024; this.heads = 2; this.cyl = Math.ceil(n / (5 * 1024 * 2));
    }
    this.first = 1;
    this.dirty = false;
  }
  offset(c, h, s) {
    const si = s - this.first;
    if (c < 0 || c >= this.cyl || h >= this.heads || si < 0 || si >= this.spt) return -1;
    const off = ((c * this.heads + h) * this.spt + si) * this.ssize;
    if (off + this.ssize > this.data.length) return -1;
    return off;
  }
  // SCL (TR-DOS file archive) -> 640K TRD image: catalogue on track 0, files from track 1 sector 0
  static sclToTrd(scl) {
    const sig = String.fromCharCode(...scl.subarray(0, 8));
    if (sig !== 'SINCLAIR') throw new Error('not an SCL file (no SINCLAIR signature)');
    const n = scl[8];
    if (n > 128) throw new Error('more than 128 files in the SCL');
    const trd = new Uint8Array(655360);
    let data = 9 + n * 14, sec = 16;              // absolute sector number (16 = track 1, sector 0)
    for (let i = 0; i < n; i++) {
      const h = scl.subarray(9 + i * 14, 9 + i * 14 + 14), len = h[13] * 256;
      if (sec + h[13] > 2560) throw new Error('the files do not fit on a 640K disk');
      const e = i * 16;
      trd.set(h, e);                              // name(8) type(1) start(2) length(2) sectors(1)
      trd[e + 14] = sec & 15; trd[e + 15] = sec >> 4;
      trd.set(scl.subarray(data, data + len), sec * 256);
      data += len; sec += h[13];
    }
    const sys = 0x800;                            // track 0 sector 9
    trd[sys + 0xe1] = sec & 15; trd[sys + 0xe2] = sec >> 4;
    trd[sys + 0xe3] = 0x16;                       // 80 tracks, double sided
    trd[sys + 0xe4] = n;
    const free = 2560 - sec; trd[sys + 0xe5] = free & 255; trd[sys + 0xe6] = free >> 8;
    trd[sys + 0xe7] = 0x10;                       // TR-DOS id
    trd.fill(0x20, sys + 0xea, sys + 0xf3);
    trd[sys + 0xf4] = 0;                          // deleted files
    trd.set([...'SCL     '].map(c => c.charCodeAt(0)), sys + 0xf5);
    return trd;
  }
  // Is there a BASIC file «boot» — the one TR-DOS starts by itself
  static hasBoot(trd) {
    for (let e = 0; e < 2048 && trd[e]; e += 16)
      if (String.fromCharCode(...trd.subarray(e, e + 9)) === 'boot    B') return true;
    return false;
  }
  // Adds a file commander (given as SCL) to a disk without «boot»: its first file becomes «boot»,
  // the rest are added while there is room. Returns false if even the first one does not fit.
  static addBoot(trd, scl) {
    const sys = 0x800;
    let sec = trd[sys + 0xe1] + 16 * trd[sys + 0xe2], n = trd[sys + 0xe4], free = trd[sys + 0xe5] + 256 * trd[sys + 0xe6];
    let data = 9 + scl[8] * 14;
    for (let i = 0; i < scl[8]; i++) {
      const h = scl.slice(9 + i * 14, 23 + i * 14), size = h[13];
      if (i === 0) h.set([...'boot    B'].map(c => c.charCodeAt(0)));
      if (n < 128 && size <= free && sec + size <= trd.length / 256) {
        const e = n * 16;
        trd.set(h, e); trd[e + 14] = sec & 15; trd[e + 15] = sec >> 4;
        trd.set(scl.subarray(data, data + size * 256), sec * 256);
        sec += size; free -= size; n++;
      } else if (i === 0) return false;
      data += size * 256;
    }
    trd[sys + 0xe1] = sec & 15; trd[sys + 0xe2] = sec >> 4; trd[sys + 0xe4] = n;
    trd[sys + 0xe5] = free & 255; trd[sys + 0xe6] = free >> 8;
    return true;
  }
  sizeCode() { return { 128: 0, 256: 1, 512: 2, 1024: 3 }[this.ssize]; }
}

class FDC {
  constructor(machine) {
    this.m = machine;
    this.drives = [null, null];
    this.sound = null;               // DriveSound (drivesound.js) listens to what the drive does
    this.reset();
  }
  reset() {
    // after a reset the ВГ93 itself takes the head to track 0, at its slowest rate
    if (this.sound && this.cyl[this.drive]) this.sound.note(this.now(), 'seek', this.drive, this.cyl[this.drive], 0, 3);
    this.cmd = 0; this.track = 0; this.sector = 1; this.data = 0; this.status = 0;
    this.sys = 0; this.drive = 0; this.side = 0;
    this.cyl = [0, 0];
    this.buf = null; this.pos = 0; this.mode = 0; // 0 idle,1 read,2 write,3 readaddr,4 writetrack
    this.busyUntil = 0; this.dir = 1; this.intrq = false; this.lastIndex = 0;
    this.multi = false;
    this.missAt = 0;                 // a sector search that is going to fail: when it gives up
  }
  get disk() { return this.drives[this.drive]; }
  now() { return this.m.totalT(); }
  writeSys(v) { this.sys = v; this.drive = (v >> 3) & 1; this.side = (v >> 2) & 1; }
  // Beta Disk system register #FF (write): D0-D1 drive, D2 /RESET of ВГ93, D3 HLT, D4 /SIDE (0 = upper), D6 density
  writeBeta(v) {
    if (!(v & 4) && (this.sys & 4)) { this.mode = 0; this.buf = null; this.busyUntil = 0; this.missAt = 0; this.status = 0; this.intrq = false; }
    this.sys = v; this.drive = v & 3; this.side = (v & 0x10) ? 0 : 1;
  }
  // Beta Disk #FF (read): D7 INTRQ, D6 DRQ of ВГ93
  readBeta() {
    this.checkMiss();
    if (this.busyUntil && this.now() >= this.busyUntil) {
      this.busyUntil = 0;
      if (this.mode) this.status |= 0x02; else { this.status &= ~1; this.intrq = true; }
    }
    // nobody serves DRQ: the ВГ93 runs to the end of the field and stops with LOST DATA
    // (a byte takes 32 µs = 112 T at 250 kbit/s MFM; TR-DOS relies on this after READ ADDRESS)
    if ((this.mode === 1 || this.mode === 2 || this.mode === 3) && this.buf && this.now() - this.lastXfer > 112 * (this.buf.length - this.pos + 2))
      this.finish(this.mode === 3 ? 0 : 0x04);
    // WRITE TRACK whose first byte is not supplied within 3 byte times ends at once with LOST DATA
    if (this.mode === 4 && !this.wtBytes && this.now() - this.lastXfer > 112 * 3) this.finish(0x04);
    let v = 0x3f;
    if (this.intrq && !(this.type === 1 && this.busyUntil)) v |= 0x80;
    if (this.mode && (this.status & 0x02)) v |= 0x40;
    return v;
  }

  read(reg) {
    switch (reg) {
      case 0: return this.readStatus();
      case 1: return this.track;
      case 2: return this.sector;
      case 3:
        this.lastXfer = this.now();
        if ((this.mode === 1 || this.mode === 3) && this.buf) {
          this.data = this.buf[this.pos++];
          if (this.pos >= this.buf.length) this.endRead();
        }
        return this.data;
    }
  }
  write(reg, v) {
    switch (reg) {
      case 0: this.command(v); break;
      case 1: if (!(this.status & 1) || this.mode === 0) this.track = v; break;
      case 2: if (!(this.status & 1) || this.mode === 0) this.sector = v; break;
      case 3:
        this.lastXfer = this.now();
        this.data = v;
        if (this.mode === 2 && this.buf) {
          this.buf[this.pos++] = v;
          if (this.pos >= this.buf.length) this.endWrite();
        } else if (this.mode === 4) {
          if (!this.wtBytes && this.disk) {
            const d = this.disk, base = d.offset(this.wtCyl, this.wtSide, d.first);
            if (base >= 0) d.data.fill(0xe5, base, base + d.spt * d.ssize);
            d.dirty = true;
          }
          // the ID field (#F5 #FE, cylinder, side) is kept as written: TR-DOS formats side 1 with cylinder 1
          // and reads it back to find out whether the drive is double sided
          if (this.wtId === 2) { this.wtIdCyl = v; this.wtId = 3; }
          else if (this.wtId === 3) {
            const d = this.disk; if (d) (d.ids || (d.ids = new Map())).set(this.wtCyl * 2 + this.wtSide, [this.wtIdCyl, v]);
            this.wtId = 4;
          } else if (this.wtId < 2) this.wtId = v === 0xf5 ? 1 : this.wtId === 1 && v === 0xfe ? 2 : 0;
          this.wtBytes++;
          if (this.wtBytes > 6250 + 1000) this.finish(0);
        }
        break;
    }
  }
  readStatus() {
    this.checkMiss();
    this.intrq = false;
    let s = this.status;
    const d = this.disk;
    if (!d) s |= 0x80; // not ready
    if (this.type === 1) {
      s &= ~0x06;
      if (this.cyl[this.drive] === 0) s |= 0x04;
      // index pulse ~5 rps at 3.5 MHz
      if (d && (this.now() % 700000) < 14000) s |= 0x02;
      if (d && d.wp) s |= 0x40;
      if (this.busyUntil && this.now() >= this.busyUntil) { this.busyUntil = 0; s &= ~1; this.status &= ~1; }
    } else if (this.busyUntil && this.now() >= this.busyUntil) {
      // delayed start of a data transfer: DRQ appears after the "rotation" delay
      this.busyUntil = 0;
      if (this.mode) { this.status |= 0x02; s |= 0x02; }
      else { this.status &= ~1; s &= ~1; }
    }
    return s & 0xff;
  }
  finish(st) { this.status = st; this.mode = 0; this.buf = null; this.intrq = true; this.busyUntil = 0; this.missAt = 0; }
  // The sector is not on the disk: the ВГ93 stays BUSY while the disk turns and only then reports
  // RECORD NOT FOUND. TR-DOS waits to see BUSY first and hangs if the error comes at once
  miss() { this.status = 0x01; this.mode = 0; this.buf = null; this.missAt = this.now() + 700000; }
  checkMiss() {
    if (this.missAt && this.now() >= this.missAt) this.finish(0x10);
    if (this.mode === 4 && this.now() >= this.wtEnd) this.finish(0); // WRITE TRACK ends after one revolution
  }
  command(v) {
    this.lastXfer = this.now();
    if ((v & 0xf0) === 0xd0) { // force interrupt
      const wasBusy = this.status & 1;
      this.missAt = 0;
      this.mode = 0; this.buf = null; this.busyUntil = 0;
      this.type = 1;
      this.status = wasBusy ? (this.status & ~1) : 0;
      if (!wasBusy) this.status = 0;
      if (v & 8) this.intrq = true; // #D8: immediate interrupt, TR-DOS FORMAT waits for it
      return;
    }
    if (this.status & 1 && this.mode) return; // busy
    this.intrq = false; // writing a command clears INTRQ
    this.cmd = v;
    this.missAt = 0;
    const d = this.disk;
    if (!(v & 0x80)) { // type I
      this.type = 1;
      let cyl = this.cyl[this.drive];
      const from = cyl;
      const op = v >> 4;
      if (op === 0) { cyl = 0; this.track = 0; }
      else if (op === 1) { // seek to data reg
        cyl += this.data - this.track; this.track = this.data;
      } else {
        if (op >= 6) this.dir = -1; else if (op >= 4) this.dir = 1;
        cyl += this.dir;
        if (v & 0x10) this.track = (this.track + this.dir) & 0xff;
      }
      if (cyl < 0) cyl = 0; if (cyl > 85) cyl = 85;
      this.cyl[this.drive] = cyl;
      if (this.sound) this.sound.note(this.now(), 'seek', this.drive, from, cyl, v & 3);
      if (op === 0) this.track = 0;
      let st = 0x01; // busy briefly
      if (!d) st |= 0x80;
      if ((v & 4) && d && cyl !== this.track) st |= 0x10; // verify fail
      if (cyl === 0) st |= 0x04;
      if (v & 0x08) st |= 0x20; // head loaded
      this.status = st;
      this.busyUntil = this.now() + 3500 * 3;
      this.intrq = true;
      return;
    }
    this.type = 2;
    if (this.sound) this.sound.note(this.now(), 'data', this.drive);
    if (!d) { this.status = 0x80; return; }
    const cyl = this.cyl[this.drive];
    const side = this.side;
    const [idCyl, idSide] = (d.ids && d.ids.get(cyl * 2 + side)) || [cyl, side]; // what the track's ID fields say
    switch (v >> 5) {
      case 4: case 5: { // read sector / write sector
        const off = d.offset(cyl, side, this.sector);
        if (off < 0 || this.track !== idCyl) { this.miss(); return; }
        if ((v >> 5) === 4) {
          this.buf = d.data.subarray(off, off + d.ssize); this.mode = 1;
        } else {
          if (d.wp) { this.status = 0x40; return; }
          this.buf = d.data.subarray(off, off + d.ssize); this.mode = 2; d.dirty = true;
        }
        this.pos = 0;
        this.status = 0x03; // busy + DRQ
        return;
      }
      case 6: // read address (0xC0) / force interrupt handled above
        if ((v & 0xf0) === 0xc0) {
          const n = d.sizeCode();
          this.idx = ((this.idx || 0) % d.spt) + 1;
          this.buf = new Uint8Array([idCyl, idSide, this.idx, n, 0, 0]);
          this.pos = 0; this.mode = 3; this.status = 0x03;
          this.sector = idCyl;
        }
        return;
      case 7:
        if ((v & 0xf0) === 0xe0) { // read track - give gaps
          this.buf = new Uint8Array(6250).fill(0x4e); this.pos = 0; this.mode = 1; this.status = 0x03;
        } else { // write track (format) - accept bytes
          // the track is erased only once data actually comes (see write(3)): a WRITE TRACK
          // with no data ends with LOST DATA and leaves the disk as it was (TR-DOS probes with it)
          this.mode = 4; this.wtBytes = 0; this.wtId = 0; this.status = 0x03;
          this.wtCyl = cyl; this.wtSide = side;
          // finish after one revolution
          this.busyUntil = 0;
          this.wtEnd = this.now() + 700000;
        }
        return;
    }
  }
  endRead() {
    if (this.mode === 3) { this.finish(0); return; }
    if ((this.cmd & 0x10) && this.mode === 1) { // multi-sector
      const d = this.disk; this.sector++;
      const off = d.offset(this.cyl[this.drive], this.side, this.sector);
      if (off >= 0) { this.buf = d.data.subarray(off, off + d.ssize); this.pos = 0; return; }
      this.finish(0x10); return;
    }
    this.finish(0);
  }
  endWrite() {
    if (this.cmd & 0x10) {
      const d = this.disk; this.sector++;
      const off = d.offset(this.cyl[this.drive], this.side, this.sector);
      if (off >= 0) { this.buf = d.data.subarray(off, off + d.ssize); this.pos = 0; return; }
      this.finish(0x10); return;
    }
    this.finish(0);
  }
  tick() {
    this.checkMiss();
  }
}
root.FDC = FDC; root.Disk = Disk;
if (typeof module !== 'undefined') module.exports = { FDC, Disk };
})(typeof window !== 'undefined' ? window : globalThis);
