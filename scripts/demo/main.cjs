// Janela de demonstração usada só para gravar as imagens do README
// (tests/e2e/readme-media.spec.ts). Tela cheia, sem bordas, sempre por cima.
const { app, BrowserWindow, screen } = require('electron');
const path = require('node:path');
app.whenReady().then(() => {
  const { bounds } = screen.getPrimaryDisplay();
  // SMOOVE_DEMO_WINDOWED=1: an ordinary window (not fullscreen), for capture-rate tests
  const windowed = process.env.SMOOVE_DEMO_WINDOWED === '1';
  const win = new BrowserWindow({ ...(windowed ? { x: 160, y: 90, width: 1600, height: 900 } : bounds), frame: windowed, fullscreen: !windowed, alwaysOnTop: true, backgroundColor: '#f6f7f9', webPreferences: { sandbox: true } });
  win.setAlwaysOnTop(true, 'screen-saver');
  // a test page can be passed as an argument (tests/e2e/high-fps.spec.ts)
  const page = process.argv.find((a) => a.endsWith('.html'));
  win.loadFile(page ?? path.join(__dirname, 'index.html'));
});
