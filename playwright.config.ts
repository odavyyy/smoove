import { defineConfig } from '@playwright/test';
// bench.spec.ts only runs through `npm run bench` (sets SMOOVE_BENCH=1)
export default defineConfig({ testDir: 'tests/e2e', timeout: 900000, workers: 1, reporter: [['list']], testIgnore: [...(process.env.SMOOVE_BENCH ? [] : ['**/bench.spec.ts']), ...(process.env.SMOOVE_README_MEDIA ? [] : ['**/readme-media.spec.ts']), ...(process.env.SMOOVE_HIGH_FPS ? [] : ['**/high-fps.spec.ts'])] });
