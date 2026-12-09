import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { chromiumPourTests } from '../outils/navigateur.mjs';

const chromium = await chromiumPourTests();
const v = (paires) => paires.map(([libelle, valeur]) => ({ libelle, valeur }));
const SCENARIOS = {
  complet: { statut: 200, corps: { demo: false, pseudo: 'PortailDemo', valeurs: v([['Niveau', 309], ['Progression', 64], ['Statut', 'En jeu'],
    ['Présence compte', 'En ligne'], ['Statut console', 'En ligne'], ['Plateforme', 'PS5'], ['Accès présence', 'Accessible'],
    ['Platine', 2], ['Or', 184], ['Argent', 537], ['Bronze', 2320], ['Total', 3043], ['PS Plus', 'Actif'], ['En cours', 'Jeu <b>fictif</b>'],
    ['Dern. conn', '2026-11-24T17:30:00Z'],
    ['Jeux récents', [{ titre: 'Circuit nocturne', minutes: 1230, progression: 42, date: '2026-01-01T00:30:00Z' }, { titre: 'Les Phares de Brume', minutes: 95, progression: 71 }]],
    ['Réalisations récentes', ['Premier podium', 'Un tour complet sans aucune sortie de route', 'Cartographe', 'Veilleur de nuit', 'Mécanique parfaite', 'Collectionneur']
      .map((titre, i) => ({ titre, date: `2026-11-${24 - i}T17:20:00Z` }))]]) } },
  contradictoire: { statut: 200, corps: { demo: false, pseudo: 'PortailDemo', valeurs: v([['Niveau', 12], ['Statut', 'Hors ligne'],
    ['Présence compte', 'Hors ligne'], ['Statut console', 'En ligne'], ['Plateforme', 'PS5'], ['Accès présence', 'Accessible']]) } },
  demo: { statut: 200, corps: { demo: true, valeurs: v([['Niveau', 309], ['Statut', 'En ligne'], ['En cours', 'Course de démonstration'], ['Pseudo', 'Joueur de démo']]) } },
  partiel: { statut: 200, corps: { demo: false, valeurs: v([['Statut', 'Présence inaccessible'], ['Accès présence', 'Refusé']]) } },
  indisponible: { statut: 503, corps: {} },
  expire: { statut: 401, corps: {} },
};

test('l’app PlayStation affiche profil, états distincts, vues conditionnelles et erreurs', { skip: !chromium }, async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'playstation-'));
  const utilisateur = 'recette-ps', motDePasse = randomBytes(24).toString('hex');
  let code;
  const app = creerApplication({ dossierDonnees: dossier, modulesActifs: ['playstation', 'xbox'], role: 'tout', env: { DEV: '1', EXIGER_2FA: '0' },
    journal(m) { code ??= String(m).match(/Code d'installation .* : ([A-Z0-9-]+)$/)?.[1]; } });
  assert.ok((await app.auth.installer(code, motDePasse, utilisateur)).ok);
  const gerer = app.admin.listeners('request')[0];
  app.admin.removeListener('request', gerer);
  let scenario = 'complet';
  app.admin.on('request', (req, res) => {
    if (req.url === '/temoin-ps') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(
      '<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><body class="session-ouverte"><main id="pages"></main></body></html>');
    if (req.url === '/admin/api/prive/service/xbox') {
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
        demo: false, pseudo: 'PortailDemo', valeurs: v([['Statut', 'Hors ligne'], ['Dern. conn', '2026-01-01T00:30:00Z']]),
      }));
    }
    if (req.url === '/admin/api/prive/service/playstation') {
      const s = SCENARIOS[scenario];
      return res.writeHead(s.statut, { 'Content-Type': 'application/json' }).end(JSON.stringify(s.corps));
    }
    return gerer(req, res);
  });
  let navigateur;
  try {
    await new Promise(ok => app.admin.listen(0, '127.0.0.1', ok));
    const origine = 'http://127.0.0.1:' + app.admin.address().port;
    navigateur = await ouvrirChromium(chromium, join(dossier, 'chromium'), origine);
    const { appeler, evaluer } = navigateur;
    const attendre = async (expr) => { for (let i = 0; i < 100 && !(await evaluer(expr)); i++) await pause(30); };
    const fermerApp = async () => {
      await evaluer("document.querySelector('dialog[open]')?.close()");
      await attendre("!document.querySelector('.ps-fenetre, .xbox-fenetre')");
    };
    const ouvrir = async (nom, largeur = 1280, sombre = false) => {
      scenario = nom;
      await fermerApp();
      await appeler('Emulation.setDeviceMetricsOverride', { width: largeur, height: largeur < 700 ? 844 : 820, deviceScaleFactor: 1, mobile: largeur < 700 });
      await evaluer(`(async () => { document.body.classList.toggle('sombre', ${sombre});
        const { ouvrirApp } = await import('/app/modules/playstation/playstation.js'); ouvrirApp({ autorise: () => true }); })()`);
      await attendre('document.querySelector(".ps-fenetre .vm-corps[aria-busy=false]")');
      await attendre('[...document.styleSheets].filter(s => /app-console|vues-machine|playstation/.test(s.href)).length === 3');
    };
    const capture = async (nom) => {
      if (!process.env.PS_CAPTURES) return;
      await mkdir(process.env.PS_CAPTURES, { recursive: true });
      const { data } = await appeler('Page.captureScreenshot', { format: 'png' });
      await writeFile(join(process.env.PS_CAPTURES, nom + '.png'), Buffer.from(data, 'base64'));
    };
    await appeler('Page.navigate', { url: origine + '/temoin-ps' });
    await attendre('document.readyState === "complete"');
    assert.equal(await evaluer(`fetch('/admin/api/connexion', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ utilisateur: '${utilisateur}', motDePasse: '${motDePasse}' }) }).then(r => r.status)`), 200);

    await ouvrir('complet');
    const urlRegion = await evaluer("performance.getEntriesByType('resource').find(e => new URL(e.name).pathname === '/app/region.js').name");
    for (const [fuseau, jour] of [['Europe/Paris', '1 janv.'], ['America/Toronto', '31 déc.']]) {
      await evaluer(`(async () => {
        const { definirRegion } = await import(${JSON.stringify(urlRegion)});
        definirRegion({ region: { fuseau: '${fuseau}', locale: 'fr-FR' } });
      })()`);
      await ouvrir('complet');
      await evaluer('document.querySelectorAll(".ps-fenetre [role=tab]")[1].click()');
      assert.equal(await evaluer(`document.querySelector('.ps-fenetre time[datetime="2026-01-01T00:30:00Z"]')?.textContent`), jour);
      await fermerApp();
      await evaluer(`(async () => {
        const { ouvrirApp } = await import('/app/modules/xbox/xbox.js');
        await ouvrirApp({ autorise: () => true });
      })()`);
      await attendre('document.querySelector(".xbox-fenetre .cs-etat")');
      await evaluer('document.querySelector(".xbox-fenetre .cs-etat").click()');
      assert.ok(await evaluer(`document.querySelector('.xbox-fenetre .vm-fiche').textContent.includes('${jour}')`));
    }
    await evaluer(`import(${JSON.stringify(urlRegion)}).then(({ definirRegion }) => definirRegion({}))`);
    const corps = 'document.querySelector(".ps-fenetre .vm-corps")';
    const texte = () => evaluer(corps + '.textContent');
    const sansDefilement = async (nom) => assert.ok(await evaluer(`${corps}.scrollHeight - ${corps}.clientHeight`) <= 1
      && await evaluer(`${corps}.scrollWidth <= ${corps}.clientWidth`), nom + ' : tient sur un écran');
    const fiche = 'document.querySelector(".ps-fenetre .vm-fiche")';

    await ouvrir('complet');
    assert.equal(await evaluer('document.querySelectorAll(".ps-fenetre [role=tab]").length'), 3);
    assert.match(await texte(), /PortailDemo/);
    assert.doesNotMatch(await texte(), /null|undefined/);
    assert.match(await texte(), /Jeu <b>fictif<\/b>/, 'le titre reste du texte');
    await sansDefilement('accueil bureau');
    await capture('accueil-clair-bureau');
    // « Derniers succès » remplit la colonne droite : lignes entières, une ligne « date · points », rien d’invisible.
    const derniers = await evaluer(`(() => {
      const bas = (n) => n.getBoundingClientRect().bottom;
      const carte = document.querySelector('.ps-fenetre .cs-derniers'), gauche = document.querySelector('.ps-fenetre .cs-gauche');
      const lignes = [...carte.querySelectorAll('.cs-fait')];
      return { ecart: Math.abs(bas(carte) - bas(gauche.lastElementChild)), nombre: lignes.length,
        debordent: lignes.filter((l) => bas(l) > bas(carte) + .5).length,
        surDeuxLignes: [...carte.querySelectorAll('small')].filter((s) => s.offsetHeight > 1.5 * parseFloat(getComputedStyle(s).fontSize) * 1.25).length };
    })()`);
    assert.ok(derniers.ecart <= 2, 'bas de la carte aligné sur la colonne gauche : ' + JSON.stringify(derniers));
    assert.ok(derniers.nombre >= 1 && derniers.nombre <= 6, JSON.stringify(derniers));
    assert.deepEqual([derniers.debordent, derniers.surDeuxLignes], [0, 0], 'aucune ligne coupée ni repliée');
    // La fiche s’ouvre, se termine et rend le focus à son bouton.
    await evaluer('document.querySelector(".ps-fenetre .cs-tuile").click()');
    assert.match(await evaluer(fiche + '.textContent'), /Temps de jeu/);
    await capture('fiche-clair-bureau');
    assert.equal(await evaluer(fiche + '.querySelector("header button").textContent'), 'Terminé');
    await evaluer(fiche + '.querySelector("header button").click()');
    await attendre('!' + fiche);
    assert.equal(await evaluer('document.activeElement.classList.contains("cs-tuile")'), true, 'focus rendu à la jaquette');
    // Clavier : flèche droite déplace la sélection et le focus.
    await evaluer('document.querySelector(".ps-fenetre [aria-selected=true]").focus()');
    await evaluer(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))`);
    assert.equal(await evaluer('document.activeElement.textContent'), 'Jeux');
    assert.match(await texte(), /Circuit nocturne/);
    await sansDefilement('jeux bureau');
    await capture('jeux-clair-bureau');
    await evaluer(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))`);
    assert.equal(await evaluer('document.activeElement.textContent'), 'Trophées');
    await sansDefilement('trophées bureau');
    await capture('trophees-clair-bureau');
    // Actualiser conserve la rubrique et le focus.
    await evaluer(`document.querySelector('[aria-label="Actualiser PlayStation"]').focus(); document.activeElement.click()`);
    await pause(400);
    assert.equal(await evaluer('document.querySelector(".ps-fenetre [aria-selected=true]").textContent'), 'Trophées');
    assert.equal(await evaluer('document.activeElement.getAttribute("aria-label")'), 'Actualiser PlayStation', 'focus rendu à Actualiser');
    for (const [nom, largeur, sombre] of [['accueil-sombre-bureau', 1280, true], ['accueil-clair-telephone', 390], ['accueil-sombre-telephone', 390, true], ['accueil-clair-tablette', 820]]) {
      await ouvrir('complet', largeur, sombre);
      await sansDefilement(nom);
      await capture(nom);
    }

    // Compte et console : deux états distincts, expliqués sous « Avancé ».
    await ouvrir('contradictoire');
    assert.equal(await evaluer('document.querySelector(".ps-fenetre .cs-etat").dataset.ton'), 'attention');
    await evaluer('document.querySelector(".ps-fenetre .cs-etat").click()');
    assert.match(await evaluer(fiche + '.textContent'), /CompteHors ligne.*ConsoleEn ligne.*Apparaître hors ligne/s);
    await capture('contradictoire-clair');
    // Sans compte relié : aucun jeu inventé.
    await ouvrir('demo');
    assert.match(await texte(), /Compte PlayStation à relier/);
    assert.equal(await evaluer('document.querySelector(".ps-fenetre [role=tablist]").hidden'), true);
    await capture('a-relier-clair');
    await ouvrir('partiel');
    assert.match(await texte(), /accès refusé/);
    // Présence inconnue : l’accès se renouvelle depuis l’accueil, et le résumé des trophées reste dans son onglet.
    assert.equal(await evaluer('document.querySelector(".ps-fenetre [data-cle=renouveler]")?.textContent'), 'Renouveler l’accès');
    assert.equal(await evaluer('document.querySelector(".ps-fenetre .cs-accueil .ps-resume")'), null);
    await evaluer('document.querySelector(".ps-fenetre .cs-etat").click()');
    assert.match(await evaluer(fiche + '.textContent'), /Données partielles/);
    assert.equal(await evaluer('document.querySelector(".ps-fenetre [role=tablist]").hidden'), true);
    await capture('partiel-clair');
    await ouvrir('indisponible'); assert.match(await texte(), /PlayStation est indisponible/);
    await capture('indisponible-clair');
    scenario = 'complet';
    await evaluer(corps + '.querySelector(".vm-primaire").focus(); document.activeElement.click()');
    await attendre('document.querySelector(".ps-fenetre .cs-affiche")');
    // Après « Réessayer » le focus reste dans l’app (le bouton cliqué a disparu avec le message d’erreur).
    assert.equal(await evaluer(corps + '.contains(document.activeElement)'), true, 'focus conservé après Réessayer');
    // Panne passagère : les données restent. Session perdue : plus aucune donnée privée, fiche comprise.
    scenario = 'indisponible';
    await evaluer(`document.querySelector('[aria-label="Actualiser PlayStation"]').click()`);
    await attendre(corps + '.textContent.includes("Actualisation impossible")');
    assert.match(await texte(), /PortailDemo/);
    await evaluer('document.querySelector(".ps-fenetre .cs-tuile").click()');
    scenario = 'expire';
    await evaluer(`document.querySelector('[aria-label="Actualiser PlayStation"]').click()`);
    await attendre(corps + '.textContent.includes("Session Iportail expirée")');
    assert.doesNotMatch(await evaluer('document.querySelector(".ps-fenetre").textContent'), /PortailDemo|Circuit nocturne/);
    await evaluer('document.querySelector("dialog[open]").close()');
    await attendre('!document.querySelector("dialog[data-app-source=playstation]")');
    assert.equal(await evaluer('document.querySelector("dialog[data-app-source=playstation]")'), null);

    // Les deux consoles doivent rendre le focus au lanceur après une fermeture au pointeur.
    await evaluer(`(async()=>{
      const {installerModaliteEntree}=await import('/app/modalite-entree.js'); installerModaliteEntree();
      const dossier=document.createElement('div'); dossier.className='dossier-grille'; dossier.style.cssText='position:fixed;left:8px;top:8px;z-index:20';
      dossier.innerHTML='<button class="app" aria-label="Lanceur console"><span class="tuile"></span></button>'; document.body.append(dossier);
      const bouton=dossier.querySelector('button');
      bouton.addEventListener('click',async()=>{
        const nom=window.nomConsoleEssai;
        const {ouvrirApp}=await import(nom==='playstation'?'/app/modules/playstation/playstation.js':'/app/modules/xbox/xbox.js');
        ouvrirApp({autorise:()=>true,source:bouton});
      });
    })()`);
    for (const nom of ['playstation', 'xbox']) {
      await evaluer(`window.nomConsoleEssai=${JSON.stringify(nom)}`);
      const origine = await evaluer("(()=>{const r=document.querySelector('.dossier-grille .app').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
      for (const type of ['mousePressed', 'mouseReleased']) await appeler('Input.dispatchMouseEvent', { type, ...origine, button: 'left', clickCount: 1 });
      await attendre(`!!document.querySelector('dialog[data-app-source="${nom}"][open]')`);
      await pause(150);
      const accueil = await evaluer("(()=>{const r=document.querySelector('dialog[open] .trait-accueil').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()");
      for (const type of ['mousePressed', 'mouseReleased']) await appeler('Input.dispatchMouseEvent', { type, ...accueil, button: 'left', clickCount: 1 });
      await attendre('!document.querySelector("dialog[open]")');
      assert.deepEqual(await evaluer(`(()=>{const b=document.querySelector('.dossier-grille .app');return [document.documentElement.dataset.entree,b===document.activeElement,getComputedStyle(b).outlineStyle,getComputedStyle(b.firstElementChild).boxShadow,getComputedStyle(b.firstElementChild).filter]})()`),
        ['pointeur', true, 'none', 'none', 'none'], `${nom}: pas de cadre après fermeture au pointeur`);
    }
    await evaluer("document.querySelector('.dossier-grille')?.remove()");
  } finally {
    await navigateur?.fermer?.();
    await app.arreterModules();
    app.admin.closeAllConnections();
    await new Promise(ok => app.admin.close(ok));
    await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
