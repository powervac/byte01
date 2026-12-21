// TZX tape images (https://worldofspectrum.net/TZXformat.html): Tape.fromTzx(bytes, name).
// Like the other formats, the tape becomes a list of moments (in 3.5 MHz T-states) at which the
// signal changes level; here also a list of the places where the tape stops by itself.
(function (root) {
'use strict';
const Tape = root.Tape;
const MS = 3500;                       // T-states in a millisecond
const LIMIT = 20e6;                    // edges: far more than any real tape

function fromTzx(data, name) {
  if (String.fromCharCode(...data.subarray(0, 7)) !== 'ZXTape!' || data[7] !== 0x1a) throw new Error('not a TZX file');
  const u8 = (o) => data[o];
  const u16 = (o) => data[o] | (data[o + 1] << 8);
  const u24 = (o) => u16(o) | (data[o + 2] << 16);
  const u32 = (o) => (u16(o) | (u16(o + 2) << 16)) >>> 0;

  // where each block starts and how long it is, so that jumps and loops can count blocks
  const list = [];
  for (let i = 10; i < data.length;) {
    const id = data[i++];
    let n;
    switch (id) {
      case 0x10: n = 4 + u16(i + 2); break;
      case 0x11: n = 18 + u24(i + 15); break;
      case 0x12: n = 4; break;
      case 0x13: n = 1 + 2 * u8(i); break;
      case 0x14: n = 10 + u24(i + 7); break;
      case 0x15: n = 8 + u24(i + 5); break;
      case 0x20: case 0x23: case 0x24: n = 2; break;
      case 0x21: case 0x30: n = 1 + u8(i); break;
      case 0x22: case 0x25: case 0x27: n = 0; break;
      case 0x26: n = 2 + 2 * u16(i); break;
      case 0x28: case 0x32: n = 2 + u16(i); break;
      case 0x31: n = 2 + u8(i + 1); break;
      case 0x33: n = 1 + 3 * u8(i); break;
      case 0x35: n = 20 + u32(i + 16); break;
      case 0x34: n = 8; break;
      case 0x40: n = 4 + u24(i + 1); break;
      case 0x5a: n = 9; break;
      default: n = 4 + u32(i);         // 0x18, 0x19, 0x2A, 0x2B and any later block start with their length
    }
    if (!(i + n <= data.length)) break; // a cut off file: play what is whole
    list.push({ id, at: i, end: i + n });
    i += n;
  }

  const edges = [], stops = [], blocks = [], marks = [];
  let t = 0;
  // Blocks for the list. Turbo loaders glue one block out of many pieces (tone, pulses, data), so a
  // new one begins only after a pause or with a leader tone of its own
  let fresh = true, title = '', mark = null;
  const begin = () => {
    if (!fresh && mark) return;
    fresh = false;
    mark = { t, end: 0, label: '', title };
    marks.push(mark); title = '';
  };
  const text = (o, n) => String.fromCharCode(...data.subarray(o, o + n)).replace(/[^\x20-\x7e]+/g, ' ').trim().slice(0, 40);
  const level = () => edges.length & 1;
  const toggle = () => { if (edges.length >= LIMIT) throw new Error('the tape is too long'); edges.push(t); };
  const pulse = (len) => { t += len; toggle(); };           // hold the level, then change it
  const setLevel = (v) => { if (level() !== v) toggle(); };
  // the last edge is finished by 1 ms of the new level, the rest of the pause is low
  const pause = (ms) => {
    if (mark) mark.end = t;
    if (!ms) return;
    fresh = true;
    t += MS; setLevel(0); t += (ms - 1) * MS;
    edges.push(t, t);                   // two edges at once change nothing, but keep the tape running to here
  };
  const bytes = (from, len, usedBits, zero, one) => {
    for (let k = 0; k < len; k++) {
      const bits = k === len - 1 ? usedBits : 8;
      for (let bit = 0; bit < bits; bit++) { const l = (data[from + k] << bit) & 0x80 ? one : zero; pulse(l); pulse(l); }
    }
  };
  const block = (from, len, pilot, count, sync1, sync2, zero, one, usedBits, ms) => {
    if (count) fresh = true;
    begin();
    const b = mark;
    for (let k = 0; k < count; k++) pulse(pilot);
    if (count) b.sync = t;
    if (sync1) pulse(sync1);
    if (sync2) pulse(sync2);
    bytes(from, len, usedBits, zero, one);
    if (len) {
      const d = data.subarray(from, from + len), near = (v, w) => Math.abs(v - w) <= w * 0.06;
      blocks.push(d);
      const rom = count > 1000 && usedBits === 8 && near(pilot, 2168) && near(zero, 855) && near(one, 1710);
      if (!b.data) { b.data = d; b.rom = rom && len > 1; b.label = rom ? Tape.describe(d) : `turbo data, ${len} bytes`; }
    }
    pause(ms);
  };

  // generalized data (0x19): its own alphabet of pulse shapes
  const generalized = (o) => {
    const ms = u16(o); o += 2;
    const totp = u32(o), npp = u8(o + 4), asp = u8(o + 5) || 256; o += 6;
    const totd = u32(o), npd = u8(o + 4), asd = u8(o + 5) || 256; o += 6;
    const alphabet = (count, max) => Array.from({ length: count }, () => {
      const s = { flags: u8(o), pulses: [] };
      for (let k = 0; k < max; k++) { const l = u16(o + 1 + 2 * k); if (!l) break; s.pulses.push(l); }
      o += 1 + 2 * max;
      return s;
    });
    // a symbol says what happens to the level where it starts: change, keep, force low or high
    const symbol = (s) => {
      if (!s) return;
      const how = s.flags & 3;
      if (how === 0) toggle(); else if (how >= 2) setLevel(how - 2);
      s.pulses.forEach((len, k) => { if (k) toggle(); t += len; });
    };
    if (totp) {
      const a = alphabet(asp, npp);
      for (let k = 0; k < totp; k++, o += 3) for (let r = u16(o + 1); r > 0; r--) symbol(a[u8(o)]);
    }
    if (totd) {
      const a = alphabet(asd, npd), width = Math.max(1, Math.ceil(Math.log2(asd)));
      for (let k = 0, bit = 0; k < totd; k++) {
        let v = 0;
        for (let j = 0; j < width; j++, bit++) v = (v << 1) | ((data[o + (bit >> 3)] >> (7 - (bit & 7))) & 1);
        symbol(a[v]);
      }
    }
    toggle();                            // close the last pulse
    pause(ms);
  };

  const calls = [];                      // blocks still to be called, and where to come back
  let loop = null, i = 0;
  for (let steps = 0; i < list.length && steps < 100000; steps++) {
    const { id, at: o, end } = list[i];
    let next = i + 1;
    if (id === 0x10) {
      const len = u16(o + 2);
      block(o + 4, len, 2168, data[o + 4] < 128 ? 8063 : 3223, 667, 735, 855, 1710, 8, u16(o));
    } else if (id === 0x11) {
      block(o + 18, u24(o + 15), u16(o), u16(o + 10), u16(o + 2), u16(o + 4), u16(o + 6), u16(o + 8), u8(o + 12) || 8, u16(o + 13));
    } else if (id === 0x12) {
      if (u16(o + 2) > 200) fresh = true;
      begin();
      for (let k = u16(o + 2); k > 0; k--) pulse(u16(o));
    } else if (id === 0x13) {
      begin();
      for (let k = 0; k < u8(o); k++) pulse(u16(o + 1 + 2 * k));
    } else if (id === 0x14) {
      block(o + 10, u24(o + 7), 0, 0, 0, 0, u16(o), u16(o + 2), u8(o + 4) || 8, u16(o + 5));
    } else if (id === 0x15) {            // direct recording: one bit is one sample of the signal
      begin();
      const per = u16(o), used = u8(o + 4) || 8, len = u24(o + 5);
      for (let k = 0; k < len; k++) {
        const bits = k === len - 1 ? used : 8;
        for (let bit = 0; bit < bits; bit++) { setLevel((data[o + 8 + k] >> (7 - bit)) & 1); t += per; }
      }
      pause(u16(o + 2));
    } else if (id === 0x18) {            // CSW recording: lengths of the pulses in samples
      if (u8(o + 9) !== 1) throw new Error('packed CSW blocks are not supported');
      begin();
      const ms = u16(o + 4), per = 3500000 / u24(o + 6);
      for (let k = o + 14; k < end;) {
        let n = data[k++];
        if (!n) { n = u32(k); k += 4; }
        pulse(n * per);
      }
      pause(ms);
    } else if (id === 0x19) {
      begin();
      generalized(o + 4);
    } else if (id === 0x20) {            // pause; zero = stop the tape
      if (u16(o)) pause(u16(o));
      else { pause(1000); stops.push({ t, only48: false }); }
    } else if (id === 0x21 || id === 0x30) {
      title = text(o + 1, u8(o));
    } else if (id === 0x23) {
      next = i + ((u16(o) << 16) >> 16);
      if (next === i || next < 0) break;
    } else if (id === 0x24) {
      loop = { back: i + 1, left: u16(o) };
    } else if (id === 0x25) {
      if (loop && --loop.left > 0) next = loop.back;
    } else if (id === 0x26) {
      const to = Array.from({ length: u16(o) }, (_, k) => i + ((u16(o + 2 + 2 * k) << 16) >> 16));
      if (to.length) { calls.push({ to, back: i + 1 }); next = to.shift(); }
    } else if (id === 0x27) {
      const c = calls[calls.length - 1];
      if (c) { if (c.to.length) next = c.to.shift(); else { next = c.back; calls.pop(); } }
    } else if (id === 0x2a) {            // stop here on a 48K machine
      stops.push({ t, only48: true });
    } else if (id === 0x2b) {
      setLevel(u8(o + 4) & 1);
    }                                    // the rest is text and descriptions
    i = next;
  }
  if (!edges.length) throw new Error('the TZX has nothing to play');
  // many files end without a pause: let the tape run on, so that the computer hears the last edge
  t += MS; setLevel(level() ^ 1); t += 100 * MS; edges.push(t, t);

  for (const k of marks) k.label = (k.title ? k.title + ' — ' : '') + (k.label || 'signal');
  const tape = Object.create(Tape.prototype);
  Object.assign(tape, { name, blocks, marks, edges: Float64Array.from(edges), length: t, stops, playing: false, pos: 0, startT: 0, autoStart: true });
  return tape;
}

Tape.fromTzx = fromTzx;
})(typeof window !== 'undefined' ? window : globalThis);
