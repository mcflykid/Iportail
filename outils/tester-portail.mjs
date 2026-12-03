import { spawnSync } from 'node:child_process';
import { fichiersTests } from './decouvrir-tests.mjs';

const run = spawnSync(process.execPath, ['--test', ...process.argv.slice(2), ...fichiersTests()],
  { cwd: new URL('../', import.meta.url), stdio: 'inherit' });
process.exitCode = run.status ?? 1;
