// Recette facultative, avec des données fictives et une écoute locale temporaire.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { LIGNES_ACCUEIL } from '../web/public/accueil-modele.js';
import { exigerNavigateur } from '../outils/navigateur.mjs';
import { lireManifestesModules, widgetsDesModules } from '../server/prive/modules.js';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { chromium: CHROMIUM } = await exigerNavigateur('Ouverture de la grille', { chromium: true });

const lire = (fichier) => readFile(new URL('../' + fichier, import.meta.url));
const accueil = (await lire('web/public/index.html')).toString().replace('/app/main.js', '/recette.js')
  .replace('</head>', '<link rel="stylesheet" href="/admin/app/editeur.css"></head>');
const modulesActifs = ['meteo', 'horloge'];
const manifestes = lireManifestesModules(fileURLToPath(new URL('../modules/', import.meta.url)));
const disposition = {
  version: 3, rev: 1, apps: {}, dossiers: {}, piles: {}, reglages: { accessibilite: {}, multitache: { mode: 'fenetres' } },
  dock: ['reglages'], // L’horloge n’a plus qu’un format : le redimensionnement se vérifie sur la météo (2 × 2 ou 4 × 2).
  widgets: { meteo: { type: 'meteo', label: 'Météo', config: { variante: 'actuelle', ville: 'Ville fictive', lat: 48, lon: 2 } } },
  pages: [{ id: 'publique', elements: [{ id: 'meteo', type: 'widget', col: 8, lig: 0, w: 2, h: 2 }] }],
};
const grille = {
  ...disposition,
  apps: Object.fromEntries(['Radio des étoiles', 'Carnet de voyage', 'Atlas des nuages'].map((label, i) =>
    [`app-${i}`, { label, href: 'https://exemple.test/', icone: '/assets/icons/plex.svg', bibliothequePublique: true }])),
  widgets: { ...disposition.widgets,
    recents: { type: 'media-recents', label: 'Ajouts récents Plex', config: {} },
    livres: { type: 'media-livres', label: 'Ajouts récents Kavita', config: {} },
    ...Object.fromEntries(['a', 'b', 'c', 'd'].map(id => [id, disposition.widgets.meteo])) },
  pages: [{ id: 'publique', elements: [
    ...disposition.pages[0].elements,
    ...[[0, 0, 2], [4, 0, 2], [0, 2, 2], [0, 4, 4]].map(([col, lig, h], i) =>
      ({ id: 'abcd'[i], type: 'widget', col, lig, w: 4, h })),
    { id: 'recents', type: 'widget', col: 4, lig: 4, w: 4, h: 4 },
    { id: 'livres', type: 'widget', col: 10, lig: 4, w: 4, h: 4 },
    ...[[8, 6], [8, 7], [9, 7]].map(([col, lig], i) =>
      ({ id: `app-${i}`, type: 'app', col, lig, w: 1, h: 1 })),
  ] }],
};
const script = `
  import { majPoints, rendre } from '/app/affichage.js';
  import { appliquerZoomEcran } from '/app/accessibilite.js';
  import { lireOuvertureApps, choisirOuvertureApps } from '/app/fenetres.js';
  import { ouvrirReglagesVisiteur } from '/app/reglages-visiteur.js';
  import { lancerEditeur } from '/admin/app/editeur.js';
  import { definirModules, definirWidgetsModules } from '/app/modules-apps.js';
  definirModules(${JSON.stringify(modulesActifs)});
  definirWidgetsModules(${JSON.stringify(widgetsDesModules(manifestes, modulesActifs))});
  const disposition = ${JSON.stringify(disposition)};
  window.fetch = async (url, options) => {
    if (url === '/admin/api/disposition' && options?.method === 'PUT') {
      window.enregistrement = JSON.parse(options.body);
      return Response.json(enregistrement);
    }
    if (/^\\/api\\/medias\\/(recents|livres)$/.test(url)) {
      return Response.json({ elements: ['Voyage des étoiles', 'Le Jardin des lunes'].map(titre => ({
        titre, sousTitre: 'Édition fictive', imageId: 'a'.repeat(24),
      })) });
    }
    return Response.json({ elements: [], icones: [], fonds: [] });
  };
  document.body.classList.add('pret', 'reduire-animations');
  window.recette = {
    rendre: (mesurer = false) => { appliquerZoomEcran(); rendre(mesurer ? ${JSON.stringify(grille)} : disposition); majPoints(); },
    mode: lireOuvertureApps,
    choisir: choisirOuvertureApps,
    ouvrir: () => ouvrirReglagesVisiteur({ lireReglages: () => disposition.reglages }),
    editer: () => lancerEditeur({ disposition, demarrerEnEdition: true, surFin() {}, verrouiller() {} }),
  };
`;

const serveur = createServer(async (req, res) => {
  try {
    const chemin = new URL(req.url, 'http://recette.test').pathname;
    if (chemin === '/') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(accueil);
    if (chemin === '/api/image/' + 'a'.repeat(24)) {
      const affiche = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="150"><rect width="100" height="150" fill="navy"/></svg>';
      return res.writeHead(200, { 'Content-Type': 'image/svg+xml' }).end(affiche);
    }
    if (chemin === '/recette.js') return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(script);
    const ressource = /^\/app\/modules\/(meteo|horloge)\/((?:widgets\/)?[a-z0-9-]+\.(js|css))$/.exec(chemin);
    if (ressource) {
      const contenu = await lire(`modules/${ressource[1]}/portail/${ressource[2]}`);
      return res.writeHead(200, { 'Content-Type': ressource[3] === 'css' ? 'text/css' : 'text/javascript' }).end(contenu);
    }
    const module = /^\/(admin\/)?app\/([a-z0-9-]+\.(js|css))$/.exec(chemin);
    if (module) {
      const contenu = await lire(`web/${module[1] ? 'admin' : 'public'}/${module[2]}`);
      return res.writeHead(200, { 'Content-Type': module[3] === 'css' ? 'text/css' : 'text/javascript' }).end(contenu);
    }
    res.writeHead(404).end();
  } catch { res.writeHead(404).end(); }
});
let profil, chrome;
try {
  await new Promise((resolve, reject) => { serveur.once('error', reject); serveur.listen(0, '127.0.0.1', resolve); });
  const origine = 'http://127.0.0.1:' + serveur.address().port;
  profil = await mkdtemp(fileURLToPath(new URL('./.recette-90-', import.meta.url)));
  // Le lancement direct n’ajoute pas la souris de Playwright. Sans pointeur détecté sous Linux, le CSS tactile s’applique.
  chrome = await ouvrirChromium(CHROMIUM, profil, origine, [
    '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4',
  ]);
  const { appeler, evaluer } = chrome;
  await appeler('Page.navigate', { url: origine + '/' });
  async function attendre(condition) {
    for (let i = 0; i < 50; i++) {
      if (await evaluer(condition)) return;
      await pause(50);
    }
    assert.fail(condition);
  }
  await attendre('Boolean(window.recette)');
  const tailles = [[768, 1024], [1024, 768], [834, 1194], [1194, 834], [1024, 1366], [1366, 1024], [1440, 900], [1180, 820], [820, 1180], [2560, 1440], [1366, 768], [1280, 720], [900, 1260], [1080, 1920]];
  for (const [width, height] of tailles) {
    await appeler('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    const resultat = await evaluer(`(() => {
      recette.rendre(true);
      document.body.classList.add('verre-renforce');
      const page = document.querySelector('.page[data-p]');
      const zone = page.getBoundingClientRect();
      const [a, b, c, d, cadre] = ['a', 'b', 'c', 'd', 'meteo'].map(id =>
        page.querySelector('[data-id="' + id + '"]').getBoundingClientRect());
      const style = getComputedStyle(page);
      const pistePages = page.parentElement;
      const styleCarte = getComputedStyle(page.querySelector('[data-id="d"]'));
      const ombre = styleCarte.boxShadow.split(/, (?![^()]*\\))/)
        .filter(couche => !couche.includes('inset')).map(couche => {
          const [, y, flou = 0, etendue = 0] = [...couche.matchAll(/(-?[\\d.]+)px/g)].map(m => Number(m[1]));
          return y + flou + etendue;
        });
      const zoneOmbre = Math.min(zone.bottom, pistePages.getBoundingClientRect().bottom) - d.bottom;
      const zoom = Number(getComputedStyle(document.documentElement).zoom);
      const gauche = zone.left + parseFloat(style.paddingLeft) * zoom;
      const droite = zone.right - parseFloat(style.paddingRight) * zoom;
      const bas = zone.bottom - parseFloat(style.paddingBottom) * zoom;
      const noms = [...page.querySelectorAll('.app > .etiquette')];
      const cadres = noms.map(e => e.getBoundingClientRect());
      return {
        cols: style.gridTemplateColumns.split(' ').length, lignes: style.gridTemplateRows.split(' ').length,
        contenu: cadre.left >= gauche && cadre.right <= droite && cadre.top >= zone.top && cadre.bottom <= bas,
        empilementContenu: d.bottom <= bas + 1,
        defilementVertical: Math.max(page.scrollHeight - page.clientHeight, pistePages.scrollHeight - pistePages.clientHeight),
        ombreEntiere: ombre.length > 0 && zoneOmbre + 1 >= Math.max(...ombre) * styleCarte.zoom * zoom,
        ecartX: parseFloat(style.columnGap) * zoom, ecartY: parseFloat(style.rowGap) * zoom, zoom,
        hauteurs: [cadre.height, a.height, d.height], largeurs: [cadre.width, a.width, d.width],
        largeurDisponible: (droite - gauche) / zoom,
        disponible: (zone.height / zoom - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)),
        horizontal: b.left - a.right, verticaux: [c.top - a.bottom, d.top - c.bottom],
        nomsEntiers: noms.every(nom => {
          const cadre = nom.getBoundingClientRect(), caseApp = nom.parentElement.getBoundingClientRect();
          const texte = getComputedStyle(nom);
          return cadre.height > 0 && texte.whiteSpace === 'nowrap' && texte.textOverflow === 'ellipsis' &&
            texte.overflow === 'hidden' && nom.scrollHeight <= nom.clientHeight + 1 &&
            cadre.bottom <= caseApp.bottom + 1 && cadre.top >= nom.previousElementSibling.getBoundingClientRect().bottom - 1;
        }),
        centres: noms.every((nom, i) => {
          const icone = nom.previousElementSibling.getBoundingClientRect();
          const caseApp = nom.parentElement.getBoundingClientRect();
          const dx = Math.abs(icone.left + icone.right - cadres[i].left - cadres[i].right) / 2;
          const dy = Math.abs(icone.top + cadres[i].bottom - caseApp.top - caseApp.bottom) / 2;
          return dx <= 1 && dy <= 1;
        }),
        nomsDistincts: cadres.length === 3 && cadres.every((a, i) => cadres.slice(i + 1).every(b =>
          a.right < b.left || b.right < a.left || a.bottom < b.top || b.bottom < a.top)),
        titres: [...page.querySelectorAll('header h3')].map(t => parseFloat(getComputedStyle(t).fontSize) *
          Number(getComputedStyle(t.closest('.element')).zoom) * zoom),
        retraitGauche: gauche, retraitDroit: innerWidth - droite,
        retraitPoints: document.querySelector('#points').getBoundingClientRect().top - bas,
      };
    })()`);
    const [cols, lignes] = height > width ? [8, height / width > 1.5 ? 14 : 12] : [14, 8];
    assert.ok(resultat.titres.length && resultat.titres.every(t => t >= 11.99), 'titres lisibles ' + resultat.titres);
    assert.deepEqual([resultat.cols, resultat.lignes, resultat.contenu], [cols, lignes, true], width + '×' + height);
    assert.ok(resultat.defilementVertical <= 1, `Défilement vertical à ${width} × ${height}`);
    assert.ok(resultat.ombreEntiere, `Ombre de la dernière ligne coupée à ${width} × ${height}`);
    for (const id of ['recents', 'livres']) {
      const cible = JSON.stringify('[data-id="' + id + '"][data-format="grand"] .piste');
      await attendre(`[...document.querySelectorAll(${cible} + ' img.affiche')].filter(img => img.naturalWidth > 0).length === 2`);
      const proportions = await evaluer(`(() => {
        const piste = document.querySelector(${cible});
        return [...piste.querySelectorAll('img.affiche')].map(img => {
          const { height, width } = img.getBoundingClientRect();
          return [height / piste.getBoundingClientRect().height, width <= img.parentElement.getBoundingClientRect().width + 1];
        });
      })()`);
      assert.ok(proportions.every(([part, tient]) => part >= .8 && tient),
        `${id} en Grand à ${width} × ${height} : les affiches occupent au moins 80 % de la hauteur utile (${JSON.stringify(proportions)})`);
    }
    assert.ok(resultat.empilementContenu, `Empilement hors grille à ${width} × ${height}`);
    const facteur = Math.min(1, resultat.disponible / (96 * lignes - 20), resultat.largeurDisponible / (96 * cols - 20)) * resultat.zoom;
    const ecart = 20 * facteur;
    for (const [nom, attendu] of Object.entries({ ecartX: ecart, ecartY: ecart, horizontal: ecart, retraitGauche: 26, retraitDroit: 26, retraitPoints: 8 })) {
      assert.ok(Math.abs(resultat[nom] - attendu) <= 1, `${width} × ${height} : ${nom}, ${resultat[nom]} px`);
    }
    for (const vertical of resultat.verticaux) {
      assert.ok(Math.abs(vertical - resultat.ecartY) <= 1, `${width} × ${height} : écarts verticaux ${resultat.ecartY} et ${vertical} px`);
    }
    for (const [i, taille] of ['Petit', 'Moyen', 'Grand'].entries()) {
      const lignes = i === 2 ? 4 : 2;
      const attendu = (lignes === 2 ? 172 : 364) * facteur;
      assert.ok(Math.abs(resultat.largeurs[i] - (i === 0 ? 172 : 364) * facteur) <= 1, taille + ' largeur à ' + width);
      assert.ok(Math.abs(resultat.hauteurs[i] - attendu) <= 1, taille + ' à ' + width + ' × ' + height);
    }
    assert.ok(resultat.centres, `Centrage des icônes et des noms à ${width} × ${height}`);
    assert.ok(resultat.nomsEntiers && resultat.nomsDistincts, `Noms coupés ou chevauchés à ${width} × ${height}`);
  }
  await evaluer(`document.body.classList.remove('verre-renforce'); recette.rendre();`);
  assert.equal(await evaluer('recette.mode()'), 'plein-ecran');
  await evaluer('void recette.ouvrir()');
  assert.deepEqual(await evaluer(`(() => {
    const dialogue = document.querySelector('dialog[open]');
    return [dialogue.offsetWidth, dialogue.offsetHeight,
      getComputedStyle(dialogue.querySelector('.commandes-flottantes')).display];
  })()`), [1080, 1920, 'none']);
  await appeler('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await appeler('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await attendre('!document.querySelector(".fenetre-visiteur")');

  await evaluer(`void recette.ouvrir(); document.querySelector('[data-destination="multitache"]').click();
    document.querySelector('[name="ouverture-visiteur"][value="fenetres"]').click()`);
  await attendre('recette.mode() === "fenetres" && !document.querySelector(".fenetre-visiteur")');
  await evaluer(`localStorage.setItem('nexus-fenetre-reglages-visiteur', '{"x":10,"y":20,"w":600,"h":500}');
    void recette.ouvrir(); document.querySelector('dialog[open] .capsule-fenetre').click()`);
  assert.equal(await evaluer('document.querySelector("dialog[open]").offsetWidth'), 600);
  assert.equal(await evaluer('document.querySelector(".commandes-fenetre").hidden'), false);
  await evaluer('document.querySelector("[data-commande=agrandir]").click()');
  assert.equal(await evaluer('document.querySelector("dialog[open]").offsetWidth'), 1080);
  assert.equal(await evaluer('document.querySelector(".commandes-fenetre").hidden'), true);
  assert.equal(await evaluer('matchMedia("(hover: hover) and (pointer: fine)").matches'), true, 'souris de bureau');
  const opaciteCapsule = 'getComputedStyle(document.querySelector(".capsule-fenetre")).opacity';
  await appeler('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 35, y: 80 });
  await attendre(`${opaciteCapsule} === '0'`);
  await appeler('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 35, y: 4 });
  await attendre(`${opaciteCapsule} === '1'`);
  assert.equal(await evaluer('recette.choisir("plein-ecran")'), true);

  await evaluer('recette.editer()');
  await attendre('document.body.classList.contains("edition")');
  await evaluer(`document.querySelector('.element[data-id=meteo]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
    document.querySelector('[aria-label="Taille du widget"] button:nth-child(2)').click();
    [...document.querySelectorAll('#panneau button')].find(b => b.textContent === 'Appliquer').click()`);
  await attendre('!document.querySelector("#panneau[open]")');
  await evaluer(`for (let i = 0; i < ${LIGNES_ACCUEIL}; i++) {
    document.querySelector('.element[data-id=meteo]').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, cancelable: true }));
  }
  [...document.querySelectorAll('#barre button')].find(b => b.textContent.trim() === 'Ajouter un widget').click()`);
  assert.equal(await evaluer('document.querySelector(".element[data-id=meteo]").style.gridRowStart'), String(LIGNES_ACCUEIL - 1));
  await evaluer(`document.querySelector('.galerie-ligne[aria-label^="Horloge"]').click();
    [...document.querySelectorAll('#panneau button')].find(b => b.textContent === 'Ajouter le widget').click();
    document.querySelector('#panneau button[aria-label=Fermer]').click()`);
  await attendre('!document.querySelector("#panneau[open]")');
  await evaluer(`document.querySelector('#barre button[aria-label="Terminé"]').click()`);
  await attendre('Boolean(window.enregistrement)');
  const elements = await evaluer('window.enregistrement.pages[0].elements');
  assert.equal(elements.length, 2);
  const meteo = elements.find((it) => it.id === 'meteo');
  assert.deepEqual([meteo.lig, meteo.w, meteo.h], [LIGNES_ACCUEIL - 2, 4, 2]);
  console.log('Recette Chromium 90 réussie.');
} finally {
  await chrome?.fermer();
  if (serveur.listening) await new Promise((resolve) => serveur.close(resolve));
  if (profil) await rm(profil, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
