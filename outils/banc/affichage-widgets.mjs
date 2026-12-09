// Banc d’affichage des widgets d’accueil, sur données et délais FICTIFS, dans un vrai navigateur.
// Il mesure, pour chaque widget, le temps entre le début de la navigation et le premier contenu utile
// (valeur affichée ou état « indisponible »), dans plusieurs situations :
// - froid : serveur et navigateur neufs (aucun relevé) ;
// - rechargement : serveur chaud, nouvel onglet (ouverture habituelle du portail) ;
// - retour 2 min : relevés du serveur expirés mais encore servables ;
// - retour 15 min : relevés du serveur trop anciens pour être servis ;
// - page 2 : passage à la deuxième page de l’accueil.
// Chaque requête subit une latence réseau simulée (LATENCE_RESEAU ms) pour approcher un iPad en Wi-Fi.
// Les sources passent par le vrai `cacheSource` ; les routes `/api/vitrine/<n>` imitent `servirSourceWidget`.
//
// Usage : PLAYWRIGHT_MODULE=<…/playwright/index.mjs> node outils/banc/affichage-widgets.mjs [--json] [--moteur webkit]

import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { avecReleves, entetesReleve } from '../../server/releve.js';
import { cacheSource } from '../../server/sources/commun.js';
import { creerApplication } from '../../test/serveur-fixture.mjs';
import { argumentsChromium, exigerNavigateur } from '../navigateur.mjs';

const LATENCE_RESEAU = 25;
const LIMITE = 20_000;
// Page 1 : quatre sources ordinaires, une lente, une en panne. Page 2 : trois sources ordinaires.
export const SOURCES = [
  { nom: 'Météo', delai: 50, page: 0 },
  { nom: 'Plex', delai: 150, page: 0 },
  { nom: 'Freebox', delai: 300, page: 0 },
  { nom: 'Synology', delai: 800, page: 0 },
  { nom: 'Imprimante (lente)', delai: 4_000, page: 0 },
  { nom: 'AirVPN (en panne)', delai: 400, page: 0, panne: true },
  { nom: 'Kavita', delai: 100, page: 1 },
  { nom: 'Actualités', delai: 450, page: 1 },
  { nom: 'Disques', delai: 700, page: 1 },
];
const FORMATS = { iPad: { width: 820, height: 1180, hasTouch: true }, bureau: { width: 1440, height: 900, hasTouch: false } };

async function disposition() {
  const d = JSON.parse(await readFile(new URL('../../test/exemples/catalogue.json', import.meta.url), 'utf8'));
  Object.assign(d.reglages, { aujourdhui: [] });
  d.apps = {}; d.dossiers = {}; d.dock = [];
  d.widgets = Object.fromEntries(SOURCES.map((s, i) => [`banc-${i}`, { type: 'vitrine', label: s.nom, config: { id: String(i) } }]));
  d.pages = [0, 1].map((p) => ({
    id: `banc-${p}`,
    elements: SOURCES.flatMap((s, i) => s.page === p ? [i] : []).map((i, k) =>
      ({ type: 'widget', id: `banc-${i}`, col: k % 2 * 2, lig: Math.floor(k / 2) * 2, w: 2, h: 2 })),
  }));
  return d;
}

function creerBanc() {
  let decalage = 0;
  const collectes = SOURCES.map(() => 0);
  const lire = SOURCES.map((s, i) => cacheSource(async () => {
    collectes[i]++;
    await pause(s.delai);
    if (s.panne) throw new Error('Panne fictive');
    return { lignes: [{ nom: 'Mesure fictive', valeur: `${s.nom} ${collectes[i]}` }] };
  }, null, { duree: 15_000, horloge: () => Date.now() + decalage }));
  return { collectes, lire, avancer: (ms) => { decalage += ms; } };
}

async function demarrer(d) {
  const dossier = await mkdtemp(join(tmpdir(), 'iportail-banc-affichage-'));
  const app = creerApplication({ role: 'public', dossierDonnees: dossier, journal() {} });
  const [servir] = app.publique.listeners('request');
  const etat = { banc: creerBanc(), serveur: [] };
  app.publique.off('request', servir);
  app.publique.on('request', async (req, res) => {
    await pause(LATENCE_RESEAU);
    const json = (statut, corps, entetes = {}) => {
      const texte = JSON.stringify(corps);
      res.writeHead(statut, { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store', ...entetes });
      res.end(texte);
      return texte.length;
    };
    if (req.url === '/api/disposition') return json(200, d);
    const route = /^\/api\/vitrine\/(\d)$/.exec(req.url);
    if (!route) return servir(req, res);
    const i = Number(route[1]), debut = performance.now();
    await avecReleves(async () => {
      let octets;
      try { octets = json(200, await etat.banc.lire[i](), entetesReleve()); }
      catch (e) { octets = json(503, { erreur: 'Indisponible' }, e?.preparation ? { 'Retry-After': '15', 'X-Source-Preparation': '1' } : {}); }
      etat.serveur.push({ source: i, duree: performance.now() - debut, octets });
    });
  });
  app.publique.listen(0, '127.0.0.1');
  await once(app.publique, 'listening');
  return {
    etat, origine: `http://127.0.0.1:${app.publique.address().port}`,
    async arreter() {
      app.publique.closeAllConnections();
      await new Promise((ok) => app.publique.close(ok));
      await app.arreterModules();
      await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    },
  };
}

// Observe chaque carte et note le premier contenu utile : une valeur, ou l’état « hors ligne ».
function observer() {
  window.bancAffichage = { contenu: {}, chargement: {}, cartes: null };
  new MutationObserver(() => {
    const b = window.bancAffichage;
    for (const carte of document.querySelectorAll('#pages .carte[data-id^="banc-"]')) {
      b.cartes ??= performance.now();
      const id = carte.dataset.id;
      if (b.contenu[id]) continue;
      const valeur = carte.querySelector('.vitrine-valeurs dd')?.textContent;
      if (valeur || carte.classList.contains('hors-ligne')) b.contenu[id] = { t: performance.now(), valeur: valeur ?? 'hors ligne' };
    }
  }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
}

async function releverPage(page, indices, depart = 0) {
  const ids = indices.map((i) => `banc-${i}`);
  await page.waitForFunction((liste) => liste.every((id) => window.bancAffichage?.contenu[id]), ids, { timeout: LIMITE }).catch(() => {});
  return page.evaluate(([liste, t0]) => {
    const b = window.bancAffichage;
    const requetes = performance.getEntriesByType('resource').filter((e) => /\/api\/vitrine\//.test(e.name))
      .map((e) => ({ chemin: new URL(e.name).pathname, debut: Math.round(e.startTime - t0), duree: Math.round(e.duration), octets: e.transferSize }));
    return {
      cartes: b.cartes == null ? null : Math.round(b.cartes - t0),
      widgets: Object.fromEntries(liste.map((id) => [id, b.contenu[id] ? { t: Math.round(b.contenu[id].t - t0), valeur: b.contenu[id].valeur } : null])),
      requetes: requetes.filter((r) => r.debut >= 0),
    };
  }, [ids, depart]);
}

const page0 = SOURCES.flatMap((s, i) => s.page === 0 ? [i] : []);
const page1 = SOURCES.flatMap((s, i) => s.page === 1 ? [i] : []);

// Le premier scénario ouvre un navigateur neuf ; les suivants rouvrent un onglet dans le même navigateur
// (stockage local et cache HTTP conservés), comme un retour sur le portail depuis Safari.
async function scenario(contexte, serveur, nom, preparer) {
  await preparer?.();
  const page = await contexte.newPage();
  try {
    await page.route('**/*', (r) => new URL(r.request().url()).origin === serveur.origine ? r.continue() : r.abort());
    const nbServeur = serveur.etat.serveur.length;
    await page.goto(serveur.origine);
    const accueil = await releverPage(page, page0);
    const resultat = { nom, accueil, serveur: serveur.etat.serveur.slice(nbServeur) };
    if (nom === 'rechargement') {
      // Passage à la page 2 : les widgets suivants, mesurés depuis le clic.
      const t0 = await page.evaluate(() => performance.now());
      await page.locator('#points button.point:not(.nouvelle)').nth(1).click();
      resultat.page2 = await releverPage(page, page1, t0);
    }
    return resultat;
  } finally { await page.close(); }
}

export async function mesurer(moteurs = ['chromium', 'webkit']) {
  const { playwright } = await exigerNavigateur('Banc d’affichage des widgets', { playwright: true });
  const d = await disposition();
  const resultats = [];
  for (const moteur of moteurs) {
    const navigateur = await playwright[moteur].launch(moteur === 'chromium' ? { args: argumentsChromium() } : {});
    try {
      for (const [nomFormat, format] of Object.entries(FORMATS)) {
        const serveur = await demarrer(d);
        const contexte = await navigateur.newContext({ viewport: { width: format.width, height: format.height },
          hasTouch: format.hasTouch, reducedMotion: 'reduce' });
        try {
          await contexte.addInitScript(observer);
          const lignes = [];
          lignes.push(await scenario(contexte, serveur, 'froid'));
          // Laisse finir la source lente : le serveur est « chaud » pour la suite.
          await pause(4_500);
          lignes.push(await scenario(contexte, serveur, 'rechargement'));
          lignes.push(await scenario(contexte, serveur, 'retour 2 min', () => serveur.etat.banc.avancer(120_000)));
          lignes.push(await scenario(contexte, serveur, 'retour 15 min', () => serveur.etat.banc.avancer(900_000)));
          resultats.push({ moteur, format: nomFormat, lignes, collectes: [...serveur.etat.banc.collectes] });
        } finally { await contexte.close(); await serveur.arreter(); }
      }
    } finally { await navigateur.close(); }
  }
  return resultats;
}

const ms = (w) => w == null ? `> ${LIMITE / 1000} s` : `${w.t} ms`;
function tableau(resultats) {
  const lignes = [];
  for (const { moteur, format, lignes: scenarios } of resultats) {
    lignes.push(`\n### ${moteur} · ${format}\n`);
    lignes.push('| Widget | ' + scenarios.map((s) => s.nom).join(' | ') + ' |');
    lignes.push('| --- |' + scenarios.map(() => ' ---: |').join(''));
    for (const i of page0) lignes.push(`| ${SOURCES[i].nom} | ` + scenarios.map((s) => ms(s.accueil.widgets[`banc-${i}`])).join(' | ') + ' |');
    lignes.push('| *Cartes posées* | ' + scenarios.map((s) => `${s.accueil.cartes} ms`).join(' | ') + ' |');
    lignes.push('| *Requêtes widgets (serveur)* | ' + scenarios.map((s) => s.serveur.length).join(' | ') + ' |');
    const page2 = scenarios.find((s) => s.page2)?.page2;
    if (page2) {
      lignes.push(`\nPage 2 après le clic : ${page1.map((i) => `${SOURCES[i].nom} ${ms(page2.widgets[`banc-${i}`])}`).join(', ')}`);
    }
    for (const s of scenarios) {
      const parSource = new Map();
      for (const r of s.serveur) {
        const p = parSource.get(r.source) ?? { n: 0, max: 0, octets: 0 };
        p.n++; p.max = Math.max(p.max, r.duree); p.octets += r.octets;
        parSource.set(r.source, p);
      }
      lignes.push(`Serveur (${s.nom}) : ` + [...parSource].map(([i, p]) => `${SOURCES[i].nom} ${p.n}× ≤ ${Math.round(p.max)} ms / ${p.octets} o`).join(' · '));
    }
  }
  return lignes.join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const i = process.argv.indexOf('--moteur');
  const resultats = await mesurer(i > 0 ? [process.argv[i + 1]] : undefined);
  console.log(process.argv.includes('--json') ? JSON.stringify(resultats, null, 2) : tableau(resultats));
}
