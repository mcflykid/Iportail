// Rendu navigateur de l’app Serveur : parcours clavier, retour interne, états vides et erreurs (données fictives).
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { chromiumPourTests } from '../outils/navigateur.mjs';

const chromium = await chromiumPourTests();
const l = (libelle, valeur, unite, etat) => ({ libelle, valeur, ...(unite ? { unite } : {}), ...(etat ? { etat } : {}) });
const SERVEUR = {
  complet: [200, { demo: false, nom: 'Serveur', mesures: [l('Processeur', 24, '%'), l('Charge 5m', 0.4), l('RAM', 61, '%'), l('Temp. CPU', 47, '°C', 'ok'),
    l('Démarrage', Date.now() - 86400e3, 'date'), l('RAID', 'Normal', null, 'ok'), l('En service', 90000, 's')],
  sections: [{ titre: 'Réseau', mesures: [l('Réception', 2_400_000, 'o/s'), l('Émission', 310_000, 'o/s')] }, { titre: 'Ventilation', mesures: [l('Ventilo 1', 1150, 'tr/min')] }],
  volumes: [{ position: 1, nom: 'Données', utilise: 4e12, libre: 4e12, total: 8e12 }], disques: [{ position: 1, modele: 'Disque <b>fictif</b>', temperature: 33, etat: 'ok' }] }],
  degrade: [200, { demo: false, nom: 'Serveur', mesures: [l('RAID', 'Dégradé', null, 'erreur'), l('RAM', 95, '%')], sections: [], volumes: [], disques: [] }],
  deuxalertes: [200, { demo: false, nom: 'Serveur', mesures: [l('RAM', 88, '%'), l('Temp. CPU', 72, '°C', 'attention')], sections: [], volumes: [], disques: [] }],
  vide: [200, { demo: false, nom: 'Serveur', mesures: [l('Processeur', null, '%'), l('RAM', null, '%'), l('Temp. CPU', null, '°C', 'inconnu'), l('RAID', null, null, 'inconnu')], sections: [], volumes: [], disques: [] }],
  'volumes-manquent': [200, { demo: false, nom: 'Serveur', mesures: [l('Processeur', 12, '%'), l('RAM', 40, '%')], sections: [], volumes: [], disques: [], manques: { volumes: true } }],
  erreur: [503, {}], expire: [401, {}],
};
SERVEUR.dense = [200, {
  ...SERVEUR.complet[1],
  volumes: Array.from({ length: 5 }, (_, i) => ({ position: i + 1, nom: 'Volume fictif ' + (i + 1), utilise: 4e12, libre: 4e12, total: 8e12 })),
  disques: Array.from({ length: 9 }, (_, i) => ({ position: i + 1, modele: 'Disque de recette ' + (i + 1), temperature: 33 + i, etat: 'ok' })),
  sections: [SERVEUR.complet[1].sections[0], { titre: 'Ventilation', mesures: Array.from({ length: 6 }, (_, i) => l('Ventilo ' + (i + 1), 1200, 'tr/min')) }],
}];
SERVEUR.inventaire = [200, {
  ...SERVEUR.dense[1],
  disques: Array.from({ length: 24 }, (_, i) => ({ position: i + 1, modele: 'Disque de recette ' + (i + 1), temperature: 35, etat: 'ok' })),
}];
test('Serveur : parcours, focus, états et erreurs', { skip: !chromium }, async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'refonte-'));
  const captures = process.env.SERVEUR_CAPTURES;
  const disposition = process.env.SERVEUR_DISPOSITION;
  if (captures) await mkdir(captures, { recursive: true });
  if (disposition) await copyFile(disposition, join(dossier, 'disposition.json'));
  const utilisateur = 'recette-ui', motDePasse = randomBytes(24).toString('hex');
  let code, scenario = 'complet';
  const app = creerApplication({ dossierDonnees: dossier, modulesActifs: ['serveur'], role: 'tout', env: { DEV: '1', EXIGER_2FA: '0' },
    journal(msg) { code ??= String(msg).match(/Code d'installation .* : ([A-Z0-9-]+)$/)?.[1]; } });
  assert.ok((await app.auth.installer(code, motDePasse, utilisateur)).ok);
  const gerer = app.admin.listeners('request')[0];
  app.admin.removeListener('request', gerer);
  app.admin.on('request', (req, res) => {
    const chemin = req.url.split('?')[0];
    if (chemin === '/temoin') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(
      '<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/verre-reflets.css"><link rel="stylesheet" href="/app/style.css"><body class="session-ouverte"><main id="pages"></main></body></html>');
    if (chemin === '/admin/api/prive/supervision/capteurs') {
      const periode = new URLSearchParams(req.url.split('?')[1]).get('fenetre');
      const date = Date.UTC(2026, 11, 1, 12);
      const series = [{ id: 'hfictive1', nom: 'Sonde A', unite: '°C' }, { id: 'hfictive2', nom: 'Sonde B', unite: '°C' }];
      const points = [0, null, 42].map((valeur, i) => ({ date: date + i * 300000, valeurs: [valeur, periode === '7j' ? null : 51] }));
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ series, points }));
    }
    if (chemin === '/admin/api/prive/serveur/nexus') { const [statut, corps] = SERVEUR[scenario]; return res.writeHead(statut, { 'Content-Type': 'application/json' }).end(JSON.stringify(corps)); }
    return gerer(req, res);
  });
  let navigateur;
  try {
    await new Promise((ok) => app.admin.listen(0, '127.0.0.1', ok));
    const origine = 'http://127.0.0.1:' + app.admin.address().port;
    navigateur = await ouvrirChromium(chromium, join(dossier, 'chromium'), origine);
    const { appeler, evaluer } = navigateur;
    const attendre = async (expr) => { for (let i = 0; i < 120 && !(await evaluer(expr)); i++) await pause(30); assert.ok(await evaluer(expr), 'attendu : ' + expr); };
    await appeler('Page.navigate', { url: origine + '/temoin' });
    await attendre('document.readyState === "complete"');
    assert.equal(await evaluer(`fetch('/admin/api/connexion', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ utilisateur: '${utilisateur}', motDePasse: '${motDePasse}' }) }).then(r => r.status)`), 200);
    if (disposition) {
      await appeler('Page.navigate', { url: origine + '/admin/' });
      await attendre('document.readyState === "complete" && !!document.querySelector("#pages")');
    }
    const touche = (key, extra = {}) => evaluer(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: '${key}', bubbles: true, ${Object.entries(extra).map(([k, v]) => k + ': ' + v)} }))`);
    const ouvrir = async (app_, nom, largeur = 1280, hauteur = 820) => {
      scenario = nom;
      await appeler('Emulation.setDeviceMetricsOverride', { width: largeur, height: hauteur, deviceScaleFactor: 1, mobile: largeur < 700 });
      await evaluer(`document.querySelector('dialog.serveur-fenetre[open]')?.close()`);
      await attendre('!document.querySelector("dialog.serveur-fenetre")');
      await evaluer(`(async () => {
        const { ouvrirApp } = await import('/app/modules/${app_}/${app_}.js'); ouvrirApp({ autorise: () => true }); })()`);
      await attendre(app_ === 'serveur' ? 'document.querySelector(".serveur-fenetre .vm-corps")?.getAttribute("aria-busy") === "false"'
        : 'document.querySelector(".a3d-zone")?.getAttribute("aria-busy") === "false"');
      await pause(60);
    };
    const texte = (sel) => evaluer(`document.querySelector('${sel}')?.textContent ?? ''`);
    const sansDebordement = (sel) => evaluer(`(() => { const c = document.querySelector('${sel}'); return c.scrollWidth <= c.clientWidth + 1; })()`);

    const verifierHauteurs = async () => {
      const debordements = [];
      const verifierHauteur = async (contexte) => {
        const dimensions = await evaluer(`(() => {
          const corps = document.querySelector('.vm-corps');
          return { contenu: corps.scrollHeight, visible: corps.clientHeight, horizontal: corps.scrollWidth > corps.clientWidth };
        })()`);
        if (dimensions.contenu > dimensions.visible || dimensions.horizontal) debordements.push({ ...contexte, ...dimensions });
      };
      for (const [largeur, hauteur] of [[1280, 720], [1024, 768], [768, 1024]]) {
        for (const sombre of [false, true]) {
          await evaluer('document.body.classList.toggle("sombre", ' + sombre + ')');
          await ouvrir('serveur', 'dense', largeur, hauteur);
          for (const rubrique of ['apercu', 'activite', 'stockage', 'materiel']) {
            await evaluer(`document.querySelector('[data-rubrique="${rubrique}"]').click()`);
            if (rubrique === 'materiel') await attendre('document.querySelector(".srv-resume-capteur")');
            await verifierHauteur({ largeur, hauteur, sombre, rubrique });
            if (captures) {
              const image = await appeler('Page.captureScreenshot', { format: 'png' });
              await writeFile(join(captures, `${largeur}x${hauteur}-${sombre ? 'sombre' : 'clair'}-${rubrique}.png`), Buffer.from(image.data, 'base64'));
            }
            if (rubrique === 'stockage') assert.deepEqual(await evaluer('[document.querySelectorAll(".vm-disque").length, document.querySelectorAll(".vm-volume").length]'), [9, 5]);
          }
        }
      }
      assert.deepEqual(debordements, [], 'Toutes les mesures sont visibles ensemble sur iPad et bureau');
    };
    if (disposition) return await verifierHauteurs();

    // ---- Serveur ----
    const onglet = () => evaluer('document.querySelector(".vm-onglets [aria-selected=true]")?.dataset.rubrique');
    const aller = (id) => evaluer(`document.querySelector('.vm-onglets [data-rubrique="${id}"]').click()`);
    // Quatre onglets tiennent sur un téléphone, en bas de l'écran, libellés entiers.
    for (const largeur of [320, 390]) {
      await ouvrir('serveur', 'complet', largeur);
      assert.equal(await sansDebordement('.vm-onglets'), true, 'quatre rubriques visibles à ' + largeur + ' px');
      assert.equal(await evaluer('[...document.querySelectorAll(".vm-onglets button")].every((o) => o.scrollWidth <= o.clientWidth + 1)'), true, 'libellés entiers à ' + largeur + ' px');
      assert.equal(await evaluer('document.querySelector(".vm-onglets").getBoundingClientRect().top > innerHeight / 2'), true, 'onglets en bas à ' + largeur + ' px');
    }
    await ouvrir('serveur', 'complet');
    assert.equal(await evaluer('document.querySelectorAll(".vm-onglets [role=tab]").length'), 4);
    assert.equal(await evaluer('document.querySelector(".vm-onglets").getBoundingClientRect().top < 100'), true, 'onglets en haut sur grand écran');
    assert.equal(await evaluer('document.querySelectorAll(".vm-etat").length'), 0, 'aucun bandeau quand le serveur répond normalement');
    assert.doesNotMatch(await texte('.serveur-fenetre'), /null|undefined|NaN/);
    assert.equal(await evaluer('!!document.querySelector(".serveur-fenetre .vm-barre [aria-label^=Fermer]")'), true, 'croix commune à toutes les barres d’app (#840)');
    // Une tuile ouvre sa rubrique et le focus suit sur l'onglet.
    await evaluer('document.querySelector("[data-cle=\\"tuile-Réception\\"]").click()');
    assert.equal(await onglet(), 'activite');
    assert.equal(await evaluer('document.activeElement.dataset.rubrique'), 'activite');
    assert.match(await texte('.vm-zone'), /2,4 Mo\/s/);
    // Disque : la fiche donne le nom complet, en texte, et rend le focus au disque.
    await aller('stockage');
    assert.match(await texte('.vm-zone'), /50 %/);
    assert.match(await texte('.vm-zone'), /4 To utilisés sur 8 To/);
    await evaluer('document.querySelector(".vm-disque").focus(); document.querySelector(".vm-disque").click()');
    assert.match(await texte('.vm-fiche'), /Disque <b>fictif<\/b>/, 'les textes du serveur restent du texte');
    assert.match(await texte('.vm-fiche'), /33 °C/);
    await evaluer('document.querySelector(".vm-fiche header button").click()');
    await attendre('!document.querySelector(".vm-fiche")');
    assert.equal(await evaluer('document.activeElement.dataset.cle'), 'disque-1', 'focus rendu au disque');
    // Clavier sur les rubriques.
    await evaluer('document.querySelector(".vm-onglets [aria-selected=true]").focus()');
    await touche('ArrowRight');
    assert.equal(await evaluer('document.activeElement.dataset.rubrique'), 'materiel');
    await touche('Home');
    assert.equal(await evaluer('document.activeElement.dataset.rubrique'), 'apercu');
    await touche('End');
    assert.equal(await texte('.srv-titre'), 'Serveur', 'le titre de la barre reste le nom du serveur (#818)');
    assert.match(await texte('.vm-zone'), /1150 tr\/min/);
    await attendre('document.querySelector(".srv-trace-capteur .stats-point")');
    assert.equal(await evaluer('!CSS.supports("appearance", "base-select") || getComputedStyle(document.querySelector("#srv-choix-capteur")).appearance === "base-select"'),
      true, 'listes déroulantes au style du portail (#824)');
    assert.match(await texte('.srv-resume-capteur'), /42 °C.*Min\. 0 °C/);
    await evaluer(`(() => {
      const capteur = document.querySelector('#srv-choix-capteur');
      capteur.value = 'hfictive2';
      capteur.dispatchEvent(new Event('change'));
      const periode = document.querySelector('#srv-periode-capteurs');
      periode.focus();
      periode.value = '7j';
      periode.dispatchEvent(new Event('change'));
    })()`);
    await attendre('/Aucun relevé pour ce capteur/.test(document.querySelector(".srv-capteurs [role=status]")?.textContent)');
    assert.equal(await evaluer('document.activeElement.id'), 'srv-periode-capteurs');
    assert.equal(await evaluer('document.querySelector("#srv-choix-capteur").value'), 'hfictive2');
    // Dernière lecture conservée quand l’actualisation échoue.
    await aller('activite');
    scenario = 'erreur';
    await evaluer('document.querySelector(".srv-actualiser").click()');
    await attendre('/conservée/.test(document.querySelector(".vm-etat")?.textContent)');
    assert.match(await texte('.vm-zone'), /2,4 Mo\/s/);
    // Dégradé, téléphone.
    await ouvrir('serveur', 'degrade', 390);
    assert.equal(await evaluer('document.querySelectorAll(".vm-etat").length'), 1);
    assert.equal(await texte('.vm-etat h2'), 'Erreur');
    assert.match(await texte('.vm-etat'), /Protection des données à vérifier/);
    await evaluer('document.querySelector("[data-cle=cause-raid]").click()');
    assert.equal(await onglet(), 'stockage');
    assert.match(await texte('.vm-zone'), /Aucun volume remonté/);
    assert.equal(await sansDebordement('.vm-corps'), true);
    // Aucun volume monté : l’aide dit quoi ajouter au compose, donne un exemple fictif et explique le dossier vide (#870).
    for (const largeur of [390, 820, 1280]) {
      await ouvrir('serveur', 'volumes-manquent', largeur);
      await evaluer('document.querySelector("[data-rubrique=stockage]").click()');
      await pause(60);
      if (captures) for (const sombre of [false, true]) {
        await evaluer('document.body.classList.toggle("sombre", ' + sombre + ')');
        const image = await appeler('Page.captureScreenshot', { format: 'png' });
        await writeFile(join(captures, `aide-volumes-${largeur}-${sombre ? 'sombre' : 'clair'}.png`), Buffer.from(image.data, 'base64'));
      }
      await evaluer('document.body.classList.remove("sombre")');
      const aide = await texte('.srv-aide');
      assert.match(aide, /Aucun volume n’est encore mesuré/);
      assert.match(aide, /dossier vide/);
      assert.match(aide, /lecture seule \(:ro\) sous \/lecture\/supervision\/volumes\//);
      assert.match(await texte('.srv-aide pre'), /iportail-mesure:\/lecture\/supervision\/volumes\/data:ro/);
      assert.match(aide, /sans voir vos fichiers/);
      assert.match(await evaluer('document.querySelector(".srv-aide a").href'), /docs\/debutant\.md#mesurer-lespace-dun-volume$/);
      assert.equal(await evaluer('document.querySelector(".srv-aide a").rel'), 'noopener noreferrer');
      assert.equal(await sansDebordement('.vm-corps'), true, 'aide sans débordement à ' + largeur);
      assert.equal(await sansDebordement('.srv-aide pre'), true, 'exemple entièrement visible à ' + largeur);
      assert.match(await texte('.srv-aide-smart'), /IPORTAIL_SMART=1/, 'SMART non activée : l’action est dite');
      assert.match(await evaluer('document.querySelector(".srv-aide-smart a").href'), /docs\/debutant\.md#lire-la-sant/);
    }
    // Réponse 200 sans aucune mesure : pas d’état rassurant.
    await ouvrir('serveur', 'vide');
    assert.equal(await texte('.vm-zone .vm-vide'), 'Relevés indisponibles');
    assert.equal(await evaluer('document.querySelectorAll(".vm-etat").length'), 0, 'une donnée absente ne devient pas un état d’appareil');
    // Erreur puis réessai : le focus reste dans l’app.
    await ouvrir('serveur', 'erreur');
    assert.equal(await texte('.vm-zone h2'), 'Hors ligne');
    await evaluer('document.querySelector(".vm-primaire").focus()');
    scenario = 'complet';
    await evaluer('document.querySelector(".vm-primaire").click()');
    await attendre('document.querySelector(".serveur-fenetre").dataset.vue === "ok" && !document.querySelector(".vm-etat")');
    assert.equal(await evaluer('document.querySelector("dialog.serveur-fenetre").contains(document.activeElement) && document.activeElement !== document.body'), true);
    await ouvrir('serveur', 'expire');
    assert.match(await texte('.vm-zone'), /Session expirée/);

    await verifierHauteurs();
    await evaluer(`(() => {
      const intervalle = window.setInterval;
      window.setInterval = (action, delai, ...arguments_) => {
        if (delai === 60000) {
          window.relireServeur = action;
          window.setInterval = intervalle;
        }
        return intervalle(action, delai, ...arguments_);
      };
    })()`);
    // Un grand inventaire tient sur un écran ; la relecture automatique garde le focus.
    await ouvrir('serveur', 'inventaire', 1280, 720);
    await aller('stockage');
    assert.equal(await evaluer(`(() => {
      const c = document.querySelector('.vm-corps'), d = document.querySelectorAll('.vm-disque');
      d[23].focus();
      window.disqueAvant = d[23];
      return d.length === 24 && c.scrollHeight <= c.clientHeight;
    })()`), true, '24 disques visibles ensemble');
    await evaluer('window.relireServeur()');
    await attendre('!window.disqueAvant.isConnected');
    assert.equal(await evaluer('document.activeElement.dataset.cle'), 'disque-24');
    // Après un échec passager, la relecture automatique continue et rétablit l’état à jour.
    scenario = 'erreur';
    await evaluer('document.querySelector(".srv-actualiser").click()');
    await attendre('/conservée/.test(document.querySelector(".vm-etat")?.textContent)');
    scenario = 'inventaire';
    await evaluer('window.relireServeur()');
    await attendre('document.querySelector(".serveur-fenetre").dataset.vue === "ok"');

  } finally {
    await navigateur?.fermer?.();
    await app.arreterModules();
    app.admin.closeAllConnections();
    await new Promise((ok) => app.admin.close(ok));
    await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
