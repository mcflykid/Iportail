// Recette de l’atelier sans ouverture de port. CHROMIUM_BIN désigne un Chromium déjà installé.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { setTimeout as attendreNode } from 'node:timers/promises';
import { avecChromium } from './chromium-94.mjs';
import { valider } from '../server/disposition.js';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { exigerNavigateur } from '../outils/navigateur.mjs';

// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { chromium: CHROMIUM } = await exigerNavigateur('Widgets des services', { chromium: true });

const navigateur = CHROMIUM;
const url = (chemin) => new URL('../' + chemin, import.meta.url).href;
const dossier = await mkdtemp(fileURLToPath(new URL('./.services-rendu-', import.meta.url)));
const services = ['sonarr', 'radarr', 'prowlarr', 'seerr', 'gluetun', 'cloudflared', 'qbittorrent'];
const { disposition } = valider({
  version: 3, rev: 1, apps: {}, dock: [], widgets: {
    sonarr: { type: 'prive-conteneur', label: 'Sonarr', config: { service: 'sonarr', conteneur: 'sonarr', reseau: 'debit' } },
  }, pages: [{ id: 'publique', elements: [] }, { id: 'privee', prive: true, elements: [
    { type: 'widget', id: 'sonarr', col: 0, lig: 0, w: 4, h: 2 },
  ] }],
});
try {
  const privees = creerSourcesPrivees({ env: {}, journal() {} });
  const racine = '/admin/api/prive/';
  const docker = await privees.lire('conteneurs');
  docker.elements.push(
    { nom: 'cloudflare', etat: 'running', cpu: 3, memoire: 144 * 1024 ** 2 },
    { nom: 'sans-reseau', etat: 'exited', cpu: null, memoire: null },
  );
  const reponses = { [racine + 'conteneurs']: docker };
  for (const service of [...services, 'plex', 'synology']) {
    reponses[racine + 'service/' + service] = await privees.lire('service', service);
  }
  // Le tunnel configuré renvoie les mesures de la fixture. Une réponse de démonstration invite à configurer le service.
  reponses[racine + 'service/cloudflared'] = { demo: false, valeurs: [
    { libelle: 'Statut', valeur: 'healthy' }, { libelle: 'Connexions', valeur: 4 },
  ] };
  reponses[racine + 'boutique/service/plex'] = reponses[racine + 'service/plex'];
  for (const service of services.slice(0, 4)) {
    for (const format of ['compact', 'complet']) {
      reponses[racine + 'service-riche/' + service + '?format=' + format] = await privees.lireServiceRiche(service, { format });
    }
  }
  const page = join(dossier, 'index.html');
  const accueil = await readFile(new URL(url('web/public/index.html')), 'utf8');
  const structureAccueil = accueil.match(/<body>([\s\S]*)<\/body>/)[1];
  const atelier = await readFile(new URL(url('web/admin/atelier.html')), 'utf8');
  await writeFile(page, atelier
    .replaceAll('href="/app/', 'href="' + url('web/public/'))
    .replace('href="/admin/app/', 'href="' + url('web/admin/'))
    .replace('<script type="module" src="/admin/app/atelier.js"></script>', `
      <script type="importmap">${JSON.stringify({ imports: { '/app/': url('web/public/'), '/admin/app/': url('web/admin/') } })}</script>
      <script type="module" src="./recette.js"></script>`)
    .replace('</body>', `<template id="structure-accueil">${structureAccueil}</template><output id="resultat">Recette non chargée</output>
      <script>
        // Ce banc vérifie les cartes simultanément, y compris au-delà de la zone visible.
        window.IntersectionObserver = undefined;
        for (const evenement of ['error', 'unhandledrejection']) window.addEventListener(evenement, (e) => {
          document.querySelector('#resultat').textContent = String(e.error?.stack || e.reason?.stack || e.message);
        });
      </script></body>`));
  await writeFile(join(dossier, 'reponses.js'), `
const reponses = ${JSON.stringify(reponses)};
export const pannes = { docker: false, service: false };
window.fetch = async (chemin) => {
  if (pannes.docker && chemin.endsWith('/conteneurs') || pannes.service && chemin.includes('/service-riche/')) return new Response(null, { status: 503 });
  return Object.hasOwn(reponses, chemin) ? Response.json(reponses[chemin]) : new Response(null, { status: 503 });
};
`);
  await writeFile(join(dossier, 'recette.js'), `
import { pannes } from './reponses.js';
import '/admin/app/atelier.js';
import { lancerEditeur } from '/admin/app/editeur.js';
import { fabriquerWidget } from '/app/widgets.js';
import { arreterMinuteurs, el } from '/app/dom.js';
import { viderSourcesPrivees } from '/app/rafraichissement.js';

const services = ${JSON.stringify(services)};
const zone = document.querySelector('#atelier-corps');
const cartes = [];
const policeLinux = await new FontFace('Recette Linux', 'url(${url('assets/polices/DejaVuSans-Bold.ttf')})', { weight: '650' }).load();
document.fonts.add(policeLinux);
const tailles = [[2, 2], [4, 2], [4, 4]];
const nomService = (section) => section.querySelector('h2').textContent.split(' · ').at(-1);
function ajouter(zone, widget, w, h, cellule) {
  const cadre = el('div', { classe: 'atelier-cadre' }, fabriquerWidget(widget, { w, h }));
  if (cellule === 62 && widget.config.service === 'seerr') cadre.style.fontFamily = '"Recette Linux", system-ui';
  cadre.style.width = (w * cellule + (w - 1) * 12) + 'px';
  cadre.style.height = (h * cellule + (h - 1) * 12) + 'px';
  zone.append(cadre);
  return cadre;
}
for (const section of [...zone.children]) {
  const service = nomService(section);
  if (!services.includes(service)) { section.remove(); continue; }
  const cadres = section.querySelector('.atelier-tailles');
  const widget = { type: 'prive-conteneur', label: section.querySelector('h2').textContent.split(' · ')[0],
    config: { service, conteneur: service === 'cloudflared' ? 'cloudflare' : service } };
  const existantes = [...cadres.querySelectorAll('.atelier-taille')];
  for (const [w, h] of [...tailles, ...(['sonarr', 'radarr', 'qbittorrent'].includes(service) ? [[4, 6]] : [])]) {
    const existante = existantes.find((n) => n.textContent.trim().endsWith(w + '×' + h));
    const cadre = existante?.firstElementChild ?? ajouter(cadres, widget, w, h, 72);
    if (existante) cadre.style.zoom = '1';
    cartes.push({ service, w, h, cadre, cellule: 72 });
    cartes.push({ service, w, h, cadre: ajouter(cadres, widget, w, h, 62), cellule: 62 });
  }
}
const cas = (service, config, type = 'prive-conteneur', w = 4, h = 2) =>
  ajouter(zone, { type, label: service, config: { service, conteneur: service, ...config } }, w, h, 72).firstElementChild;
const sonarrService = cas('sonarr', { mesures: 'service' }, 'prive-conteneur', 2);
const sonarrDocker = cas('sonarr', { mesures: 'conteneur' }, 'prive-catalogue', 4, 4);
const sonarrDebit = cas('sonarr', { reseau: 'debit' });
const synology = cas('synology', { mesures: 'conteneur' }, 'prive-conteneur', 2);
const plex = cas('plex', {}, 'prive-catalogue');
const home = cas('homeassistant', { conteneur: 'sans-reseau' });
const absences = cas('radarr', { conteneur: 'sans-reseau', reseau: 'debit' });
const sansDocker = cas('sonarr', { conteneur: undefined }, 'prive-catalogue');
const erreurs = [];
const verifie = (ok, message) => { if (!ok) erreurs.push(message); };
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// Le widget retire les lignes en trop au prochain dessin (ResizeObserver puis requestAnimationFrame) : un simple délai
// peut s’écouler sans qu’aucune image ait été dessinée, surtout en temps virtuel.
const dessin = async () => { for (let i = 0; i < 3; i++) await new Promise((resolve) => requestAnimationFrame(resolve)); };
async function attendre(condition) {
  for (let i = 0; i < 20 && !condition(); i++) await pause(20);
  return Boolean(condition());
}
await document.fonts.ready;
await pause(120);
await dessin();

const bloc = (n) => n.querySelector('.mesures-conteneur');
const serviceVisible = (n) => n.querySelector('.metriques-service');
const valeurs = (n) => [...bloc(n).querySelectorAll('b')].map((b) => b.textContent);
for (const theme of ['clair', 'sombre']) {
  document.body.classList.toggle('sombre', theme === 'sombre');
  document.documentElement.style.colorScheme = theme === 'clair' ? 'light' : 'dark';
  await pause(60);
  await dessin();
  for (const { service, w, h, cadre, cellule } of cartes) {
    const n = cadre.firstElementChild;
    const contexte = [theme, service, w + '×' + h, cellule].join(' · ');
    if (service === 'prowlarr') {
      const icone = n.querySelector('header h3 > img.ctr-icone');
      verifie(icone && getComputedStyle(icone).width === '18px' && getComputedStyle(icone).height === '18px',
        contexte + ' · logo Prowlarr');
    }
    verifie(bloc(n)?.children.length === (service === 'cloudflared' ? 2 : 4), contexte + ' · mesures Docker');
    const arr = ['sonarr', 'radarr'].includes(service);
    const compteursArr = service === 'sonarr' || arr && h === 2;
    verifie(Boolean(serviceVisible(n)) === (w >= 4 && (!arr || compteursArr)), contexte + ' · mesures service');
    verifie(n.querySelector('.badge-etat')?.getAttribute('aria-label') === (service === 'cloudflared' ? 'En cours' : 'Sain'), contexte + ' · pastille');
    // Convention du widget (widgets.js) : les mesures Docker (CPU, RAM, RX, TX) en première ligne, puis le service.
    if (w >= 4 && bloc(n) && serviceVisible(n)) {
      verifie(Boolean(bloc(n).compareDocumentPosition(serviceVisible(n)) & Node.DOCUMENT_POSITION_FOLLOWING), contexte + ' · Docker puis service');
      verifie(bloc(n).getBoundingClientRect().bottom <= serviceVisible(n).getBoundingClientRect().top + 1, contexte + ' · séparation des blocs');
    }
    if (service === 'seerr' && h === 4) {
      verifie(n.querySelector('.riche-ligne:not([hidden])'), contexte + ' · demandes lisibles');
    }
    if (h >= 4 && ['prowlarr', 'qbittorrent'].includes(service)) {
      const grille = serviceVisible(n);
      const colonnes = grille ? getComputedStyle(grille).gridTemplateColumns.split(' ').length : 0;
      const estProwlarr = service === 'prowlarr';
      verifie(colonnes === (cellule === 62 ? 2 : estProwlarr ? 3 : 4), contexte + ' · colonnes des mesures');
      verifie(grille?.querySelectorAll('.metrique:not([hidden])').length === (estProwlarr ? 6 : 4),
        contexte + ' · toutes les mesures visibles');
    }
    const limites = n.getBoundingClientRect();
    for (const mesure of n.querySelectorAll('.metrique > *, .riche-ligne > *, .telechargement, .riche-pages, .pages-liste')) {
      if (mesure.closest('[hidden]')) continue;
      const r = mesure.getBoundingClientRect();
      verifie(r.width > 0 && r.height > 0 && r.bottom <= limites.bottom - 5 && r.right <= limites.right + 1,
        contexte + ' · débordement ' + mesure.textContent);
      if (mesure.matches('.metrique > *')) {
        verifie(mesure.scrollWidth <= mesure.clientWidth + 1, contexte + ' · texte coupé ' + mesure.textContent + ' (' + mesure.scrollWidth + ' dans ' + mesure.clientWidth + ' px)');
        if (mesure.matches('b')) verifie(parseFloat(getComputedStyle(mesure).fontSize) >= 12, contexte + ' · texte sous 12 px');
      }
    }
  }
}
for (const { cadre } of cartes.filter(({ service, w, h }) =>
  w === 4 && (service === 'sonarr' || service === 'radarr' && h === 2))) {
  const carte = cadre.firstElementChild;
  const radarr = carte.querySelector('h3').textContent.trim() === 'Radarr';
  const libelles = [...carte.querySelectorAll('.riche-mesures .lib')].map((n) => n.textContent);
  const attendus = radarr ? ['Recherché', 'Manquant', 'En attente', 'Films'] : ['Recherché', 'Manquant', 'En attente', 'Séries'];
  verifie(libelles.join('|') === attendus.join('|'), 'Compteurs Homepage · ' + carte.querySelector('h3').textContent);
  verifie(!carte.textContent.includes('Disque libre'), 'Sans disque libre');
}
verifie(!serviceVisible(sonarrService) && bloc(sonarrService)?.children.length === 4, 'Quatre mesures Docker en Petit');
verifie(bloc(sonarrDocker)?.children.length === 4 && !serviceVisible(sonarrDocker), 'Conteneur seulement dans le catalogue');
if (bloc(sonarrDebit)) verifie(valeurs(sonarrDebit).slice(2).join('|') === '9,6 Ko/s|3,2 Ko/s', 'Débits Docker formatés');
const sonarrMoyen = cartes.find((c) => c.service === 'sonarr' && c.w === 4 && c.h === 2).cadre.firstElementChild;
if (bloc(sonarrMoyen)) verifie(valeurs(sonarrMoyen).join('|') === '1,1 %|410 Mo|9,6 Ko/s|3,2 Ko/s', 'CPU, RAM et débits formatés');
verifie(!bloc(synology) && Boolean(serviceVisible(synology)), 'Appareil sans Docker');
verifie(Boolean(bloc(plex) && serviceVisible(plex)), 'Catalogue standard');
verifie(!bloc(sansDocker) && Boolean(serviceVisible(sansDocker)), 'Service sans conteneur associé');
verifie(bloc(home)?.children.length === 2, 'Réseau absent omis en moyen Home Assistant');
verifie(bloc(absences) && valeurs(absences).slice(2).join('|') === '–|–', 'Réseau non renseigné en moyen Radarr');
verifie(absences.querySelector('.badge-etat')?.getAttribute('aria-label') === 'Arrêté', 'État Docker arrêté');

// Tester chaque panne à froid pour vérifier le repli de la carte concernée.
arreterMinuteurs();
viderSourcesPrivees();
pannes.docker = true;
const sansDockerTemporaire = cas('sonarr', {});
verifie(await attendre(() => sansDockerTemporaire.querySelector('.badge-etat')?.getAttribute('aria-label') === 'Docker indisponible'
  && valeurs(sansDockerTemporaire).join('|') === '—|—|—|—'
  && [...sansDockerTemporaire.querySelectorAll('.riche-mesures b')].some((n) => /[0-9]/.test(n.textContent))), 'Panne Docker isolée');
arreterMinuteurs();
viderSourcesPrivees();
pannes.docker = false;
pannes.service = true;
const sansService = cas('sonarr', {});
verifie(await attendre(() => sansService.querySelector('.badge-etat')?.getAttribute('aria-label') === 'Sain'
  && valeurs(sansService).slice(0, 2).join('|') === '1,1 %|410 Mo'
  && !sansService.querySelector('.riche-mesures b') && sansService.querySelector('.riche-message')?.textContent === 'Service indisponible'), 'Panne du service isolée');
arreterMinuteurs();
viderSourcesPrivees();

document.body.append(document.querySelector('#structure-accueil').content.cloneNode(true));
const lire = window.fetch;
let enregistrement;
window.fetch = async (chemin, options) => {
  if (chemin === '/admin/api/disposition' && options?.method === 'PUT') {
    enregistrement = JSON.parse(options.body);
    return Response.json(enregistrement);
  }
  return lire(chemin, options);
};
lancerEditeur({
  disposition: ${JSON.stringify(disposition)}, privees: true, surFin() {}, verrouiller() {},
  actionInitiale: [{ type: 'widget', id: 'sonarr', pageId: 'privee' }, 'modifier'],
});
await pause(80);
const choix = document.querySelector('#panneau button[aria-label^="Mesures affichées"]');
verifie(choix?.getAttribute('aria-label').includes('Service et conteneur'), 'Choix affiché par défaut dans l’éditeur');
if (choix) {
  choix.click();
  const boutons = [...document.querySelectorAll('.choix-ios-dialogue[open] .choix-ios-liste button')];
  verifie(boutons.length === 3, 'Trois choix dans les réglages du widget');
  boutons.find((b) => b.textContent === 'Conteneur seulement')?.click();
  [...document.querySelectorAll('#panneau button')].find((b) => b.textContent === 'Appliquer')?.click();
  document.querySelector('#barre button[aria-label="Terminer"]')?.click();
  await pause(80);
  verifie(enregistrement?.widgets.sonarr.config.mesures === 'conteneur', 'Enregistrement du choix par l’éditeur');
  verifie(enregistrement?.widgets.sonarr.config.reseau === 'debit', 'Le réglage RX/TX est conservé par l’éditeur');
}
document.querySelector('#resultat').textContent = erreurs.length ? JSON.stringify(erreurs) : 'OK';
`);
  // Chromium en temps réel : « --dump-dom » ne dessine pas d’image à la demande, et le retrait des lignes en trop
  // n’avait lieu qu’au hasard (échecs intermittents « débordement » sur Seerr 4 × 4).
  const resultat = await avecChromium(navigateur, join(dossier, 'profil'), async (envoyer) => {
    await envoyer('Emulation.setDeviceMetricsOverride', { width: 1440, height: 12000, deviceScaleFactor: 1, mobile: false });
    await envoyer('Page.navigate', { url: pathToFileURL(page).href });
    for (let essai = 0; essai < 300; essai++) {
      const { result } = await envoyer('Runtime.evaluate', { expression: "document.querySelector('#resultat')?.textContent" });
      if (result.value && result.value !== 'Recette non chargée') return result.value;
      await attendreNode(100);
    }
    return 'La recette Chromium ne répond pas';
  }, 30_000);
  assert.equal(resultat, 'OK', resultat);
  console.log('Atelier · 96 rendus de services (62 et 72 px, clair et sombre), options et pannes isolées.');
} finally {
  await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
