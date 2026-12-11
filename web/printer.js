// A dot matrix printer of the Epson kind on the КР580ВВ55 of «Байт-01»: port A #10 (bit 7: the
// printer is ready), port B #30 (data), port C #50 (bit 1: strobe, active low), control #70.
// The wiring and the character codes are taken from the PRINTER driver on the CP/M games disk.
// The paper is a list of marks: dots of the print head and printed characters, in units of
// 1/240 inch across and 1/216 inch down. Drawing them is the page's job (ui.js).
(function (root) {
'use strict';

const WIDTH = 1920;                 // 8 inches
const PIN = 3;                      // the pins of the head are 1/72 inch apart
const LIMIT = 36000;                // the roll kept on screen: about 4 m

// 8-bit codes: Russian letters as in ISO 8859-5, which the driver sends
function charOf(b) {
  if (b >= 0x20 && b < 0x7f) return String.fromCharCode(b);
  if (b >= 0xb0 && b <= 0xef) return String.fromCharCode(0x410 + b - 0xb0);
  if (b === 0xa1) return 'Ё';
  if (b === 0xf1) return 'ё';
  return '·';
}

class Printer {
  constructor() { this.c = 0; this.data = 0; this.printed = 0; this.clear(); }
  // the computer was reset: so is the ВВ55, its outputs drop without a strobe. The paper stays
  restart() { this.c = 0; this.reset(); }

  // ---- the port ----
  // ready while the strobe is high; during the strobe it answers that the byte is taken
  read() { return this.c & 2 ? 0xff : 0x7f; }
  write(reg, v) {
    if (reg === 1) this.data = v;
    else if (reg === 2) this.setC(v);
    else if (reg === 3) {
      if (v & 0x80) this.c = 0;                        // mode word: the outputs drop, nothing is printed
      else { const bit = 1 << ((v >> 1) & 7); this.setC(v & 1 ? this.c | bit : this.c & ~bit); }
    }
  }
  setC(v) {
    const strobe = (this.c & 2) && !(v & 2);
    this.c = v;
    if (strobe) this.byte(this.data);
  }

  // ---- the printer ----
  clear() {
    this.marks = [];                // [x, y] a dot, [x, y, char, width, bold] a character
    this.height = 0;                // how far down anything is printed
    this.x = 0; this.y = 0;
    this.redraw = (this.redraw || 0) + 1;              // the marks drawn so far are gone
    this.reset();
  }
  // the printer's own settings, as after ESC @
  reset() {
    this.spacing = 36;              // line feed: 1/6 inch
    this.pitch = 24;                // 10 characters per inch
    this.bold = false; this.wide = false;
    this.parser = this.parse(); this.parser.next();
  }
  byte(b) { this.parser.next(b); }

  mark(m, bottom) {
    this.marks.push(m);
    this.printed++;                                    // only grows: tells the page that something new is on paper
    if (bottom > this.height) this.height = bottom;
    if (this.height > LIMIT) this.trim(LIMIT / 2);
  }
  trim(cut) {
    this.marks = this.marks.filter((m) => m[1] >= cut).map((m) => { m[1] -= cut; return m; });
    this.height -= cut; this.y -= cut; this.redraw++;
  }
  text(b) {
    const w = this.pitch * (this.wide ? 2 : 1);
    if (this.x + w > WIDTH) { this.x = 0; this.y += this.spacing; }
    if (b !== 0x20) this.mark([this.x, this.y, charOf(b), w, this.bold], this.y + 9 * PIN);
    this.x += w;
  }

  // takes the bytes one by one: b = yield
  *parse() {
    for (;;) {
      const b = yield;
      if (b === 0x0d) this.x = 0;
      else if (b === 0x0a) { this.x = 0; this.y += this.spacing; } // as in ESC/P: back to the margin
      else if (b === 0x0c) { this.x = 0; this.y += 11 * 216 - (this.y % (11 * 216)); } // next sheet
      else if (b === 0x08) this.x = Math.max(0, this.x - this.pitch);
      else if (b === 0x09) this.x = Math.min(WIDTH, (Math.floor(this.x / (8 * this.pitch)) + 1) * 8 * this.pitch);
      else if (b === 0x0f) this.pitch = 14;                           // condensed
      else if (b === 0x12) this.pitch = 24;
      else if (b === 0x0e) this.wide = true;
      else if (b === 0x14) this.wide = false;
      else if (b === 0x1b) yield* this.escape(yield);
      else if (b >= 0x20 && b !== 0x7f) this.text(b);
    }
  }
  *escape(cmd) {
    const c = String.fromCharCode(cmd);
    if (c === '@') { const x = this.x; this.spacing = 36; this.pitch = 24; this.bold = false; this.wide = false; this.x = x; }
    else if (c === 'A') this.spacing = (yield) * 3;                   // n/72 inch
    else if (c === '3') this.spacing = yield;                         // n/216 inch
    else if (c === '0') this.spacing = 27;
    else if (c === '1') this.spacing = 21;
    else if (c === '2') this.spacing = 36;
    else if (c === 'J') this.y += yield;
    else if (c === 'E' || c === 'G') this.bold = true;
    else if (c === 'F' || c === 'H') this.bold = false;
    else if (c === 'P') this.pitch = 24;
    else if (c === 'M') this.pitch = 20;
    else if (c === 'W') this.wide = !!((yield) & 1);
    else if (c === 'K') yield* this.graphics(4);                      // 60 dots per inch
    else if (c === 'L' || c === 'Y') yield* this.graphics(2);         // 120
    else if (c === 'Z') yield* this.graphics(1);                      // 240
    else if (c === '*') { const mode = yield; yield* this.graphics([4, 2, 2, 1, 3, 3.33, 2.67][mode] || 4); }
    else if (c === 'C') { if ((yield) === 0) yield; }                 // page length
    else if (c === 'D' || c === 'B') { while (yield) { /* tab stops, ended by 0 */ } }
    else if ('!-NQRSUlxkrjpat '.includes(c)) yield;                   // other settings with one byte
  }
  // ESC K n1 n2, then n1+256*n2 columns of 8 dots, the top one is bit 7
  *graphics(step) {
    let n = yield;
    n += 256 * (yield);
    for (let i = 0; i < n; i++) {
      const col = yield;
      for (let pin = 0; pin < 8; pin++)
        if (col & (0x80 >> pin) && this.x < WIDTH) this.mark([this.x, this.y + pin * PIN], this.y + (pin + 1) * PIN);
      this.x += step;
    }
  }
}

root.Printer = Printer;
if (typeof module !== 'undefined') module.exports = { Printer, WIDTH };
})(typeof window !== 'undefined' ? window : globalThis);
