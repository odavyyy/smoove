// Gera docs/banner.png (inglês) e docs/banner.pt-BR.png a partir de HTML,
// usando o próprio Electron. Rode:  npx electron scripts/banner.cjs
// Usa a captura do editor em docs/screenshots/editor.png.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const shot = 'data:image/png;base64,' + fs.readFileSync(path.join(root, 'docs/screenshots/editor.png')).toString('base64');
const font = (f) => 'data:font/woff2;base64,' + fs.readFileSync(path.join(root, 'src/renderer/assets/fonts', f)).toString('base64');
const fonts = fs.readdirSync(path.join(root, 'src/renderer/assets/fonts'));
const sans = fonts.includes('geist-latin.woff2') ? 'geist-latin.woff2' : fonts.find((f) => /^geist-(?!mono).*\.woff2$/.test(f));

const TEXTOS = {
  'banner.png': { tag: 'Screen recording that zooms where you work', sub: 'Smooth cursor · automatic zoom · smart webcam · local, no account' },
  'banner.pt-BR.png': { tag: 'Gravação de tela que dá zoom onde você trabalha', sub: 'Cursor fluido · zoom automático · webcam inteligente · local, sem conta' },
};

function html(t) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  @font-face { font-family: G; src: url(${font(sans)}) format('woff2'); font-weight: 100 900; }
  html,body { margin:0; width:1280px; height:400px; overflow:hidden; background:#0e0f13; font-family:G, 'Segoe UI', sans-serif; }
  .bg { position:absolute; inset:0; background: radial-gradient(900px 420px at 85% 120%, rgba(124,242,194,.16), transparent 60%), #0e0f13; }
  .txt { position:absolute; left:72px; top:0; bottom:0; width:560px; display:flex; flex-direction:column; justify-content:center; color:#fff; }
  .brand { display:flex; align-items:center; gap:16px; font-size:56px; font-weight:700; letter-spacing:-1.5px; }
  .mark { width:52px; height:52px; border-radius:15px; background:#7cf2c2; position:relative; }
  .mark::after { content:''; position:absolute; left:50%; top:50%; width:16px; height:16px; margin:-8px 0 0 -8px; border-radius:50%; background:#0e0f13; }
  h2 { font-size:30px; line-height:1.18; font-weight:600; margin:26px 0 14px; letter-spacing:-.4px; }
  p { margin:0; font-size:17px; color:#a7adbb; }
  .shot { position:absolute; left:680px; top:58px; width:700px; border-radius:12px; border:1px solid #2a2e37; box-shadow:0 30px 80px rgba(0,0,0,.55); transform: perspective(1400px) rotateY(-9deg) rotateX(3deg); transform-origin:left center; }
  </style></head><body><div class="bg"></div>
  <img class="shot" src="${shot}">
  <div class="txt"><div class="brand"><span class="mark"></span>Smoove</div><h2>${t.tag}</h2><p>${t.sub}</p></div>
  </body></html>`;
}

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1280, height: 400, show: false, useContentSize: true, webPreferences: { offscreen: true } });
  for (const [file, t] of Object.entries(TEXTOS)) {
    await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html(t)));
    await new Promise((r) => setTimeout(r, 400));
    const img = await win.webContents.capturePage({ x: 0, y: 0, width: 1280, height: 400 });
    fs.writeFileSync(path.join(root, 'docs', file), img.toPNG());
    console.log('docs/' + file, img.getSize());
  }
  app.quit();
});
