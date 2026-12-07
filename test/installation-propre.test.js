import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from '../server/index.js';
import { totpCode } from '../server/auth.js';

test('le premier démarrage de production exige le TOTP et n’annonce le code qu’une fois dans son événement', async () => {
  const dossierDonnees = await mkdtemp(join(tmpdir(), 'iportail-initial-'));
  const journaux = [];
  let app;
  try {
    app = creerApplication({ dossierDonnees, env: { ROLE: 'unique', NODE_ENV: 'production', DEV: '1', EXIGER_2FA: '0' },
      journal: (ligne) => journaux.push(ligne) });
    assert.equal(app.auth.exiger2fa, true);
    assert.equal(app.auth.configure(), false);
    const fichier = join(dossierDonnees, 'code-installation');
    const code = (await readFile(fichier, 'utf8')).trim();
    assert.ok(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code));
    assert.equal((await stat(fichier)).mode & 0o777, 0o600);
    const annonces = journaux.filter(ligne => ligne.includes(code));
    assert.equal(annonces.length, 1);
    assert.match(annonces[0], /"id":"installation_code"/);
    const mdp = randomBytes(24).toString('hex');
    const installation = await app.auth.installer(code, mdp, 'recette-initiale');
    assert.equal(installation.ok, true);
    assert.equal(app.auth.configure(), false);
    const c = await app.auth.confirmerInstallation(code, totpCode(installation.totp.secret, Math.floor(Date.now() / 30_000)));
    assert.equal(c.ok, true);
    assert.equal(c.secours.length, 8);
    assert.equal(app.auth.configure(), true);
    await assert.rejects(stat(fichier), { code: 'ENOENT' });
    assert.ok(journaux.every(ligne => !ligne.includes(mdp) && !ligne.includes(installation.totp.secret)));
  } finally {
    await app?.arreterModules();
    await rm(dossierDonnees, { recursive: true, force: true });
  }
});
