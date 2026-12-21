/**
 * Pure update rules: versions, which release file fits this copy of the app,
 * and the published SHA-256 sums. Ported from the author's Rembg Studio
 * (github.com/odavyyy/rembg-studio, electron/release.ts) with Smoove's names.
 */
export const REPO = 'odavyyy/smoove';
export const RELEASES_PAGE = `https://github.com/${REPO}/releases`;
export const MAX_ASSET_BYTES = 1024 * 1024 * 1024;

/** installed = NSIS, portable = single .exe, zip = extracted folder, devbuild = "Smoove Dev" test build, dev = running from source. */
export type InstallType = 'installed' | 'portable' | 'zip' | 'devbuild' | 'dev';

export interface ReleaseAsset { name: string; size: number; url: string; digest: string | null }

export interface Candidate {
  version: string;
  notes: string;
  publishedAt: string | null;
  asset: ReleaseAsset;
  sums: ReleaseAsset;
}

const VERSION = /^(\d{1,5})\.(\d{1,5})\.(\d{1,5})$/;

export function parseVersion(v: string): [number, number, number] | null {
  const m = VERSION.exec(v);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

export function compareVersions(a: string, b: string): number {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) throw new Error(`Versão inválida: ${!x ? a : b}`);
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i] ? 1 : -1;
  return 0;
}

/** File names produced by electron-builder.yml (Windows x64 only). */
export function assetName(type: InstallType, version: string): string | null {
  if (type === 'installed') return `Smoove-Setup-${version}.exe`;
  if (type === 'portable') return `Smoove-${version}-portatil.exe`;
  if (type === 'zip') return `Smoove-${version}-win-x64.zip`;
  return null; // test builds and source checkouts only check
}

export type Evaluation =
  | { kind: 'update'; candidate: Candidate | null; version: string; notes: string; publishedAt: string | null }
  | { kind: 'current'; latest: string };

/**
 * Reads the answer of /releases/latest. The server already leaves drafts and
 * pre-releases out; we check again anyway.
 * @param downloadBase required prefix of every asset URL
 */
export function evaluateRelease(json: unknown, current: string, type: InstallType, downloadBase: string): Evaluation {
  if (!json || typeof json !== 'object') throw new Error('Resposta inválida do servidor de atualizações.');
  const r = json as Record<string, unknown>;
  if (r.draft !== false || r.prerelease !== false) throw new Error('A versão encontrada é um rascunho ou pré-lançamento e foi ignorada.');
  const tag = String(r.tag_name ?? '');
  const version = tag.startsWith('v') ? tag.slice(1) : '';
  if (!parseVersion(version)) throw new Error(`A versão publicada tem uma tag não reconhecida (${tag || 'sem tag'}).`);
  // never offer the same version or an older one
  if (compareVersions(version, current) <= 0) return { kind: 'current', latest: version };

  const notes = String(r.body ?? '').slice(0, 20_000);
  const publishedAt = typeof r.published_at === 'string' ? r.published_at : null;
  const wanted = assetName(type, version);
  if (!wanted) return { kind: 'update', candidate: null, version, notes, publishedAt };

  const assets = Array.isArray(r.assets) ? (r.assets as Array<Record<string, unknown>>) : [];
  const pick = (name: string): ReleaseAsset => {
    const a = assets.find((x) => x?.name === name);
    if (!a) throw new Error(`A versão ${version} não tem o arquivo ${name}.`);
    const expected = `${downloadBase}/${tag}/${name}`;
    if (a.browser_download_url !== expected) throw new Error(`Endereço inesperado para ${name}; a atualização foi recusada.`);
    if (a.state && a.state !== 'uploaded') throw new Error(`O arquivo ${name} ainda não terminou de ser enviado.`);
    const size = a.size as number;
    if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_ASSET_BYTES) throw new Error(`Tamanho inválido para ${name}.`);
    return { name, size, url: expected, digest: typeof a.digest === 'string' ? a.digest : null };
  };
  return { kind: 'update', version, notes, publishedAt, candidate: { version, notes, publishedAt, asset: pick(wanted), sums: pick('SHA256SUMS.txt') } };
}

/** Expected hash of the asset. Without a published sum the update is refused. */
export function expectedHash(sumsText: string, asset: Pick<ReleaseAsset, 'name' | 'digest'>): string {
  const found: string[] = [];
  for (const line of sumsText.split(/\r?\n/)) {
    const m = /^([0-9a-fA-F]{64})[ \t]+\*?(.+?)\s*$/.exec(line);
    if (m && m[2] === asset.name) found.push(m[1].toLowerCase());
  }
  if (found.length !== 1) throw new Error(`SHA256SUMS.txt não tem uma soma única para ${asset.name}; a atualização foi recusada.`);
  if (asset.digest) {
    const m = /^sha256:([0-9a-f]{64})$/i.exec(asset.digest);
    if (m && m[1].toLowerCase() !== found[0]) throw new Error('A soma do SHA256SUMS.txt não bate com a informada pelo GitHub; a atualização foi recusada.');
  }
  return found[0];
}

/** First bytes: an .exe starts with "MZ", a .zip with "PK". */
export function looksLikeArtifact(name: string, head: Uint8Array): boolean {
  if (name.endsWith('.exe')) return head[0] === 0x4d && head[1] === 0x5a;
  if (name.endsWith('.zip')) return head[0] === 0x50 && head[1] === 0x4b;
  return false;
}

export type UpdateStatus =
  | 'idle' | 'checking' | 'up-to-date' | 'no-release' | 'available' | 'downloading' | 'verifying'
  | 'ready' | 'installing' | 'saved' | 'cancelled' | 'error' | 'download-error';

export interface UpdateState {
  status: UpdateStatus;
  currentVersion: string;
  installType: InstallType;
  testServer: boolean;
  latestVersion: string | null;
  notes: string | null;
  publishedAt: string | null;
  assetName: string | null;
  size: number | null;
  received: number;
  bytesPerSecond: number;
  message: string | null;
  checkedAt: number | null;
  /** true when this copy can only check (test build / source): the user downloads from the releases page. */
  checkOnly: boolean;
}
