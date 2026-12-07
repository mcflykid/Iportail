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
    ['Réalisations récentes', [{ titre: 'Premier podium', date: '2026-11-24T17:20:00Z' }]]]) } },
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
      await appeler('Emulation.setDeviceMetricsOverride', { width: largeur, height: largeur < 700 ? 800 : 820, deviceScaleFactor: 1, mobile: largeur < 700 });
      await evaluer(`(async () => { document.body.classList.toggle('sombre', ${sombre});
        const { ouvrirApp } = await import('/app/modules/playstation/playstation.js'); ouvrirApp({ autorise: () => true }); })()`);
      await attendre('document.querySelector(".ps-contenu")?.textContent.length > 5 && !document.querySelector(".ps-contenu[aria-busy]")');
      await attendre('document.querySelector("link[data-playstation-style]")?.sheet');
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
      await evaluer('document.querySelectorAll(".ps-onglets [role=tab]")[1].click()');
      assert.equal(await evaluer(`document.querySelector('.ps-contenu time[datetime="2026-01-01T00:30:00Z"]')?.textContent`), jour);
      await fermerApp();
      await evaluer(`(async () => {
        const { ouvrirApp } = await import('/app/modules/xbox/xbox.js');
        await ouvrirApp({ autorise: () => true });
      })()`);
      await attendre('document.querySelector(".xbox-note")');
      assert.ok(await evaluer(`document.querySelector('.xbox-corps').textContent.includes('${jour}')`));
    }
    await evaluer(`import(${JSON.stringify(urlRegion)}).then(({ definirRegion }) => definirRegion({}))`);
    await ouvrir('complet');
    assert.equal(await evaluer('document.querySelectorAll(".ps-onglets [role=tab]").length'), 3);
    const texte = await evaluer('document.querySelector(".ps-contenu").textContent');
    assert.match(texte, /PortailDemo/);
    assert.doesNotMatch(texte, /null|undefined/);
    assert.match(texte, /Jeu <b>fictif<\/b>/, 'le titre reste du texte');
    assert.equal(await evaluer('document.querySelectorAll(".ps-contenu b").length > 0 && !document.querySelector(".ps-jeu-actuel h3 b")'), true);
    assert.equal(await evaluer('document.querySelectorAll(".ps-etat").length'), 2);
    await capture('accueil-clair-bureau');
    // Clavier : flèche droite déplace la sélection et le focus.
    await evaluer('document.querySelector(".ps-onglets [aria-selected=true]").focus()');
    await evaluer(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))`);
    assert.equal(await evaluer('document.activeElement.textContent'), 'Jeux');
    assert.match(await evaluer('document.querySelector(".ps-contenu").textContent'), /Circuit nocturne/);
    await capture('jeux-clair-bureau');
    await evaluer(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))`);
    assert.equal(await evaluer('document.activeElement.textContent'), 'Trophées');
    await capture('trophees-clair-bureau');
    // Actualiser conserve la rubrique.
    await evaluer(`document.querySelector('.app-source-barre [aria-label="Actualiser PlayStation"]').click()`);
    await pause(300);
    assert.equal(await evaluer('document.querySelector(".ps-onglets [aria-selected=true]").textContent'), 'Trophées');
    // Activation par clic : le focus reste sur l'onglet (le bouton est recréé).
    await evaluer('document.querySelectorAll(".ps-onglets [role=tab]")[1].click()');
    assert.equal(await evaluer('document.activeElement.textContent'), 'Jeux');
    await ouvrir('complet', 1280, true); await capture('accueil-sombre-bureau');
    await ouvrir('complet', 390); await capture('accueil-clair-telephone');
    await ouvrir('complet', 390, true); await capture('accueil-sombre-telephone');
    await ouvrir('complet', 820); await capture('accueil-clair-tablette');
    assert.equal(await evaluer('document.querySelector(".ps-contenu").scrollWidth <= document.querySelector(".ps-contenu").clientWidth'), true, 'pas de débordement horizontal');

    await ouvrir('contradictoire');
    assert.equal(await evaluer('document.querySelectorAll(".ps-onglets [role=tab]").length'), 1 + 1, 'niveau seul alimente Trophées');
    assert.match(await evaluer('document.querySelector(".ps-note").textContent'), /Apparaître hors ligne/);
    assert.deepEqual(await evaluer('[...document.querySelectorAll(".ps-puce")].map(p => p.dataset.etat)'), ['hors-ligne', 'en-ligne']);
    await capture('contradictoire-clair');
    await ouvrir('demo'); assert.match(await evaluer('document.querySelector(".ps-bandeau").textContent'), /Aucun compte/); await capture('demo-clair-bureau');
    await ouvrir('partiel'); assert.match(await evaluer('document.querySelector(".ps-contenu").textContent'), /Données partielles/);
    assert.equal(await evaluer('document.querySelector(".ps-onglets").hidden'), true);
    await capture('partiel-clair');
    await ouvrir('indisponible'); assert.match(await evaluer('document.querySelector(".ps-message").textContent'), /Service indisponible/);
    await capture('indisponible-clair');
    await evaluer('document.querySelector(".ps-bouton").focus()');
    scenario = 'complet';
    await evaluer('document.querySelector(".ps-bouton").click()');
    await attendre('document.querySelector(".ps-profil")');
    assert.ok(await evaluer('document.querySelector(".ps-profil")'));
    // Après « Réessayer » le focus reste dans l’app (le bouton cliqué a disparu avec le message d’erreur).
    assert.equal(await evaluer('document.querySelector("dialog[data-app-source=playstation]").contains(document.activeElement) && document.activeElement !== document.body'), true, 'focus conservé après Réessayer');
    // « Actualiser » est désactivé pendant la lecture : il reprend le focus à la fin.
    await evaluer(`document.querySelector('.app-source-barre [aria-label="Actualiser PlayStation"]').focus()`);
    await evaluer('document.activeElement.click()');
    await pause(400);
    assert.equal(await evaluer('document.activeElement.getAttribute("aria-label")'), 'Actualiser PlayStation', 'focus rendu à Actualiser');
    await ouvrir('expire'); assert.match(await evaluer('document.querySelector(".ps-message").textContent'), /Session expirée/);
    assert.equal(await evaluer('document.querySelector(".ps-bouton")'), null);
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
      await attendre(`!!document.querySelector('dialog[open].${nom}-fenetre, dialog[data-app-source="${nom}"][open]')`);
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
