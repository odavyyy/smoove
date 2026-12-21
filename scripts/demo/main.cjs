// Janela de demonstração usada só para gravar as imagens do README
// (tests/e2e/readme-media.spec.ts). Tela cheia, sem bordas, sempre por cima.
const { app, BrowserWindow, screen } = require('electron');
const path = require('node:path');
app.whenReady().then(() => {
  const { bounds } = screen.getPrimaryDisplay();
  const win = new BrowserWindow({ ...bounds, frame: false, fullscreen: true, alwaysOnTop: true, backgroundColor: '#f6f7f9', webPreferences: { sandbox: true } });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.loadFile(path.join(__dirname, 'index.html'));
});
