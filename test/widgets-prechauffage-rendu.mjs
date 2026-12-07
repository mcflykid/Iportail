import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { cacheSource } from '../server/sources/commun.js';
import { creerApplication } from './serveur-fixture.mjs';
import { argumentsChromium, exigerNavigateur } from '../outils/navigateur.mjs';

const { playwright } = await exigerNavigateur('Préchauffage des widgets', { playwright: true });
const moteur = process.env.PLAYWRIGHT_BROWSER ?? 'chromium';
const navigateur = await playwright[moteur].launch(moteur === 'chromium' ? { args: argumentsChromium() } : {});
const modele = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
const poser = (id) => [{ type: 'widget', id, col: 0, lig: 0, w: 2, h: 2 }];
modele.widgets = {
  lecture: { type: 'lecture', label: 'Lecture fictive', config: {} },
  disques: { type: 'disques', label: 'Disques fictifs', config: { source: 'nexus' } },
  horspage: { type: 'disques', label: 'Disques hors page', config: { source: 'synology' } },
  prive: { type: 'prive-appareil', label: 'Imprimante privée', config: { appareil: 'imprimante' } },
};
modele.pages = [
  { id: 'accueil', elements: poser('lecture') },
  { id: 'suivante', elements: poser('disques') },
  { id: 'privee', prive: true, elements: poser('prive') },
];
modele.reglages.aujourdhui = [];

async function parcourir(actif, scenario) {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-prechauffage-'));
  const fichierDefaut = join(dossier, 'modele.json');
  await writeFile(fichierDefaut, JSON.stringify(modele));
  const appels = { lecture: 0, disques: 0, horsPage: 0, prive: 0 };
  const fabriquer = (id, delai, valeur) => cacheSource(async () => {
    appels[id]++;
    await pause(delai);
    if (scenario === 'panne' && id === 'disques') throw new Error('Panne fictive');
    return valeur;
  }, null, { duree: 15_000 });
  const lecture = fabriquer('lecture', 450, { flux: 1, lectures: [{ titre: 'Flux fictif' }] });
  const disques = fabriquer('disques', 850, { nom: 'Disques fictifs', baies: [{ etat: 'ok' }] });
  const horsPage = fabriquer('horsPage', 1, {});
  const source = (nom, arg) => nom === 'lecture' ? lecture : arg === 'nexus' ? disques : horsPage;
  const app = creerApplication({
    role: 'public', dossierDonnees: dossier, fichierDefaut, journal() {},
    env: { DEV: '1', PRECHAUFFAGE_WIDGETS: actif ? '1' : '0' },
    sources: { cacheWidget: source, lire: (nom, arg) => source(nom, arg)() },
    sourcesPrivees: { cacheWidget: () => { appels.prive++; throw new Error('Accès privé interdit'); } },
  });
  const contexte = await navigateur.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  try {
    app.publique.listen(0, '127.0.0.1');
    await once(app.publique, 'listening');
    const origine = `http://127.0.0.1:${app.publique.address().port}`;
    const page = await contexte.newPage();
    await page.route('**/*', (r) => new URL(r.request().url()).origin === origine ? r.continue() : r.abort());
    if (scenario !== 'froid') await pause(950);
    const avantOuverture = { ...appels };
    await page.goto(origine);
    const premiere = (selecteur, texte) => page.waitForFunction(([s, t]) =>
      document.querySelector(s)?.textContent.includes(t) ? performance.now() : null, [selecteur, texte]);
    const accueil = await (await premiere('.lecture-ios .lec-titre', 'Flux fictif')).jsonValue();
    if (actif) assert.equal(appels.disques, 1, 'la page suivante est préparée avant sa visite');
    else assert.equal(appels.disques, 0, 'sans préchauffage la page inactive ne déclenche aucune collecte');
    const changement = await page.evaluate(() => performance.now());
    await page.locator('#points button.point:not(.nouvelle)').nth(1).click();
    const texte = scenario === 'panne' ? 'Indisponible' : 'en bon état';
    const suivante = await (await premiere('.carte.disques', texte)).jsonValue();
    const http = await page.evaluate(() => performance.getEntriesByType('resource')
      .filter((e) => e.name.includes('/api/widget/')).map((e) => [new URL(e.name).pathname, Math.round(e.duration)]));
    assert.deepEqual(appels, { lecture: 1, disques: 1, horsPage: 0, prive: 0 });
    if (scenario !== 'froid') {
      assert.deepEqual(avantOuverture, { lecture: Number(actif), disques: Number(actif), horsPage: 0, prive: 0 });
    }
    assert.equal((await page.request.get(origine + '/admin/api/prive/lecture')).status(), 404);
    return { scenario, actif, avantOuverture, appels, accueil: Math.round(accueil), suivante: Math.round(suivante - changement), http };
  } finally {
    await contexte.close();
    app.publique.closeAllConnections();
    await new Promise((ok) => app.publique.close(ok));
    await app.arreterModules();
    await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

try {
  for (const scenario of ['pret', 'froid', 'panne']) {
    const avant = await parcourir(false, scenario);
    const apres = await parcourir(true, scenario);
    if (scenario === 'pret') {
      for (const [i, uri] of ['/api/widget/lecture', '/api/widget/disques/nexus'].entries()) {
        const mesure = (releve) => releve.http.find(([chemin]) => chemin === uri)[1];
        assert.ok(mesure(apres) < mesure(avant) - (i ? 400 : 200), 'le relevé préchauffé est déjà disponible pour ' + uri);
      }
    }
    console.log(JSON.stringify({ moteur, avant, apres }));
  }
} finally {
  await navigateur.close();
}
