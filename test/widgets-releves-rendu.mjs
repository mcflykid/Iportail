import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { avecReleves, entetesReleve } from '../server/releve.js';
import { cacheSource } from '../server/sources/commun.js';
import { creerApplication } from './serveur-fixture.mjs';
import { argumentsChromium, exigerNavigateur } from '../outils/navigateur.mjs';

const { playwright } = await exigerNavigateur('Fraîcheur des widgets d’accueil', { playwright: true });
const moteur = process.env.PLAYWRIGHT_BROWSER ?? 'chromium';
const reference = process.env.RELEVE_REFERENCE === '1';
const formats = [[390, 844], [820, 1180], [1440, 900]];
const dossier = await mkdtemp(join(tmpdir(), 'iportail-widgets-releves-'));
const disposition = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
disposition.reglages.apparence = 'automatique';
disposition.reglages.apparenceAuto = { mode: 'systeme' };
disposition.reglages.aujourdhui = [];
disposition.apps = {};
disposition.dossiers = {};
disposition.dock = [];
const noms = ['Rapide', 'Expiré', 'À froid', 'En panne', 'Sans relevé'];
disposition.widgets = Object.fromEntries(noms.map((nom, i) => [`test-${i}`, {
  type: 'vitrine', label: nom, config: { id: String(i) },
}]));
disposition.pages = [0, 1].map((p) => ({
  id: `recette-${p}`,
  elements: (p === 0 ? [0, 1] : [2, 3, 4]).map((i, k) =>
    ({ type: 'widget', id: `test-${i}`, col: k % 2 * 2, lig: k < 2 ? 0 : 2, w: 2, h: 2 })),
}));

function creerSources(age) {
  let avance = 0;
  let panne = false;
  const collectes = [0, 0, 0, 0, 0];
  const lectures = [0, 0, 0, 0, 0];
  const delais = [0, 400, 900, 600, 0];
  const dureesCollecte = [];
  const sources = delais.map((delai, i) => cacheSource(async () => {
    const debut = performance.now();
    const version = ++collectes[i];
    try {
      if (i === 4 || i === 3 && panne) throw new Error('Panne fictive');
      if (version > 1 || i === 2) await pause(delai);
      return { points: i === 1 ? [1, 3, 2] : [], lignes: [{ nom: 'Mesure fictive', valeur: `Mesure ${i}.${version}` }] };
    } finally { dureesCollecte.push([i, version, Math.round(performance.now() - debut)]); }
  }, null, { duree: 15_000, horloge: () => Date.now() + avance }));
  return {
    collectes, lectures, sources, dureesCollecte,
    async precharger() {
      await sources[1]();
      await sources[3]();
      avance += age;
      panne = true;
      await sources[3]();
      await sources[3].attendre();
      await sources[0]();
    },
  };
}

const app = creerApplication({ role: 'public', dossierDonnees: dossier, journal() {} });
const [servir] = app.publique.listeners('request');
let banc;
app.publique.off('request', servir);
app.publique.on('request', (req, res) => {
  function json(statut, corps, entetes = {}) {
    res.writeHead(statut, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...entetes });
    res.end(JSON.stringify(corps));
  }
  if (req.url === '/api/disposition') return json(200, disposition);
  const route = /^\/api\/vitrine\/([0-4])$/.exec(req.url);
  if (!route) return servir(req, res);
  const i = Number(route[1]);
  banc.lectures[i]++;
  void avecReleves(async () => {
    try { json(200, await banc.sources[i](), entetesReleve()); }
    catch { json(503, { erreur: 'Panne fictive' }); }
  });
});

let navigateur;
try {
  app.publique.listen(0, '127.0.0.1');
  await once(app.publique, 'listening');
  const origine = `http://127.0.0.1:${app.publique.address().port}`;
  navigateur = await playwright[moteur].launch(moteur === 'chromium' ? { args: argumentsChromium() } : {});
  for (const [width, height] of formats) {
    for (const colorScheme of ['light', 'dark']) {
      const age = colorScheme === 'light' ? 121_000 : 40_000;
      banc = creerSources(age);
      await banc.precharger();
      const contexte = await navigateur.newContext({ viewport: { width, height }, colorScheme, hasTouch: width < 600, reducedMotion: 'reduce' });
      try {
        const page = await contexte.newPage();
        await page.route('**/*', (r) => new URL(r.request().url()).origin === origine ? r.continue() : r.abort());
        await page.addInitScript(() => {
          window.diagnosticsReleves = { mentions: [], rendu: {} };
          new MutationObserver(() => {
            const diagnostic = window.diagnosticsReleves;
            for (const mention of document.querySelectorAll('#pages :is(.widget-releve, .etat-releve-widget)')) {
              if (mention.getClientRects().length) {
                const carte = mention.parentElement.getBoundingClientRect(), r = mention.getBoundingClientRect();
                diagnostic.mentions.push({ texte: mention.textContent, dedans: r.left >= carte.left && r.right <= carte.right && r.top >= carte.top && r.bottom <= carte.bottom });
              }
            }
            for (const dd of document.querySelectorAll('#pages .vitrine dd')) {
              diagnostic.rendu[dd.textContent] ??= performance.now();
            }
          }).observe(document, { subtree: true, childList: true, attributes: true });
        });
        await page.goto(origine);
        const carte = (i) => page.locator(`#pages [data-id="test-${i}"]`);
        const mesurer = async (...indices) => Promise.all(indices.map(async (i) => {
          const { x, y, width, height } = await carte(i).boundingBox();
          return [x, y, width, height].map((n) => Math.round(n));
        }));
        await carte(0).getByText('Mesure 0.1', { exact: true }).waitFor();
        await carte(1).getByText('Mesure 1.1', { exact: true }).waitFor();
        await carte(0).locator(':scope > .widget-releve').waitFor();
        await carte(1).locator(':scope > .widget-releve').waitFor();
        assert.equal(await carte(0).locator(':scope > .widget-releve').count(), 1, 'une mention par carte');
        assert.match(await carte(0).locator(':scope > .widget-releve').getAttribute('datetime'), /^\d{4}-\d\d-\d\dT/);
        // Le relevé frais reste accessible sans prendre de place. Seule l’alerte occupe une ligne.
        assert.equal(await carte(0).locator(':scope > .widget-releve').evaluate(n => getComputedStyle(n).clipPath), 'inset(50%)');
        const pied = await carte(1).locator(':scope > .widget-releve').evaluate((n) => {
          const carte = n.parentElement, style = getComputedStyle(n), r = n.getBoundingClientRect(), c = carte.getBoundingClientRect();
          const contenu = [...carte.querySelectorAll('.vitrine dd')].filter((x) => x.getClientRects().length)
            .map((x) => x.getBoundingClientRect().bottom);
          const rgb = (texte) => {
            const m = texte.match(/[\d.]+/g)?.map(Number);
            return m?.length >= 3 ? m.slice(0, 3).map((v) => v / 255 <= .04045 ? v / 255 / 12.92 : ((v / 255 + .055) / 1.055) ** 2.4) : null;
          };
          const temoin = document.createElement('i'); temoin.style.cssText = 'position:fixed;visibility:hidden;color:var(--surface)';
          document.body.append(temoin);
          const avant = rgb(style.color), fond = rgb(getComputedStyle(temoin).color);
          temoin.remove();
          const contraste = avant && fond
            ? (() => { const l = ([r, g, b]) => .2126 * r + .7152 * g + .0722 * b; const [a, b] = [l(avant), l(fond)].sort((x, y) => y - x); return (a + .05) / (b + .05); })()
            : 0;
          return { texte: n.textContent.trim(), position: style.position, alignement: style.textAlign,
            fond: style.backgroundColor, bordures: [style.borderTopWidth, style.borderRightWidth, style.borderBottomWidth, style.borderLeftWidth],
            centre: Math.abs((r.left + r.right) / 2 - (c.left + c.right) / 2), margeBasse: c.bottom - r.bottom,
            contenus: contenu.length, contenuBas: Math.max(0, ...contenu), piedHaut: r.top, contraste };
        });
        assert.match(pied.texte, /^\d+ (?:s|min|h|j)$/, 'seule la durée relative reste visible');
        const mention = carte(1).locator(':scope > .widget-releve');
        assert.equal(await mention.locator('button').count(), 0, 'le pied n’est pas une commande');
        assert.equal(await mention.locator('[popover], [title]').count(), 0, 'aucune infobulle ni date absolue');
        assert.equal(await carte(0).locator(':scope > .widget-releve-date').count(), 0);
        const libelleAccessible = await carte(0).locator(':scope > .widget-releve').getAttribute('aria-label');
        assert.match(libelleAccessible, /^Dernier relevé il y a /, 'le nom accessible conserve le contexte complet de fraîcheur');
        assert.doesNotMatch(libelleAccessible, /\d{1,2}:\d{2}|\d{4}/, 'le nom accessible ne révèle pas la date absolue');
        assert.equal(await mention.getAttribute('title'), null);
        for (const largeur of [108, 80]) {
          const renduEtroit = await mention.evaluate((n, w) => {
            n.style.inlineSize = `${w}px`; n.style.fontSize = '22px';
            const r = document.createRange(); r.selectNodeContents(n.firstChild);
            return { largeur: parseFloat(getComputedStyle(n).inlineSize), texte: n.textContent.trim(), rects: r.getClientRects().length };
          }, largeur);
          assert.ok(renduEtroit.largeur <= largeur + 1, `la mesure cible ${largeur}px CSS (reçu ${renduEtroit.largeur}px)`);
          assert.match(renduEtroit.texte, /^\d+ (?:s|min|h|j)$/, 'le pied n’affiche que son âge, quelle que soit la largeur');
          assert.equal(renduEtroit.rects, 1, `la durée tient sur une ligne à ${largeur}px et 200%`);
          await mention.evaluate((n) => { n.style.removeProperty('inline-size'); n.style.removeProperty('font-size'); });
        }
        assert.ok(!['absolute', 'fixed'].includes(pied.position), 'le pied reste dans le flux et ne se superpose pas');
        assert.equal(pied.alignement, 'center', 'le pied est centré');
        assert.match(pied.fond, /rgba\([^)]*,\s*0\)$/i, 'le pied garde un fond transparent');
        assert.ok(pied.bordures.every((largeur) => parseFloat(largeur) === 0), 'le pied est sans cadre');
        assert.ok(pied.centre <= 1, 'le pied est centré sur la carte');
        assert.ok(pied.margeBasse >= -1 && pied.margeBasse <= 12, 'le pied reste en bas de la carte');
        const marges = await carte(1).evaluate(n => {
          const style = getComputedStyle(n);
          const gauche = selecteur => n.querySelector(selecteur).getBoundingClientRect().left;
          return [style.paddingTop, style.paddingLeft, style.paddingRight,
            ...['svg', 'dl'].map(selecteur => Math.abs(gauche(selecteur) - gauche('header')) <= 1)];
        });
        assert.deepEqual(marges, ['8px', '12px', '12px', true, true], 'titre, courbe et valeurs alignés dans la petite carte');
        assert.ok(pied.contenus > 0 && pied.contenuBas <= pied.piedHaut + 1, 'les données de la vitrine précèdent le pied');
        assert.ok(pied.contraste >= 4.5, `le texte garde un contraste lisible en ${colorScheme} (${pied.contraste.toFixed(2)}:1)`);
        const qualification = age > 45_000 ? 'inconnu' : 'perime';
        assert.equal(await carte(1).getAttribute('data-releve'), qualification);
        assert.match(await carte(1).locator(':scope > .widget-releve').textContent(), /^\d+ (?:s|min|h|j)$/);
        assert.match(await carte(1).locator(':scope > .widget-releve').getAttribute('aria-label'), /Relevé périmé|État inconnu/);
        assert.equal(banc.collectes[0], 1, 'le cache frais ne redémarre pas la collecte');
        const avant = await mesurer(0, 1);
        await carte(1).getByText('Mesure 1.2', { exact: true }).waitFor({ timeout: 22_000 });
        assert.equal(await carte(1).getAttribute('data-releve'), null);
        assert.equal(await carte(1).locator(':scope > .widget-releve').count(), 1, 'le libellé reste visible après collecte fraîche');
        assert.deepEqual(await mesurer(0, 1), avant, 'aucun déplacement ou redimensionnement à la livraison du relevé frais');
        assert.equal(banc.collectes[1], 2, 'renouvellement partagé après passage sur cache expiré');
        const lecturesAvant = banc.lectures.slice();
        assert.deepEqual(lecturesAvant.slice(2), [0, 0, 0], 'aucune lecture HTTP des trois cartes avant ouverture de la page voisine');
        const changement = await page.evaluate(() => performance.now());
        await page.locator('#points button.point:not(.nouvelle)').nth(1).click();
        await carte(3).getByText('Mesure 3.1', { exact: true }).waitFor();
        const pendant = await mesurer(2, 3);
        assert.equal(await carte(3).getAttribute('data-releve'), 'echec');
        await carte(2).getByText('Mesure 2.1', { exact: true }).waitFor();
        await carte(4).locator(':scope > .widget-indisponible').waitFor();
        const lecturesApres = banc.lectures.slice();
        assert.ok(lecturesApres.slice(2).every(nombre => nombre > 0),
          'chaque carte de la page voisine a demandé sa source après ouverture');
        assert.deepEqual(await mesurer(2, 3), pendant, 'aucun déplacement ou redimensionnement au chargement à froid');
        assert.equal(banc.collectes[2], 1, 'première visite à froid : une seule collecte');
        const mesures = await page.evaluate(() => ({
          ...window.diagnosticsReleves,
          http: performance.getEntriesByType('resource').filter((e) => e.name.includes('/api/vitrine/'))
            .map((e) => [e.name.split('/').at(-1), Math.round(e.duration)]),
        }));
        if (reference) {
          assert.ok(mesures.mentions.some(({ texte }) => /^\d+ (?:s|min|h|j)$/.test(texte)));
        } else {
          assert.ok(mesures.mentions.length >= 2, 'les cartes mesurées affichent leur âge');
          assert.ok(mesures.mentions.every((i) => i.dedans), 'les mentions restent dans les limites des cartes');
          const piedEchec = carte(3).locator(':scope > .widget-releve');
          await piedEchec.waitFor();
          assert.match(await piedEchec.textContent(), /^\d+ (?:s|min|h|j)$/, 'l’échec garde l’âge connu seul dans le pied');
          const sansMesure = carte(4).locator(':scope > .widget-indisponible');
          await sansMesure.waitFor();
          assert.equal(await sansMesure.getAttribute('role'), 'status');
          assert.doesNotMatch(await carte(4).evaluate(n => getComputedStyle(n, '::after').content), /indisponible/i,
            'aucun second message superposé au titre');
          assert.equal(await sansMesure.textContent(), 'Indisponible', 'sans mesure connue, seul le message Indisponible reste');
          assert.equal(await carte(4).locator(':scope > .widget-releve').count(), 0, 'le message sans mesure reste seul');
          const description = await carte(3).evaluate((n) => n.getAttribute('aria-describedby').split(' ')
            .map((id) => document.getElementById(id)?.textContent).join(' '));
          assert.match(description, /^Échec de collecte · Dernier relevé il y a /);
          const statutEchec = await carte(3).locator(':scope > .widget-releve').getAttribute('aria-label');
          assert.match(statutEchec, /^Échec de collecte · Dernier relevé il y a /);
          assert.doesNotMatch(statutEchec, /\d{1,2}:\d{2}|\d{4}/, 'la date absolue reste absente même en échec');
          if (width === 390 && colorScheme === 'light') {
            const etats = await carte(2).evaluate(async (n) => {
              const { marquerReleve } = await import('/app/releve.js');
              const ancien = { age: 40_000, etat: 'perime' };
              const recu = Date.now();
              marquerReleve(n, { ...ancien, cycle: 30_000, recu }, recu, 'a');
              marquerReleve(n, { age: 1_000, cycle: 30_000, etat: 'frais', recu }, recu, 'b');
              const apresFraicheur = n.dataset.releve;
              marquerReleve(n, { etat: 'echec' }, Date.now(), 'b');
              const apresEchec = n.dataset.releve;
              const mentions = n.querySelectorAll(':scope > .widget-releve').length;
              marquerReleve(n, null, Date.now(), 'b');
              const apresRetrait = n.dataset.releve;
              marquerReleve(n, null, Date.now(), 'a');
              return [apresFraicheur, apresEchec, apresRetrait, n.dataset.releve ?? null, mentions, n.querySelectorAll(':scope > .widget-releve').length];
            });
            assert.deepEqual(etats, ['perime', 'echec', 'perime', null, 1, 0], 'une autre source fraîche ne masque pas un relevé ancien ou en échec; le libellé reste unique');
          }
        }
        console.log(JSON.stringify({ moteur, width, height, colorScheme,
          collecte: banc.dureesCollecte, http: mesures.http,
          lecturesAvant, lecturesApres,
          renduInitial: [mesures.rendu['Mesure 0.1'], mesures.rendu['Mesure 1.1'], mesures.rendu['Mesure 1.2']].map(Math.round),
          renduPageSuivante: [mesures.rendu['Mesure 3.1'] - changement, mesures.rendu['Mesure 2.1'] - changement].map(Math.round) }));
      } finally {
        await contexte.close();
      }
      if (reference) break;
    }
    if (reference) break;
  }
} finally {
  await navigateur?.close();
  app.publique.closeAllConnections();
  await new Promise((ok) => app.publique.close(ok));
  await app.arreterModules?.();
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
