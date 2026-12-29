/**
 * Project file model (project.json). Everything the editor can change lives in
 * `edit`; everything captured lives in `recording` + tracks on disk. Effects are
 * always recomputed from raw tracks, so recordings never need to be redone.
 */

export const PROJECT_SCHEMA = 1;

// ---------------------------------------------------------------------------
// Captured data
// ---------------------------------------------------------------------------

/** One active (unpaused) stretch of a stream: epoch ms ↔ media seconds. */
export interface StreamInterval {
  epochStart: number;
  epochEnd: number;
  /** Media time (s) of this stream at epochStart. */
  mediaStart: number;
}

export interface CapturedStream {
  file: string; // relative to project dir
  intervals: StreamInterval[];
  /** Manual sync nudge (s), added to the stream's own time: positive plays it earlier. */
  offset?: number;
}

export interface ScreenStream extends CapturedStream {
  width: number;
  height: number;
  fps: number;
  duration: number;
  /** 'cursor-only': nothing was captured from the screen; the video is a flat placeholder. */
  backend: 'ddagrab' | 'gdigrab' | 'imported' | 'cursor-only';
  encoder: string;
  /** Capture rect in physical screen pixels (virtual desktop space). */
  region: { x: number; y: number; w: number; h: number };
  sourceLabel: string;
}

export interface VideoStream extends CapturedStream {
  width: number;
  height: number;
  deviceLabel?: string;
}

export interface AudioStream extends CapturedStream {
  deviceLabel?: string;
}

export interface CursorSample { t: number; x: number; y: number }
export type MouseButton = 'left' | 'right' | 'middle';
export interface ClickEvent {
  t: number;
  x: number;
  y: number;
  button: MouseButton;
  /** Press duration (s); 0 when the release was not observed. */
  dur: number;
  /** True for the second click of a double click. */
  double?: boolean;
}

export interface FaceSample { t: number; x: number; y: number; w: number; h: number; score: number }
export interface VadData {
  /** Envelope sample rate (Hz) of `level`. */
  rate: number;
  /** 0..1 voice activity intensity per envelope sample. */
  level: number[];
  /** Detected speech segments in project time (s). */
  segments: Array<{ start: number; end: number }>;
}

// ---------------------------------------------------------------------------
// Editable state
// ---------------------------------------------------------------------------

export interface Segment {
  id: string;
  srcStart: number;
  srcEnd: number;
  /** Constant speed, or the ramp start speed when `speedEnd` is set. */
  speed: number;
  /** When set, speed ramps linearly (in output time) from `speed` to `speedEnd`. */
  speedEnd?: number;
}

export type EasingName =
  | 'linear' | 'easeIn' | 'easeOut' | 'easeInOut'
  | 'easeInOutCubic' | 'easeOutBack' | 'easeInOutExpo' | 'smoothstep';

export interface ZoomKeyframe {
  id: string;
  /** Source time (s) at which the zoom is fully in. */
  t: number;
  /** How long it holds (s) before transitioning out. */
  duration: number;
  /** Normalized center 0..1 in screen video space. */
  x: number;
  y: number;
  zoom: number;
  easing: EasingName;
  /** Transition length in / out (s). */
  transitionIn: number;
  transitionOut: number;
  /** When true, x/y follow the cursor while the keyframe is active. */
  followCursor?: boolean;
}

export interface ZoomSettings {
  /** Global master switch for all automatic modes (manual still applies). */
  enabled: boolean;
  motion: {
    enabled: boolean;
    zoom: number;            // intensity (1 = none)
    inSpeed: number;         // spring frequency (Hz) when zooming in
    outSpeed: number;        // spring frequency (Hz) when zooming out
    smoothing: number;       // 0..1 extra pan damping
    dwell: number;           // s the cluster must persist before zooming in
    holdAfter: number;       // s to stay zoomed after activity spreads out
    minMove: number;         // normalized distance to leave the safe zone
    windowSec: number;       // activity analysis window
    lookahead: number;       // s to anticipate motion (offline advantage)
  };
  idle: {
    enabled: boolean;
    after: number;           // s without motion
    action: 'zoomIn' | 'hold' | 'reset' | 'freeze';
    zoom: number;
  };
  click: {
    enabled: boolean;
    left: ClickZoomRule;
    right: ClickZoomRule;
    middle: ClickZoomRule;
    double: ClickZoomRule;
  };
  manual: ZoomKeyframe[];
  /** Viewport edge behaviour. */
  edges: 'clamp' | 'free' | 'elastic';
  /** Max zoom any mode may reach. */
  maxZoom: number;
}

export interface ClickZoomRule { enabled: boolean; zoom: number; hold: number }

export type CursorShape = 'arrow' | 'arrowRound' | 'macos' | 'pointer' | 'dot' | 'ring' | 'crosshair' | 'image';
export type ClickEffect = 'none' | 'ripple' | 'waves' | 'orb' | 'pressure' | 'spotlight';

export interface CursorStyle {
  visible: boolean;
  shape: CursorShape;
  imageDataUrl?: string;
  size: number;                // px at 1080p
  fill: string;
  outline: string;
  outlineWidth: number;        // px at 1080p
  shadow: { enabled: boolean; color: string; blur: number; offsetX: number; offsetY: number };
  glow: { enabled: boolean; color: string; radius: number };
  smoothing: number;           // 0 (raw) .. 1 (very smooth)
  speed: number;               // response multiplier (0.25..3)
  interpolation: 'linear' | 'catmull';
  tilt: number;                // degrees of motion tilt (0 = off)
  hideWhenIdle: number;        // s idle before fading out (0 = never)
  pressScale: number;          // scale while pressed (1 = none)
  motionBlur: number;          // 0 (off) .. 1: trail of fading copies along the last ~60 ms of movement
  wobble: number;              // 0 (off) .. 1: pendulum swing around the tip driven by acceleration (sways when stopping)
  clickLeft: ClickStyle;
  clickRight: ClickStyle;
  clickMiddle: ClickStyle;
  sound: { enabled: boolean; preset: ClickSoundPreset; volume: number };
}

/** size: multiplier of the default size (1 = 100%). */
export interface ClickStyle { effect: ClickEffect; color: string; size: number; duration: number }
export type ClickSoundPreset = 'soft' | 'pop' | 'mouse' | 'mouseSoft' | 'trackpad';

export type BackgroundKind = 'gradient' | 'solid' | 'image' | 'mesh';
export interface CanvasStyle {
  aspect: 'auto' | '16:9' | '9:16' | '1:1' | '4:3' | '4:5' | '21:9' | 'custom';
  customAspect: { w: number; h: number };
  /** With another aspect: show the whole screen, or fill the frame and follow the cursor. */
  fit: 'contain' | 'cover';
  background: {
    kind: BackgroundKind;
    colors: string[];          // gradient/mesh stops, solid uses [0]
    angle: number;             // gradient angle (deg)
    imageDataUrl?: string;
    blur: number;              // image blur px
  };
  padding: number;             // % of shorter side
  radius: number;              // px at 1080p
  shadow: { enabled: boolean; blur: number; opacity: number; offsetY: number };
  inset: { enabled: boolean; color: string; width: number };
}

export interface WebcamStyle {
  enabled: boolean;
  shape: 'circle' | 'rounded' | 'rect' | 'squircle';
  /** Height as fraction of output height. */
  size: number;
  aspect: number;              // width/height for non-circle shapes
  x: number;                   // normalized center
  y: number;
  radius: number;              // px at 1080p for rounded
  mirror: boolean;
  border: { enabled: boolean; color: string; width: number };
  shadow: { enabled: boolean; blur: number; opacity: number };
  filters: { brightness: number; contrast: number; saturation: number; grayscale: number; blur: number };
  background: { mode: 'none' | 'blur' | 'color' | 'remove'; color: string; blur: number };
  faceTracking: {
    enabled: boolean;
    /** Desired face height as fraction of the bubble height. */
    framing: number;
    minZoom: number;
    maxZoom: number;
    smoothing: number;         // spring Hz (lower = smoother)
    deadZone: number;          // normalized movement ignored
  };
  voiceZoom: {
    enabled: boolean;
    zoom: number;              // extra zoom while speaking (detection settings: edit.vad)
    speed: number;             // spring Hz
    maxZoom: number;
    growBubble: number;        // extra bubble size fraction while speaking (0 = off)
  };
  /** Voice-reactive border glow. */
  voiceGlow: { enabled: boolean; color: string; strength: number };
}

/** The recording as a plane in 3D space, seen by a camera that follows the zoom from an angle. */
export interface Camera3DStyle {
  enabled: boolean;
  /** 'auto': a new angle each time the zoom moves elsewhere. 'fixed': always yaw/pitch/roll. */
  mode: 'auto' | 'fixed';
  intensity: number;           // 0..1 of the largest automatic angle
  yaw: number;                 // degrees, fixed mode (+ = right side closer)
  pitch: number;               // degrees, fixed mode (+ = top closer)
  roll: number;                // degrees, fixed mode
  perspective: number;         // 0 (telephoto) .. 1 (wide angle)
  drift: number;               // 0..1 slow movement while the camera stays put
  changeEvery: number;         // s without a new shot before changing the angle anyway (0 = never)
  closer: number;              // extra magnification (1 = none)
  motionBlur: number;          // 0..1 of a 1/15 s shutter, camera movement only
  depthBlur: number;           // 0..1
  blackBackground: boolean;    // black around the plane instead of the project background
}

export type AnnotationKind = 'text' | 'arrow' | 'box' | 'highlight' | 'blur';
/** Drawn over the recorded screen. Source time (s) + normalized screen coordinates. */
export interface Annotation {
  id: string;
  kind: AnnotationKind;
  start: number;
  end: number;
  /** Top-left corner; centre for text; tail for arrows (the tip is x+w, y+h, any sign). */
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  text: string;
  size: number;                // text px on a 1080 px tall screen
  thickness: number;           // line px on a 1080 px tall screen
  filled: boolean;             // text: coloured background
  strength: number;            // 0..1: blur amount, or how dark the rest gets (highlight)
  hide: 'blur' | 'pixel' | 'solid';
}

export interface AudioTrackSettings {
  enabled: boolean;
  volume: number;              // linear gain 0..2
  fadeIn: number;              // s
  fadeOut: number;             // s
}

export interface AudioSettings {
  mic: AudioTrackSettings;
  system: AudioTrackSettings;
  music: AudioTrackSettings & { file?: string; offset: number; loop: boolean; duckOnVoice: number };
  /** Keep pitch on sped-up segments (true) or chipmunk (false). */
}

export interface EditState {
  segments: Segment[];
  annotations: Annotation[];
  canvas: CanvasStyle;
  cursor: CursorStyle;
  zoom: ZoomSettings;
  camera3d: Camera3DStyle;
  webcam: WebcamStyle;
  audio: AudioSettings;
  vad: { sensitivity: number; minSpeech: number; minSilence: number };
}

export interface ProjectManifest {
  schema: number;
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  app: { name: string; version: string };
  recording: {
    screen: ScreenStream;
    webcam?: VideoStream;
    mic?: AudioStream;
    system?: AudioStream;
    tracks: { cursor: string; clicks: string; face?: string; vad?: string; activity?: string };
    /** Hz the input hook delivered on average (diagnostics). */
    inputRate?: number;
  };
  edit: EditState;
}

/** The fully loaded project used by the renderer (manifest + tracks). */
export interface LoadedProject {
  dir: string;
  manifest: ProjectManifest;
  cursor: CursorSample[];
  clicks: ClickEvent[];
  face: FaceSample[];
  vad: VadData | null;
  /** When the recorded screen changed (source time), once analysed. */
  activity: Array<{ start: number; end: number }> | null;
}
