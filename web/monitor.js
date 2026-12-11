// The shadow monitor: a debugger that sits «beside» the machine, like a hardware in-circuit one.
// It uses no memory or ports of the computer, so programs can't see it. Opening it stops the
// processor between two instructions; closing it lets the program go on.
(function (root) {
'use strict';
const h2 = (v) => (v & 255).toString(16).toUpperCase().padStart(2, '0');
const h4 = (v) => (v & 0xffff).toString(16).toUpperCase().padStart(4, '0');
// numbers are hex, with or without # or 0x
const parse = (s) => { s = String(s).trim().replace(/^(#|0x|\$)/i, ''); return /^[0-9a-f]{1,4}$/i.test(s) ? parseInt(s, 16) : null; };

const CSS = `
#mon { --line:#ffffff14; --mut:#8b95ad; --dim:#586178; --txt:#e8ebf4; --blue:#7aa2ff; --teal:#6ee7d2; --amber:#ffc66d; --red:#ff6b7a; --violet:#c9a0ff;
  position:fixed; inset:0; z-index:50; display:flex; flex-direction:column; color:var(--txt); outline:none;
  background:radial-gradient(900px 520px at 8% -8%, #26305a 0%, transparent 70%), radial-gradient(800px 500px at 105% 110%, #1c3a45 0%, transparent 70%), #0b0d13;
  font:13px/1.45 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Segoe UI", Roboto, sans-serif; -webkit-font-smoothing:antialiased; }
#mon[hidden] { display:none; }
#mon .mono, #mon input { font-family:"SF Mono", ui-monospace, "JetBrains Mono", "Cascadia Code", Menlo, Consolas, monospace; font-variant-ligatures:none; font-variant-numeric:tabular-nums; }

#mon .bar { display:flex; align-items:center; gap:8px; padding:12px 16px; border-bottom:1px solid var(--line); background:#ffffff06; backdrop-filter:blur(12px); white-space:nowrap; }
#mon h2 { margin:0 14px 0 0; font-size:15px; font-weight:650; letter-spacing:-.01em; display:flex; align-items:center; gap:10px; }
#mon h2::before { content:""; width:10px; height:10px; border-radius:3px; background:linear-gradient(135deg,var(--blue),var(--teal)); box-shadow:0 0 14px #7aa2ffaa; }
#mon button { background:#ffffff0b; color:var(--txt); border:1px solid var(--line); border-radius:9px; padding:7px 13px; font:inherit; font-weight:500; cursor:pointer; transition:background .15s, border-color .15s, transform .08s; }
#mon button:hover { background:#ffffff18; border-color:#ffffff2e; }
#mon button:active { transform:translateY(1px); }
#mon button.primary { background:linear-gradient(180deg,#6b97ff,#4a74ee); border-color:#8badff80; box-shadow:0 4px 16px #4a74ee55; }
#mon button.primary:hover { filter:brightness(1.08); }
#mon kbd { margin-left:8px; padding:1px 5px; border-radius:4px; background:#00000038; color:#cbd3e8; font:600 10px/14px inherit; font-family:inherit; display:inline-block; vertical-align:1px; }
#mon .why { margin-left:auto; min-width:0; overflow:hidden; text-overflow:ellipsis; padding:5px 14px; border-radius:999px; background:#ffc66d14; border:1px solid #ffc66d3d; color:var(--amber); font-weight:550; font-size:12px; }

#mon .grid { flex:1; min-height:0; display:grid; gap:12px; padding:12px;
  grid-template-columns:minmax(0,1.15fr) minmax(0,.9fr) minmax(0,.95fr);
  grid-template-rows:minmax(0,1fr) minmax(0,.72fr);
  grid-template-areas:"dis reg side" "mem mem scr"; }
#mon .card { min-width:0; min-height:0; display:flex; flex-direction:column; background:linear-gradient(180deg,#1a1f2eee,#141824ee); border:1px solid var(--line); border-radius:14px; padding:12px 14px; box-shadow:0 10px 30px #0005, inset 0 1px 0 #ffffff0a; }
#mon .dis { grid-area:dis; } #mon .regcard { grid-area:reg; overflow:auto; } #mon .memcard { grid-area:mem; } #mon .screen { grid-area:scr; }
#mon .side { grid-area:side; display:flex; flex-direction:column; gap:12px; min-height:0; }
#mon .bpcard { flex:1 1 0; overflow:auto; } #mon .stackcard { flex:1.15 1 0; }
#mon h3 { flex:none; margin:0 0 10px; display:flex; align-items:center; gap:8px; min-height:26px; font-size:10.5px; font-weight:700; letter-spacing:.12em; text-transform:uppercase; color:var(--mut); }
#mon h3 small { font-size:11.5px; font-weight:400; letter-spacing:0; text-transform:none; color:var(--dim); }
#mon h3 .tools { margin-left:auto; display:flex; gap:6px; text-transform:none; letter-spacing:0; }
#mon input, #mon select { background:#0a0c12; color:var(--txt); border:1px solid var(--line); border-radius:8px; padding:6px 9px; font-size:12px; outline:none; min-width:0; }
#mon select { font-family:inherit; }
#mon input::placeholder { color:var(--dim); }
#mon input:focus, #mon select:focus { border-color:var(--blue); box-shadow:0 0 0 3px #7aa2ff30; }
#mon h3 input { width:96px; padding:4px 9px; }
#mon h3 button { padding:3px 10px; font-size:12px; }

#mon .find { flex:none; margin-bottom:8px; }
#mon .find input { flex:1; text-transform:uppercase; }
#mon .find input::placeholder { text-transform:none; }
#mon .find button { padding:4px 10px; font-size:12px; }
#mon #monFound { color:var(--mut); font-size:12px; white-space:nowrap; }
#mon #monFound:empty { display:none; }
#mon #monCode { flex:1; min-height:0; overflow:hidden; margin:0 -6px; }
#mon .line { display:grid; grid-template-columns:18px 42px 96px 1fr; align-items:center; gap:10px; height:24px; padding:0 8px 0 4px; border-radius:7px; cursor:pointer; font-size:13px; white-space:nowrap; }
#mon .line:hover { background:#ffffff0a; }
#mon .line.sel { box-shadow:inset 0 0 0 1px #7aa2ff66; }
#mon .line.pc { background:linear-gradient(90deg,#4a74ee66,#4a74ee14); box-shadow:inset 3px 0 0 var(--blue); }
#mon .dot { width:10px; height:10px; border-radius:50%; margin:auto; border:1px solid transparent; }
#mon .line:hover .dot { border-color:#ff6b7a99; }
#mon .line.found { background:#ffc66d1f; }
#mon .line.found .adr { color:var(--amber); font-weight:700; }
#mon .line.bp .dot { background:var(--red); border-color:var(--red); box-shadow:0 0 10px var(--red); }
#mon .adr { color:var(--mut); } #mon .byt { color:var(--dim); font-size:11px; overflow:hidden; }
#mon .op { color:var(--blue); font-weight:600; display:inline-block; min-width:5ch; } #mon .num { color:var(--amber); } #mon .reg { color:var(--teal); } #mon .cc { color:var(--violet); }

#mon .regs { flex:1; display:grid; grid-template-columns:1fr 1fr; grid-auto-rows:minmax(30px,1fr); gap:6px; }
#mon .r { display:flex; align-items:center; gap:6px; padding:0 4px 0 11px; border-radius:9px; background:#0a0c12; border:1px solid var(--line); }
#mon .r:focus-within { border-color:var(--blue); }
#mon .r span { width:28px; color:var(--mut); font-weight:700; font-size:11px; }
#mon .r input { flex:1; width:0; border:0; background:none; box-shadow:none; text-align:right; font-size:16px; font-weight:550; letter-spacing:.04em; padding:2px 6px; }
#mon .r.changed { background:#ffc66d12; border-color:#ffc66d55; } #mon .r.changed input { color:var(--amber); }
#mon .flags { flex:none; display:grid; grid-template-columns:repeat(8,1fr); gap:5px; margin-top:8px; }
#mon .flags button { padding:5px 0; font-size:11px; font-weight:700; color:var(--dim); border-radius:7px; }
#mon .flags button.set { background:#6ee7d224; border-color:#6ee7d277; color:var(--teal); box-shadow:0 0 12px #6ee7d222; }
#mon .info { flex:none; display:flex; flex-wrap:wrap; gap:5px; margin-top:8px; }
#mon .info span { padding:2px 9px; border-radius:999px; background:#ffffff08; color:var(--mut); font-size:11.5px; white-space:nowrap; }
#mon .info b { color:var(--txt); font-weight:600; }

#mon .stack { flex:1; min-height:0; overflow:hidden; font-size:13px; }
#mon .stack div { display:grid; grid-template-columns:52px 1fr auto; align-items:center; height:23px; padding:0 9px; border-radius:7px; cursor:pointer; }
#mon .stack div:hover { background:#ffffff0d; }
#mon .stack div:first-child { background:#ffc66d14; }
#mon .stack span { color:var(--mut); } #mon .stack b { font-weight:550; letter-spacing:.04em; } #mon .stack small { color:var(--dim); font-size:10.5px; }

#mon .row { display:flex; gap:6px; align-items:center; }
#mon .bps { display:flex; flex-wrap:wrap; gap:6px; margin-top:10px; }
#mon .chip { display:inline-flex; align-items:center; gap:7px; padding:3px 5px 3px 11px; border-radius:999px; background:#ff6b7a1c; border:1px solid #ff6b7a55; font-size:12px; }
#mon .chip button { border:0; background:none; padding:0 5px; color:#ffa3ad; }
#mon .empty { color:var(--dim); font-size:12px; }

#mon .dump { flex:1; min-height:0; overflow:hidden; font-size:12.5px; }
#mon .dl { display:grid; grid-template-columns:48px repeat(8,minmax(0,1fr)) 10px repeat(8,minmax(0,1fr)) 142px; align-items:center; height:21px; border-radius:6px; padding:0 6px; }
#mon .dl:nth-child(even) { background:#ffffff05; }
#mon .dl i { font-style:normal; color:var(--mut); }
#mon .dl u { text-decoration:none; text-align:center; border-radius:4px; cursor:pointer; }
#mon .dl u:hover { background:#7aa2ff44; }
#mon .dl u.z { color:var(--dim); }
#mon .dl u.atpc { background:#4a74ee80; color:#fff; } #mon .dl u.atsp { background:#ffc66d3a; color:var(--amber); } #mon .dl u.athl { background:#6ee7d230; color:var(--teal); }
#mon .dl em { font-style:normal; color:#6ee7d2aa; text-align:right; white-space:pre; letter-spacing:.06em; }
#mon .poke { flex:none; margin-top:8px; }
#mon .line input { width:100%; height:21px; padding:0 7px; font-size:13px; text-transform:uppercase; border-color:var(--blue); }
#mon .dl u input { width:100%; height:19px; padding:0; text-align:center; font-size:12.5px; text-transform:uppercase; border-color:var(--blue); }
#mon .why.bad { background:#ff6b7a1c; border-color:#ff6b7a66; color:#ffa3ad; }
#mon .key { margin-left:auto; display:flex; gap:10px; font-size:11px; color:var(--dim); }
#mon .key s { text-decoration:none; display:flex; align-items:center; gap:5px; }
#mon .key s::before { content:""; width:9px; height:9px; border-radius:3px; background:var(--c); }

#mon .view { flex:1; min-height:0; position:relative; }
#mon .view img { position:absolute; inset:0; width:100%; height:100%; object-fit:contain; }

@media (max-width: 1040px) {
  #mon .grid { overflow:auto; grid-template-columns:minmax(0,1fr) minmax(0,1fr); grid-template-rows:520px 360px 300px; grid-template-areas:"dis reg" "mem mem" "side scr"; }
  #mon kbd, #mon h2 { display:none; }
}
`;

const HTML = `
<div class="bar">
  <h2>Shadow monitor</h2>
  <button class="primary" data-do="run">▶ Run<kbd>F9</kbd></button>
  <button data-do="step">Step<kbd>F7</kbd></button>
  <button data-do="over">Step over<kbd>F8</kbd></button>
  <button data-do="cursor" title="Run until the selected line">To cursor<kbd>F4</kbd></button>
  <button data-do="frame" title="Run to the next interrupt">Next frame</button>
  <div class="why"></div>
  <button data-do="run" title="Close and go on">✕<kbd>Esc</kbd></button>
</div>
<div class="grid">
  <section class="card dis">
    <h3>Disassembly <small>double-click to change</small><div class="tools"><input id="monGoto" placeholder="address" spellcheck="false"><button data-do="follow">Go to PC</button></div></h3>
    <div class="row find">
      <input id="monFind" placeholder="find:  LD A,*    CALL 3D*    LD A,3; LD (*),A" spellcheck="false" title="Search the whole memory for an instruction, or several in a row divided by «;». * stands for anything. Enter: next, Shift+Enter: previous">
      <button data-do="prev" title="Previous match (Shift+Enter)">▲</button><button data-do="next" title="Next match (Enter)">▼</button>
      <span id="monFound"></span>
    </div>
    <div id="monCode" class="mono"></div>
  </section>
  <section class="card regcard">
    <h3>Registers</h3><div class="regs" id="monRegs"></div><div class="flags mono" id="monFlags"></div><div class="info" id="monInfo"></div>
  </section>
  <div class="side">
    <section class="card bpcard"><h3>Breakpoints</h3>
      <div class="row">
        <select id="monType"><option value="x">execute at</option><option value="w">memory write</option><option value="r">memory read</option><option value="out">port OUT</option><option value="in">port IN</option></select>
        <input id="monAddr" placeholder="hex, e.g. 5800" spellcheck="false" style="flex:1">
        <button data-do="add">Add</button>
      </div>
      <div class="bps mono" id="monBps"></div>
    </section>
    <section class="card stackcard"><h3>Stack</h3><div class="stack mono" id="monStack"></div></section>
  </div>
  <section class="card memcard">
    <h3>Memory <small>click a byte to change it</small><span class="key"><s style="--c:#4a74ee">PC</s><s style="--c:#ffc66d">SP</s><s style="--c:#6ee7d2">HL</s></span>
      <div class="tools" style="margin-left:12px"><button data-do="up">▲</button><button data-do="down">▼</button><input id="monMem" placeholder="address" spellcheck="false"></div></h3>
    <div class="dump mono" id="monDump"></div>
    <div class="row poke"><input id="monPokeA" placeholder="address" style="width:96px"><input id="monPokeV" placeholder="bytes to write, e.g. 3E 07" style="flex:1"><button data-do="poke">Write</button></div>
  </section>
  <section class="card screen">
    <h3>Screen <small>drawn up to the beam</small></h3>
    <div class="view"><img id="monScr" alt="the screen of the computer"></div>
  </section>
</div>`;

const REGS = [
  ['AF', (c) => c.af, (c, v) => { c.af = v; }], ["AF'", (c) => (c.a_ << 8) | c.f_, (c, v) => { c.a_ = v >> 8; c.f_ = v & 255; }],
  ['BC', (c) => c.bc, (c, v) => { c.bc = v; }], ["BC'", (c) => (c.b_ << 8) | c.c_, (c, v) => { c.b_ = v >> 8; c.c_ = v & 255; }],
  ['DE', (c) => c.de, (c, v) => { c.de = v; }], ["DE'", (c) => (c.d_ << 8) | c.e_, (c, v) => { c.d_ = v >> 8; c.e_ = v & 255; }],
  ['HL', (c) => c.hl, (c, v) => { c.hl = v; }], ["HL'", (c) => (c.h_ << 8) | c.l_, (c, v) => { c.h_ = v >> 8; c.l_ = v & 255; }],
  ['IX', (c) => c.ix, (c, v) => { c.ix = v; }], ['IY', (c) => c.iy, (c, v) => { c.iy = v; }],
  ['SP', (c) => c.sp, (c, v) => { c.sp = v; }], ['PC', (c) => c.pc, (c, v) => { c.pc = v; c.halted = false; }],
];
const FLAGS = [['S', 0x80], ['Z', 0x40], ['5', 0x20], ['H', 0x10], ['3', 0x08], ['P/V', 0x04], ['N', 0x02], ['C', 0x01]];
const LINES = 60, LINE_H = 24, DUMP_H = 21;

// colour the parts of a mnemonic
function paint(text) {
  const sp = text.indexOf(' ');
  if (sp < 0) return `<span class="op">${text}</span>`;
  const op = text.slice(0, sp);
  const branch = /^(JP|JR|CALL|RET)$/.test(op);
  const rest = text.slice(sp + 1).replace(/#[0-9A-F]+|\b(NZ|NC|PO|PE|Z|C|P|M)\b(?=,|$)|\b(AF'?|BC|DE|HL|SP|IXH|IXL|IYH|IYL|IX|IY|[ABCDEHLIRF])\b|\b\d\b/g,
    (t, cc, reg) => (t[0] === '#' || /^\d$/.test(t) ? `<span class="num">${t}</span>` : cc && branch ? `<span class="cc">${t}</span>` : `<span class="reg">${t}</span>`));
  return `<span class="op">${op}</span> ${rest}`;
}

function createMonitor(m, hooks) {
  const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
  const box = document.createElement('div'); box.id = 'mon'; box.hidden = true; box.tabIndex = -1; box.innerHTML = HTML;
  document.body.appendChild(box);
  const $ = (id) => box.querySelector('#' + id);
  const read = (a) => m.read(a & 0xffff);
  let top = 0, sel = 0, memAt = 0x4000, before = {}, shown = [], dumpRows = 8, found = new Set();

  // the instructions that end right before address a: try to start a bit earlier and see what lands on it
  const prevAddr = (a) => {
    for (let back = 12; back > 0; back--) {
      let p = (a - back) & 0xffff, last = p, walked = 0;
      while (walked < back) { last = p; const n = root.disasm(read, p).len; walked += n; p = (p + n) & 0xffff; }
      if (walked === back) return last;
    }
    return (a - 1) & 0xffff;
  };

  function drawCode() {
    const el = $('monCode'), n = Math.max(8, Math.min(LINES, Math.floor(el.clientHeight / LINE_H)));
    let a = top, html = '';
    shown = [];
    for (let i = 0; i < n; i++) {
      const d = root.disasm(read, a);
      const bytes = Array.from({ length: d.len }, (_, k) => h2(read(a + k))).join(' ');
      const cls = (a === m.cpu.pc ? ' pc' : '') + (a === sel ? ' sel' : '') + (m.breaks.has(a) ? ' bp' : '') + (found.has(a) ? ' found' : '');
      html += `<div class="line${cls}" data-a="${a}"><div class="dot" title="Breakpoint"></div><span class="adr">${h4(a)}</span><span class="byt">${bytes}</span><span>${paint(d.text)}</span></div>`;
      shown.push(a);
      a = (a + d.len) & 0xffff;
    }
    el.innerHTML = html;
  }
  // keep PC on screen, a few lines below the top
  function follow() {
    sel = m.cpu.pc;
    const at = shown.indexOf(m.cpu.pc);
    if (at >= 2 && at < shown.length - 4) return;
    top = m.cpu.pc;
    for (let i = 0; i < 5; i++) top = prevAddr(top);
  }

  const say = (text) => { const w = box.querySelector('.why'); w.textContent = text; w.classList.add('bad'); };
  // write bytes and check that they stayed: ROM and protected memory don't change
  const store = (a, bytes) => {
    bytes.forEach((v, i) => m.write((a + i) & 0xffff, v));
    return bytes.every((v, i) => read(a + i) === v);
  };
  const readOnly = (a) => `#${h4(a)} is ROM or write-protected, it can't be changed`;
  // an input put in place of what is being edited; its keys don't reach the monitor
  function editor(place, value, onKey) {
    const input = document.createElement('input');
    input.className = 'mono'; input.value = value; input.spellcheck = false;
    place.replaceChildren(input);
    input.addEventListener('keydown', (e) => { e.stopPropagation(); onKey(e, input); });
    input.addEventListener('click', (e) => e.stopPropagation());
    input.focus(); input.select();
    return input;
  }
  // type a new instruction over the one at address a; Enter goes on to the next line
  function editLine(a) {
    sel = a;
    if (!shown.includes(a)) top = a;
    drawCode();
    const line = $('monCode').querySelector(`[data-a="${a}"]`);
    if (!line) return;
    const old = root.disasm(read, a).text;
    const input = editor(line.lastElementChild, old, (e) => {
      if (e.key === 'Escape') { drawCode(); box.focus(); return; }
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const r = root.assemble(input.value, a);
      if (r.error) { say(r.error); input.select(); return; }
      if (!store(a, r.bytes)) { say(readOnly(a)); return; }
      draw();
      const next = (a + r.bytes.length) & 0xffff;
      if (shown.indexOf(next) < 0 || shown.indexOf(next) > shown.length - 3) { top = (top + root.disasm(read, top).len) & 0xffff; drawCode(); }
      editLine(next);
    });
    input.addEventListener('blur', () => { if (input.isConnected) drawCode(); });
  }
  // change memory byte by byte: two hex digits write one and move to the next
  function editByte(a) {
    if (((a - memAt) & 0xffff) >= dumpRows * 16) memAt = (memAt + 16) & 0xffff;
    drawDump();
    const cell = $('monDump').querySelector(`[data-poke="${a}"]`);
    if (!cell) return;
    $('monPokeA').value = h4(a);
    const write = (text, then) => {
      const v = parse(text);
      if (v === null || v > 255) { say('a byte is one or two hex digits'); return; }
      if (!store(a, [v])) { say(readOnly(a)); return; }
      draw();
      if (then !== null) editByte((a + then) & 0xffff);
    };
    const input = editor(cell, h2(read(a)), (e) => {
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -16, ArrowDown: 16 }[e.key];
      if (e.key === 'Escape') { drawDump(); box.focus(); }
      else if (e.key === 'Enter') { e.preventDefault(); write(input.value, null); box.focus(); }
      else if (step) { e.preventDefault(); editByte((a + step) & 0xffff); }
    });
    input.maxLength = 2;
    input.addEventListener('input', () => { if (input.value.length === 2) write(input.value, 1); });
    input.addEventListener('blur', () => { if (input.isConnected) drawDump(); });
  }

  // all addresses where instructions fitting the pattern start, in the memory the processor sees now;
  // every line of a match is highlighted
  function search() {
    const want = root.sequence($('monFind').value), list = [];
    found = new Set();
    for (let a = 0; want.length && a < 0x10000; a++) {
      const lines = [];
      let at = a;
      for (const fits of want) {
        const d = root.disasm(read, at);
        if (!fits(d.text)) break;
        lines.push(at);
        at = (at + d.len) & 0xffff;
      }
      if (lines.length < want.length) continue;
      list.push(a);
      for (const line of lines) found.add(line);
    }
    return list;
  }
  // go to the match after (dir = 1) or before (dir = -1) the selected line; from = start with it
  function find(dir, from) {
    const list = search();
    if (!list.length) {
      $('monFound').textContent = $('monFind').value.trim() ? 'not found' : '';
      drawCode(); return;
    }
    let i;
    if (dir > 0) { i = list.findIndex((a) => (from ? a >= sel : a > sel)); if (i < 0) i = 0; }
    else { i = list.length - 1; while (i >= 0 && list[i] >= sel) i--; if (i < 0) i = list.length - 1; }
    sel = list[i];
    top = sel;
    for (let k = 0; k < 4; k++) top = prevAddr(top);
    drawCode();
    // the code above may be read so that it swallows the match: then start right from it
    if (!shown.slice(0, -1).includes(sel)) { top = sel; drawCode(); }
    $('monFound').textContent = `${i + 1} of ${list.length}`;
  }

  function drawRegs() {
    const c = m.cpu;
    const now = {};
    for (const [name, get] of REGS) now[name] = h4(get(c));
    const field = (name, v) => `<label class="r${before[name] !== undefined && before[name] !== v ? ' changed' : ''}"><span>${name}</span><input class="mono" data-reg="${name}" value="${v}" maxlength="5" spellcheck="false"></label>`;
    $('monRegs').innerHTML = REGS.map(([name]) => field(name, now[name])).join('');
    $('monFlags').innerHTML = FLAGS.map(([n, bit]) => `<button data-flag="${bit}" class="${c.f & bit ? 'set' : ''}" title="Click to change">${n}</button>`).join('');
    const line = Math.floor(c.tstates / (m.next ? m.info.lineT * m.next.mult : m.lineT));
    const paging = m.next ? `8K pages ${Array.from(m.next.mmu).join(' ')} · ${3.5 * m.next.mult} MHz`
      : m.model === 'byte128' ? `#7FFD = ${h2(m.p7ffd)}${m.dosActive ? ' · TR-DOS ROM' : ''}`
      : `#F0 = ${h2(m.config)}${m.port7ffd ? ' · #7FFD = ' + h2(m.p7ffd) : ''}${m.dosActive || m.trdosActive ? ' · TR-DOS' : ''}`;
    const chip = (t) => `<span>${t}</span>`;
    $('monInfo').innerHTML = [`I <b>${h2(c.i)}</b>`, `R <b>${h2(c.r)}</b>`, `IM <b>${c.im}</b>`, `interrupts <b>${c.iff1 ? 'on' : 'off'}</b>`]
      .concat(c.halted ? ['<b>HALT</b>'] : [], [`T-state <b>${c.tstates}</b> / ${m.frameT}`, `TV line <b>${line}</b>`], paging.split(' · ')).map(chip).join('');
    before = now;
  }
  function drawStack() {
    const n = Math.max(3, Math.floor($('monStack').clientHeight / 23));
    let html = '';
    for (let i = 0; i < n; i++) {
      const a = (m.cpu.sp + i * 2) & 0xffff, v = read(a) | (read(a + 1) << 8);
      html += `<div data-goto="${v}" title="Show the code at this address"><span>${h4(a)}</span><b>${h4(v)}</b><small>${i ? 'SP+' + i * 2 : 'SP'}</small></div>`;
    }
    $('monStack').innerHTML = html;
  }
  function drawDump() {
    const c = m.cpu, el = $('monDump');
    dumpRows = Math.max(4, Math.floor(el.clientHeight / DUMP_H));
    let html = '';
    for (let row = 0; row < dumpRows; row++) {
      const a = (memAt + row * 16) & 0xffff;
      let hex = '', chars = '';
      for (let k = 0; k < 16; k++) {
        const at = (a + k) & 0xffff, v = read(at);
        const mark = at === c.pc ? 'atpc' : at === c.sp ? 'atsp' : at === c.hl ? 'athl' : v ? '' : 'z';
        hex += (k === 8 ? '<span></span>' : '') + `<u class="${mark}" data-poke="${at}">${h2(v)}</u>`;
        chars += v >= 32 && v < 127 ? String.fromCharCode(v).replace(/[&<>]/g, (x) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[x])) : '·';
      }
      html += `<div class="dl"><i>${h4(a)}</i>${hex}<em>${chars}</em></div>`;
    }
    el.innerHTML = html;
  }
  function drawBreaks() {
    const names = { r: 'read', w: 'write', in: 'IN', out: 'OUT' };
    const chips = [...m.breaks].sort((a, b) => a - b).map((a) => `<span class="chip">exec ${h4(a)}<button data-del="x:${a}">✕</button></span>`)
      .concat(m.watches.map((w, i) => `<span class="chip">${names[w.type]} ${w.addr < 256 && (w.type === 'in' || w.type === 'out') ? h2(w.addr) : h4(w.addr)}<button data-del="w:${i}">✕</button></span>`));
    $('monBps').innerHTML = chips.join('') || '<span class="empty">None yet. Click the dot beside a line of code, or add one above.</span>';
  }
  // the 256×192 picture with a narrow strip of border: the whole raster would be too small to read
  function paperRect() {
    let x0 = m.W, x1 = 0, y0 = m.H, y1 = 0, win = 0;
    for (let k = 0; k < m.HP * 2; k++) {
      const j = k % m.HP, e = m.jEv[j];
      if (e & 1) win = (e & 8) ? 0 : 1;
      const x = m.xOf[j];
      if (k >= m.HP && win && x >= 0) { x0 = Math.min(x0, x * 2); x1 = Math.max(x1, x * 2 + 2); }
    }
    for (let n = 0; n < m.NL; n++) {
      const row = m.rowOf[n];
      if (row >= 0 && (m.frameProm[m.vcnt[n]] & 0x20)) { y0 = Math.min(y0, row); y1 = Math.max(y1, row + 1); }
    }
    x0 = Math.max(0, x0 - 32); x1 = Math.min(m.W, x1 + 32);
    y0 = Math.max(0, y0 - 16); y1 = Math.min(m.H, y1 + 16);
    return [x0, y0, x1 - x0, y1 - y0];
  }
  // shown as an ordinary picture: a canvas that is drawn only once can come up blank in the app window
  function drawScreen() {
    m.renderTo(m.cpu.tstates);
    const cv = document.createElement('canvas'), [x, y, w, h] = paperRect();
    const tmp = document.createElement('canvas'); tmp.width = m.W; tmp.height = m.H;
    tmp.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(m.fb.slice().buffer), m.W, m.H), 0, 0);
    // the raster has two canvas pixels per dot across and one line per TV line
    cv.width = w; cv.height = h * 2;
    const g = cv.getContext('2d'); g.imageSmoothingEnabled = false; g.drawImage(tmp, x, y, w, h, 0, 0, w, h * 2);
    $('monScr').src = cv.toDataURL();
  }
  function draw() {
    if (found.size) search();                   // the memory may have changed
    box.querySelector('.why').classList.remove('bad');
    box.querySelector('.why').textContent = '❚❚ Stopped' + (m.brk && m.brk !== 'stopped' ? ': ' + m.brk : '');
    drawRegs(); drawBreaks(); drawStack(); drawCode(); drawDump(); drawScreen();
  }

  function open() {
    if (!m.brk) m.stop('stopped');
    const first = box.hidden;
    box.hidden = false;
    if (first) hooks.onOpen();
    shown = []; draw(); follow(); draw();
    box.focus();
  }
  function close() { box.hidden = true; hooks.onClose(); }
  function run(until) {
    if (until !== undefined) m.tempBreak = until;
    m.resume();
    close();
  }
  const actions = {
    next: () => find(1),
    prev: () => find(-1),
    run: () => run(),
    step: () => { m.stepInstr(); m.brk = 'stopped'; follow(); draw(); },
    over: () => {
      const d = root.disasm(read, m.cpu.pc);
      if (d.over) run((m.cpu.pc + d.len) & 0xffff); else actions.step();
    },
    cursor: () => run(sel),
    // to the start of the next frame, where the interrupt comes
    frame: () => { const f = m.frames; while (m.frames === f) m.stepInstr(); m.brk = 'stopped'; follow(); draw(); },
    follow: () => { shown = []; follow(); draw(); },
    add: () => {
      const type = $('monType').value, a = parse($('monAddr').value);
      if (a === null) { $('monAddr').focus(); return; }
      if (type === 'x') m.breaks.add(a);
      else if (!m.watches.some((w) => w.type === type && w.addr === a)) m.setWatches([...m.watches, { type, addr: a }]);
      $('monAddr').value = ''; draw();
    },
    up: () => { memAt = (memAt - dumpRows * 16) & 0xffff; drawDump(); },
    down: () => { memAt = (memAt + dumpRows * 16) & 0xffff; drawDump(); },
    poke: () => {
      let a = parse($('monPokeA').value);
      const bytes = $('monPokeV').value.trim().split(/[\s,]+/).map(parse);
      if (a === null || bytes.some((v) => v === null || v > 255)) { $('monPokeV').focus(); return; }
      const ok = store(a, bytes);
      draw();
      if (!ok) say(readOnly(a));
    },
  };

  box.addEventListener('click', (e) => {
    const t = e.target.closest('[data-do],[data-flag],[data-del],[data-goto],[data-poke],.line');
    if (!t) return;
    if (t.dataset.do) actions[t.dataset.do]();
    else if (t.dataset.flag) { m.cpu.f ^= +t.dataset.flag; draw(); }
    else if (t.dataset.del) {
      const [kind, v] = t.dataset.del.split(':');
      if (kind === 'x') m.breaks.delete(+v); else m.setWatches(m.watches.filter((_, i) => i !== +v));
      draw();
    } else if (t.dataset.goto !== undefined) { top = sel = +t.dataset.goto; drawCode(); }
    else if (t.dataset.poke !== undefined) editByte(+t.dataset.poke);
    else {
      const a = +t.dataset.a;
      if (e.target.classList.contains('dot')) { if (!m.breaks.delete(a)) m.breaks.add(a); drawBreaks(); }
      else if (e.detail >= 2) { editLine(a); return; }
      sel = a; drawCode();
    }
  });
  box.addEventListener('change', (e) => {
    const name = e.target.dataset.reg;
    if (!name) return;
    const v = parse(e.target.value);
    if (v !== null) REGS.find((r) => r[0] === name)[2](m.cpu, v);
    draw();
  });
  const onEnter = (id, f) => $(id).addEventListener('keydown', (e) => { if (e.key === 'Enter') f(); });
  onEnter('monGoto', () => { const a = parse($('monGoto').value); if (a !== null) { top = sel = a; drawCode(); } });
  onEnter('monMem', () => { const a = parse($('monMem').value); if (a !== null) { memAt = a; drawDump(); } });
  onEnter('monAddr', actions.add);
  let asked = '';                             // a new pattern starts from the selected line itself
  $('monFind').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    const v = $('monFind').value;
    find(e.shiftKey ? -1 : 1, v !== asked);
    asked = v;
  });
  $('monFind').addEventListener('input', () => { found = new Set(); $('monFound').textContent = ''; drawCode(); });
  onEnter('monPokeV', actions.poke);
  const scroll = (lines) => {
    for (let i = 0; i < Math.abs(lines); i++) top = lines < 0 ? prevAddr(top) : (top + root.disasm(read, top).len) & 0xffff;
    drawCode();
  };
  let wheel = 0;
  $('monCode').addEventListener('wheel', (e) => {
    e.preventDefault();
    wheel += e.deltaY;
    const lines = Math.trunc(wheel / LINE_H);
    if (lines) { wheel -= lines * LINE_H; scroll(Math.max(-10, Math.min(10, lines))); }
  }, { passive: false });
  // the wheel and the touchpad move the memory by whole rows of 16 bytes
  let memWheel = 0;
  $('monDump').addEventListener('wheel', (e) => {
    e.preventDefault();
    memWheel += e.deltaMode === 1 ? e.deltaY * DUMP_H : e.deltaY;    // some mice count in lines
    const rows = Math.trunc(memWheel / DUMP_H);
    if (rows) { memWheel -= rows * DUMP_H; memAt = (memAt + rows * 16) & 0xffff; drawDump(); }
  }, { passive: false });
  window.addEventListener('keydown', (e) => {
    if (box.hidden) return;
    const typing = e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT';
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyF') { e.preventDefault(); $('monFind').focus(); $('monFind').select(); return; }
    const key = { F9: 'run', Escape: 'run', F7: 'step', F8: 'over', F4: 'cursor' }[e.key];
    if (key) { e.preventDefault(); actions[key](); return; }
    if (typing) return;
    if (e.key === 'Enter') { e.preventDefault(); editLine(sel); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      sel = e.key === 'ArrowDown' ? (sel + root.disasm(read, sel).len) & 0xffff : prevAddr(sel);
      const at = shown.indexOf(sel);
      if (at < 0 || at > shown.length - 2) scroll(e.key === 'ArrowDown' ? 1 : -1); else drawCode();
    }
  });
  window.addEventListener('resize', () => { if (!box.hidden) { drawStack(); drawCode(); drawDump(); } });

  return { open, get isOpen() { return !box.hidden; } };
}

root.createMonitor = createMonitor;
})(window);
