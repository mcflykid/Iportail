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
      '<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><body class="session-ouverte"><main id="pages"></main></body></html>');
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
      await attendre(app_ === 'serveur' ? 'document.querySelector(".srv-corps")?.getAttribute("aria-busy") === "false"'
        : 'document.querySelector(".a3d-zone")?.getAttribute("aria-busy") === "false"');
      await pause(60);
    };
    const texte = (sel) => evaluer(`document.querySelector('${sel}')?.textContent ?? ''`);
    const sansDebordement = (sel) => evaluer(`(() => { const c = document.querySelector('${sel}'); return c.scrollWidth <= c.clientWidth + 1; })()`);

    const verifierHauteurs = async () => {
      const debordements = [];
      const verifierHauteur = async (contexte) => {
        const dimensions = await evaluer(`(() => {
          const corps = document.querySelector('.srv-corps');
          return { contenu: corps.scrollHeight, visible: corps.clientHeight, horizontal: corps.scrollWidth > corps.clientWidth };
        })()`);
        if (dimensions.contenu > dimensions.visible || dimensions.horizontal) debordements.push({ ...contexte, ...dimensions });
      };
      for (const [largeur, hauteur] of [[1280, 720], [1024, 768], [768, 1024]]) {
        for (const sombre of [false, true]) {
          await evaluer('document.body.classList.toggle("sombre", ' + sombre + ')');
          await ouvrir('serveur', 'dense', largeur, hauteur);
          for (const rubrique of ['apercu', 'systeme', 'stockage', 'reseau', 'materiel']) {
            await evaluer(`document.querySelector('[data-rubrique="${rubrique}"]').click()`);
            if (rubrique === 'materiel') await attendre('document.querySelector(".srv-resume-capteur")');
            await verifierHauteur({ largeur, hauteur, sombre, rubrique });
            if (captures && ['stockage', 'materiel'].includes(rubrique)) {
              const image = await appeler('Page.captureScreenshot', { format: 'png' });
              await writeFile(join(captures, `${largeur}x${hauteur}-${sombre ? 'sombre' : 'clair'}-${rubrique}.png`), Buffer.from(image.data, 'base64'));
            }
            const listes = { stockage: [['sto-vol', 5], ['sto-dis', 9]], materiel: [['mat-temp', 9], ['mat-vent', 6]] };
            for (const [id, nombre] of listes[rubrique] ?? []) {
              const selecteur = `[aria-labelledby="srv-${id}"]`;
              const resultat = await evaluer(`(() => {
                const groupe = document.querySelector('${selecteur}');
                const corps = groupe.closest('.srv-corps').getBoundingClientRect();
                const lignes = [...groupe.querySelectorAll('li, .srv-info')];
                return { nombre: lignes.length, visibles: lignes.every(ligne => {
                  const cadre = ligne.getBoundingClientRect();
                  return cadre.height > 0 && cadre.top >= corps.top && cadre.bottom <= corps.bottom;
                }), navigation: !!groupe.querySelector('.srv-pagination, .srv-inventaire-long') };
              })()`);
              if (resultat.nombre !== nombre || !resultat.visibles || resultat.navigation)
                debordements.push({ largeur, hauteur, sombre, rubrique, id, attendu: nombre, ...resultat });
            }
          }
        }
      }
      assert.deepEqual(debordements, [], 'Toutes les mesures sont visibles ensemble sur iPad et bureau');
    };
    if (disposition) return await verifierHauteurs();

    // ---- Serveur ----
    // Fenêtre étroite et basse : au retour d'un détail, la tuile qui l'avait ouvert reprend le focus ET reste visible.
    await ouvrir('serveur', 'complet', 390, 320);
    await evaluer(`document.querySelector('[data-cle="tuile-Réception"]').focus(); document.querySelector('[data-cle="tuile-Réception"]').click()`);
    await attendre('document.querySelector(".srv-onglets [aria-selected=true]")?.dataset.rubrique === "reseau"');
    await touche('ArrowLeft', { altKey: true });
    await attendre('document.activeElement?.dataset?.cle === "tuile-Réception"');
    assert.equal(await evaluer(`(() => { const t = document.activeElement.getBoundingClientRect(), c = document.querySelector('.srv-corps').getBoundingClientRect();
      return t.top >= c.top - 1 && t.bottom <= c.bottom + 1; })()`), true, 'tuile Réception visible après le retour');
    // Ce qui tourne et l'annexe partagent les mêmes pistes à chaque largeur : bords alignés, aucune tuile orpheline.
    for (const largeur of [1280, 710, 400]) {
      await ouvrir('serveur', 'complet', largeur);
      const grille = await evaluer(`(() => {
        const gauches = (sel) => [...document.querySelectorAll(sel + ' > .srv-tuile')].map((t) => Math.round(t.getBoundingClientRect().left));
        const activite = gauches('.srv-activite'), annexe = gauches('.srv-annexe');
        const colonnes = new Set(activite).size;
        return JSON.stringify({ alignees: annexe.every((g) => activite.includes(g)), pleines: activite.length % colonnes === 0, colonnes });
      })()`);
      const { alignees, pleines } = JSON.parse(grille);
      assert.ok(alignees && pleines, `grille de l'Aperçu à ${largeur} px : ${grille}`);
    }
    for (const largeur of [320, 390]) {
      await ouvrir('serveur', 'complet', largeur);
      assert.equal(await sansDebordement('.srv-onglets'), true, 'cinq rubriques visibles à ' + largeur + ' px');
      assert.equal(await evaluer('[...document.querySelectorAll(".srv-onglet")].every((o) => o.scrollWidth <= o.clientWidth + 1)'), true, 'libellés entiers à ' + largeur + ' px');
    }
    await ouvrir('serveur', 'complet');
    assert.equal(await evaluer('document.querySelectorAll(".srv-onglets [role=tab]").length'), 5);
    assert.match(await texte('.srv-zone'), /Serveur en bon état/);
    assert.doesNotMatch(await texte('.serveur-fenetre'), /null|undefined|NaN/);
    assert.equal(await evaluer('document.querySelector(".srv-retour").hidden'), true);
    assert.equal(await evaluer('!!document.querySelector(".srv-barre [aria-label^=Fermer]")'), false, 'aucune croix : on sort par la barre d’accueil');
    // Détail en une action : la tuile Stockage ouvre la rubrique, le retour est explicite et rend le focus à la tuile.
    await evaluer('document.querySelector("[data-cle=\\"tuile-Stockage\\"]").focus()');
    await evaluer('document.activeElement.click()');
    assert.equal(await evaluer('document.querySelector(".srv-retour").hidden'), false);
    assert.equal(await evaluer('document.querySelector(".srv-onglets [aria-selected=true]").dataset.rubrique'), 'stockage');
    assert.match(await texte('.srv-zone'), /50 %/);
    assert.match(await texte('.srv-zone'), /4 To utilisés sur 8 To/);
    assert.match(await texte('.srv-zone'), /Disque <b>fictif<\/b>/, 'les textes du serveur restent du texte');
    const etatModele = '(() => { const m = document.querySelector(".srv-modele"), s = getComputedStyle(m); return [m.title, m.getAttribute("aria-expanded"), s.textOverflow, s.whiteSpace]; })()';
    assert.deepEqual(await evaluer(etatModele), ['Disque <b>fictif</b>', 'false', 'ellipsis', 'nowrap'], 'modèle abrégé par ellipse (#819)');
    await evaluer('document.querySelector(".srv-modele").click()');
    assert.deepEqual((await evaluer(etatModele)).slice(1), ['true', 'ellipsis', 'normal'], 'un appui montre le nom complet');
    await evaluer('document.querySelector("[data-rubrique=systeme]").click(); document.querySelector("[data-rubrique=stockage]").click()');
    assert.equal((await evaluer(etatModele))[1], 'true', 'le nom reste déplié après un nouveau rendu');
    await evaluer('document.querySelector(".srv-modele").click()');
    await evaluer('document.querySelector(".srv-retour").click()');
    assert.equal(await evaluer('document.activeElement.dataset.cle'), 'tuile-Stockage', 'focus rendu à la tuile');
    assert.equal(await evaluer('document.querySelector(".srv-retour").hidden'), true);
    // Clavier sur les rubriques.
    await evaluer('document.querySelector(".srv-onglets [aria-selected=true]").focus()');
    await touche('ArrowRight');
    assert.equal(await evaluer('document.activeElement.dataset.rubrique'), 'systeme');
    await touche('End');
    assert.equal(await evaluer('document.activeElement.dataset.rubrique'), 'materiel');
    assert.equal(await texte('.srv-titre'), 'Serveur', 'le titre de la barre reste le nom du serveur (#818)');
    assert.match(await texte('.srv-zone'), /1150 tr\/min/);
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
    await evaluer('document.querySelector("[data-rubrique=reseau]").click()');
    assert.match(await texte('.srv-zone'), /2,4 Mo\/s/);
    assert.equal(await sansDebordement('.srv-corps'), true);
    // Dernière lecture conservée quand l’actualisation échoue.
    scenario = 'erreur';
    await evaluer('document.querySelector(".srv-actualiser").click()');
    await attendre('/conservée/.test(document.querySelector(".srv-lecture")?.textContent)');
    assert.match(await texte('.srv-zone'), /2,4 Mo\/s/);
    // Dégradé, téléphone.
    await ouvrir('serveur', 'degrade', 390);
    assert.match(await texte('.srv-zone'), /Anomalie détectée/);
    assert.match(await texte('.srv-zone'), /RAID dégradé/);
    assert.equal(await evaluer('document.querySelectorAll(".srv-onglets [role=tab]").length'), 4, 'Matériel donne accès aux courbes même sans relevé instantané');
    await evaluer('document.querySelector(".srv-cause").click()');
    assert.equal(await evaluer('document.querySelector(".srv-onglets [aria-selected=true]").dataset.rubrique'), 'stockage');
    assert.match(await texte('.srv-zone'), /Aucun volume remonté/);
    assert.equal(await sansDebordement('.srv-corps'), true);
    // Réponse 200 sans aucune mesure : pas d’état rassurant.
    await ouvrir('serveur', 'vide');
    assert.match(await texte('.srv-synthese'), /Relevés indisponibles/);
    assert.doesNotMatch(await texte('.srv-synthese'), /bon état/);
    assert.equal(await evaluer('document.querySelector(".srv-synthese").dataset.ton'), 'inconnu');
    // Deux alertes de même rubrique : le retour rend le focus à l’alerte activée.
    await ouvrir('serveur', 'deuxalertes');
    assert.equal(await evaluer('document.querySelectorAll(".srv-cause").length'), 2);
    for (const i of [0, 1]) {
      const attendu = await evaluer(`document.querySelectorAll(".srv-cause")[${i}].textContent`);
      await evaluer(`document.querySelectorAll(".srv-cause")[${i}].focus()`);
      await evaluer('document.activeElement.click()');
      await evaluer('document.querySelector(".srv-retour").click()');
      assert.equal(await evaluer('document.activeElement.textContent'), attendu, 'focus rendu à l’alerte ' + i);
    }
    // Erreur puis réessai : le focus reste dans l’app.
    await ouvrir('serveur', 'erreur');
    assert.match(await texte('.srv-zone'), /Serveur injoignable/);
    await evaluer('document.querySelector(".srv-primaire").focus()');
    scenario = 'complet';
    await evaluer('document.querySelector(".srv-primaire").click()');
    await attendre('document.querySelector(".srv-synthese")');
    assert.equal(await evaluer('document.querySelector("dialog.serveur-fenetre").contains(document.activeElement) && document.activeElement !== document.body'), true);
    await ouvrir('serveur', 'expire');
    assert.match(await texte('.srv-zone'), /Session expirée/);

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
    await ouvrir('serveur', 'inventaire', 1280, 720);
    await evaluer('document.querySelector("[data-rubrique=stockage]").click()');
    assert.equal(await evaluer(`(() => {
      const zone = document.querySelector('.srv-inventaire-long[aria-label="Disques"]');
      const corps = zone.closest('.srv-corps');
      zone.focus();
      zone.scrollTop = zone.scrollHeight;
      const dernier = zone.querySelector('li:last-child').getBoundingClientRect();
      window.inventaireAvant = zone;
      window.positionInventaire = zone.scrollTop;
      return zone.querySelectorAll('li').length === 24 && document.activeElement === zone &&
        zone.scrollTop > 0 && dernier.bottom <= zone.getBoundingClientRect().bottom + 1 &&
        corps.scrollHeight <= corps.clientHeight;
    })()`), true, 'Les 24 disques restent accessibles dans la zone de défilement interne');
    await evaluer('window.relireServeur()');
    await attendre('document.querySelector(".srv-inventaire-long") !== window.inventaireAvant');
    assert.equal(await evaluer(`(() => {
      const inventaire = document.querySelector('.srv-inventaire-long');
      return inventaire.scrollTop === window.positionInventaire && document.activeElement === inventaire;
    })()`), true, 'L’actualisation automatique conserve la position et le focus dans l’inventaire');

  } finally {
    await navigateur?.fermer?.();
    await app.arreterModules();
    app.admin.closeAllConnections();
    await new Promise((ok) => app.admin.close(ok));
    await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
