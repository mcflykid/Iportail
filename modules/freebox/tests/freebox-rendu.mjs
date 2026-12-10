import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { exigerNavigateur } from '../../../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { chromium: CHROMIUM } = await exigerNavigateur('Freebox (module)', { chromium: true });

const executer = promisify(execFile);

const racine = new URL('../../../', import.meta.url);
const lire = (chemin) => readFileSync(new URL(chemin, racine));
const chrome = CHROMIUM;
const resume = {
  // Forme réellement servie par lireCarteFreebox : l’état de la ligne est un champ à part, pas une mesure.
  demo: false, nom: 'Freebox Delta', etatConnexion: 'En ligne', mesures: [
    { libelle: 'Débit ↓', valeur: 2500000 }, { libelle: 'Débit ↑', valeur: 130000 },
  ], systeme: { modele: 'Freebox Delta', firmware: '4.9.2', duree: 90000 },
  fibre: { signal: true },
  bornes: [
    { numero: 1, bande: '2,4', total: 1, canal: 6, secondaire: 0, largeur: 20, occupation: 0, etat: 'Active', normes: '802.11n',
      stations: [{ nom: '<img src=x onerror=alert(1)>', signal: -42, descendant: 520, montant: 110 }] },
    { numero: 2, bande: '5', total: 1, canal: 36, secondaire: 40, largeur: 80, occupation: 25, etat: 'Active', normes: '802.11ac',
      stations: [{ nom: 'Terminal Saphir', signal: -54, duree: 340, authentifie: true }] },
    { numero: 3, bande: '5', total: 1, canal: 104, secondaire: 108, largeur: 80, occupation: 41, etat: 'Active', normes: '802.11ac',
      stations: [{ nom: 'Terminal Rubis', type: 'Ordinateur', signal: -72, duree: 550, inactif: 12, authentifie: false,
        actif: true, compatibilite: '802.11ac', lienRecu: 320, lienEmis: 210, descendant: 36000, montant: 4000,
        octetsRecus: 1080000, octetsEmis: 92000 }] },
  ],
  ports: [{ numero: 1, lien: true, vitesse: 2500 }],
  appels: [{ type: 'Manqué', nom: 'A. B.', date: 1800000000 }],
};
const details = {
  appels: Array.from({ length: 53 }, (_, i) => ({ type: 'Manqué', nom: i === 52 ? 'Dernier appel' : 'Contact fictif', numero: '•••• 42', date: 1800000000 })),
  dhcp: { actif: true, debut: '192.0.2.10', fin: '192.0.2.200', baux: [
    { ip: '192.0.2.42', nom: 'Terminal Ambre', type: 'laptop', fixe: false, restant: 7200,
      attribution: 1_800_000_000, actualisation: 1_800_000_360 },
    { ip: '192.0.2.43', nom: 'Terminal Indigo', fixe: true },
  ], reservations: [{ ip: '192.0.2.71', nom: 'Terminal Saphir', fixe: true }] },
  redirections: [
    { protocole: 'TCP', debut: 15441, fin: 15442, destination: '192.0.2.8', local: 25441, active: true,
      source: '198.51.100.45', commentaire: 'Service de démonstration' },
    { protocole: 'UDP', debut: 15449, destination: '192.0.2.9', local: 25449, active: false },
  ],
  dmz: { actif: false },
  upnp: { actif: true, version: 2, regles: [{ protocole: 'UDP', externe: 15443, local: 25443, destination: '192.0.2.11',
    source: '198.51.100.46', description: 'Flux Démo', restant: 180 }] },
  maison: { alarme: 'Désarmée', capteurs: [{ nom: 'Entrée', mesures: [{ libelle: 'Ouverture', valeur: false }] }] },
};
const reponses = {
  '/admin/api/prive/serveur/freebox': { ...resume, complements: { ports: resume.ports } },
  '/admin/api/prive/freebox/details': details,
  '/admin/api/prive/service/freebox': { valeurs: [{ libelle: 'Historique des débits', valeur: Array.from({ length: 12 },
    (_, i) => ({ date: (1_800_000_000 + i * 300) * 1000, valeurs: [90000 + i * 1000, 20000] })) }] },
  '/admin/api/prive/freebox/wifi': { cartes: resume.bornes },
  '/admin/api/prive/appareil/freebox': { nom: 'Freebox Delta', etat: 'ok' },   // valeur réelle de la sonde : joignable
  '/admin/api/prive/reseau': { configure: true, appareils: [], compteurs: { enLigne: 0, horsLigne: 0, nouveaux: 0 } },
};
const fichiers = new Map([
  ['/app/modules/freebox/freebox.js', lire('modules/freebox/portail/freebox.js')],
  ['/app/modules/freebox/autorisation.js', lire('modules/freebox/portail/autorisation.js')],
  ['/app/modules/freebox/apercu.js', lire('modules/freebox/portail/apercu.js')],
  ['/app/modules/freebox/dhcp.js', lire('modules/freebox/portail/dhcp.js')],
  ['/app/modules/freebox/redirections.js', lire('modules/freebox/portail/redirections.js')],
  ['/app/modules/freebox/freebox.css', lire('modules/freebox/portail/freebox.css')],
  // Feuilles du socle chargées par le portail (barre d’app commune) : jetons et couche partagée des apps.
  ['/app/jetons.css', lire('web/public/jetons.css')],
  ['/app/apps-apparence.css', lire('web/public/apps-apparence.css')],
  ['/app/modules/freebox/switch.js', lire('modules/freebox/portail/switch.js')],
  ['/app/modules/freebox/reseau.js', lire('modules/freebox/portail/reseau.js')],
  ['/app/modules/freebox/wifi.js', lire('modules/freebox/portail/wifi.js')],
  ['/app/modules/freebox/occupation.js', lire('modules/freebox/portail/occupation.js')],
  ['/app/modules/freebox/freebox-resume.js', lire('modules/freebox/portail/freebox-resume.js')],
  ['/app/feuilles.js', lire('web/public/feuilles.js')],
  ['/app/connexion.js', lire('web/public/connexion.js')],
  ['/app/memoire-widgets.js', lire('web/public/memoire-widgets.js')],   // importé par connexion.js
  ['/app/contexte-app.js', lire('web/public/contexte-app.js')],
  ['/app/barre-app.js', lire('web/public/barre-app.js')],
]);
const scriptCommun = `
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === false || value == null) continue;
    if (key === 'classe') node.className = value;
    else if (key === 'texte') node.textContent = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  node.append(...children.flat().filter((child) => child != null && child !== false));
  return node;
}
export function svg(tag, attrs = {}, ...children) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) if (value != null) node.setAttribute(key, String(value));
  node.append(...children.flat().filter(Boolean));
  return node;
}
export function lienSur(url) { return url; }
let generationSession = 0;
export function invaliderReponsesPrivees() { generationSession++; }
export async function lireReponsePortail(chemin, options) {
  const generation = generationSession;
  const reponse = await fetch(chemin, options);
  if (reponse.status === 423 && generation === generationSession && chemin.startsWith('/admin/')) {
    globalThis.dispatchEvent?.(new Event('session-verrouillee'));
  }
  return reponse;
}
export async function jsonGet(path) {
  const response = await fetch(path + (location.search.includes('offline') ? '?offline=1' : ''), { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response.json();
}`;
const fenetres = `export function restaurerFenetre() { return false; } export function equiperFenetre() {}`;
let relevesOccupation = 0;
const serveur = createServer((req, res) => {
  if (req.url === '/' || req.url.startsWith('/?')) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Freebox module test</title><link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/apps-apparence.css"><style>body{font-family:system-ui,sans-serif;margin:0}output{position:absolute;clip-path:inset(50%)}</style><body class="session-ouverte"><output id="resultat">En attente</output><script type="module">
      try {
      const module = await import('/app/modules/freebox/freebox.js');
      document.body.classList.remove('session-ouverte');
      if (await module.ouvrirFreebox() || document.querySelector('.freebox-interface')) throw new Error('Action privée visible pour un visiteur');
      document.body.classList.add('session-ouverte');
      const programmer = window.setTimeout;
      const horloge = Date.now;
      let avance = 0;
      Date.now = () => horloge() + avance;
      window.setTimeout = (action, delai, ...args) => delai === 10000
        ? programmer(() => { avance += 10000; action(...args); }, 120) : programmer(action, delai, ...args);
      const dialogue = await module.ouvrirFreebox();
      const erreurs = [];
      const verifie = (condition, nom) => { if (!condition) erreurs.push(nom); };
      await new Promise((resolve) => setTimeout(resolve, 100));
      verifie(Boolean(dialogue?.open), 'dialog ouvert');
      const lien = dialogue.querySelector('.freebox-entete a');
      verifie(lien?.getAttribute('href') === '/admin/api/prive/freebox/interface' && lien?.target === '_blank'
        && lien?.rel === 'noopener noreferrer', 'lien privé vers Freebox OS dans un nouvel onglet');
      const rectLien = lien?.getBoundingClientRect();
      const rectTitre = dialogue.querySelector('h1').getBoundingClientRect();
      verifie(rectLien?.width >= 44 && rectLien?.height >= 44 && rectLien.left >= rectTitre.right,
        'lien à droite du titre, à portée au toucher');
      if (location.search.includes('offline')) {
        verifie(dialogue.querySelector('.freebox-app-statut').textContent.includes('indisponible'), 'erreur explicite');
        // Sans lecture possible, le parcours d’autorisation est proposé : explication liée au bouton, cible tactile, état annoncé.
        const autoriser = dialogue.querySelector('.freebox-autoriser');
        verifie(autoriser?.textContent === 'Autoriser la Freebox' && autoriser.getAttribute('aria-describedby') === 'freebox-autorisation-aide'
          && dialogue.querySelector('#freebox-autorisation-aide')?.textContent.includes('écran de la box'), 'bouton Autoriser la Freebox et son explication');
        verifie(autoriser?.getBoundingClientRect().height >= 44, 'cible tactile du bouton Autoriser');
        autoriser.click();
        await new Promise((resolve) => setTimeout(resolve, 150));
        verifie(dialogue.querySelector('.freebox-autorisation-etat').textContent.includes('ne répond pas'), 'échec de la demande annoncé');
        verifie(!autoriser.disabled, 'bouton de nouveau disponible après un échec');
      } else {
        verifie(dialogue.textContent.includes('Freebox Delta'), 'nom du matériel');
        verifie(!dialogue.querySelector('.freebox-autorisation'), 'autorisation masquée quand la Freebox répond');
        verifie(dialogue.textContent.includes('Signal présent'), 'fibre');
        verifie(dialogue.querySelector('.freebox-etat')?.textContent === 'Connexion active', 'signature : état de la ligne écrit');
        verifie(dialogue.querySelector('.freebox-signature')?.textContent.includes('2,5 Mo/s'), 'signature : réception');
        const couleurClaire = getComputedStyle(dialogue).backgroundColor;
        const ongletsPrincipaux = dialogue.querySelectorAll('.freebox-onglets [role=tab]');
        const wiFi = [...ongletsPrincipaux].find((bouton) => bouton.textContent === 'Wi-Fi');
        wiFi.focus();
        wiFi.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        verifie([...ongletsPrincipaux].find((bouton) => bouton.getAttribute('aria-selected') === 'true').textContent === 'Appels', 'navigation principale clavier');
        verifie([...ongletsPrincipaux].every((bouton) => parseFloat(getComputedStyle(bouton).minHeight) >= 44), 'cibles tactiles principales');
        // Les anciens noms passent par l’événement d’ouverture ciblée, comme les raccourcis enregistrés.
        const rubrique = nom => dialogue.dispatchEvent(new CustomEvent('freebox-rubrique', { detail: nom }));
        for (const [onglet, attendu] of [['Réseau', 'En ligne'], ['Wi-Fi', 'Borne 1'], ['Appels', 'Contact fictif'], ['DHCP', '192.0.2.10'], ['Redirections', 'Service de démonstration'], ['Maison', 'Entrée']]) {
          rubrique(onglet);
          verifie(dialogue.querySelector('[role=tabpanel]').textContent.includes(attendu), 'onglet ' + onglet);
        }
        rubrique('DHCP');
        const baux = dialogue.querySelector('.freebox-dhcp');
        const choixBail = baux.querySelector('#freebox-bail-actif');
        verifie(choixBail.options.length === 2 && baux.querySelector('#freebox-bail-reserve').options.length === 1,
          'baux actifs et réservations séparés');
        verifie(baux.textContent.includes('Attribution') && baux.textContent.includes('Dernière actualisation') &&
          baux.textContent.includes('Bail restant'), 'dates et délai du bail accessibles');
        choixBail.focus();
        choixBail.value = '1';
        choixBail.dispatchEvent(new Event('change'));
        verifie(document.activeElement === choixBail && choixBail.selectedOptions[0].textContent.includes('Terminal Indigo'),
          'sélection d’un bail et focus conservé');
        verifie(innerWidth < 760 || baux.scrollHeight <= baux.clientHeight + 1, 'DHCP sans défilement en tablette et bureau');
        rubrique('Wi-Fi');
        for (let i = 0; i < 20 && (dialogue.querySelector('.freebox-wifi [role=status]') ||
          dialogue.querySelectorAll('.freebox-radio:first-child .freebox-occupation-courbe circle').length < 2); i++) {
          await new Promise(ok => setTimeout(ok, 20));
        }
        const cartes = [...dialogue.querySelectorAll('.freebox-radio')];
        verifie(cartes.length === 3 && cartes.filter(carte => carte.textContent.includes('5 GHz')).length === 2, 'trois radios distinctes');
        verifie(cartes[0].textContent.includes('0 %') && cartes[1].textContent.includes('36 / 40') &&
          cartes[2].textContent.includes('104 / 108'), 'canaux et occupation par radio');
        verifie(cartes[0].textContent.includes('Bruit') && cartes[0].textContent.includes('89 dB') &&
          cartes[0].querySelectorAll('figure circle').length >= 2 &&
          cartes[0].textContent.includes('Occupation du canal, relevée par Iportail'), 'courbe de relevés successifs identifiée');
        verifie(cartes[2].querySelector('.freebox-occupation').hidden, 'occupation indisponible masquée');
        const choixStation = dialogue.querySelector('#freebox-wifi-station');
        choixStation.focus();
        choixStation.value = '3:0';
        choixStation.dispatchEvent(new Event('change'));
        verifie(document.activeElement === choixStation && choixStation.selectedOptions[0].textContent === 'Terminal Rubis',
          'changement de station avec focus conservé');
        const signal = dialogue.querySelector('.freebox-signal');
        verifie(signal.textContent.endsWith('72 dB') && signal.querySelectorAll('[data-remplie]').length === 2, 'signal en dB et barres');
        const wifi = dialogue.querySelector('.freebox-wifi');
        verifie(innerWidth < 760 || wifi.scrollHeight <= wifi.clientHeight + 1, 'Wi-Fi sans défilement en tablette et bureau');
        verifie(!wifi.querySelector('.freebox-pages, .freebox-groupe'), 'Wi-Fi sans pagination');
        // L’Aperçu : trois cartes, un détail qui s’ouvre et rend le focus.
        rubrique('Aperçu');
        dialogue.querySelector('.freebox-retour')?.click();
        await new Promise((ok) => setTimeout(ok, 100));
        const apercu = dialogue.querySelector('.freebox-apercu');
        verifie(apercu?.textContent.includes('Réseau avancé') && apercu.textContent.includes('Désarmée'), 'cartes de l’Aperçu');
        verifie(apercu.querySelectorAll('.freebox-signature [role=img] path').length === 2, 'courbe des débits');
        verifie(innerWidth < 760 || apercu.scrollHeight <= apercu.clientHeight + 1, 'Aperçu sans défilement en tablette et bureau');
        apercu.querySelector('[data-ouvrir="Détails"]').click();
        verifie(dialogue.querySelector('.freebox-tableau').textContent.includes('Micrologiciel') &&
          document.activeElement.matches('.freebox-retour'), 'détails de la box');
        document.activeElement.click();
        verifie(document.activeElement?.dataset.ouvrir === 'Détails', 'retour de focus sur la carte');
        dialogue.querySelector('[data-ouvrir="Détails"]').click();
        ongletsPrincipaux[0].click();
        verifie(dialogue.querySelector('.freebox-apercu'), 'toucher l’onglet Aperçu referme le détail');
        rubrique('Appels');
        const zone = dialogue.querySelector('.freebox-tableau');
        const suivant = dialogue.querySelector('[aria-label="Page suivante"]');
        verifie(!suivant.disabled, 'liste longue paginée');
        let clics = 0;
        while (!suivant.disabled && clics++ < 100) {
          verifie(zone.querySelector('table').offsetHeight <= zone.clientHeight + 1, 'les lignes tiennent dans la fenêtre');
          suivant.click();
        }
        verifie([...zone.querySelectorAll('tr:not([hidden])')].some(r => r.textContent.includes('Dernier appel')), 'dernière ligne accessible');
        verifie(dialogue.scrollHeight <= dialogue.clientHeight + 1 && dialogue.scrollWidth <= dialogue.clientWidth + 1, 'fenêtre sans défilement');
        const navigation = dialogue.querySelector('.freebox-onglets');
        const limitesNavigation = navigation.getBoundingClientRect();
        const actif = navigation.querySelector('[aria-selected=true]').getBoundingClientRect();
        verifie(actif.left >= limitesNavigation.left - 1 && actif.right <= limitesNavigation.right + 1, 'rubrique active visible');
        verifie(navigation.scrollWidth <= navigation.clientWidth + 1, 'onglets sans débordement');
        const bordDialogue = dialogue.getBoundingClientRect();
        const debordements = [...dialogue.querySelectorAll('button,nav,section,table,span,h2,header')].flatMap(e => {
          const r = e.getBoundingClientRect();
          return getComputedStyle(e).display !== 'none' && e.getClientRects().length && (r.left < -1 || r.right > innerWidth + 1)
            ? [e.tagName + '.' + String(e.className).replaceAll(' ', '.') + ': ' + Math.round(r.left) + '–' + Math.round(r.right)] : [];
        });
        verifie(bordDialogue.left >= -1 && bordDialogue.right <= innerWidth + 1 && debordements.length === 0,
          'éléments hors viewport ' + innerWidth + 'px (dialog ' + Math.round(bordDialogue.left) + '–' + Math.round(bordDialogue.right) + '): ' + debordements.join(', '));
        verifie(!dialogue.querySelector('img'), 'texte distant traité comme texte');
        verifie(document.documentElement.scrollWidth <= innerWidth, 'pas de débordement horizontal');
        rubrique('Wi-Fi');
        rubrique('Switch');
        const attendreCompteurs = async () => {
          for (let i = 0; i < 30 && dialogue.querySelector('.freebox-switch [role=status]:not([hidden])'); i++) {
            await new Promise(ok => setTimeout(ok, 20));
          }
        };
        await attendreCompteurs();
        const switchBox = dialogue.querySelector('.freebox-switch');
        verifie(switchBox.querySelectorAll('[data-port-switch]').length === 4, 'quatre prises affichées');
        const port = switchBox.querySelector('[data-port-switch="2"]');
        port.focus();
        port.click();
        await attendreCompteurs();
        verifie(switchBox.querySelector('[aria-pressed=true]').dataset.portSwitch === '2' && document.activeElement?.dataset.portSwitch === '2',
          'changement de port et retour de focus');
        const periode = switchBox.querySelector('#freebox-switch-periode');
        periode.value = 'semaine';
        periode.dispatchEvent(new Event('change'));
        await attendreCompteurs();
        verifie(switchBox.querySelectorAll('[role=img] path').length === 2, 'deux séries tracées');
        verifie(switchBox.textContent.includes('Erreurs FCS') && switchBox.textContent.includes('Retardés'), 'compteurs du port choisi');
        verifie(innerWidth < 760 || switchBox.scrollHeight <= switchBox.clientHeight + 1, 'Switch sans défilement en tablette et bureau');
        rubrique('Redirections');
        const nat = dialogue.querySelector('.freebox-redirections');
        verifie(nat.textContent.includes('Désactivé') && nat.textContent.includes('UPnP IGD') && nat.textContent.includes('Flux Démo'),
          'états DMZ et UPnP');
        const choixRegle = nat.querySelector('#freebox-regle-nat');
        choixRegle.focus();
        choixRegle.value = '1';
        choixRegle.dispatchEvent(new Event('change'));
        verifie(document.activeElement === choixRegle && nat.textContent.includes('192.0.2.9'), 'choix de règle et focus conservé');
        verifie(!nat.querySelector('button') && (innerWidth < 760 || nat.scrollHeight <= nat.clientHeight + 1),
          'règles en consultation, sans défilement en tablette et bureau');
        choixRegle.value = '0';
        choixRegle.dispatchEvent(new Event('change'));
        document.body.classList.add('sombre');
        verifie(getComputedStyle(dialogue).backgroundColor !== couleurClaire, 'thème sombre distinct');
        if (location.search.includes('capture-dhcp')) rubrique('DHCP');
        if (location.search.includes('capture-wifi')) rubrique('Wi-Fi');
        if (location.search.includes('clair')) document.body.classList.remove('sombre');
      }
      document.activeElement.blur();
      document.querySelector('#resultat').textContent = erreurs.length ? JSON.stringify(erreurs) : 'OK';
      } catch (e) { document.querySelector('#resultat').textContent = e.stack || String(e); }
    </script></body></html>`);
  }
  if (req.url.startsWith('/admin/api/prive/')) {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/admin/api/prive/freebox/wifi/occupation') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ cartes: [
        { numero: 1, bande: '2,4', canal: 6, occupation: 0, bruit: -89, releve: ++relevesOccupation },
        { numero: 2, bande: '5', canal: 36, occupation: 25 + relevesOccupation % 13, bruit: -92, releve: relevesOccupation },
      ] }));
    }
    if (url.pathname === '/admin/api/prive/freebox/switch' && !url.searchParams.has('offline')) {
      const fin = 1_800_000_000;
      const duree = url.searchParams.get('periode') === 'semaine' ? 604_800 : 3600;
      const debut = fin - duree;
      const port = Number(url.searchParams.get('port') || 1);
      const mesures = (libelles) => libelles.map((libelle, i) => ({ libelle, valeur: i && i * 314 }));
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({
        ports: [1, 2, 3, 4].map(numero => ({ numero, lien: numero !== 2, vitesse: numero === 2 ? undefined : 1000 })),
        port, debut, fin,
        points: Array.from({ length: 31 }, (_, i) => ({ date: debut + i * duree / 30,
          valeurs: [45000 + 32000 * Math.abs(Math.sin(i + port)), i === 9 ? null : 18000 + 12000 * Math.abs(Math.cos(i))] })),
        groupes: [
          { titre: 'Réception', mesures: mesures(['Paquets valides', 'Broadcast', 'Multicast', 'Unicast', 'Octets valides', 'Débit', 'Paquets/s']) },
          { titre: 'Émission', mesures: mesures(['Paquets', 'Broadcast', 'Multicast', 'Unicast', 'Octets', 'Débit', 'Paquets/s']) },
          { titre: 'Erreurs en réception', mesures: mesures(['Sous-taille', 'Fragments', 'Sur-taille', 'Jabber', 'Erreurs FCS']) },
          { titre: 'Erreurs en émission', mesures: mesures(['Différés', 'Retardés', 'Collisions']) },
        ],
      }));
    }
    const body = reponses[url.pathname];
    if (url.searchParams.has('offline')) {
      res.writeHead(503, { 'content-type': 'application/json' }); return res.end('{}');
    }
    res.writeHead(body ? 200 : 404, { 'content-type': 'application/json' });
    return res.end(JSON.stringify(body ?? {}));
  }
  // Porte du socle (/app/socle.js) : elle réexporte ici les seules doublures servies par cette recette.
  if (req.url.split('?')[0] === '/app/socle.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' });
    return res.end(`export * from '/app/feuilles.js'; export * from '/app/barre-app.js'; export * from '/app/connexion.js'; export * from '/app/dom.js'; export * from '/app/fenetres.js'; export { etat as etatSession } from '/app/connexion.js';`);
  }
  if (req.url === '/app/fenetres.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(fenetres);
  }
  if (req.url === '/app/dom.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' }); return res.end(scriptCommun);
  }
  const fichier = fichiers.get(req.url.split('?')[0]);
  if (fichier) {
    res.writeHead(200, { 'content-type': req.url.endsWith('.css') ? 'text/css' : 'text/javascript' }); return res.end(fichier);
  }
  res.writeHead(404); res.end();
});

await new Promise((resolve) => serveur.listen(0, '127.0.0.1', resolve));
try {
  const adresse = `http://127.0.0.1:${serveur.address().port}/`;
  const parametresCapture = new URLSearchParams();
  if (process.env.FREEBOX_CAPTURE_ECRAN === 'wifi') parametresCapture.set('capture-wifi', '1');
  else if (process.env.FREEBOX_CAPTURE_ECRAN !== 'redirections') parametresCapture.set('capture-dhcp', '1');
  if (process.env.FREEBOX_CAPTURE_CLAIR === '1') parametresCapture.set('clair', '1');
  for (const [largeur, hauteur] of [[1280, 800], [1920, 1080], [1080, 1920], [768, 1024], [430, 932]]) {
    let rendu;
    try {
      const cheminCapture = largeur === 1280 ? process.env.FREEBOX_CAPTURE
        : largeur === 768 ? process.env.FREEBOX_CAPTURE_TABLETTE : largeur === 430 ? process.env.FREEBOX_CAPTURE_430 : null;
      const capture = cheminCapture ? [`--screenshot=${cheminCapture}`] : [];
      ({ stdout: rendu } = await executer(chrome, ['--headless', '--no-sandbox', '--disable-gpu', '--disable-breakpad', '--disable-crash-reporter', '--disable-background-networking', '--disable-dev-shm-usage',
        `--window-size=${largeur},${hauteur}`, '--virtual-time-budget=1500', ...capture, '--dump-dom',
        adresse + '?' + parametresCapture],
      { encoding: 'utf8', timeout: 20_000, maxBuffer: 4 * 1024 * 1024 }));
    } catch (erreur) { throw new Error(`${erreur.message}\nDOM: ${erreur.stdout ?? ''}\nChrome: ${erreur.stderr ?? ''}`); }
    assert.equal(rendu.match(/<output id="resultat">(.*?)<\/output>/s)?.[1], 'OK', `${largeur}×${hauteur}`);
  }
  const { stdout: renduIndisponible } = await executer(chrome, ['--headless', '--no-sandbox', '--disable-gpu', '--disable-breakpad', '--disable-crash-reporter', '--disable-background-networking', '--disable-dev-shm-usage',
    '--window-size=430,932', '--virtual-time-budget=1500', '--dump-dom', adresse + '?offline=1'],
  { encoding: 'utf8', timeout: 20_000, maxBuffer: 4 * 1024 * 1024 });
  assert.equal(renduIndisponible.match(/<output id="resultat">(.*?)<\/output>/s)?.[1], 'OK', 'erreur explicite');
  console.log('Freebox · ports et historique du Switch, cinq formats, clair/sombre et état indisponible.');
} finally {
  await new Promise((resolve) => serveur.close(resolve));
}
