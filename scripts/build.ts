// Node runs this bootstrap directly so a clean checkout needs no generated JavaScript.
import {execFileSync} from 'node:child_process';
import {copyFile, mkdir, readdir, rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';

const root = fileURLToPath(new URL('../', import.meta.url));
process.chdir(root);
const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
await rm('dist', {recursive:true, force:true});
for (const project of ['tsconfig.json', 'tsconfig.worker.json']) {
  execFileSync(process.execPath, [tsc, '-p', project], {stdio:'inherit'});
}
await mkdir('dist/db', {recursive:true});
for (const file of await readdir('db')) {
  if (file.endsWith('.sql')) await copyFile('db/'+file, 'dist/db/'+file);
}
for (const file of ['index.html', 'styles.css']) {
  await copyFile('client/'+file, 'dist/client/'+file);
}
