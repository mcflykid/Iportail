// #826 et #827, sur un volume fictif et l'accueil de démonstration, horloge du navigateur injectée :
// - un 401 passager (tunnel, proxy) ne ferme plus la session, une vraie révocation la ferme toujours ;
// - neuf minutes d'accueil ouvert restent sous un budget de requêtes, sans lecture en double.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { exigerNavigateur } from '../outils/navigateur.mjs';

const { playwright } = await exigerNavigateur('Requêtes et session', { playwright: true });
const dossier = await mkdtemp(join(tmpdir(), 'iportail-requetes-'));
const app = creerApplication({ role: 'prive', dossierDonnees: dossier, env: {}, journal() {} });
const CENTRE = '/admin/api/prive/notifications/centre';
const MINUTES = 9;
// Budget par minute sur l'accueil de démonstration (mesure du 2026-12-08 : 23 requêtes/min avant correction,
// dont 7,5 pour le centre de notifications).
const BUDGET_TOTAL = 20, BUDGET_CENTRE = 2.5;

try {
  app.admin.listen(0, '127.0.0.1');
  await once(app.admin, 'listening');
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  const navigateur = await playwright.chromium.launch();
  try {
    const contexte = await navigateur.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
    const { jeton } = app.auth.creerSession();
    await contexte.addCookies([{ name: app.auth.nomCookie, value: jeton, url: origine, httpOnly: true }]);
    const page = await contexte.newPage();
    const erreurs = [];
    page.on('pageerror', (e) => erreurs.push(e.message));
    await page.clock.install({ time: new Date('2026-12-08T11:48:35Z') });

    // Un intermédiaire répond 401 une fois, alors que la session du portail est valide.
    let intermediaire = false;
    await contexte.route(origine + CENTRE, async (r) => {
      if (intermediaire) { intermediaire = false; return r.fulfill({ status: 401, json: { erreur: 'Connexion requise' } }); }
      return r.fallback();
    });
    const requetes = [];
    page.on('request', (r) => {
      const { pathname } = new URL(r.url());
      if (pathname.includes('/api/')) requetes.push({ chemin: pathname, methode: r.method(), instant: null });
    });
    await page.goto(origine);
    // L'horloge est simulée : l'état se lit directement, sans attente qui dépendrait des minuteurs de la page.
    const sessionOuverte = () => page.evaluate(() => document.body.classList.contains('session-ouverte'));
    const avancer = async (secondes) => {
      for (let i = 0; i < secondes; i++) {
        const avant = requetes.length;
        await page.clock.runFor(1000);
        // Les réponses arrivent en temps réel : on les laisse se terminer avant la seconde simulée suivante.
        await page.waitForTimeout(requetes.length > avant ? 60 : 5);
      }
    };
    await avancer(10);                                       // premier chargement terminé
    assert.equal(await sessionOuverte(), true);

    // 1. 401 passager : la page relit l'état, rejoue la lecture et garde la session.
    intermediaire = true;
    const debutIncident = requetes.length;
    await avancer(40);
    assert.equal(intermediaire, false, 'le centre a bien reçu le 401 simulé');
    assert.ok(requetes.slice(debutIncident).some((r) => r.chemin === '/admin/api/etat'), 'état relu après le 401');
    assert.equal(await sessionOuverte(), true, 'un 401 passager ne ferme plus la session');

    // 2. Neuf minutes d'accueil ouvert : budget par minute et aucune lecture en double dans la même seconde.
    let instant = 0;
    const horodater = () => { for (const r of requetes) r.instant ??= instant; };
    horodater();
    const debut = requetes.length;
    for (let s = 0; s < MINUTES * 60; s++) { instant = s; await avancer(1); horodater(); }
    const mesure = requetes.slice(debut);
    const parRoute = Map.groupBy(mesure, (r) => `${r.methode} ${r.chemin}`);
    const resume = [...parRoute].map(([cle, liste]) => `${cle} : ${(liste.length / MINUTES).toFixed(1)}/min`).join('\n');
    console.log(`Requêtes sur ${MINUTES} min simulées : ${(mesure.length / MINUTES).toFixed(1)}/min\n${resume}`);
    assert.ok(mesure.length / MINUTES <= BUDGET_TOTAL, `budget total dépassé :\n${resume}`);
    assert.ok((parRoute.get('GET ' + CENTRE)?.length ?? 0) / MINUTES <= BUDGET_CENTRE, `centre trop fréquent :\n${resume}`);
    for (const [cle, liste] of parRoute) {
      const doubles = liste.filter((r, i) => i && r.instant === liste[i - 1].instant);
      assert.deepEqual(doubles, [], `lecture en double dans la même seconde : ${cle}`);
    }
    assert.equal(await sessionOuverte(), true);

    // 3. Session révoquée côté serveur : le prochain 401 est confirmé et la page repasse en visiteur.
    app.auth.revoquerAutresSessions('aucune');
    for (let s = 0; s < 40 && await sessionOuverte(); s++) await avancer(1);
    assert.equal(await sessionOuverte(), false, 'une session révoquée se ferme toujours');
    assert.ok(await page.getByText('Session expirée.').isVisible());
    assert.deepEqual(erreurs, []);
    await contexte.close();
  } finally {
    await navigateur.close();
  }
  console.log('Requêtes et session : 401 passager toléré, révocation respectée, budget tenu.');
} finally {
  await new Promise((r) => app.admin.close(r));
  await app.fermer?.();
  await rm(dossier, { recursive: true, force: true });
}
