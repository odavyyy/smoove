import { describe, it, expect } from 'vitest';
import { assetName, compareVersions, evaluateRelease, expectedHash, looksLikeArtifact, parseVersion } from '@core/update/release';

const BASE = 'https://github.com/odavyyy/smoove/releases/download';
const H = 'a'.repeat(64);
function release(v: string, over: Record<string, unknown> = {}) {
  const names = [`Smoove-Setup-${v}.exe`, `Smoove-${v}-portatil.exe`, `Smoove-${v}-win-x64.zip`, 'SHA256SUMS.txt'];
  return {
    tag_name: `v${v}`, draft: false, prerelease: false, published_at: '2027-01-10T12:00:00Z', body: 'Novidades',
    assets: names.map((name) => ({ name, size: 1000, state: 'uploaded', digest: null, browser_download_url: `${BASE}/v${v}/${name}` })),
    ...over,
  };
}

describe('versions', () => {
  it('parses and compares', () => {
    expect(parseVersion('1.2.3')).toEqual([1, 2, 3]);
    expect(parseVersion('1.2')).toBeNull();
    expect(parseVersion('1.2.3-beta')).toBeNull();
    expect(compareVersions('0.10.0', '0.9.9')).toBe(1);
    expect(compareVersions('0.1.0', '0.1.0')).toBe(0);
    expect(compareVersions('0.1.0', '0.2.0')).toBe(-1);
  });
});

describe('asset names match electron-builder.yml', () => {
  it('names', () => {
    expect(assetName('installed', '1.0.0')).toBe('Smoove-Setup-1.0.0.exe');
    expect(assetName('portable', '1.0.0')).toBe('Smoove-1.0.0-portatil.exe');
    expect(assetName('zip', '1.0.0')).toBe('Smoove-1.0.0-win-x64.zip');
    expect(assetName('devbuild', '1.0.0')).toBeNull();
    expect(assetName('dev', '1.0.0')).toBeNull();
  });
});

describe('evaluateRelease', () => {
  it('same or older version → current', () => {
    expect(evaluateRelease(release('0.1.0'), '0.1.0', 'installed', BASE)).toEqual({ kind: 'current', latest: '0.1.0' });
    expect(evaluateRelease(release('0.0.9'), '0.1.0', 'installed', BASE).kind).toBe('current');
  });
  it('newer → picks the file for this kind of install', () => {
    const r = evaluateRelease(release('0.2.0'), '0.1.0', 'portable', BASE);
    expect(r.kind).toBe('update');
    if (r.kind !== 'update' || !r.candidate) throw new Error('no candidate');
    expect(r.candidate.asset.name).toBe('Smoove-0.2.0-portatil.exe');
    expect(r.candidate.asset.url).toBe(`${BASE}/v0.2.0/Smoove-0.2.0-portatil.exe`);
    expect(r.candidate.sums.name).toBe('SHA256SUMS.txt');
  });
  it('test build / source: tells about the version but offers no file', () => {
    const r = evaluateRelease(release('0.2.0'), '0.1.0', 'devbuild', BASE);
    expect(r).toMatchObject({ kind: 'update', version: '0.2.0', candidate: null });
  });
  it('refuses drafts, pre-releases and odd tags', () => {
    expect(() => evaluateRelease(release('0.2.0', { draft: true }), '0.1.0', 'zip', BASE)).toThrow(/rascunho/);
    expect(() => evaluateRelease(release('0.2.0', { prerelease: true }), '0.1.0', 'zip', BASE)).toThrow(/pré-lançamento/);
    expect(() => evaluateRelease(release('0.2.0', { tag_name: 'latest' }), '0.1.0', 'zip', BASE)).toThrow(/tag/);
  });
  it('refuses a file hosted anywhere else', () => {
    const r = release('0.2.0');
    (r.assets[2] as { browser_download_url: string }).browser_download_url = 'https://example.com/Smoove-0.2.0-win-x64.zip';
    expect(() => evaluateRelease(r, '0.1.0', 'zip', BASE)).toThrow(/inesperado/);
  });
  it('refuses missing files, missing sums, bad sizes, unfinished uploads', () => {
    const noZip = release('0.2.0'); noZip.assets.splice(2, 1);
    expect(() => evaluateRelease(noZip, '0.1.0', 'zip', BASE)).toThrow(/não tem o arquivo/);
    const noSums = release('0.2.0'); noSums.assets.splice(3, 1);
    expect(() => evaluateRelease(noSums, '0.1.0', 'zip', BASE)).toThrow(/SHA256SUMS/);
    const huge = release('0.2.0'); (huge.assets[2] as { size: number }).size = 2 ** 31;
    expect(() => evaluateRelease(huge, '0.1.0', 'zip', BASE)).toThrow(/Tamanho/);
    const up = release('0.2.0'); (up.assets[2] as { state: string }).state = 'new';
    expect(() => evaluateRelease(up, '0.1.0', 'zip', BASE)).toThrow(/enviado/);
  });
  it('garbage → error', () => {
    expect(() => evaluateRelease(null, '0.1.0', 'zip', BASE)).toThrow();
    expect(() => evaluateRelease('x', '0.1.0', 'zip', BASE)).toThrow();
  });
});

describe('expectedHash', () => {
  const asset = { name: 'Smoove-0.2.0-win-x64.zip', digest: null };
  it('reads the line for the file (text or binary mode)', () => {
    expect(expectedHash(`${H}  Smoove-0.2.0-win-x64.zip\n${'b'.repeat(64)}  outro.exe\n`, asset)).toBe(H);
    expect(expectedHash(`${H.toUpperCase()} *Smoove-0.2.0-win-x64.zip\r\n`, asset)).toBe(H);
  });
  it('refuses when missing or ambiguous', () => {
    expect(() => expectedHash(`${H}  outro.zip\n`, asset)).toThrow(/soma única/);
    expect(() => expectedHash(`${H}  Smoove-0.2.0-win-x64.zip\n${'c'.repeat(64)}  Smoove-0.2.0-win-x64.zip\n`, asset)).toThrow(/soma única/);
    expect(() => expectedHash(`${H}  release/0.2.0/Smoove-0.2.0-win-x64.zip\n`, asset)).toThrow(/soma única/);
  });
  it('refuses when GitHub digest disagrees', () => {
    expect(() => expectedHash(`${H}  Smoove-0.2.0-win-x64.zip\n`, { ...asset, digest: `sha256:${'f'.repeat(64)}` })).toThrow(/não bate/);
    expect(expectedHash(`${H}  Smoove-0.2.0-win-x64.zip\n`, { ...asset, digest: `sha256:${H}` })).toBe(H);
  });
});

describe('looksLikeArtifact', () => {
  it('checks magic bytes', () => {
    expect(looksLikeArtifact('a.exe', new Uint8Array([0x4d, 0x5a]))).toBe(true);
    expect(looksLikeArtifact('a.zip', new Uint8Array([0x50, 0x4b]))).toBe(true);
    expect(looksLikeArtifact('a.zip', new Uint8Array([0x4d, 0x5a]))).toBe(false);
    expect(looksLikeArtifact('a.msi', new Uint8Array([0x4d, 0x5a]))).toBe(false);
  });
});
