import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { cheminIconeApp, cheminSecoursApp, choixIconesGenerees, ICONES_APPS, ICONES_RETIREES, iconeRemplacee } from '../web/public/icones-apps.js';
import { FORMATS_SERVICES } from '../web/public/services-modele.js';
import { creerApplication } from './serveur-fixture.mjs';

const racine = new URL('../', import.meta.url);

test('les quatre services ont des choix dédiés et un repli propre au catalogue', () => {
  for (const id of ['cross-seed', 'profilarr-parser', 'imagemaid', 'flaresolverr']) {
    const chemin = '/assets/icons-v2/apps/' + id;
    assert.ok(choixIconesGenerees.some(choix => choix.chemin === chemin + '.png'), id);
    assert.equal(cheminIconeApp(chemin + '.png', false), chemin + '-180.png');
    assert.equal(cheminIconeApp(chemin + '.png', true), chemin + '-sombre-180.png');
    assert.equal(cheminSecoursApp(null, id, true), chemin + '.png');
  }
});

test('les services reprennent leur nouveau dessin par défaut sans remplacer une icône personnalisée', () => {
  for (const [id, source] of [
    ['filebrowser', 'filebrowser.svg'],
    ['jellyfin', 'jellyfin.svg'], ['gluetun', 'gluetun.svg'],
  ]) {
    const chemin = '/assets/icons/' + source;
    assert.equal(cheminIconeApp(chemin, false, id), `/assets/icons-v2/apps/${id}-180.png`);
    assert.equal(cheminIconeApp(chemin, true, id), `/assets/icons-v2/apps/${id}-sombre-180.png`);
  }
  assert.equal(cheminIconeApp('/assets/icons/jellyseerr.svg', true, 'films'), '/assets/icons-v2/apps/seerr-sombre-180.png');
  assert.equal(cheminIconeApp('/assets/icons/lidarr.svg', true, 'plex'), '/assets/icons/lidarr.svg');
  assert.equal(cheminIconeApp('/assets/icons-v2/apps/sonarr-sombre-180.png', false, 'mon-raccourci'), '/assets/icons-v2/apps/sonarr-180.png');
});

test('Gluetun garde ses deux formats de widget et reste écarté des raccourcis automatiques', () => {
  assert.deepEqual(FORMATS_SERVICES.gluetun, [[2, 2], [4, 2]]);
  assert.ok(choixIconesGenerees.every(({ chemin }) => !chemin.includes('gluetun')));
  const disposition = JSON.parse(readFileSync(new URL('data/disposition.defaut.json', racine)));
  assert.equal(disposition.apps.gluetun, undefined);
});

test('Dockhand, Pi-hole et Gotify conservent leurs chemins avec des dessins génériques', () => {
  for (const [service, famille, extension] of [
    ['dockhand', 'serveur', 'svg'],
    ['pihole', 'automatisation', 'svg'],
    ['gotify', 'utilitaires', 'png'],
  ]) {
    const nom = service + '.' + extension;
    const cheminSource = extension === 'svg'
      ? `assets/icons-v2/familles/${famille}.svg`
      : `outils/icones/sources-services/${nom}`;
    const source = readFileSync(new URL(cheminSource, racine));
    for (const dossier of ['assets/icons', 'assets/icons-v2']) {
      assert.deepEqual(readFileSync(new URL(`${dossier}/${nom}`, racine)), source, dossier + '/' + nom);
    }
    if (extension === 'svg') {
      assert.deepEqual(readFileSync(new URL(`outils/icones/sources-services/${nom}`, racine)), source, nom);
    }
    for (const suffixe of ['', '-180', '-sombre', '-sombre-180']) {
      const icone = readFileSync(new URL(`assets/icons-v2/apps/${service}${suffixe}.png`, racine));
      const dessin = readFileSync(new URL(`assets/icons-v2/familles/${famille}${suffixe}.png`, racine));
      assert.deepEqual(icone, dessin, service + suffixe);
    }
    assert.equal(cheminIconeApp('/assets/icons/' + nom, false, service), `/assets/icons-v2/apps/${service}-180.png`);
    assert.equal(cheminIconeApp('/assets/icons/' + nom, true, service), `/assets/icons-v2/apps/${service}-sombre-180.png`);
  }
});

test('un logo retiré mène au dessin générique de sa famille, jamais à un fichier absent', () => {
  const existe = (chemin) => existsSync(new URL(chemin.slice(1), racine));
  // Tout ce que iconeRemplacee peut produire existe : sinon le serveur calculerait l’empreinte d’un fichier absent.
  for (const famille of new Set(Object.values(ICONES_RETIREES))) {
    for (const fin of ['.svg', '.png', '-sombre.png', '-180.png', '-sombre-180.png']) {
      assert.ok(existe(`/assets/icons-v2/familles/${famille}${fin}`), famille + fin);
    }
  }
  for (const [id, famille] of Object.entries(ICONES_RETIREES)) {
    assert.equal(Object.hasOwn(ICONES_APPS, id), false, id);
    for (const ancien of [`/assets/icons/${id}.svg`, `/assets/icons-v2/${id}.svg`, ...['', '-180', '-sombre', '-sombre-180']
      .map((suffixe) => `/assets/icons-v2/apps/${id}${suffixe}.png`)]) {
      assert.equal(existe(ancien), false, ancien);
      assert.ok(existe(iconeRemplacee(ancien)), ancien);
      for (const sombre of [false, true]) {
        assert.equal(cheminIconeApp(ancien, sombre, id), `/assets/icons-v2/familles/${famille}${sombre ? '-sombre' : ''}-180.png`);
      }
    }
  }
  assert.equal(iconeRemplacee('/assets/icons/lidarr.svg'), '/assets/icons/lidarr.svg');
});

test('les SVG de service sont compacts et leurs références pointent dans le fichier', () => {
  const sources = new URL('outils/icones/sources-services/', racine);
  for (const nom of readdirSync(sources).filter(nom => nom.endsWith('.svg'))) {
    const svg = readFileSync(new URL(nom, sources), 'utf8');
    assert.ok(Buffer.byteLength(svg) < 40 * 1024, nom);
    assert.doesNotMatch(svg, /<(?:script|image|foreignObject|style)\b|<!DOCTYPE|\bon[a-z]+\s*=|data:|@import/i, nom);
    assert.doesNotMatch(svg, /url\(\s*(?!#)|\bhref="(?!#[\w.-]+")/i, nom);
    assert.match(svg, /<svg [^>]*viewBox="/, nom);
  }
});

test('le serveur répond aux anciens chemins d’un logo retiré avec le dessin générique', async (t) => {
  const dossier = mkdtempSync(join(tmpdir(), 'icones-retirees-'));
  const app = creerApplication({ dossierDonnees: dossier, journal: () => {} });
  t.after(async () => {
    await new Promise((resolve) => app.publique.close(resolve));
    await app.arreterModules?.();
    rmSync(dossier, { recursive: true, force: true });
  });
  app.publique.listen(0, '127.0.0.1');
  await once(app.publique, 'listening');
  const origine = `http://127.0.0.1:${app.publique.address().port}`;
  for (const chemin of ['/assets/icons/komga.svg', '/assets/icons-v2/apps/homeassistant-sombre-180.png']) {
    const reponse = await fetch(origine + chemin);
    assert.equal(reponse.status, 200, chemin);
    assert.deepEqual(Buffer.from(await reponse.arrayBuffer()), readFileSync(new URL(iconeRemplacee(chemin).slice(1), racine)), chemin);
  }
});
