// Montage commun des tests de routes Musique : un portail de test sur données fictives, avec ou sans session.
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from '../../../test/serveur-fixture.mjs';
import { JETON } from './plex-fictif.mjs';

export async function montage(t, { plex, env = {}, role, modulesActifs = ['musique', 'notifications'], preparer } = {}) {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-musique-'));
  await preparer?.(dossier);
  const journal = [];
  const app = creerApplication({ dossierDonnees: dossier, modulesActifs, ...(role && { role }), journal: (l) => journal.push(String(l)),
    env: { SUPERVISION_ACTIVE: '0', ...(plex && { PLEX_URL: plex.url, PLEX_TOKEN: JETON }), ...env } });
  // Rôle public : seule l’écoute publique existe.
  const serveur = app.admin ?? app.publique;
  serveur.listen(0, '127.0.0.1');
  await once(serveur, 'listening');
  const origine = 'http://127.0.0.1:' + serveur.address().port;
  t.after(async () => {
    serveur.closeAllConnections();
    await new Promise((fin) => serveur.close(fin));
    await app.arreterModules?.();
    await rm(dossier, { recursive: true, force: true });
  });
  const session = app.auth?.creerSession();
  const cookie = session ? app.auth.nomCookie + '=' + session.jeton : '';
  const csrf = session ? app.auth.session({ headers: { cookie } }).csrf : '';
  const appeler = (chemin, { avecSession = true, headers = {}, ...options } = {}) =>
    fetch(origine + chemin, { ...options, headers: { ...(avecSession && cookie && { cookie }), ...headers } });
  return { app, origine, appeler, csrf, journal };
}

export const lireJson = async (reponse) => ({ statut: reponse.status, json: await reponse.json().catch(() => null), entetes: reponse.headers });
