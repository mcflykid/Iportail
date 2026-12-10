import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from '../../../test/serveur-fixture.mjs';

export const assets = '/app/modules/atelier3d/';
export const route = '/admin/api/prive/atelier3d/';

export async function demarrer(t, { desactive = '', omis = false, modulesActifs = omis ? undefined : ['atelier3d'], python = '/chemin-fictif/python', env = {}, initialiser, dossier,
  journal = () => {} } = {}) {
  const dossierDonnees = dossier ?? await mkdtemp(join(tmpdir(), 'nx-test-3d-'));
  await initialiser?.(dossierDonnees);
  const racineModules = omis ? join(dossierDonnees, 'modules') : undefined;
  if (omis) {
    await mkdir(racineModules);
    await cp(new URL('../../meteo/', import.meta.url), join(racineModules, 'meteo'), { recursive: true });
  }
  const app = creerApplication({ dossierDonnees, racineModules, modulesActifs, role: 'tout', journal, env: {
    DEV: '1', MODULES_DESACTIVES: desactive, ATELIER3D_PYTHON: python, ...env,
  } });
  const serveurs = [app.publique, app.admin];
  await Promise.all(serveurs.map(s => new Promise(ok => s.listen(0, '127.0.0.1', ok))));
  t.after(async () => {
    await app.arreterModules();
    await Promise.all(serveurs.map(s => new Promise(ok => { s.close(ok); s.closeAllConnections(); })));
    if (!dossier) await rm(dossierDonnees, { recursive: true, force: true });
  });
  const s = app.auth.creerSession();
  const headers = { cookie: app.auth.nomCookie + '=' + s.jeton };
  return { dossierDonnees, publique: 'http://127.0.0.1:' + app.publique.address().port,
    admin: 'http://127.0.0.1:' + app.admin.address().port, serveurAdmin: app.admin, headers, csrf: app.auth.session({ headers }).csrf };
}
