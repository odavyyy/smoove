import type { EditState, ClickStyle, AudioTrackSettings } from './project';

const click = (color: string, effect: ClickStyle['effect'] = 'ripple'): ClickStyle => ({
  effect, color, size: 1, duration: 0.55,
});
const track = (enabled: boolean, volume = 1): AudioTrackSettings => ({ enabled, volume, fadeIn: 0, fadeOut: 0 });

export function defaultEditState(duration: number): EditState {
  return {
    segments: [{ id: 'seg-0', srcStart: 0, srcEnd: duration, speed: 1 }],
    annotations: [],
    canvas: {
      aspect: 'auto',
      fit: 'contain',
      customAspect: { w: 16, h: 9 },
      background: { kind: 'mesh', colors: ['#0B3D3A', '#1C2A55', '#7CF2C2'], angle: 135, blur: 0 },
      padding: 6,
      radius: 14,
      shadow: { enabled: true, blur: 40, opacity: 0.45, offsetY: 18 },
      inset: { enabled: false, color: '#ffffff', width: 1 },
    },
    cursor: {
      visible: true,
      shape: 'arrow',
      size: 30,
      fill: '#ffffff',
      outline: '#111111',
      outlineWidth: 1.6,
      shadow: { enabled: true, color: 'rgba(0,0,0,0.45)', blur: 8, offsetX: 0, offsetY: 3 },
      glow: { enabled: false, color: '#7CF2C2', radius: 14 },
      smoothing: 0.55,
      speed: 1,
      interpolation: 'catmull',
      tilt: 0,
      hideWhenIdle: 0,
      pressScale: 0.85,
      motionBlur: 0,
      wobble: 0,
      clickLeft: click('#7CF2C2'),
      clickRight: click('#FFB86B', 'waves'),
      clickMiddle: click('#9AA8FF', 'orb'),
      sound: { enabled: false, preset: 'soft', volume: 0.6 },
    },
    zoom: {
      enabled: true,
      motion: {
        enabled: true, zoom: 1.8, inSpeed: 1.6, outSpeed: 1.1, smoothing: 0.4,
        dwell: 0.6, holdAfter: 1.2, minMove: 0.12, windowSec: 1.6, lookahead: 0.35,
      },
      idle: { enabled: false, after: 3, action: 'reset', zoom: 2.2 },
      click: {
        enabled: true,
        left: { enabled: true, zoom: 2, hold: 1.4 },
        right: { enabled: false, zoom: 2, hold: 1.4 },
        middle: { enabled: false, zoom: 2, hold: 1.4 },
        double: { enabled: true, zoom: 2.4, hold: 1.8 },
      },
      manual: [],
      edges: 'clamp',
      maxZoom: 4,
    },
    camera3d: {
      enabled: false, mode: 'auto', intensity: 0.65, yaw: 22, pitch: 8, roll: 3, perspective: 0.6, drift: 0.4,
      changeEvery: 7, closer: 1.15, motionBlur: 0.5, depthBlur: 0.4, blackBackground: true,
    },
    webcam: {
      enabled: true,
      shape: 'circle',
      size: 0.24,
      aspect: 4 / 3,
      x: 0.86,
      y: 0.8,
      radius: 22,
      mirror: true,
      border: { enabled: true, color: '#ffffff', width: 3 },
      shadow: { enabled: true, blur: 30, opacity: 0.45 },
      filters: { brightness: 1, contrast: 1, saturation: 1, grayscale: 0, blur: 0 },
      background: { mode: 'none', color: '#1C2A55', blur: 12 },
      faceTracking: { enabled: false, framing: 0.5, minZoom: 1, maxZoom: 2.2, smoothing: 1.2, deadZone: 0.04 },
      voiceZoom: {
        enabled: false, zoom: 1.18, speed: 2, maxZoom: 2.6, growBubble: 0,
      },
      voiceGlow: { enabled: false, color: '#7CF2C2', strength: 0.8 },
    },
    audio: {
      mic: track(true),
      system: track(true),
      music: { ...track(false, 0.35), offset: 0, loop: true, duckOnVoice: 0.5 },
    },
    vad: { sensitivity: 0.5, minSpeech: 0.25, minSilence: 0.6 },
  };
}
