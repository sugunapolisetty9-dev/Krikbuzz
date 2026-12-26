import { spawn } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const serverDir = path.resolve(__dirname, '../server');

function launchInstance(name, port, enableSim) {
  const child = spawn(process.execPath, ['src/index.js'], {
    cwd: serverDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      PORT: String(port),
      INSTANCE_ID: name,
      ENABLE_SIMULATOR: enableSim ? 'true' : 'false',
    },
  });
  child.on('exit', (code) => {
    console.log(`[cluster] ${name} exited with code ${code}`);
  });
  return child;
}

const p1 = launchInstance('api-1', 4001, true);
const p2 = launchInstance('api-2', 4002, false);

const stopAll = () => {
  p1.kill('SIGTERM');
  p2.kill('SIGTERM');
  process.exit(0);
};

process.on('SIGINT', stopAll);
process.on('SIGTERM', stopAll);
