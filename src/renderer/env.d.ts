/// <reference types="vite/client" />
import type { SmooveApi } from '../preload/index';
declare global { interface Window { smoove: SmooveApi } }
export {};
