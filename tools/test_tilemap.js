// the tilemap of the Next in banks 5 and 7: node tools/test_tilemap.js
// Of bank 7 the hardware sees only the first 8K (page 14): both the map and the characters wrap there.
const assert = require('assert');
const { Next } = require('../web/next.js');

const W = 640, BANK5 = 5 * 16384, BANK7 = 7 * 16384;

// one row of the picture, drawn from nothing but what tileLine reads
function row(setup, y = 0) {
  const n = Object.create(Next.prototype);
  n.reg = new Uint8Array(256);
  n.reg[0x6b] = 0x82;                       // tilemap on, 40 columns, attributes in the map, 512 characters
  n.reg[0x4c] = 0x0f; n.reg[0x14] = 0xe3;
  n.clip = [null, null, null, [0, 159, 0, 255]];
  n.pal = Array.from({ length: 8 }, () => Uint16Array.from({ length: 256 }, (_, i) => i));  // colour = index
  n.ram = new Uint8Array(8 * 16384);
  setup(n.reg, n.ram);
  const out = new Int32Array(W).fill(-1);
  n.tileLine(y, out);
  return out;
}
// a character of one colour
const paint = (ram, at, colour) => ram.fill(colour * 0x11, at, at + 32);
// character number into cell 0 of the map (bit 8 goes into the attribute)
const put = (ram, at, tile) => { ram[at] = tile & 255; ram[at + 1] = tile >> 8; };

// characters in bank 7: number 300 lies past 8K, so it shows number 300 - 256
let out = row((reg, ram) => {
  reg[0x6e] = 0x00; reg[0x6f] = 0x80;
  put(ram, BANK5, 300);
  paint(ram, BANK7 + 44 * 32, 1);
  paint(ram, BANK7 + 300 * 32, 2);          // page 15: never read
});
assert.strictEqual(out[0], 1, 'bank 7: character 300 must show character 44');

// characters in bank 5: all 16K, number 300 is itself
out = row((reg, ram) => {
  reg[0x6e] = 0x80; reg[0x6f] = 0x00;
  put(ram, BANK7, 300);
  paint(ram, BANK5 + 44 * 32, 1);
  paint(ram, BANK5 + 300 * 32, 2);
});
assert.strictEqual(out[0], 2, 'bank 5: character 300 must show itself');

// the map in bank 7 wraps at 8K too: from #1F00, row 4 starts 320 bytes on, at #0040
out = row((reg, ram) => {
  reg[0x6e] = 0x80 | 0x1f; reg[0x6f] = 0x00;
  put(ram, BANK7 + 0x40, 1);
  put(ram, BANK7 + 0x2040, 2);
  paint(ram, BANK5 + 32, 1);
  paint(ram, BANK5 + 64, 2);
}, 32);
assert.strictEqual(out[0], 1, 'bank 7: the map must wrap at 8K');

console.log('tilemap: ok');
