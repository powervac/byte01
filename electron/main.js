'use strict';
// The emulator as a desktop application: the same pages from web/, shown in their own window.
const { app, BrowserWindow, Menu, protocol, net } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');

const WEB = path.join(__dirname, '..', 'web');

// The pages load ROMs and disks with fetch(), which does not work from file://, so they are served
// from a private app:// address instead
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

function openWindow() {
  const win = new BrowserWindow({
    width: 1300, height: 900, minWidth: 700, minHeight: 500,
    title: 'Byte Emulator', backgroundColor: '#1b1d22',
    icon: path.join(__dirname, 'icon.png'),           // Windows and Linux; the Mac takes it from the app
    webPreferences: { autoplayPolicy: 'no-user-gesture-required', backgroundThrottling: false },
  });
  // files dropped on the window go to the emulator, never replace the page
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.loadURL('app://emulator/index.html');
}

app.whenReady().then(() => {
  // macOS may keep showing a cached icon in the Dock after a rebuild, so it is also set here
  if (app.dock) app.dock.setIcon(path.join(__dirname, 'icon.png'));
  // the joystick fire is on Cmd, and the Mac hides the release of other keys while Cmd is held
  if (process.platform === 'darwin') {
    try { require('./cmdkeys.node').install(); } // native/cmdkeys.m
    catch (e) { console.error('cmdkeys: ' + e.message); }
  }
  protocol.handle('app', async (request) => {
    const file = path.join(WEB, decodeURIComponent(new URL(request.url).pathname));
    if (!file.startsWith(WEB + path.sep)) return new Response('', { status: 404 });
    try { return await net.fetch(pathToFileURL(file).toString()); }
    catch { return new Response('', { status: 404 }); }   // e.g. an optional ROM that is not there
  });
  // only Cmd shortcuts on the Mac: Ctrl and the other keys belong to the emulated keyboard
  Menu.setApplicationMenu(process.platform === 'darwin'
    ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'viewMenu' }, { role: 'windowMenu' }])
    : null);
  openWindow();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) openWindow(); });
});
app.on('window-all-closed', () => app.quit());
