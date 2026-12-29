/**
 * Updater. Updates ONLY the app: projects, recordings and settings are never
 * touched. Ported from the author's Rembg Studio (electron/updater.ts).
 *
 * Network: the main session blocks every non-local request. The updater uses
 * its own in-memory session that only reaches GitHub over HTTPS (or the local
 * fake server in tests). What is sent: GET /repos/odavyyy/smoove/releases/latest
 * with a "Smoove/<version>" User-Agent; downloads only after the user clicks.
 */
import { app, dialog, net, session, shell, type BrowserWindow, type Session } from 'electron';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, constants, createReadStream, existsSync, mkdirSync, openSync, readSync, realpathSync, renameSync, rmSync, writeFileSync, writeSync } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import { EventEmitter } from 'node:events';
import { dirname, join, parse, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { evaluateRelease, expectedHash, looksLikeArtifact, REPO, type Candidate, type InstallType, type UpdateState } from '@core/update/release';
import { logger } from './logger';

const log = logger('update');

const STALL_MS = 60_000;

interface Endpoints { api: string; downloads: string; test: boolean }

/** Fake server for tests: only 127.0.0.1 and only in an e2e run (the UI says when it is on). */
function endpoints(): Endpoints {
  const test = process.env.SMOOVE_UPDATE_TEST_URL;
  if (test && process.env.SMOOVE_E2E === '1' && /^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(test)) {
    return { api: test, downloads: `${test}/${REPO}/releases/download`, test: true };
  }
  return { api: 'https://api.github.com', downloads: `https://github.com/${REPO}/releases/download`, test: false };
}

/** Running from the single-file portable .exe (test builds included). */
export function isPortable(): boolean {
  const portable = process.env.PORTABLE_EXECUTABLE_FILE;
  // the variable is inherited by child processes; the real portable runs extracted in %TEMP%
  const full = (p: string) => { try { return realpathSync.native(p).toLowerCase(); } catch { return resolve(p).toLowerCase(); } };
  return app.isPackaged && !!portable && existsSync(portable) && full(process.execPath).startsWith(full(tmpdir()) + sep);
}

export function detectInstallType(devBuild: boolean, ends: Endpoints): InstallType {
  const forced = process.env.SMOOVE_UPDATE_TEST_INSTALL;
  if (ends.test && (forced === 'zip' || forced === 'devbuild')) return forced;
  if (!app.isPackaged) return 'dev';
  if (devBuild) return 'devbuild';
  if (isPortable()) return 'portable';
  if (existsSync(join(dirname(process.execPath), `Uninstall ${app.getName()}.exe`))) return 'installed';
  return 'zip';
}

function sha256File(path: string): Promise<string> {
  return new Promise((ok, fail) => {
    const h = createHash('sha256');
    createReadStream(path).on('data', (d) => h.update(d)).on('end', () => ok(h.digest('hex'))).on('error', fail);
  });
}

export interface UpdaterHooks {
  window: () => BrowserWindow | null;
  /** recording, exporting or running diagnostics */
  busy: () => string | null;
}

type Head = { status: number; headers: Record<string, string | string[]> };

export class Updater extends EventEmitter {
  private ends = endpoints();
  private dir: string;
  private net: Session;
  private candidate: Candidate | null = null;
  private file: string | null = null;
  private hash: string | null = null;
  private abort: (() => void) | null = null;
  state: UpdateState;

  constructor(userData: string, devBuild: boolean, private hooks: UpdaterHooks) {
    super();
    this.dir = join(userData, 'updates');
    this.cleanup();
    // own in-memory session: no cookies, no cache, nothing but the allowed hosts
    this.net = session.fromPartition('smoove-updater', { cache: false });
    this.net.webRequest.onBeforeRequest((d, cb) => {
      const ok = this.allowed(d.url);
      if (!ok) log.warn('updater: blocked request', d.url.split('?')[0]);
      cb({ cancel: !ok });
    });
    const installType = detectInstallType(devBuild, this.ends);
    this.state = {
      status: 'idle', currentVersion: app.getVersion(), installType, testServer: this.ends.test,
      latestVersion: null, notes: null, publishedAt: null, assetName: null, size: null,
      received: 0, bytesPerSecond: 0, message: null, checkedAt: null,
      checkOnly: installType === 'dev' || installType === 'devbuild',
    };
    log.info('updater ready', { installType, testServer: this.ends.test });
  }

  private set(patch: Partial<UpdateState>): void {
    this.state = { ...this.state, ...patch };
    this.emit('state', this.state);
  }

  /** deletes only the updater's own temporary folder */
  private cleanup(): void {
    try { rmSync(this.dir, { recursive: true, force: true }); } catch { /* an open installer may hold it; next time */ }
  }

  private allowed(url: string): boolean {
    let u: URL;
    try { u = new URL(url); } catch { return false; }
    if (this.ends.test) return u.origin === this.ends.api;
    return u.protocol === 'https:' && (u.hostname === 'github.com' || u.hostname === 'api.github.com' || u.hostname.endsWith('.githubusercontent.com'));
  }

  /** GET with every redirect checked. */
  private get(url: string, onData: (chunk: Buffer) => void, accept = 'application/octet-stream'): { done: Promise<Head>; cancel: () => void } {
    let cancel = () => {};
    const done = new Promise<Head>((ok, fail) => {
      if (!this.allowed(url)) return fail(new Error('Endereço de atualização não permitido.'));
      const request = net.request({ url, redirect: 'manual', session: this.net, useSessionCookies: false });
      request.setHeader('User-Agent', `Smoove/${app.getVersion()}`);
      request.setHeader('Accept', accept);
      let settled = false;
      let timer: NodeJS.Timeout | undefined;
      let redirects = 0;
      const finish = (err: Error | null, value?: Head) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (err) { try { request.abort(); } catch { /* already closed */ } fail(err); } else ok(value!);
      };
      const arm = () => { clearTimeout(timer); timer = setTimeout(() => finish(new Error('A conexão parou de responder.')), STALL_MS); };
      cancel = () => finish(new Error('cancelled'));
      request.on('redirect', (_s, _m, next) => {
        if (++redirects > 5 || !this.allowed(next)) return finish(new Error('Redirecionamento não permitido durante a atualização.'));
        request.followRedirect();
      });
      request.on('response', (response) => {
        const status = response.statusCode;
        const headers = response.headers;
        response.on('data', (chunk: Buffer) => {
          if (settled) return;
          arm();
          try { if (status === 200) onData(chunk); } catch (e) { finish(e as Error); }
        });
        response.on('end', () => finish(null, { status, headers }));
        response.on('aborted', () => finish(new Error('A conexão foi interrompida.')));
        response.on('error', () => finish(new Error('A conexão foi interrompida.')));
      });
      request.on('error', () => finish(new Error('Falha de conexão. Verifique sua internet e tente de novo.')));
      arm();
      request.end();
    });
    return { done, cancel: () => cancel() };
  }

  private async getText(url: string, limit: number, accept?: string): Promise<Head & { text: string }> {
    const parts: Buffer[] = [];
    let total = 0;
    const r = await this.get(url, (c) => {
      total += c.length;
      if (total > limit) throw new Error('Resposta grande demais do servidor de atualizações.');
      parts.push(c);
    }, accept).done;
    return { ...r, text: Buffer.concat(parts).toString('utf8') };
  }

  async check(): Promise<UpdateState> {
    if (['checking', 'downloading', 'verifying', 'installing'].includes(this.state.status)) return this.state;
    if (this.state.status === 'ready') return this.state; // keep the verified download
    this.cleanup();
    this.candidate = null;
    this.file = null;
    this.set({ status: 'checking', message: null, received: 0 });
    try {
      const r = await this.getText(`${this.ends.api}/repos/${REPO}/releases/latest`, 2_000_000, 'application/vnd.github+json');
      const checkedAt = Date.now();
      if (r.status === 404) {
        log.info('update check', { status: 'no-release', type: this.state.installType });
        this.set({ status: 'no-release', checkedAt, latestVersion: null, notes: null, publishedAt: null, assetName: null, size: null, message: 'Ainda não há nenhuma versão publicada.' });
        return this.state;
      }
      const remaining = String(r.headers['x-ratelimit-remaining'] ?? '');
      if (r.status === 429 || (r.status === 403 && remaining === '0')) throw new Error('O GitHub limitou as consultas deste endereço de internet. Tente novamente mais tarde.');
      if (r.status !== 200) throw new Error(`O servidor de atualizações respondeu com erro ${r.status}.`);
      let json: unknown;
      try { json = JSON.parse(r.text); } catch { throw new Error('Resposta inválida do servidor de atualizações.'); }
      if (process.arch !== 'x64') throw new Error('As atualizações são publicadas apenas para Windows x64.');
      const result = evaluateRelease(json, app.getVersion(), this.state.installType, this.ends.downloads);
      if (result.kind === 'current') {
        this.set({ status: 'up-to-date', latestVersion: result.latest, notes: null, publishedAt: null, assetName: null, size: null, checkedAt });
      } else {
        this.candidate = result.candidate;
        this.set({
          status: 'available', latestVersion: result.version, notes: result.notes, publishedAt: result.publishedAt,
          assetName: result.candidate?.asset.name ?? null, size: result.candidate?.asset.size ?? null, checkedAt,
        });
      }
      log.info('update check', { status: this.state.status, latest: this.state.latestVersion, type: this.state.installType });
    } catch (e) {
      log.warn('update check failed', (e as Error).message);
      this.set({ status: 'error', message: (e as Error).message, checkedAt: Date.now() });
    }
    return this.state;
  }

  async download(): Promise<UpdateState> {
    const c = this.candidate;
    if (!c || !['available', 'cancelled', 'download-error'].includes(this.state.status)) return this.state;
    const busy = this.hooks.busy();
    if (busy) { this.set({ message: busy }); return this.state; }
    const part = join(this.dir, `${c.asset.name}.part`);
    let fd: number | null = null;
    let cancelled = false;
    this.abort = () => { cancelled = true; };
    this.set({ status: 'downloading', received: 0, bytesPerSecond: 0, message: null });
    try {
      const sums = await this.getText(c.sums.url, 65_536);
      if (sums.status !== 200) throw new Error('Não foi possível baixar o SHA256SUMS.txt; a atualização foi recusada.');
      const wanted = expectedHash(sums.text, c.asset);
      if (cancelled) throw new Error('cancelled');

      mkdirSync(this.dir, { recursive: true });
      fd = openSync(part, 'w');
      const hash = createHash('sha256');
      let received = 0;
      let lastAt = Date.now();
      let lastBytes = 0;
      const req = this.get(c.asset.url, (chunk) => {
        received += chunk.length;
        if (received > c.asset.size) throw new Error('O arquivo recebido é maior que o anunciado.');
        writeSync(fd!, chunk);
        hash.update(chunk);
        const now = Date.now();
        if (now - lastAt >= 250) {
          this.set({ received, bytesPerSecond: Math.round(((received - lastBytes) * 1000) / (now - lastAt)) });
          lastAt = now;
          lastBytes = received;
        }
      });
      this.abort = () => { cancelled = true; req.cancel(); };
      const r = await req.done;
      if (r.status !== 200) throw new Error(`O download falhou com erro ${r.status}.`);
      closeSync(fd);
      fd = null;
      this.set({ status: 'verifying', received });
      if (received !== c.asset.size) throw new Error('O download veio incompleto.');
      if (hash.digest('hex') !== wanted) throw new Error('A soma SHA-256 não confere. O arquivo foi descartado.');
      const head = Buffer.alloc(4);
      const h = openSync(part, 'r');
      readSync(h, head, 0, 4, 0);
      closeSync(h);
      if (!looksLikeArtifact(c.asset.name, head)) throw new Error('O arquivo baixado não é um pacote válido. Ele foi descartado.');
      const file = join(this.dir, c.asset.name);
      renameSync(part, file);
      this.file = file;
      this.hash = wanted;
      this.set({ status: 'ready', received });
      log.info('update downloaded and verified', { asset: c.asset.name, sha256: wanted });
    } catch (e) {
      if (fd !== null) closeSync(fd);
      this.cleanup();
      if (cancelled) this.set({ status: 'cancelled', received: 0, message: 'Download cancelado.' });
      else { log.warn('update download failed', (e as Error).message); this.set({ status: 'download-error', received: 0, message: (e as Error).message }); }
    } finally {
      this.abort = null;
    }
    return this.state;
  }

  cancel(): void { this.abort?.(); }

  async install(): Promise<UpdateState> {
    const c = this.candidate;
    const file = this.file;
    if (!c || !file || this.state.status !== 'ready') return this.state;
    const type = this.state.installType;
    const win = this.hooks.window();
    if (!win) return this.state;
    const busy = this.hooks.busy();
    if (busy) { this.set({ message: busy }); return this.state; }
    try {
      // check again right before using the file
      if (!existsSync(file) || (await sha256File(file)) !== this.hash) {
        this.cleanup();
        this.file = null;
        this.set({ status: 'download-error', message: 'O arquivo baixado mudou ou sumiu. Baixe novamente.' });
        return this.state;
      }
      if (type === 'zip') return await this.saveZip(win, c, file);

      const answer = await dialog.showMessageBox(win, {
        type: 'question',
        title: 'Instalar atualização',
        message: `Instalar o Smoove ${c.version}?`,
        detail: [
          type === 'portable'
            ? 'A nova versão é colocada ao lado da atual (que não é apagada) e o Smoove abre de novo por ela.'
            : 'O instalador é aberto e o Smoove fecha. Siga os passos do instalador.',
          'Projetos, gravações e configurações não são alterados.',
          'Estas versões ainda não têm assinatura digital: a verificação feita é a soma SHA-256 publicada na mesma versão. O Windows pode pedir confirmação.',
        ].join('\n\n'),
        buttons: [type === 'portable' ? 'Instalar e reiniciar' : 'Abrir instalador', 'Cancelar'],
        defaultId: 1, cancelId: 1, noLink: true,
      });
      if (answer.response !== 0) return this.state;
      const busyNow = this.hooks.busy();
      if (busyNow) { this.set({ message: busyNow }); return this.state; }

      this.set({ status: 'installing', message: null });
      if (type === 'portable') await this.installPortable(win, c, file);
      else await this.runInstaller(file);
    } catch (e) {
      this.set({ status: 'ready', message: (e as Error).message });
    }
    return this.state;
  }

  /** marks the file as downloaded from the internet, as a browser would */
  private markFromInternet(path: string): void {
    try { writeFileSync(`${path}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n'); } catch { /* not NTFS */ }
  }

  /** copies without ever overwriting; reuses an identical file already there */
  private async placeBeside(source: string, folder: string, name: string): Promise<string> {
    const { name: stem, ext } = parse(name);
    for (let i = 1; i < 50; i++) {
      const target = join(folder, i === 1 ? name : `${stem} (${i})${ext}`);
      if (existsSync(target)) {
        if ((await sha256File(target)) === this.hash) return target;
        continue;
      }
      await copyFile(source, target, constants.COPYFILE_EXCL);
      return target;
    }
    throw new Error('Já existem muitos arquivos com esse nome na pasta.');
  }

  private async installPortable(win: BrowserWindow, c: Candidate, file: string): Promise<void> {
    const folder = dirname(process.env.PORTABLE_EXECUTABLE_FILE!);
    let target: string;
    try {
      target = await this.placeBeside(file, folder, c.asset.name);
    } catch (e) {
      if (!['EACCES', 'EPERM', 'EROFS'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
      const r = await dialog.showSaveDialog(win, { title: 'A pasta atual não permite gravar. Onde salvar a nova versão?', defaultPath: join(app.getPath('downloads'), c.asset.name), filters: [{ name: 'Programa', extensions: ['exe'] }] });
      if (r.canceled || !r.filePath) { this.set({ status: 'ready' }); return; }
      target = await this.placeBeside(file, dirname(r.filePath), parse(r.filePath).base);
    }
    if ((await sha256File(target)) !== this.hash) throw new Error('A cópia da nova versão saiu diferente do arquivo verificado.');
    this.markFromInternet(target);
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('PORTABLE_EXECUTABLE')));
    try {
      await new Promise<void>((ok, fail) => {
        const child = spawn(target, [], { detached: true, stdio: 'ignore', cwd: dirname(target), env });
        child.once('error', fail);
        child.once('spawn', () => { child.unref(); ok(); });
      });
    } catch {
      throw new Error('O Windows não permitiu abrir a nova versão. A versão atual continua funcionando.');
    }
    app.quit();
  }

  private async runInstaller(file: string): Promise<void> {
    this.markFromInternet(file);
    // opened by Windows: the user sees the wizard and the system prompts
    const error = await shell.openPath(file);
    if (error) throw new Error(`Não foi possível abrir o instalador: ${error}`);
    setTimeout(() => app.quit(), 800);
  }

  private async saveZip(win: BrowserWindow, c: Candidate, file: string): Promise<UpdateState> {
    const r = await dialog.showSaveDialog(win, { title: 'Salvar o pacote da nova versão', defaultPath: join(app.getPath('downloads'), c.asset.name), filters: [{ name: 'ZIP', extensions: ['zip'] }] });
    if (r.canceled || !r.filePath) return this.state;
    await copyFile(file, r.filePath);
    this.markFromInternet(r.filePath);
    shell.showItemInFolder(r.filePath);
    this.set({ status: 'saved', message: `Salvo em ${r.filePath}. Feche o Smoove, extraia o ZIP em uma pasta nova e abra o Smoove.exe de lá.` });
    return this.state;
  }
}
