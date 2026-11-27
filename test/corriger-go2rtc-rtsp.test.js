import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const outil = fileURLToPath(new URL('../outils/corriger-go2rtc-rtsp.mjs', import.meta.url));

// Branche RTSP de go2rtc v1.9.15 (AlexxIT, MIT), pkg/rtsp/client.go.
const branche = [
  "\tcase http.StatusMovedPermanently, http.StatusFound:",
  "\t\trawURL := res.Header.Get(\"Location\")",
  "",
  "\t\tvar u *url.URL",
  "\t\tif u, err = url.Parse(rawURL); err != nil {",
  "\t\t\treturn nil, err",
  "\t\t}",
  "",
  "\t\tif u.User == nil {",
  "\t\t\tu.User = c.auth.UserInfo() // restore auth if we don't have it in the new URL",
  "\t\t}",
  "",
  "\t\tc.uri = u.String() // so auth will be saved on reconnect",
  "",
  "\t\t_ = c.conn.Close()",
  "",
  "\t\tif err = c.Dial(); err != nil {",
  "\t\t\treturn nil, err",
  "\t\t}",
  "",
  "\t\treq.URL = c.URL // because path was changed",
  "",
  "\t\treturn c.Do(req)",
  '',
  '',
].join('\n');
const suite = '\tcase http.StatusUnauthorized:\n\t\treturn c.Do(req)\n';

test('le correctif refuse les redirections RTSP et échoue si la branche change', async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'portail-correctif-go2rtc-'));
  t.after(() => rm(dossier, { recursive: true, force: true }));
  const fichier = join(dossier, 'client.go');
  const lancer = () => spawnSync(process.execPath, [outil, fichier], { encoding: 'utf8', timeout: 3000 });
  await writeFile(fichier, branche + suite);
  assert.equal(lancer().status, 0);
  assert.equal(await readFile(fichier, 'utf8'),
    '\tcase http.StatusMovedPermanently, http.StatusFound:\n\t\treturn nil, errors.New("RTSP redirect refused")\n' + suite);
  const modifie = branche.replace('u.User == nil', 'u.User != nil') + suite;
  await writeFile(fichier, modifie);
  assert.equal(lancer().status, 1);
  assert.equal(await readFile(fichier, 'utf8'), modifie);
});
