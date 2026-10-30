// Ad-hoc sign the built app (Apple Silicon needs a valid signature to launch).
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const app = fileURLToPath(new URL('../dist.noindex/mac-arm64/Lasso Studio.app', import.meta.url));
execFileSync('xattr', ['-cr', app]);
execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
execFileSync('codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' });
console.log('signed', app);
