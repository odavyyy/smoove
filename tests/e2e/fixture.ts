/** Builds a synthetic Smoove project on disk with FFmpeg (no screen capture needed). */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { defaultEditState } from '../../src/shared/defaults';

export function ffmpegBin(): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return process.env.SMOOVE_FFMPEG || require('ffmpeg-static');
}

export function makeFixture(root: string, opts: { seconds?: number; width?: number; height?: number; fps?: number; webcam?: boolean } = {}): string {
  const sec = opts.seconds ?? 6; const W = opts.width ?? 1920; const H = opts.height ?? 1080; const fps = opts.fps ?? 30;
  const dir = path.join(root, `fixture-${W}x${H}-${sec}s-${Date.now()}`);
  fs.mkdirSync(path.join(dir, 'media'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'tracks'), { recursive: true });
  const ff = ffmpegBin();
  const q = ['-hide_banner', '-loglevel', 'error', '-y'];
  execFileSync(ff, [...q, '-f', 'lavfi', '-i', `testsrc2=s=${W}x${H}:r=${fps}`, '-t', String(sec), '-c:v', 'libx264', '-preset', 'ultrafast', '-g', String(fps), '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path.join(dir, 'media/screen.mp4')]);
  // "voice": tone bursts with silence between them (opus/webm like the recorder produces)
  execFileSync(ff, [...q, '-f', 'lavfi', '-i', `sine=f=220:sample_rate=48000:d=${sec}`, '-af', "volume='if(lt(mod(t,2),1),0.5,0)':eval=frame", '-c:a', 'libopus', path.join(dir, 'media/mic.webm')]);
  let webcam: Record<string, unknown> | undefined;
  if (opts.webcam) {
    execFileSync(ff, [...q, '-f', 'lavfi', '-i', `testsrc=s=640x480:r=30`, '-t', String(sec), '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '15', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', path.join(dir, 'media/webcam.mp4')]);
    webcam = { file: 'media/webcam.mp4', intervals: [{ epochStart: 1000, epochEnd: 1000 + sec * 1000, mediaStart: 0 }], width: 640, height: 480 };
  }
  const cursor = [];
  for (let t = 0; t <= sec; t += 1 / 60) cursor.push({ t, x: W / 2 + Math.cos(t) * W * 0.3, y: H / 2 + Math.sin(t * 1.3) * H * 0.3 });
  const clicks = [{ t: 1, x: W * 0.3, y: H * 0.3, button: 'left', dur: 0.12 }, { t: 3.5, x: W * 0.7, y: H * 0.6, button: 'right', dur: 0.1 }];
  fs.writeFileSync(path.join(dir, 'tracks/cursor.json'), JSON.stringify(cursor));
  fs.writeFileSync(path.join(dir, 'tracks/clicks.json'), JSON.stringify(clicks));
  const iv = [{ epochStart: 1000, epochEnd: 1000 + sec * 1000, mediaStart: 0 }];
  const edit = defaultEditState(sec);
  edit.cursor.sound.enabled = true;
  const manifest = {
    schema: 1, id: path.basename(dir), name: 'Fixture', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    app: { name: 'Smoove', version: 'test' },
    recording: {
      screen: { file: 'media/screen.mp4', intervals: iv, width: W, height: H, fps, duration: sec, backend: 'imported', encoder: 'libx264', region: { x: 0, y: 0, w: W, h: H }, sourceLabel: 'fixture' },
      mic: { file: 'media/mic.webm', intervals: iv },
      ...(webcam ? { webcam } : {}),
      tracks: { cursor: 'tracks/cursor.json', clicks: 'tracks/clicks.json' },
    },
    edit,
  };
  fs.writeFileSync(path.join(dir, 'project.json'), JSON.stringify(manifest));
  return dir;
}

export function probeFile(file: string): { video: string; audio: string; width: number; height: number; duration: number } {
  let err = '';
  try { execFileSync(ffmpegBin(), ['-hide_banner', '-i', file], { stdio: ['ignore', 'ignore', 'pipe'] }); } catch (e) { err = String((e as { stderr: Buffer }).stderr); }
  const v = /Video: (\w+).*?(\d{2,5})x(\d{2,5})/.exec(err);
  const a = /Audio: (\w+)/.exec(err);
  const d = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(err);
  return { video: v?.[1] ?? '', audio: a?.[1] ?? '', width: Number(v?.[2] ?? 0), height: Number(v?.[3] ?? 0), duration: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0 };
}
