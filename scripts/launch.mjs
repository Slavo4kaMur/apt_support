// Запускает приложение с локальным доверенным корневым сертификатом.
// MAX API использует сертификаты «Russian Trusted Root CA» (Минцифры),
// которых нет в стандартном хранилище Node.js, поэтому без этого
// подключение к https://platform-api2.max.ru падает с ошибкой TLS.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const caPath = path.join(root, 'certs', 'russian_trusted_root_ca.crt');

const env = { ...process.env };
if (fs.existsSync(caPath) && !env.NODE_EXTRA_CA_CERTS) {
  env.NODE_EXTRA_CA_CERTS = caPath;
}

const watch = process.argv.includes('--watch');
const nodeArgs = ['--import', 'tsx'];
if (watch) nodeArgs.push('--watch');
nodeArgs.push(path.join('src', 'index.ts'));

const child = spawn(process.execPath, nodeArgs, { cwd: root, env, stdio: 'inherit' });

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
