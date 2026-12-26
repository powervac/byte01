'use strict';
(async function () {
  const $ = (id) => document.getElementById(id);
  const get = async (u) => new Uint8Array(await (await fetch(u)).arrayBuffer());
  const [rom, lineProm, frameProm, pentProm] = await Promise.all(['roms/Byte01.rom', 'roms/DD9_RT5.rom', 'roms/DD10_RT5.rom', 'roms/DD11_RT5_pentagon.rom'].map(get));
  const m = new Byte01({ rom, lineProm, frameProm, pentProm });
  m.setPalette();
  window.machine = m;

  const DISKS = [
    ['', '— empty —'],
    ['cpm_sys.kdi', 'CP/M system disk + TR-DOS 5.01'],
    ['trdos504.kdi', 'System disk with TR-DOS 5.04'],
    ['cpm_games1.kdi', 'CP/M games #1'],
    ['cpm_games2.kdi', 'CP/M games #2'],
    ['biblio.kdi', 'Library program'],
    ['wordstar.kdi', 'Wordstar'],
    ['byte01.trd', 'TR-DOS: Byte-01 programs (TRD)'],
  ];
  for (const sel of [$('selA'), $('selB')]) for (const [v, t] of DISKS) sel.add(new Option(t, v));

  // system disks that carry TR-DOS (loaded via menu item 2); the last one chosen for A: is used
  // by «Сброс в TR-DOS» and by the TRD/SCL autostart
  const SYS_DISKS = ['cpm_sys.kdi', 'trdos504.kdi'];
  let sysDiskName = 'trdos504.kdi';            // TR-DOS 5.04 by default: 5.01 has many more bugs
  // disks opened from files, by the value of their list option; the Disk object is kept, so
  // choosing it again brings it back with everything written to it
  const userDisks = new Map();
  const ownDos = () => sysDiskName === 'trdos504.kdi' ? 'kvu504' : 'kvu';  // value in the TR-DOS list
  let commander = null;                          // Real Commander 2.6e, loaded when first needed
  // name is a built-in image, a userDisks key, or (with data) the name of an opened file
  const insert = async (drv, name, data) => {
    if (!name) { m.fdc.drives[drv] = null; return; }
    const user = userDisks.get(name);
    let disk = user && user.disk;
    const origName = user ? user.origName : name;
    if (drv === 0 && SYS_DISKS.includes(name)) {
      sysDiskName = name;                        // it also decides the TR-DOS version of «Байт-01»
      if (m.model === 'byte01' && !m.beta) $('selDos').value = ownDos();
    }
    if (!disk) {
      if (!data) data = await get('disks/' + name);
      else data = new Uint8Array(data);
      if (/\.scl$/i.test(name)) {
        try { data = Disk.sclToTrd(data); } catch (e) { alert(name + ': ' + e.message); return; }
        // an SCL without «boot» gets Real Commander, so that there is something to start it with
        if (!Disk.hasBoot(data)) {
          commander = commander || await get('disks/rc26e.scl');
          Disk.addBoot(data, commander);
        }
        name = name.replace(/\.scl$/i, '.trd');
      }
      disk = new Disk(data, name);
    }
    m.fdc.drives[drv] = disk;
    // TRD/SCL in A: start TR-DOS right away (it lives on the system disk, Байт-01 has no TR-DOS ROM)
    if (drv === 0 && /\.(trd|scl)$/i.test(origName) && $('cAutoTrdos').checked && m.beta) m.resetTrdos();
    if (drv === 0 && /\.(trd|scl)$/i.test(origName) && $('cAutoTrdos').checked && m.model === 'byte01' && !m.beta) {
      const sys = new Disk(await get('disks/' + sysDiskName), sysDiskName);
      m.bootTrdos(sys, disk, () => { $('status').textContent = 'TR-DOS started (' + sysDiskName + '), disk ' + disk.name + ' in A:'; scr.focus(); });
    }
    return disk;
  };
  // insert a disk from a file and add it to the drive's list
  const insertFile = async (drv, sel, name, buf) => {
    const disk = await insert(drv, name, buf);
    if (!disk) return;
    const key = 'user:' + userDisks.size;
    userDisks.set(key, { disk, origName: name });
    sel.add(new Option(name, key));
    sel.value = key;
  };
  $('selA').onchange = () => insert(0, $('selA').value);
  $('selB').onchange = () => insert(1, $('selB').value);
  const DISK_FILE = /\.(kdi|trd|scl|img)$/i, ANY_FILE = /\.(kdi|trd|scl|img|tap|tzx|wav|sna|z80|nex|nxs)$/i;
  // A list to click on (the desktop app has no prompt()). Resolves to the index, or -1 if closed.
  const choose = (title, names) => new Promise((done) => {
    const box = $('chooser');
    $('chooserTitle').textContent = title;
    $('chooserList').replaceChildren(...names.map((name, i) => {
      const b = document.createElement('button');
      b.textContent = name; b.onclick = () => box.close(String(i));
      return b;
    }));
    box.returnValue = '';
    box.onclose = () => done(box.returnValue === '' ? -1 : Number(box.returnValue));
    box.showModal();
  });
  // The file to load out of a ZIP: the only suitable one, or the one the user picks.
  // Returns { name, dir, buf }, or null if there is nothing to load.
  // onFound gets the list of the suitable files and the picked one.
  const unzip = async (zipName, buf, wanted, onFound) => {
    try {
      const found = zipEntries(new Uint8Array(buf)).filter(e => wanted.test(e.name))
        .sort((a, b) => (a.name + '/' + a.dir).localeCompare(b.name + '/' + b.dir, 'ru', { numeric: true }));
      if (!found.length) { alert(zipName + ': no suitable files in the archive'); return null; }
      // the folder is shown where the name alone does not tell the files apart
      const twice = (e) => found.some(o => o !== e && o.name === e.name);
      const names = found.map(e => (twice(e) ? e.dir : '') + e.name);
      const pick = found.length > 1 ? found[await choose(`${zipName} contains several files. Which one to open?`, names)] : found[0];
      if (!pick) return null;
      if (onFound) onFound(found, names, pick);
      return { name: pick.name, dir: pick.dir, buf: await pick.read() };
    } catch (e) { alert(zipName + ': ' + e.message); return null; }
  };
  const fileTo = (inp, drv, sel) => inp.onchange = async () => {
    const f = inp.files[0]; if (!f) return;
    let file = { name: f.name, buf: await f.arrayBuffer() };
    inp.value = '';
    if (/\.zip$/i.test(file.name)) file = await unzip(file.name, file.buf, DISK_FILE);
    if (file) await insertFile(drv, sel, file.name, file.buf);
  };
  fileTo($('fA'), 0, $('selA')); fileTo($('fB'), 1, $('selB'));
  $('bSaveA').onclick = () => {
    const d = m.fdc.drives[0]; if (!d) return;
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([d.data])); a.download = d.name.replace(/(\.\w+)?$/, '$1'); a.click();
  };

  // ---- Next games are remembered in the browser: a snapshot (.nxs) then finds its game by itself ----
  const gameDb = () => new Promise((ok, no) => {
    if (!window.indexedDB) return no(new Error('no storage'));
    const r = indexedDB.open('byte-next-games', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('games');
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
  const gameKey = (n) => n.toLowerCase();
  const rememberGame = async (name, data, beside) => {
    try {
      const db = await gameDb();
      await new Promise((ok, no) => {
        const t = db.transaction('games', 'readwrite');
        t.objectStore('games').put({ name, data, beside: beside.map((f) => ({ name: f.name, data: f.data })) }, gameKey(name));
        t.oncomplete = ok; t.onerror = () => no(t.error); t.onabort = () => no(t.error);
      });
      db.close();
    } catch (e) { console.warn('the game was not remembered:', e && e.message); }   // private mode or no room: not important
  };
  const recallGame = async (name) => {
    try {
      const db = await gameDb();
      const rec = await new Promise((ok, no) => { const q = db.transaction('games').objectStore('games').get(gameKey(name)); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
      db.close();
      return rec || null;
    } catch (e) { return null; }
  };

  // ---- tape / snapshots ----
  // beside: the other files that came with this one (in the ZIP, or chosen together with it); for a
  // Next game they are its SD card
  let lastNex = null;                           // the Next game in the machine: Reset starts it again
  // The opened ZIP stays at hand: its other files are opened from the list under the buttons
  let archive = null;                           // { buf, found }
  const closeArchive = () => { archive = null; $('rowZip').hidden = true; };
  $('selZip').onchange = async () => {
    const e = archive && archive.found[$('selZip').value];
    if (!e) return;
    try { await openFromZip(archive.buf, { name: e.name, dir: e.dir, buf: await e.read() }); }
    catch (err) { alert(e.name + ': ' + err.message); }
    scr.focus();
  };
  const openFromZip = async (buf, file) => {
    const rest = [];
    if (/\.nex$/i.test(file.name)) {
      // only the files of the game's own folder: an archive may hold the same game in six languages
      const own = zipEntries(new Uint8Array(buf)).filter(e => e.dir.startsWith(file.dir) && !/\.nex$/i.test(e.name))
        .sort((a, b) => b.dir.length - a.dir.length);   // of two with one name the nearer one stays
      for (const e of own) {
        $('status').textContent = 'Unpacking ' + e.name + '…';
        fpsT = performance.now(); fpsCount = 0;
        try { rest.push({ name: e.name, data: await e.read() }); } catch (err) { console.warn(err.message); }
      }
    }
    await openMedia(file.name, file.buf, rest);
  };
  const openMedia = async (name, buf, beside = [], retry = false) => {
    if (/\.zip$/i.test(name)) {
      const file = await unzip(name, buf, ANY_FILE, (found, names, pick) => {
        archive = { buf, found };
        $('selZip').replaceChildren(...names.map((n, i) => new Option(n, i)));
        $('selZip').value = found.indexOf(pick);
        $('rowZip').hidden = found.length < 2;
      });
      if (file) await openFromZip(buf, file);
      return;
    }
    const d = new Uint8Array(buf);
    if (/\.nex$/i.test(name)) {
      if (!m.next) { $('selModel').value = 'next'; await $('selModel').onchange(); }
      if (!m.next) return;
      m.reset(false);
      m.next.files.clear(); m.next.opened.clear(); m.next.written.clear();
      for (const f of beside) m.next.addFile(f.name, f.data);
      m.next.addFile(name, d);
      m.next.self = name.toLowerCase();
      m.next.onMissing = (wanted) => {
        // saved games, records and settings are not there before the first save: nothing to say
        if (/\.(sav|save|hi|hsc|scr|sco|cfg|ini|opt)$/i.test(wanted) || /score|^hi[-_ ]/i.test(wanted)) return;
        m.next.onMissing = null;                 // say it once
        setTimeout(() => alert(`${name} asks for the file “${wanted}”.\nOpen the ZIP with the whole game, or select the .nex together with its files in “Open file…”.`), 100);
      };
      try { m.next.loadNex(d); $('status').textContent = name + ' is running on the Spectrum Next'; rememberGame(name, d, beside); lastNex = { name, d, beside }; }
      catch (e) { m.reset(false); alert(name + ': ' + e.message); }
      fpsT = performance.now(); fpsCount = 0;
      scr.focus();
      return;
    }
    if (/\.nxs$/i.test(name)) {
      if (!m.next) { $('selModel').value = 'next'; await $('selModel').onchange(); }
      if (!m.next) return;
      try { await m.next.load(d); $('status').textContent = 'Snapshot ' + name + ' loaded'; }
      catch (e) {
        // the game was opened here before: take it from the browser's storage and try again
        const rec = e.game && !retry ? await recallGame(e.game) : null;
        if (rec) {
          $('status').textContent = 'Taking ' + rec.name + ' from the memory of the browser…';
          await openMedia(rec.name, rec.data, rec.beside, true);
          return openMedia(name, buf, [], true);
        }
        alert(name + ': ' + e.message);
      }
      fpsT = performance.now(); fpsCount = 0;
      scr.focus();
      return;
    }
    // snapshots are of the older machines
    if (m.next && /\.(sna|z80)$/i.test(name)) { $('selModel').value = 'byte128'; await $('selModel').onchange(); }
    if (/\.sna$/i.test(name)) {
      const need = Byte01.snapshotModel(d);      // a 128K snapshot switches the model if needed
      const has = () => m.model === 'byte01' && m.port7ffd ? 'byte01p' : m.model;
      if (need && has() !== need) { $('selModel').value = need; await $('selModel').onchange(); }
      if (need && has() !== need) return;        // its ROMs are missing
      m.auto = null; m.loadSNA(d); scr.focus();
    }
    else if (/\.z80$/i.test(name)) m.loadZ80(d);
    else if (/\.tap$/i.test(name)) { putTape(new Tape(d, name)); $('tapeName').textContent = name + ' — blocks: ' + m.tape.marks.length; }
    else if (/\.tzx$/i.test(name)) {
      try { putTape(Tape.fromTzx(d, name)); $('tapeName').textContent = name + ' — blocks: ' + m.tape.marks.length; }
      catch (e) { $('tapeName').textContent = name + ': ' + e.message; }
    }
    else if (/\.wav$/i.test(name)) {
      try { putTape(Tape.fromWav(d, name)); $('tapeName').textContent = name + ' — ' + m.tape.wavInfo; }
      catch (e) { $('tapeName').textContent = name + ': ' + e.message; }
    }
    else if (DISK_FILE.test(name)) await insertFile(0, $('selA'), name, buf);
  };
  // several files chosen at once: a Next game with its data, otherwise only the first one counts
  const openFiles = async (list) => {
    const files = Array.from(list);
    if (!files.length) return;
    const main = files.find((f) => /\.nex$/i.test(f.name)) || files[0];
    const beside = [];
    if (/\.nex$/i.test(main.name)) {
      for (const f of files) if (f !== main) beside.push({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) });
    }
    if (!/\.zip$/i.test(main.name)) closeArchive();
    await openMedia(main.name, await main.arrayBuffer(), beside);
  };
  $('fTape').onchange = async () => { await openFiles($('fTape').files); $('fTape').value = ''; };
  $('bSaveSnap').onclick = async () => {
    if (m.auto) return;                          // TR-DOS is still being started
    scr.focus();
    const stamp = new Date().toLocaleString('sv').replace(/\D/g, '');
    // a Next has far more inside than the .sna format can hold: it gets a file of our own
    const data = m.next ? await m.next.save() : m.saveSNA();
    const base = m.next && m.next.self ? m.next.self.replace(/\.nex$/i, '') : curSel;
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data]));
    a.download = `${base}-${stamp}.${m.next ? 'nxs' : 'sna'}`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  };

  // ---- full screen: only the picture of the computer. Esc, ⌘+Enter or a double click leave it ----
  const toggleFull = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else $('screenWrap').requestFullscreen().catch((e) => { $('status').textContent = 'Full screen: ' + e.message; });
    scr.focus();
  };
  $('bFull').onclick = toggleFull;
  $('scr').addEventListener('dblclick', toggleFull);
  document.addEventListener('fullscreenchange', () => scr.focus());
  // ---- the tape: buttons and the list of its blocks ----
  const clock = (t) => { const s = Math.round(t / 3500000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  function putTape(tape) {
    m.tape = tape;
    $('selBlock').replaceChildren(...tape.marks.map((k, i) => new Option(`${i + 1}. ${k.label} · ${clock(k.t)}`, i)));
    $('rowBlock').hidden = tape.marks.length < 2;
    showTape();
  }
  function showTape() {
    const t = m.tape;
    if (!t) return;
    $('tapeProg').value = t.progress;
    $('bPlay').classList.toggle('on', t.playing); $('bHold').classList.toggle('on', !!t.held);
    const sel = $('selBlock'), at = String(t.markAt(m.totalT()));
    if (document.activeElement !== sel && sel.value !== at) sel.value = at;   // not while the list is open
  }
  const tapeDo = (f) => { if (m.tape) { f(m.tape, m.totalT()); showTape(); } scr.focus(); };
  $('bPlay').onclick = () => tapeDo((t, T) => t.play(T));
  $('bHold').onclick = () => tapeDo((t, T) => t.held ? t.play(T) : t.hold(T));
  $('bRew').onclick = () => tapeDo((t) => t.rewind());
  $('selBlock').onchange = () => { const i = +$('selBlock').value; scr.focus(); tapeDo((t, T) => t.seek(t.marks[i].t, T)); };
  document.addEventListener('dragover', (e) => { e.preventDefault(); $('drop').style.display = 'flex'; });
  document.addEventListener('dragleave', (e) => { if (e.target === $('drop')) $('drop').style.display = 'none'; });
  document.addEventListener('drop', async (e) => {
    e.preventDefault(); $('drop').style.display = 'none';
    await openFiles(e.dataTransfer.files);
  });

  // ---- buttons ----
  let paused = false;
  $('bReset').onclick = async () => {
    m.auto = null;
    // a Next with a game: start the game again, not BASIC ("Reset to BASIC" is the other button)
    if (m.next && lastNex) await openMedia(lastNex.name, lastNex.d, lastNex.beside, true);
    else m.reset(false);
    scr.focus();
  };
  $('bBasic').onclick = () => { m.auto = null; m.reset(true); scr.focus(); };
  // ---- model: «Байт» / «Байт» 128К / «Байт» 128К with the CPLD mod / «Байт-01» / «Байт-01» with #7FFD ----
  // 'byte128p' is the 'byte128' machine plus the mod, 'byte01p' is 'byte01' plus port #7FFD
  let curSel = 'byte01';
  let byteRoms = null;
  let roms128 = null;
  // is TR-DOS installed: remembered for each model; the original 48K machine comes without it
  const trdosFor = { byte: false, byte128: true };
  let dos01 = 'kvu';                             // which TR-DOS «Байт-01» uses
  const showTrdos = () => {
    const b01 = m.model === 'byte01';
    $('lTrdos').hidden = b01;                    // «Байт-01» always has a disk drive
    if (!b01) $('cTrdos').checked = trdosFor[m.model];
    $('selDos').value = !b01 || dos01 === 'beta' ? 'beta' : ownDos();
    for (const o of $('selDos').options) o.disabled = !b01 && o.value !== 'beta';
    $('lDos').hidden = !b01 && !trdosFor[m.model];
    $('bTrdos').disabled = !b01 && !m.beta;
  };
  // «Байт-01» with its own TR-DOS boots from the CP/M system disk, so give it one if drive A: is
  // empty; the standard TR-DOS can't read that disk, so take it out
  const fixSystemDisk = async () => {
    const own = m.model === 'byte01' && !m.beta, a = m.fdc.drives[0];
    if (own && !a) { $('selA').value = sysDiskName; await insert(0, sysDiskName); }
    else if (own && /\.trd$/i.test(a.name) && !SYS_DISKS.includes(a.name)) {
      // a TR-DOS disk is already in A: — load TR-DOS from the system disk, then put this one back
      const sys = new Disk(await get('disks/' + sysDiskName), sysDiskName);
      m.bootTrdos(sys, a, () => { $('status').textContent = 'TR-DOS started (' + sys.name + '), in A: ' + a.name; scr.focus(); });
    }
    else if (!own && a && SYS_DISKS.includes(a.name)) { $('selA').value = ''; await insert(0, ''); }
  };
  const HEAD = {
    byte01: ['Byte-01', 'BEMZ, 1992 · Z80 3.5 MHz · 128K RAM · disk controller (KVU) · data and ROMs: zxbyte.org'],
    byte01p: ['Byte-01 + #7FFD', 'Byte-01 with the KVU and port #7FFD added: 128K paging and a shadow screen, as on the Spectrum 128'],
    byte: ['Byte', 'BEMZ, 1989–1996 · Z80 3.5 MHz · 48K RAM · Compatibility button · AY-3-8912 · data and ROMs: zxbyte.org'],
    byte128: ['Byte 128K', 'Byte with a 128K upgrade: port #7FFD · ZX Spectrum 128 ROM · Beta Disk, TR-DOS 5.04T · AY-3-8912'],
    byte128p: ['Byte 128K + CPLD', 'Byte 128K with the CPLD mod: Pentagon switch — no contention, 71680 T-states per frame'],
    next: ['ZX Spectrum Next', 'Runs .nex games: open one with “Open file…” · up to 28 MHz · 256-colour screen and sprites · no SD card yet'],
  };
  let rom48 = null;
  // the buttons and settings that mean nothing on a Next
  const nextControls = (on) => {
    for (const id of ['bTrdos', 'bNmi', 'cKvu', 'cCompat', 'bSaveA']) $(id).disabled = on;
    $('bSaveSnap').textContent = on ? 'Save snapshot' : 'Save snapshot (SNA)';
    if (on) { $('lPlis').hidden = $('rowCpld').hidden = $('lTrdos').hidden = $('lDos').hidden = $('lA0').hidden = true; }
    $('bBasic').disabled = false;
  };
  const showHead = (sel) => {
    document.querySelector('header h1, h1').textContent = HEAD[sel][0];
    document.querySelector('header span').textContent = HEAD[sel][1];
  };
  $('selModel').onchange = async () => {
    lastNex = null;                             // another machine: the old game is not started again
    const sel = $('selModel').value, plis = sel === 'byte128p';
    if (sel === 'next') {
      rom48 = rom48 || await get('roms/byte128/128-1.rom');
      m.auto = null;
      if (!m.next) { m.setPlis(false); $('cCpld').checked = false; m.setCpld(null); enterNext(m, rom48); }
      curSel = sel;
      nextControls(true); showHead(sel); fitScreen();
      $('bBasic').textContent = 'Reset to BASIC';
      $('status').textContent = 'ZX Spectrum Next: open a .nex file';
      fpsT = performance.now(); fpsCount = 0;
      scr.focus();
      return;
    }
    const wasNext = !!m.next;
    if (wasNext) { leaveNext(m); nextControls(false); $('bSaveA').disabled = false; }
    const model = plis ? 'byte128' : sel === 'byte01p' ? 'byte01' : sel;
    if (model === 'byte128' && !roms128) {
      const files = ['roms/byte128/128p-0.rom', 'roms/byte128/128-1.rom', 'roms/byte128/trdos504t.rom'];
      const rs = await Promise.all(files.map(u => fetch(u).then(r => r.ok ? r.arrayBuffer() : null)));
      const miss = files.filter((f, i) => !rs[i] || rs[i].byteLength !== 16384);
      if (miss.length) {
        alert('Byte 128K needs these ROMs (16 KB each):\n' + miss.join('\n'));
        $('selModel').value = curSel; return;
      }
      roms128 = { rom0: new Uint8Array(rs[0]), rom1: new Uint8Array(rs[1]), dos: new Uint8Array(rs[2]) };
    }
    if (model === 'byte' && !byteRoms) {
      const [rom, dd66, dd71, dos] = await Promise.all(['roms/byte/byte_dd72_dd73.rom', 'roms/byte/dd66_rt5.bin', 'roms/byte/dd71_rt7.bin', 'roms/byte128/trdos504t.rom'].map(get));
      byteRoms = { rom, dd66, dd71, dos };
    }
    // the standard TR-DOS goes along to the new model, so that a program using it keeps working
    if (m.beta) {
      if (model !== 'byte01') trdosFor[model] = true;
      else { dos01 = 'beta'; m.beta01 = true; }
    }
    if (model !== 'byte01') m.trdosOn = trdosFor[model];
    let why = m.switchModel(model, model === 'byte128' ? roms128 : byteRoms, sel === 'byte01p');
    if (wasNext) { m.reset(false); why = 'it was a Spectrum Next'; }
    curSel = sel;
    $('lPlis').hidden = !plis;
    $('rowCpld').hidden = !plis;
    m.setPlis(plis && $('cPlis').checked);
    if (why) m.auto = null;
    // only a restarted machine boots from the system disk; the standard TR-DOS just ejects it
    if (why || m.model !== 'byte01' || m.beta) await fixSystemDisk();
    fitScreen();
    const b = model === 'byte', b01 = model === 'byte01';
    if (!b) $('cCompat').checked = false; else m.compat = $('cCompat').checked;
    $('cKvu').checked = b01; $('cKvu').disabled = !b01;
    $('bNmi').disabled = !b01; $('bBasic').disabled = b;
    showTrdos();
    $('lA0').hidden = model !== 'byte128' && !m.port7ffd;
    $('bBasic').textContent = model === 'byte128' ? 'Reset to 48 BASIC' : 'Reset to BASIC';
    showHead(sel);
    $('status').textContent = why ? 'The machine was reset: ' + why : 'Switched without a reset';
    fpsT = performance.now(); fpsCount = 0;      // leave the message on for a second
    scr.focus();
  };
  $('cCompat').onchange = async () => {
    m.compat = $('cCompat').checked;        // latching button, effective at once
    if (m.compat && m.model !== 'byte') {   // only «Байт» has it
      $('selModel').value = 'byte'; await $('selModel').onchange();
      m.compat = true; $('status').textContent = 'Only the Byte has the Compatibility button — model switched to Byte';
    }
    scr.focus();
  };
  $('bTrdos').onclick = async () => {
    if (m.beta) { m.auto = null; m.resetTrdos(); scr.focus(); return; } // shadow TR-DOS ROM
    if (m.model !== 'byte01') return;
    const a = m.fdc.drives[0];
    // a system disk in A: boots itself (its own TR-DOS version); any other disk stays in A: and
    // TR-DOS comes from the last chosen system disk
    const sys = a && SYS_DISKS.includes(a.name) ? a : new Disk(await get('disks/' + sysDiskName), sysDiskName);
    const cur = a || sys;
    m.bootTrdos(sys, cur, () => { $('status').textContent = 'TR-DOS started (' + sys.name + '), in A: ' + cur.name; scr.focus(); });
    scr.focus();
  };
  $('bNmi').onclick = () => { m.nmiButton(); scr.focus(); };
  $('cTrdos').onchange = () => {
    trdosFor[m.model] = m.trdosOn = $('cTrdos').checked;
    // pulling the board out while its ROM is running leaves nothing to run: only then restart
    if (!m.trdosOn && m.dosActive) { m.auto = null; m.reset(false); }
    showTrdos(); scr.focus();
  };
  $('cA0').onchange = () => { m.pagingA0 = $('cA0').checked; scr.focus(); };
  $('selStereo').onchange = () => { m.stereo = $('selStereo').value; $('rMix').disabled = m.stereo === 'mono'; scr.focus(); };
  $('rMix').oninput = () => { m.mix = $('rMix').value / 100; };        // heard while dragging
  $('rMix').onchange = () => scr.focus();                              // give the keyboard back
  $('c60').onchange = () => { fps60 = $('c60').checked; fitScreen(); acc = 0; scr.focus(); };
  // 50 means «as built»: the interrupt comes with the picture (50.08 or 48.83 times a second)
  const setInt = () => {
    const v = +$('rInt').value;
    m.intHz = v === 50 ? 0 : v;
    $('sInt').textContent = v === 50 ? '50 (normal)' : String(v);
  };
  $('rInt').oninput = setInt;                                          // works while dragging
  $('rInt').onchange = () => scr.focus();                              // give the keyboard back
  $('c1T').onchange = () => { m.oneT = $('c1T').checked; scr.focus(); };
  $('cNoFlicker').onchange = () => { m.noFlicker = $('cNoFlicker').checked; scr.focus(); };
  $('cAy').onchange = () => { m.setAy($('cAy').checked); scr.focus(); };
  $('cSd').onchange = () => { m.setDac('soundDrive', $('cSd').checked); scr.focus(); };
  $('cCovox').onchange = () => { m.setDac('covox', $('cCovox').checked); scr.focus(); };
  // General Sound is on if its firmware lies in roms/gs105a.rom; otherwise the checkbox asks for the file
  let gsRom = null;
  const setGs = (on) => { m.gs = on && gsRom ? new GeneralSound(gsRom) : null; $('cGs').checked = !!m.gs; };
  $('cGs').onchange = () => {
    if ($('cGs').checked && !gsRom) { $('cGs').checked = false; $('fGs').click(); return; }
    setGs($('cGs').checked); scr.focus();
  };
  $('fGs').onchange = async () => {
    const f = $('fGs').files[0]; $('fGs').value = '';
    if (!f) return;
    let file = { name: f.name, buf: await f.arrayBuffer() };
    if (/\.zip$/i.test(file.name)) file = await unzip(file.name, file.buf, /./);
    if (!file) return;
    if (file.buf.byteLength !== 32768) { alert(file.name + ': General Sound firmware must be exactly 32 KB'); return; }
    gsRom = new Uint8Array(file.buf);
    setGs(true); m.reset(false); scr.focus();
  };
  fetch('roms/gs105a.rom').then(async (r) => {
    if (!r.ok) return;
    const d = new Uint8Array(await r.arrayBuffer());
    if (d.length === 32768) { gsRom = d; setGs(true); }
  }).catch(() => {});
  $('selDos').onchange = async () => {
    if (m.model !== 'byte01') return;            // the other models have only the standard one
    const v = $('selDos').value;
    dos01 = v === 'beta' ? 'beta' : 'kvu';
    if (dos01 === 'beta' && !m.dosRom) m.dosRom = await get('roms/byte128/trdos504t.rom');
    m.beta01 = dos01 === 'beta';
    m.auto = null; m.reset(false);
    if (dos01 === 'beta') await fixSystemDisk();
    else {
      // each own version lives on its own system disk: load TR-DOS from it right away; a disk of
      // the user's in A: stays there
      sysDiskName = v === 'kvu504' ? 'trdos504.kdi' : 'cpm_sys.kdi';
      const a = m.fdc.drives[0], keep = a && !SYS_DISKS.includes(a.name) ? a : null;
      if (!keep) { $('selA').value = sysDiskName; await insert(0, sysDiskName); }
      const sys = keep ? new Disk(await get('disks/' + sysDiskName), sysDiskName) : m.fdc.drives[0];
      m.bootTrdos(sys, keep || sys, () => { $('status').textContent = 'TR-DOS started (' + sys.name + ')'; scr.focus(); });
    }
    showTrdos(); scr.focus();
  };
  $('bPause').onclick = () => { paused = !paused; $('bPause').textContent = paused ? 'Resume' : 'Pause'; };
  $('cSound').onchange = () => { m.soundOn = $('cSound').checked; };
  $('cPlis').onchange = () => { m.setPlis($('cPlis').checked); $('cCpld').disabled = !$('cPlis').checked; fitScreen(); scr.focus(); };
  // the video memory through the logic of the CPLD firmware: read the Verilog file and run it
  $('cCpld').onchange = async () => {
    scr.focus();
    if (!$('cCpld').checked) { m.setCpld(null); $('sCpld').textContent = ''; return; }
    try {
      const text = new TextDecoder().decode(await get('byte_nowait.v'));
      m.setCpld(new CpldBoard(m, text));
    } catch (e) {
      $('cCpld').checked = false;
      $('sCpld').textContent = 'cannot run it: ' + e.message;
    }
  };
  // how many of the bytes the processor asked for through the firmware came out wrong
  const showCpld = () => {
    if (!m.cpld) return;
    const c = m.cpld, bad = c.badReads + c.lostWrites;
    $('sCpld').textContent = !m.cpldLive ? 'not in use' : bad ? `memory errors: ${bad}` : 'working, no memory errors';
  };
  $('cKvu').onchange = () => { m.kvu = $('cKvu').checked && m.model === 'byte01'; };

  // ---- keyboard ----
  const scr = $('scr');
  // Key events go through a queue processed once per emulated frame: a quick tap is kept
  // pressed for at least HOLD frames and the next key waits for it, so fast typing isn't lost.
  const HOLD = 3, queue = [], held = {}; // held[code] = { since, releaseAt }
  const JOY = { Numpad6: 1, Numpad4: 2, Numpad2: 4, Numpad8: 8, Numpad0: 16, NumpadEnter: 16 };
  // and, unless switched off, on the arrows with fire on the right Cmd (or the right Option)
  const JOY_ARROWS = { ArrowRight: 1, ArrowLeft: 2, ArrowDown: 4, ArrowUp: 8, MetaRight: 16, AltRight: 16 };
  const joyBit = (code) => JOY[code] || ($('cJoy').checked && JOY_ARROWS[code]) || 0;
  // While Cmd is down, the Mac does not report that other keys were released. The arrow pressed
  // last repeats as long as it is held, so if Cmd was involved and it falls silent, it was let go
  const OPPOSITE = { 1: 2, 2: 1, 4: 8, 8: 4 };
  let cmdFire = false, arrow = null;              // arrow: the direction pressed last
  function joyDown(e) {
    const bit = joyBit(e.code), now = performance.now();
    if (e.code === 'MetaRight') {
      cmdFire = true;
      if (arrow) Object.assign(arrow, { at: now, wait: 800, doubt: true });
    } else if (OPPOSITE[bit]) {
      m.kempston &= ~OPPOSITE[bit];                // a stick can't point both ways
      arrow = { bit, at: now, wait: e.repeat ? 300 : 800, doubt: cmdFire || !!(arrow && arrow.bit === bit && arrow.doubt) };
    }
    m.kempston |= bit;
  }
  function joyUp(code) {
    const bit = joyBit(code);
    m.kempston &= ~bit;
    if (code === 'MetaRight') cmdFire = false;
    if (arrow && arrow.bit === bit) arrow = null;
  }
  // The desktop app gets these releases anyway (native/cmdkeys.m), so there is nothing to guess
  const releasesLost = !/Electron/.test(navigator.userAgent);
  function checkLostArrow(now) {
    if (releasesLost && arrow && arrow.doubt && now - arrow.at > arrow.wait) { m.kempston &= ~arrow.bit; arrow = null; }
  }
  window.addEventListener('keydown', (e) => {
    if (monitor.isOpen) return;                  // the monitor has its own keys
    if (e.code === 'F10') { e.preventDefault(); monitor.open(); return; }
    if (e.metaKey && e.code === 'Enter') { e.preventDefault(); releaseKeys(); toggleFull(); return; }
    if ($('chooser').open) return;               // the keys belong to the list
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    // Cmd shortcuts belong to the Mac, and it never reports the release of keys used with Cmd.
    // The joystick keys are the exception: the right Cmd is its fire button
    if (e.metaKey && !joyBit(e.code)) { releaseKeys(); return; }
    checkModifiers(e);
    if (joyBit(e.code)) { joyDown(e); e.preventDefault(); resumeAudio(); return; }
    if (!BYTE_KEYMAP[e.code]) return;
    e.preventDefault();
    if (!e.repeat) queue.push(['d', e.code]);
    resumeAudio();
  });
  window.addEventListener('keyup', (e) => {
    if (monitor.isOpen) return;
    if (e.code.startsWith('Meta') && !joyBit(e.code)) { releaseKeys(); return; }
    if (joyBit(e.code)) { joyUp(e.code); e.preventDefault(); return; }
    if (!BYTE_KEYMAP[e.code]) return;
    e.preventDefault();
    queue.push(['u', e.code]);
  });
  function pumpKeys() {
    const f = m.frames;
    for (const c in held) if (held[c].releaseAt !== null && f >= held[c].releaseAt) { m.keyUp(c); delete held[c]; }
    while (queue.length) {
      const [t, c] = queue[0];
      if (t === 'd') {
        // wait while a quick tap is still being held
        if (Object.values(held).some(h => h.releaseAt !== null)) break;
        m.keyDown(c); held[c] = { since: f, releaseAt: null };
      } else if (held[c]) {
        held[c].releaseAt = Math.max(f, held[c].since + HOLD);
        if (held[c].releaseAt <= f) { m.keyUp(c); delete held[c]; }
      }
      queue.shift();
    }
  }
  function releaseKeys() { m.releaseAll(); m.kempston = 0; cmdFire = false; arrow = null; queue.length = 0; for (const c in held) delete held[c]; }
  // Every key and mouse event says whether Shift and Ctrl are down: if one of them is up but the
  // machine still holds it, its release got lost (a system shortcut took it)
  function checkModifiers(e) {
    for (const [flag, name] of [['shiftKey', 'Shift'], ['ctrlKey', 'Control']]) {
      if (e[flag] || (e.code && e.code.startsWith(name))) continue;
      for (const c of [name + 'Left', name + 'Right']) if (held[c] && held[c].releaseAt === null) queue.push(['u', c]);
    }
  }
  window.addEventListener('mousedown', checkModifiers);
  window.addEventListener('blur', releaseKeys);
  $('cJoy').onchange = () => { releaseKeys(); scr.focus(); };

  // ---- printer paper ----
  // 120 pixels per inch with a margin at the sides; the canvas grows as the paper comes out
  const PAPER_W = 1040, PAPER_MARGIN = 40;
  const paper = { shown: 0, redraw: 0, printed: 0, last: -1e9 };
  function showPaper(now) {
    const pr = m.printer, cv = $('paperCanvas');
    if (pr.printed !== paper.printed) {
      // open by itself when something appears on paper, but not in the middle of printing: it may
      // have been closed. Bytes that leave no mark (a program setting up the port) don't count
      if (now - paper.last > 3000) $('paper').hidden = false;
      paper.printed = pr.printed; paper.last = now;
    }
    if ($('paper').hidden) return;
    const need = Math.max(700, Math.ceil(pr.height * 5 / 9 / 350 + 1) * 350 + 80);
    const g = cv.getContext('2d');
    if (cv.width !== PAPER_W || cv.height !== need || paper.redraw !== pr.redraw) {
      cv.width = PAPER_W; cv.height = need;
      g.fillStyle = '#fbf9f1'; g.fillRect(0, 0, PAPER_W, need);
      paper.shown = 0; paper.redraw = pr.redraw;
      $('sPaper').textContent = pr.marks.length ? '' : 'Nothing printed yet';
    }
    if (paper.shown === pr.marks.length) return;
    const roll = $('paperRoll');
    const atEnd = roll.scrollTop + roll.clientHeight >= roll.scrollHeight - 60;
    g.fillStyle = '#1d1d28'; g.textBaseline = 'top';
    let bottom = 0;
    for (; paper.shown < pr.marks.length; paper.shown++) {
      const [x, y, ch, w, bold] = pr.marks[paper.shown];
      const px = PAPER_MARGIN + x / 2, py = PAPER_MARGIN + y * 5 / 9;
      if (ch === undefined) g.fillRect(px, py, 2, 2);
      else {
        g.font = (bold ? 'bold ' : '') + '17px "Courier New", monospace';
        g.save(); g.translate(px, py); g.scale(w / 2 / g.measureText('M').width, 1); g.fillText(ch, 0, 0); g.restore();
      }
      bottom = py;
    }
    $('sPaper').textContent = '';
    // follow the print head
    if (atEnd && bottom > 0) roll.scrollTop = Math.max(0, bottom * roll.clientWidth / PAPER_W - roll.clientHeight * 0.8);
  }
  $('bPrinter').onclick = () => { $('paper').hidden = !$('paper').hidden; scr.focus(); };
  $('bPaperClose').onclick = () => { $('paper').hidden = true; scr.focus(); };
  $('bPaperTear').onclick = () => { m.printer.clear(); $('paperRoll').scrollTop = 0; scr.focus(); };
  $('bPaperSave').onclick = () => {
    scr.focus();
    if (!m.printer.marks.length) return;
    const cut = document.createElement('canvas');
    cut.width = PAPER_W; cut.height = Math.ceil(m.printer.height * 5 / 9) + 2 * PAPER_MARGIN;
    const g = cut.getContext('2d');
    g.fillStyle = '#fbf9f1'; g.fillRect(0, 0, cut.width, cut.height);
    g.drawImage($('paperCanvas'), 0, 0);
    cut.toBlob((blob) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'byte-print-' + new Date().toISOString().replace(/\D/g, '').slice(0, 14) + '.png';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    }, 'image/png');
  };

  // ---- audio ----
  let ac = null, audioT = 0;
  function resumeAudio() {
    if (!ac) {
      ac = new (window.AudioContext || window.webkitAudioContext)();
      setRate();
    }
    if (ac.state === 'suspended') ac.resume();
  }
  document.addEventListener('mousedown', resumeAudio);
  // ---- shadow monitor: opened by the button or by itself when a breakpoint is hit ----
  const monitor = createMonitor(m, {
    onOpen: () => { releaseKeys(); if (document.fullscreenElement) document.exitFullscreen(); },
    onClose: () => { acc = 0; last = performance.now(); scr.focus(); },
  });
  $('bMonitor').onclick = () => monitor.open();
  // «60 fps»: the machine itself is unchanged (same T-states per frame), it just runs faster, so
  // each frame must give correspondingly fewer sound samples; AY keeps its pitch (toneRate)
  let fps60 = false;
  function setRate() {
    if (!ac) return;
    m.sampleRate = fps60 ? ac.sampleRate * 3500000 / (60 * baseT()) : ac.sampleRate;
    m.toneRate = ac.sampleRate;
  }
  const dc = [0, 0];
  const drv = m.fdc.sound = new DriveSound();
  const setDrv = () => { drv.on = $('cDrvSound').checked; drv.volume = $('rDrvSound').value / 100; $('rDrvSound').disabled = !drv.on; };
  $('cDrvSound').onchange = () => { setDrv(); scr.focus(); };
  $('rDrvSound').oninput = setDrv; $('rDrvSound').onchange = () => scr.focus();
  m.audio = (buf) => {
    if (!ac || ac.state !== 'running' || turbo) return;
    if (m.soundOn) drv.mix(buf, buf.right, m.frameBase - m.frameT, m.frameBase, ac.sampleRate, m.fdc.drives);
    const b = ac.createBuffer(2, buf.length, ac.sampleRate);
    [buf, buf.right].forEach((ch, n) => {
      for (let i = 0; i < ch.length; i++) { dc[n] += (ch[i] - dc[n]) * 0.002; ch[i] -= dc[n]; } // remove DC
      b.copyToChannel(ch, n);
    });
    const s = ac.createBufferSource(); s.buffer = b; s.connect(ac.destination);
    if (rec) s.connect(rec.sound);                       // what you hear goes into the video too
    const now = ac.currentTime;
    if (audioT < now + 0.02 || audioT > now + 0.25) audioT = now + 0.06;
    s.start(audioT); audioT += b.duration;
  };

  // ---- video recording: the screen and the sound, packed on the fly by the browser ----
  let rec = null;
  // MP4 plays everywhere; WebM is for browsers that cannot write MP4
  const REC_TYPES = [['video/mp4;codecs=avc1.64002A,mp4a.40.2', 'mp4'], ['video/mp4', 'mp4'], ['video/webm;codecs=vp9,opus', 'webm'], ['video/webm', 'webm']];
  function startRecording() {
    const type = window.MediaRecorder && REC_TYPES.find(([t]) => MediaRecorder.isTypeSupported(t));
    if (!type) { alert('This browser cannot record video'); return; }
    resumeAudio();
    // the picture enlarged twice with square, sharp pixels (a TV line is two rows high)
    const canvas = document.createElement('canvas');
    canvas.width = m.W * 2; canvas.height = m.H * 4;
    const cx = canvas.getContext('2d');
    const draw = () => { cx.imageSmoothingEnabled = false; cx.drawImage(scr, 0, 0, canvas.width, canvas.height); };
    draw();
    const sound = ac.createMediaStreamDestination();
    const stream = canvas.captureStream(60);
    for (const t of sound.stream.getAudioTracks()) stream.addTrack(t);
    const recorder = new MediaRecorder(stream, { mimeType: type[0], videoBitsPerSecond: 8e6, audioBitsPerSecond: 192000 });
    const parts = [], stamp = new Date().toLocaleString('sv').replace(/\D/g, '');
    recorder.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    recorder.onstop = () => {
      for (const t of stream.getTracks()) t.stop();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(parts, { type: recorder.mimeType }));
      a.download = `byte-${stamp}.${type[1]}`; a.click();
    };
    recorder.start(1000);
    rec = { recorder, sound, draw, since: performance.now() };
    showRecording();
  }
  function showRecording() {
    const t = rec ? Math.floor((performance.now() - rec.since) / 1000) : 0;
    const text = rec ? `⏹ Stop and save ${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}` : '⏺ Record video';
    if ($('bRecord').textContent !== text) $('bRecord').textContent = text;
    $('bRecord').classList.toggle('on', !!rec);
  }
  $('bRecord').onclick = () => {
    if (rec) { rec.recorder.stop(); rec = null; showRecording(); }
    else startRecording();
    scr.focus();
  };

  // ---- main loop (timed to the frame rate of the machine: 50.08 Hz, 48.83 Hz with «Пентагон») ----
  // canvas = the whole unblanked raster: 2 canvas px per 7 MHz pixel, 1 row per TV line
  const ctx = scr.getContext('2d');
  let img, fb8, frameMs;
  // a frame in T-states at 3.5 MHz; on the Next frameT grows with the processor speed
  function baseT() { return m.next ? m.info.frameT : m.frameT; }
  function fitScreen() {   // the raster size and frame length change with the CPLD mod
    scr.width = m.W; scr.height = m.H; scr.style.aspectRatio = `${m.W} / ${m.H * 2}`;
    scr.parentElement.style.setProperty('--ratio', m.W / (m.H * 2));
    img = ctx.createImageData(m.W, m.H);
    fb8 = new Uint8ClampedArray(m.fb.buffer);
    frameMs = fps60 ? 1000 / 60 : 1000 * baseT() / 3500000;
    setRate();
  }
  fitScreen();
  let turbo = false, acc = 0, last = performance.now(), fpsCount = 0, fpsT = last, fps = 0;
  // fast tape: read on every change, takes effect on the next emulated frame
  let fastTape, tapeSpeed, tapeMax;
  const readTapeSpeed = () => {
    fastTape = $('cFastTape').checked; tapeMax = fastTape && $('selTapeSpeed').value === 'max'; tapeSpeed = +$('selTapeSpeed').value || 1;
    m.fast.boost = tapeMax;
  };
  readTapeSpeed();
  const upd = () => { readTapeSpeed(); scr.focus(); };
  $('cFastTape').addEventListener('input', upd); $('cFastTape').addEventListener('change', upd);
  $('selTapeSpeed').addEventListener('change', () => { $('cFastTape').checked = true; upd(); });
  $('cTurbo').onchange = () => { turbo = $('cTurbo').checked; };
  // a clicked checkbox keeps the keyboard, and the computer stops hearing the keys (Space would even
  // click the box again): give the keyboard back after any of them
  document.querySelector('aside').addEventListener('change', (e) => { if (e.target.type === 'checkbox') scr.focus(); });
  // fast-forward: N times more frames per second, each one a normal frame of the machine
  let ff = false, ffSpeed = +$('selFF').value;
  $('bFF').onclick = () => { ff = !ff; $('bFF').classList.toggle('on', ff); acc = 0; scr.focus(); };
  $('selFF').onchange = () => { ffSpeed = +$('selFF').value; scr.focus(); };
  // Turbo: as many frames as fit in 14 ms. There is no sound, and the monitor shows one picture per
  // refresh, so only the last two frames are drawn (two, because the flicker mix needs the one before)
  let drawnMs = 3;                              // how long one drawn frame takes
  function runTurbo() {
    const t0 = performance.now(), au = m.audio;
    const frame = () => { pumpKeys(); m.runFrame(); fpsCount++; };
    m.audio = null;
    m.skipDraw = true;
    while (!m.brk && performance.now() - t0 < 14 - 2 * drawnMs) frame();
    m.skipDraw = false;
    const t1 = performance.now();
    frame(); frame();
    drawnMs = Math.min(6, (performance.now() - t1) / 2);
    m.audio = au;
    acc = 0;
  }
  // Maximum available: while a program reads the tape, frames are run one after another, not tied to
  // the refresh of the monitor. One frame in about 50 ms is drawn. When the program stops listening
  // (see listening()) it has loaded: back to normal speed, or the game would race on
  let blasting = false, shown = true, loading = false;
  const tapeFrame = () => { pumpKeys(); m.runFrame(); fpsCount++; loading = m.listening(); };
  const canBlast = () => loading && tapeMax && !paused && !m.brk && !m.auto && m.tape && m.tape.playing;
  const channel = new MessageChannel();
  channel.port1.onmessage = () => {
    const t0 = performance.now(), au = m.audio;
    m.audio = null; m.skipDraw = true; m.fast.free = true;
    while (canBlast() && performance.now() - t0 < 45) tapeFrame();
    m.skipDraw = false; m.fast.free = false;
    if (!m.brk) tapeFrame();
    m.audio = au; shown = false; acc = 0;
    blasting = canBlast();
    if (blasting) channel.port2.postMessage(0);
  };
  function loop(now) {
    acc += Math.min(now - last, 100); last = now;
    if (blasting) acc = 0;
    if (blasting ? !shown : !paused) {
      if (blasting) shown = true;
      else if (m.auto) { // automatic TR-DOS start: run as fast as possible, silently, ignoring the keyboard
        const t0 = performance.now(), au = m.audio; m.audio = null;
        while (m.auto && performance.now() - t0 < 30) { m.runFrame(); fpsCount++; }
        m.audio = au; acc = 0;
        if (m.auto) $('status').textContent = `Loading TR-DOS from the system disk… ${Math.round(100 * m.auto.f / m.auto.end)}%`;
      } else if (ff) {
        const per = frameMs / ffSpeed, au = m.audio, t0 = performance.now();
        m.audio = null;
        // if the computer can't keep up, give the browser a turn and drop the backlog
        while (acc >= per && performance.now() - t0 < 30) { pumpKeys(); m.runFrame(); acc -= per; fpsCount++; }
        if (acc >= per) acc = 0;
        m.audio = au;
      } else if (turbo) runTurbo();
      // at 60 fps allow 2 ms of timer jitter, so that every refresh of the monitor gets one frame
      else while (acc >= frameMs - (fps60 ? 2 : 0)) {
        // optional fast loading: while the tape runs, emulate N frames per real frame (sound of the
        // skipped frames is dropped, the machine itself still sees normal tape timing)
        if (tapeMax) {
          tapeFrame(); acc -= frameMs;
          if (canBlast()) { blasting = true; channel.port2.postMessage(0); break; }
          continue;
        }
        const n = fastTape && m.tape && m.tape.playing ? tapeSpeed : 1;
        const au = m.audio;
        for (let k = 0; k < n; k++) { if (k < n - 1) m.audio = null; pumpKeys(); m.runFrame(); m.audio = au; fpsCount++; }
        acc -= frameMs;
      }
      const pic = m.picture();
      img.data.set(pic === m.fb ? fb8 : new Uint8ClampedArray(pic.buffer)); ctx.putImageData(img, 0, 0);
      if (rec) rec.draw();
    } else acc = 0;
    showPaper(now);
    checkLostArrow(performance.now());
    if (m.brk && !monitor.isOpen) monitor.open();       // a breakpoint was hit
    if (rec) showRecording();
    showTape();
    if (now - fpsT > 1000 && !m.auto) {
      showCpld();
      fps = fpsCount * 1000 / (now - fpsT); fpsCount = 0; fpsT = now;
      const tapeSt = m.tape && m.tape.playing ? ` · tape ×${tapeMax ? Math.max(1, Math.round(fps / m.info.hz)) : fastTape ? tapeSpeed : 1}` : m.tape && m.tape.held ? ' · tape paused' : '';
      if (m.next) $('status').textContent = `fps: ${fps.toFixed(1)}${tapeSt} (normal ${m.info.hz}) · Z80N ${3.5 * m.next.mult} MHz · PC #${m.cpu.pc.toString(16).toUpperCase()}`;
      else $('status').textContent = `fps: ${fps.toFixed(1)}${tapeSt} (normal ${m.info.hz}) · frame ${m.info.frameT}T = ${m.info.frameLines}×${m.info.lineT}T · ` +
        `config #${m.config.toString(16).padStart(2, '0').toUpperCase()} · screen ${m.screenMode & 0x80 ? '512×192' : '256×192'} · PC #${m.cpu.pc.toString(16).toUpperCase()}`;
    }
    requestAnimationFrame(loop);
  }
  // start-up: «Байт» 128К with the CPLD mod, straight into TR-DOS 5.04T (set explicitly: the browser
  // may restore the old choice on reload)
  m.reset(false);
  $('selModel').value = 'byte128p'; $('cPlis').checked = true; $('cAy').checked = true; $('cSd').checked = true; $('cCovox').checked = true; $('cA0').checked = true; $('selStereo').value = 'acb'; $('rMix').value = 30; $('rMix').disabled = false; $('cNoFlicker').checked = true; $('c60').checked = false; $('c1T').checked = false; $('cJoy').checked = true; $('cCpld').checked = false; $('cCpld').disabled = false; $('rInt').value = 50; setInt(); $('cDrvSound').checked = true; $('rDrvSound').value = 50; setDrv();
  await $('selModel').onchange();
  if (m.beta) m.resetTrdos(); else m.reset(false);     // at start-up there is nothing to keep
  last = performance.now();
  requestAnimationFrame(loop);
  scr.focus();
})();
