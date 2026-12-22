// Общая часть проверок: эмулятор в нужной модели и журнал выборок команд в единицах модели VHDL
globalThis.window = undefined;
const fs = require('fs'), path = require('path'), W = path.join(__dirname, '../../../web/');
require(W + 'z80.js'); Object.assign(globalThis, require(W + 'fdc.js'));
const { Byte01 } = require(W + 'byte01.js');
const rd = (n) => fs.readFileSync(W + 'roms/' + n);
function machine(m128, pent) {
  const m = new Byte01({ rom: rd('Byte01.rom'), lineProm: rd('DD9_RT5.rom'), frameProm: rd('DD10_RT5.rom'), pentProm: rd('DD11_RT5_pentagon.rom') });
  m.setPalette();
  m.trdosOn = false; m.soundDrive = m.covox = false;
  if (m128) m.setModel('byte128', { rom0: rd('byte128/128p-0.rom'), rom1: rd('byte128/128-1.rom'), dos: null });
  else m.setModel('byte', { rom: rd('byte/byte_dd72_dd73.rom'), dd66: rd('byte/dd66_rt5.bin'), dd71: rd('byte/dd71_rt7.bin'), dos: null });
  m.setPlis(!!pent); m.reset(false);
  // как на плате: #FE только при A0=0, A2=A4=A5=1; #1F читает джойстик (биты 5-7 = 0)
  const out = m.out.bind(m), inp = m.in.bind(m);
  m.out = (p, v) => { if (!(p & 1) && (p & 0x34) !== 0x34 && (p & 0x15) !== 4) return; out(p, v); };
  m.in = (p) => { if (m.dosActive && (p & 3) === 3) return inp(p); if (!(p & 1) && (p & 0x34) !== 0x34) return 0xff; const v = inp(p); return (p & 0x75) === 0x15 ? 0 : v; };
  return m;
}
// выборки команд: [точка от спада INT, адрес]; спад /MREQ приходит через полтакта после начала T1
function traceFetches(m, log) {
  // остановленный Z80 продолжает выбирать команды, эмулятор их не читает
  const step = m.cpu.step.bind(m.cpu);
  m.cpu.step = () => { const c = m.cpu; if (c.halted) log.push([m.frameBase * 2 + 2 * (c.tstates + m.wait(c.tstates, c.pc)) + 1, c.pc]); return step(); };
  const read = m.read.bind(m);
  m.read = (a) => { if (m.cpu.m1) log.push([m.frameBase * 2 + 2 * (m.cpu.tstates - 2) + 1, a]); return read(a); };
}
module.exports = { machine, traceFetches, W, fs };
