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
  const DISK_FILE = /\.(kdi|trd|scl|img)$/i, ANY_FILE = /\.(kdi|trd|scl|img|tap|wav|sna|z80)$/i;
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
  // Returns { name, buf }, or null if there is nothing to load.
  const unzip = async (zipName, buf, wanted) => {
    try {
      const found = zipEntries(new Uint8Array(buf)).filter(e => wanted.test(e.name))
        .sort((a, b) => a.name.localeCompare(b.name, 'ru', { numeric: true }));
      if (!found.length) { alert(zipName + ': no suitable files in the archive'); return null; }
      let pick = found[0];
      if (found.length > 1) {
        pick = found[await choose(`${zipName} contains several files. Which one to open?`, found.map(e => e.name))];
        if (!pick) return null;
      }
      return { name: pick.name, buf: await pick.read() };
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

  // ---- tape / snapshots ----
  const openMedia = async (name, buf) => {
    if (/\.zip$/i.test(name)) {
      const file = await unzip(name, buf, ANY_FILE);
      if (file) await openMedia(file.name, file.buf);
      return;
    }
    const d = new Uint8Array(buf);
    if (/\.sna$/i.test(name)) {
      const need = Byte01.snapshotModel(d);      // a 128K snapshot switches the model if needed
      const has = () => m.model === 'byte01' && m.port7ffd ? 'byte01p' : m.model;
      if (need && has() !== need) { $('selModel').value = need; await $('selModel').onchange(); }
      if (need && has() !== need) return;        // its ROMs are missing
      m.auto = null; m.loadSNA(d); scr.focus();
    }
    else if (/\.z80$/i.test(name)) m.loadZ80(d);
    else if (/\.tap$/i.test(name)) { m.tape = new Tape(d, name); $('tapeName').textContent = name + ' — blocks: ' + m.tape.blocks.length; }
    else if (/\.wav$/i.test(name)) {
      try { m.tape = Tape.fromWav(d, name); $('tapeName').textContent = name + ' — ' + m.tape.wavInfo; }
      catch (e) { $('tapeName').textContent = name + ': ' + e.message; }
    }
    else if (DISK_FILE.test(name)) await insertFile(0, $('selA'), name, buf);
  };
  $('fTape').onchange = async () => { const f = $('fTape').files[0]; if (f) await openMedia(f.name, await f.arrayBuffer()); $('fTape').value = ''; };
  $('bSaveSnap').onclick = () => {
    if (m.auto) return;                          // TR-DOS is still being started
    const stamp = new Date().toLocaleString('sv').replace(/\D/g, '');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([m.saveSNA()]));
    a.download = `${curSel}-${stamp}.sna`; a.click();
    scr.focus();
  };
  $('bPlay').onclick = () => m.tape && m.tape.play(m.totalT());
  $('bStop').onclick = () => m.tape && m.tape.stop();
  $('bRew').onclick = () => m.tape && m.tape.rewind();
  document.addEventListener('dragover', (e) => { e.preventDefault(); $('drop').style.display = 'flex'; });
  document.addEventListener('dragleave', (e) => { if (e.target === $('drop')) $('drop').style.display = 'none'; });
  document.addEventListener('drop', async (e) => {
    e.preventDefault(); $('drop').style.display = 'none';
    const f = e.dataTransfer.files[0]; if (f) await openMedia(f.name, await f.arrayBuffer());
  });

  // ---- buttons ----
  let paused = false;
  $('bReset').onclick = () => { m.auto = null; m.reset(false); scr.focus(); };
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
  };
  $('selModel').onchange = async () => {
    const sel = $('selModel').value, plis = sel === 'byte128p';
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
    const why = m.switchModel(model, model === 'byte128' ? roms128 : byteRoms, sel === 'byte01p');
    curSel = sel;
    $('lPlis').hidden = !plis;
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
    document.querySelector('header h1, h1').textContent = HEAD[sel][0];
    document.querySelector('header span').textContent = HEAD[sel][1];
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
  $('cPlis').onchange = () => { m.setPlis($('cPlis').checked); fitScreen(); scr.focus(); };
  $('cKvu').onchange = () => { m.kvu = $('cKvu').checked && m.model === 'byte01'; };

  // ---- keyboard ----
  const scr = $('scr');
  // Key events go through a queue processed once per emulated frame: a quick tap is kept
  // pressed for at least HOLD frames and the next key waits for it, so fast typing isn't lost.
  const HOLD = 3, queue = [], held = {}; // held[code] = { since, releaseAt }
  const JOY = { Numpad6: 1, Numpad4: 2, Numpad2: 4, Numpad8: 8, Numpad0: 16, NumpadEnter: 16 };
  window.addEventListener('keydown', (e) => {
    if (monitor.isOpen) return;                  // the monitor has its own keys
    if (e.code === 'F10') { e.preventDefault(); monitor.open(); return; }
    if ($('chooser').open) return;               // the keys belong to the list
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    // Cmd shortcuts belong to the Mac, and it never reports the release of keys used with Cmd
    if (e.metaKey) { releaseKeys(); return; }
    checkModifiers(e);
    if (JOY[e.code]) { m.kempston |= JOY[e.code]; e.preventDefault(); return; }
    if (!BYTE_KEYMAP[e.code]) return;
    e.preventDefault();
    if (!e.repeat) queue.push(['d', e.code]);
    resumeAudio();
  });
  window.addEventListener('keyup', (e) => {
    if (monitor.isOpen) return;
    if (e.code.startsWith('Meta')) { releaseKeys(); return; }
    if (JOY[e.code]) { m.kempston &= ~JOY[e.code]; return; }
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
  function releaseKeys() { m.releaseAll(); m.kempston = 0; queue.length = 0; for (const c in held) delete held[c]; }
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
    onOpen: releaseKeys,
    onClose: () => { acc = 0; last = performance.now(); scr.focus(); },
  });
  $('bMonitor').onclick = () => monitor.open();
  // «60 fps»: the machine itself is unchanged (same T-states per frame), it just runs faster, so
  // each frame must give correspondingly fewer sound samples; AY keeps its pitch (toneRate)
  let fps60 = false;
  function setRate() {
    if (!ac) return;
    m.sampleRate = fps60 ? ac.sampleRate * 3500000 / (60 * m.frameT) : ac.sampleRate;
    m.toneRate = ac.sampleRate;
  }
  const dc = [0, 0];
  m.audio = (buf) => {
    if (!ac || ac.state !== 'running' || turbo) return;
    const b = ac.createBuffer(2, buf.length, ac.sampleRate);
    [buf, buf.right].forEach((ch, n) => {
      for (let i = 0; i < ch.length; i++) { dc[n] += (ch[i] - dc[n]) * 0.002; ch[i] -= dc[n]; } // remove DC
      b.copyToChannel(ch, n);
    });
    const s = ac.createBufferSource(); s.buffer = b; s.connect(ac.destination);
    const now = ac.currentTime;
    if (audioT < now + 0.02 || audioT > now + 0.25) audioT = now + 0.06;
    s.start(audioT); audioT += b.duration;
  };

  // ---- main loop (timed to the frame rate of the machine: 50.08 Hz, 48.83 Hz with «Пентагон») ----
  // canvas = the whole unblanked raster: 2 canvas px per 7 MHz pixel, 1 row per TV line
  const ctx = scr.getContext('2d');
  let img, fb8, frameMs;
  function fitScreen() {   // the raster size and frame length change with the CPLD mod
    scr.width = m.W; scr.height = m.H; scr.style.aspectRatio = `${m.W} / ${m.H * 2}`;
    scr.parentElement.style.setProperty('--ratio', m.W / (m.H * 2));
    img = ctx.createImageData(m.W, m.H);
    fb8 = new Uint8ClampedArray(m.fb.buffer);
    frameMs = fps60 ? 1000 / 60 : 1000 * m.frameT / 3500000;
    setRate();
  }
  fitScreen();
  let turbo = false, acc = 0, last = performance.now(), fpsCount = 0, fpsT = last, fps = 0;
  // fast tape: read on every change, takes effect on the next emulated frame
  let fastTape = $('cFastTape').checked, tapeSpeed = +$('selTapeSpeed').value;
  const upd = () => { fastTape = $('cFastTape').checked; tapeSpeed = +$('selTapeSpeed').value; scr.focus(); };
  $('cFastTape').addEventListener('input', upd); $('cFastTape').addEventListener('change', upd);
  $('selTapeSpeed').addEventListener('change', () => { $('cFastTape').checked = true; upd(); });
  $('cTurbo').onchange = () => { turbo = $('cTurbo').checked; };
  // fast-forward: N times more frames per second, each one a normal frame of the machine
  let ff = false, ffSpeed = +$('selFF').value;
  $('bFF').onclick = () => { ff = !ff; $('bFF').classList.toggle('on', ff); acc = 0; scr.focus(); };
  $('selFF').onchange = () => { ffSpeed = +$('selFF').value; scr.focus(); };
  function loop(now) {
    acc += Math.min(now - last, 100); last = now;
    if (!paused) {
      if (m.auto) { // automatic TR-DOS start: run as fast as possible, silently, ignoring the keyboard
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
      } else if (turbo) { const t0 = performance.now(); while (performance.now() - t0 < 14) { pumpKeys(); m.runFrame(); fpsCount++; } acc = 0; }
      // at 60 fps allow 2 ms of timer jitter, so that every refresh of the monitor gets one frame
      else while (acc >= frameMs - (fps60 ? 2 : 0)) {
        // optional fast loading: while the tape runs, emulate N frames per real frame (sound of the
        // skipped frames is dropped, the machine itself still sees normal tape timing)
        const n = fastTape && m.tape && m.tape.playing ? tapeSpeed : 1;
        const au = m.audio;
        for (let k = 0; k < n; k++) { if (k < n - 1) m.audio = null; pumpKeys(); m.runFrame(); m.audio = au; fpsCount++; }
        acc -= frameMs;
      }
      const pic = m.picture();
      img.data.set(pic === m.fb ? fb8 : new Uint8ClampedArray(pic.buffer)); ctx.putImageData(img, 0, 0);
    } else acc = 0;
    if (m.brk && !monitor.isOpen) monitor.open();       // a breakpoint was hit
    if (m.tape) $('tapeProg').value = m.tape.progress;
    if (now - fpsT > 1000 && !m.auto) {
      fps = fpsCount * 1000 / (now - fpsT); fpsCount = 0; fpsT = now;
      const tapeSt = m.tape && m.tape.playing ? ` · tape ${fastTape ? '×' + tapeSpeed : '×1'}` : '';
      $('status').textContent = `fps: ${fps.toFixed(1)}${tapeSt} (normal ${m.info.hz}) · frame ${m.info.frameT}T = ${m.info.frameLines}×${m.info.lineT}T · ` +
        `config #${m.config.toString(16).padStart(2, '0').toUpperCase()} · screen ${m.screenMode & 0x80 ? '512×192' : '256×192'} · PC #${m.cpu.pc.toString(16).toUpperCase()}`;
    }
    requestAnimationFrame(loop);
  }
  // start-up: «Байт» 128К with the CPLD mod, straight into TR-DOS 5.04T (set explicitly: the browser
  // may restore the old choice on reload)
  m.reset(false);
  $('selModel').value = 'byte128p'; $('cPlis').checked = true; $('cAy').checked = true; $('cSd').checked = true; $('cCovox').checked = true; $('cA0').checked = true; $('selStereo').value = 'acb'; $('rMix').value = 30; $('rMix').disabled = false; $('cNoFlicker').checked = true; $('c60').checked = false; $('c1T').checked = false; $('rInt').value = 50; setInt();
  await $('selModel').onchange();
  if (m.beta) m.resetTrdos(); else m.reset(false);     // at start-up there is nothing to keep
  last = performance.now();
  requestAnimationFrame(loop);
  scr.focus();
})();
