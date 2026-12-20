/**
 * Diagnostic report: pure formatting + anonymisation. The main process gathers
 * the data (system, GPUs, FFmpeg, one real encode per encoder) and this module
 * turns it into a single plain-text file a tester can send back by hand.
 */

export interface Identity { home: string; user: string; host: string }

function escapeRe(s: string): string { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/**
 * Remove personal data: the home folder (both slash styles), the account name
 * and the computer name. Everything else (encoder names, driver versions, FFmpeg
 * errors) is kept because that is what the report is for.
 */
export function anonymize(text: string, id: Identity): string {
  let out = text;
  const homes = new Set([id.home, id.home.replace(/\\/g, '/'), id.home.replace(/\\/g, '\\\\')].filter((h) => h.length > 3));
  for (const h of [...homes].sort((a, b) => b.length - a.length)) out = out.replace(new RegExp(escapeRe(h), 'gi'), '<HOME>');
  if (id.user.length >= 2) out = out.replace(new RegExp(`(?<![\\w])${escapeRe(id.user)}(?![\\w])`, 'gi'), '<USUARIO>');
  if (id.host.length >= 2) out = out.replace(new RegExp(`(?<![\\w-])${escapeRe(id.host)}(?![\\w-])`, 'gi'), '<COMPUTADOR>');
  return out;
}

export interface DiagEncoder {
  id: string;
  label: string;
  codec: string;
  vendor: string;
  hardware: boolean;
  compiled: boolean;
  ok: boolean;
  /** exact argument list given to FFmpeg (without the binary) */
  args: string[];
  exitCode: number | null;
  ms: number;
  frames: number;
  reason?: string;
  stderr: string;
  tenBit?: { ok: boolean; reason?: string };
  untestedNote?: string;
}

export interface DiagCapture { name: string; ok: boolean; args: string[]; ms: number; reason?: string; stderr: string }

export interface DiagData {
  app: { name: string; version: string; devBuild: boolean; electron: string; chrome: string };
  createdAt: string;
  system: { os: string; arch: string; cpu: string; cores: number; ramGb: number };
  gpus: Array<{ name: string; vendor: string; driver: string; driverDate?: string }>;
  displays: Array<{ size: string; scale: number; primary: boolean }>;
  ffmpeg: { path: string; version: string; hwEncoders: string[] };
  encoders: DiagEncoder[];
  capture: DiagCapture[];
  logTail: string[];
}

export function fps(e: { ok: boolean; frames: number; ms: number }): number | null {
  return e.ok && e.ms > 0 ? Math.round((e.frames / (e.ms / 1000)) * 10) / 10 : null;
}

function cmdLine(args: string[]): string {
  return 'ffmpeg ' + args.map((a) => (/[\s;"]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)).join(' ');
}

function indent(text: string, pad = '    '): string {
  return text.split(/\r?\n/).filter((l) => l.trim()).map((l) => pad + l).join('\n');
}

export function formatReport(d: DiagData, id: Identity): string {
  const L: string[] = [];
  const hr = '='.repeat(78);
  const ok = d.encoders.filter((e) => e.compiled && e.ok);
  const bad = d.encoders.filter((e) => e.compiled && !e.ok);
  const missing = d.encoders.filter((e) => !e.compiled);

  L.push(hr, `RELATÓRIO DE DIAGNÓSTICO — ${d.app.name} ${d.app.version}${d.app.devBuild ? ' (build de teste)' : ''}`, `Gerado em ${d.createdAt}`, hr, '');
  L.push('Este arquivo não é enviado automaticamente. Nomes de usuário, do computador e a pasta pessoal');
  L.push('foram trocados por <USUARIO>, <COMPUTADOR> e <HOME>. Confira antes de mandar.', '');

  L.push('RESUMO', '-'.repeat(78));
  L.push(`Funcionou (${ok.length}):`);
  for (const e of ok) L.push(`  ✔ ${e.id.padEnd(14)} ${e.label}${e.hardware ? ' [GPU]' : ' [CPU]'} — ${fps(e) ?? '?'} fps no teste${e.tenBit ? `, 10 bits: ${e.tenBit.ok ? 'sim' : 'não'}` : ''}`);
  L.push(`Não funcionou (${bad.length}):`);
  for (const e of bad) L.push(`  ✘ ${e.id.padEnd(14)} ${e.label} — ${e.reason ?? 'motivo desconhecido'}`);
  if (missing.length) L.push(`Não incluídos neste FFmpeg: ${missing.map((e) => e.id).join(', ')}`);
  for (const c of d.capture) L.push(`Captura ${c.name}: ${c.ok ? 'funcionou' : `falhou — ${c.reason ?? ''}`}`);
  const amd = d.gpus.some((g) => /amd|advanced micro|radeon/i.test(`${g.vendor} ${g.name}`));
  const amf = d.encoders.filter((e) => e.vendor === 'amd' && e.compiled);
  if (amd) L.push('', `GPU AMD encontrada. AMF: ${amf.map((e) => `${e.id} ${e.ok ? 'OK' : 'FALHOU'}`).join(', ') || 'nenhum encoder AMF neste FFmpeg'}.`);
  L.push('');

  L.push('SISTEMA', '-'.repeat(78));
  L.push(`Windows: ${d.system.os} (${d.system.arch})`, `CPU: ${d.system.cpu} — ${d.system.cores} threads`, `Memória: ${d.system.ramGb} GB`);
  L.push(`Electron ${d.app.electron} · Chromium ${d.app.chrome}`);
  for (const g of d.gpus) L.push(`GPU: ${g.name} — fabricante: ${g.vendor || '?'} — driver ${g.driver || '?'}${g.driverDate ? ` (${g.driverDate})` : ''}`);
  for (const s of d.displays) L.push(`Tela: ${s.size} escala ${Math.round(s.scale * 100)}%${s.primary ? ' (principal)' : ''}`);
  L.push('');

  L.push('FFMPEG', '-'.repeat(78), `Caminho: ${d.ffmpeg.path}`, indent(d.ffmpeg.version, '  '));
  L.push(`Encoders de hardware compilados: ${d.ffmpeg.hwEncoders.join(', ') || 'nenhum'}`, '');

  L.push('TESTE DE CADA ENCODER', '-'.repeat(78));
  for (const e of d.encoders) {
    L.push(`[${e.compiled ? (e.ok ? 'OK' : 'FALHOU') : 'AUSENTE'}] ${e.id} — ${e.label} (${e.codec}, ${e.hardware ? 'hardware' : 'CPU'})`);
    if (e.untestedNote) L.push(`  Aviso: ${e.untestedNote}`);
    if (!e.compiled) { L.push('  Não incluído neste build do FFmpeg.', ''); continue; }
    L.push(`  Comando: ${cmdLine(e.args)}`);
    L.push(`  Saída: código ${e.exitCode ?? 'nenhum (encerrado)'} em ${e.ms} ms${fps(e) ? ` — ${fps(e)} fps (${e.frames} quadros)` : ''}`);
    if (!e.ok) L.push(`  Motivo: ${e.reason ?? 'desconhecido'}`);
    if (e.tenBit) L.push(`  10 bits: ${e.tenBit.ok ? 'funcionou' : `falhou — ${e.tenBit.reason ?? ''}`}`);
    if (e.stderr.trim()) L.push('  Mensagens do FFmpeg:', indent(e.stderr.split(/\r?\n/).slice(-40).join('\n')));
    L.push('');
  }

  L.push('TESTE DE CAPTURA', '-'.repeat(78));
  for (const c of d.capture) {
    L.push(`[${c.ok ? 'OK' : 'FALHOU'}] ${c.name} em ${c.ms} ms`, `  Comando: ${cmdLine(c.args)}`);
    if (!c.ok) L.push(`  Motivo: ${c.reason ?? ''}`);
    if (c.stderr.trim()) L.push('  Mensagens do FFmpeg:', indent(c.stderr.split(/\r?\n/).slice(-20).join('\n')));
    L.push('');
  }

  if (d.logTail.length) L.push('ÚLTIMAS LINHAS DO LOG', '-'.repeat(78), ...d.logTail, '');
  return anonymize(L.join('\n'), id);
}
