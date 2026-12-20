// Runs the export benchmark (tests/e2e/bench.spec.ts) and writes docs/BENCHMARKS.md.
import { spawnSync } from 'node:child_process';
const r = spawnSync('npx', ['playwright', 'test', 'bench'], { stdio: 'inherit', shell: true, env: { ...process.env, SMOOVE_BENCH: '1' } });
process.exit(r.status ?? 1);
