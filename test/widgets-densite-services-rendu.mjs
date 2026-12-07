// Complète la recette de densité avec les mesures Docker et les tuiles Gluetun, Cloudflare, Plex et Kavita.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { argumentsChromium, exigerNavigateur } from '../outils/navigateur.mjs';
import { creerApplication } from './serveur-fixture.mjs';

const services = [
  { id: 'gluetun', titre: 'Gluetun', valeurs: [['IP publique', '2001:db8:abcd:1234::42'], ['Pays', 'Nouvelle-Zélande']],
    requis: process.argv.includes('--attendre-pays') ? ['IP publique', 'Pays'] : ['IP publique'] },
  { id: 'cloudflared', titre: 'Cloudflare', valeurs: [['Statut', 'degraded'], ['IP publique', '203.0.113.254']], requis: ['Statut', 'IP publique'] },
  { id: 'plex', titre: 'Plex', valeurs: [], requis: [], petit: true },
  { id: 'kavita', titre: 'Kavita', valeurs: [['Séries', 318], ['Fichiers', 1234567]], requis: ['Séries', 'Fichiers'] },
];
const moteur = process.env.PLAYWRIGHT_BROWSER ?? 'chromium';
const { playwright } = await exigerNavigateur('Densité des libellés de service', { playwright: true });
const dossier = await mkdtemp(join(tmpdir(), 'iportail-densite-services-'));
const app = creerApplication({ role: 'public', dossierDonnees: dossier, journal() {} });
let navigateur;
try {
  app.publique.listen(0, '127.0.0.1');
  await once(app.publique, 'listening');
  navigateur = await playwright[moteur].launch(moteur === 'chromium' ? { args: argumentsChromium() } : {});
  const page = await navigateur.newPage();
  const servir = (route, json) => route.fulfill({ json, headers: { 'X-Releve-Age': '26', 'X-Releve-Cycle': '60' } });
  await page.route('**/temoin-densite-services', route => route.fulfill({ contentType: 'text/html', body:
    '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">'
    + '<link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><main></main>' }));
  await page.route('**/admin/api/prive/conteneurs', route => servir(route, { demo: false, elements:
    services.map(({ id: nom }) => ({ nom, etat: 'running', sante: 'sain', cpu: 12.5, memoire: 168000000, rxTotal: 6310000, txTotal: 6480000 })) }));
  await page.route('**/admin/api/prive/service/*', route => {
    const id = new URL(route.request().url()).pathname.split('/').pop();
    const valeurs = services.find(service => service.id === id).valeurs.map(([libelle, valeur]) => ({ libelle, valeur }));
    return servir(route, { demo: false, valeurs });
  });
  const url = 'http://127.0.0.1:' + app.publique.address().port + '/temoin-densite-services';
  for (const [width, height] of [[390, 844], [820, 1180], [1280, 800]]) {
    await page.setViewportSize({ width, height });
    for (const theme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(url);
      await page.evaluate(async (services) => {
        document.body.classList.toggle('sombre', matchMedia('(prefers-color-scheme: dark)').matches);
        const { fabriquerWidget } = await import('/app/widgets.js');
        const grille = document.querySelector('main');
        grille.style.cssText = 'display:grid;grid-template-columns:min(364px,100%);grid-auto-rows:148px;';
        for (const { id, titre, petit } of services) {
          const carte = fabriquerWidget({ type: 'prive-conteneur', label: titre, config: { conteneur: id, service: id } }, { w: petit ? 2 : 4, h: 2 });
          if (petit) carte.style.inlineSize = '172px';
          carte.dataset.temoin = id;
          grille.append(carte);
        }
      }, services);
      let reference, referenceValeurs;
      for (const { id, requis, petit } of services) {
        const carte = page.locator('[data-temoin="' + id + '"]');
        const contexte = [moteur, width, theme, id].join(' · ');
        const docker = id === 'cloudflared' ? ['CPU', 'RAM'] : ['CPU', 'RAM', '↓ RX', '↑ TX'];
        await carte.locator('.mesures-conteneur .metrique > b').first().filter({ hasText: /12[,.]5/ }).waitFor();
        if (requis.length) await carte.locator('.metriques-service .metrique').nth(requis.length - 1).waitFor();
        await carte.locator('.widget-releve').waitFor();
        await carte.evaluate(c => c.scrollIntoView({ block: 'nearest' }));
        const { mesures, poidsPied, margeIcone } = await carte.evaluate(c => {
          const cadre = c.getBoundingClientRect();
          const mention = c.querySelector('.widget-releve');
          const pied = mention.getBoundingClientRect();
          const mesures = [...c.querySelectorAll('.metrique > :is(.lib,b)')].map(e => {
            const style = getComputedStyle(e);
            const range = document.createRange();
            range.selectNodeContents(e);
            const r = range.getBoundingClientRect();
            let { left, right, top, bottom } = cadre;
            for (let p = e; p && p !== c; p = p.parentElement) {
              const b = p.getBoundingClientRect(), styles = getComputedStyle(p);
              if (styles.overflowY !== 'visible') {
                top = Math.max(top, b.top);
                bottom = Math.min(bottom, b.bottom);
              }
              if (styles.overflowX !== 'visible') {
                left = Math.max(left, b.left);
                right = Math.min(right, b.right);
              }
            }
            const sousPied = r.right > pied.left && r.left < pied.right && r.bottom > pied.top && r.top < pied.bottom;
            return { texte: e.textContent.trim(), libelle: e.matches('.lib'), docker: Boolean(e.closest('.mesures-conteneur')), adresse: Boolean(e.closest('.metrique-ip')),
              typo: [style.fontSize, style.fontWeight, style.lineHeight],
              visible: r.width > 0 && r.height > 0 && r.left >= left - 1.5 && r.right <= right + 1.5
                && r.top >= top - 1.5 && r.bottom <= bottom + 1.5 && !sousPied };
          });
          const entete = c.querySelector('header h3');
          const image = [...entete.querySelectorAll('svg, img')].find(e => e.getBoundingClientRect().height > 0);
          const hauteurIcone = parseFloat(getComputedStyle(entete, '::before').height);
          const barre = entete.getBoundingClientRect();
          const hautIcone = image ? image.getBoundingClientRect().top : (barre.top + barre.bottom - hauteurIcone) / 2;
          return { mesures, poidsPied: Number(getComputedStyle(mention).fontWeight), margeIcone: hautIcone - cadre.top };
        });
        const libelles = mesures.filter(m => m.libelle);
        assert.deepEqual(libelles.filter(m => m.docker).map(m => m.texte), docker, contexte);
        const libellesService = libelles.filter(m => !m.docker).map(m => m.texte);
        if (petit) assert.deepEqual(libellesService, [], contexte);
        for (const libelle of requis) assert.ok(libellesService.includes(libelle), contexte + ' · ' + libelle);
        reference ??= libelles[0].typo;
        for (const { texte, typo } of libelles) assert.deepEqual(typo, reference, contexte + ' · ' + texte);
        assert.ok(Number(reference[1]) >= 600, contexte + ' · libellés en gras');
        assert.ok(poidsPied < Number(reference[1]), contexte + ' · pied discret');
        const valeurs = mesures.filter(m => !m.libelle && !m.adresse);
        referenceValeurs ??= valeurs[0].typo;
        for (const { texte, typo } of valeurs) assert.deepEqual(typo, referenceValeurs, contexte + ' · ' + texte);
        assert.equal(referenceValeurs[1], '400', contexte + ' · valeurs en graisse normale');
        assert.ok(margeIcone >= 2, contexte + ' · marge haute de l’icône : ' + margeIcone);
        assert.deepEqual(mesures.filter(m => !m.visible).map(m => m.texte), [], contexte + ' · textes coupés');
      }
    }
  }
  console.log(moteur + ' · Gluetun, Cloudflare, Plex et Kavita en trois formats d’écran, clair et sombre.');
} finally {
  await navigateur?.close();
  if (app.publique.listening) await new Promise(resolve => app.publique.close(resolve));
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
