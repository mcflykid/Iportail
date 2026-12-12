// Barre latérale de Réglages (refonte, étape 1) : carte de compte, Pages privées, groupes et clavier.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { chromiumPourTests } from '../outils/navigateur.mjs';

const chromium = await chromiumPourTests();
const TEMOIN = '<!doctype html><html lang="fr"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="data:,">'
  + '<link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><link rel="stylesheet" href="/admin/app/fenetre-reglages.css"><link rel="stylesheet" href="/admin/app/reglages-ipados.css"><body></body></html>';

test('la barre latérale de Réglages suit la grammaire validée', { skip: !chromium }, async () => {
  const dossier = await mkdtemp(join(tmpdir(), 'reglages-barre-'));
  const app = creerApplication({ dossierDonnees: dossier, role: 'prive', env: { AUTH_DESACTIVEE: '1' }, journal() {} });
  const servir = app.admin.listeners('request')[0];
  app.admin.removeListener('request', servir);
  app.admin.on('request', (req, res) => req.url === '/temoin'
    ? res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(TEMOIN) : servir(req, res));
  let navigateur;
  try {
    await new Promise((resolve) => app.admin.listen(0, '127.0.0.1', resolve));
    const origine = `http://127.0.0.1:${app.admin.address().port}`;
    const session = app.auth.creerSession();
    const profil = join(dossier, 'chromium');
    await mkdir(profil);
    navigateur = await ouvrirChromium(chromium, profil, origine);
    const { appeler, evaluer } = navigateur;
    await appeler('Network.setCookie', { url: origine, name: app.auth.nomCookie, value: session.jeton });
    const attendre = async (expression) => {
      for (let i = 0; i < 150 && !(await evaluer(expression)); i++) await pause(40);
      assert.ok(await evaluer(expression), expression);
    };

    for (const [largeur, hauteur] of [[1180, 820], [820, 1180], [1440, 900]]) {
      await appeler('Emulation.setDeviceMetricsOverride', { width: largeur, height: hauteur, deviceScaleFactor: 1, mobile: false });
      await appeler('Page.navigate', { url: origine + '/temoin' });
      await attendre('document.readyState === "complete"');
      await evaluer(`(async () => {
        const module = await import('/admin/app/fenetre-reglages.js');
        const connexion = performance.getEntriesByType('resource').find((r) => r.name.includes('/app/connexion.js'));
        const { setCsrf } = await import(connexion?.name || '/app/connexion.js');
        setCsrf((await (await fetch('/admin/api/etat')).json()).csrf);
        const modele = await (await fetch('/admin/api/disposition')).json();
        let privees = true;
        window.fenetre = module.creerFenetre({ modele: () => modele, privees: () => privees, setPrivees: (v) => { privees = v; },
          ressources: () => ({ icones: [] }), conteneursInfos: () => [], conteneursConnus: () => [], pageActuelle: () => 0,
          modifie: () => false, apresFermeture() {}, nomAdministrateur: 'administrateur-fictif', verrouiller: async () => null });
        window.fenetre.ouvrir('general');
      })()`);
      await attendre('!!document.querySelector("#reglages[open] #ios-groupes [data-destination]")');

      const rubriques = await evaluer('[...document.querySelectorAll("#ios-groupes [data-destination]")].map((n) => n.dataset.destination)');
      assert.deepEqual(rubriques, ['general', 'accessibilite', 'apparence', 'accueil', 'multitache', 'recherche',
        'notifications', 'journal', 'apps', 'conteneurs', 'appareils', 'coffre', 'echeances'], 'ordre et groupes des rubriques');
      assert.equal(await evaluer('document.querySelectorAll(".ios-liste-col .compte-deconnexion").length'), 0, 'plus de déconnexion dans la barre');
      // Décision du 8/12/2026 : Coffre et Accès et échéances rejoignent la liste, qui tient quand même sans défiler,
      // même sur iPad en paysage (820 px de haut) : espaces resserrés, lignes de 44 px intactes.
      const trop = await evaluer('(() => { const c = document.querySelector(".ios-liste-col"); return c.scrollHeight - c.clientHeight; })()');
      assert.ok(trop <= 1, `la barre latérale tient sans défiler à ${largeur} × ${hauteur} (${trop} px de trop)`);
      await attendre(`document.querySelector('#reglages .ios-fenetre').getAnimations().every(a => a.playState === 'finished')`);
      const recherche = await evaluer(`(() => {
        const cadre = document.querySelector('.ios-liste-col .ios-recherche-cadre');
        const zone = cadre.getBoundingClientRect();
        const icone = cadre.querySelector('.ios-pict').getBoundingClientRect();
        const loupe = cadre.querySelector('svg').getBoundingClientRect();
        const x = loupe.left + loupe.width / 2, y = zone.top + zone.height / 2;
        const atteint = ecart => cadre.contains(document.elementFromPoint(x, y + ecart));
        const cible = Array.from({ length: 44 }, (_, i) => i - 21.5).every(atteint);
        const dx = Math.abs(x - icone.left - icone.width / 2);
        const dy = Math.abs(loupe.top + loupe.height / 2 - y);
        return { cible, dx, dy };
      })()`);
      assert.ok(recherche.cible, '44 px de hauteur active autour de la loupe');
      assert.ok(recherche.dx <= 1 && recherche.dy <= 1, 'loupe centrée dans son emplacement');
      const compte = await evaluer(`(() => {
        const carte = document.querySelector('.ios-liste-col button.compte-portail');
        const textes = [...carte.querySelectorAll('.compte-identite > *')];
        return { nom: carte.getAttribute('aria-label'), visibles: textes.filter(e => e.clientWidth > 0 && e.scrollWidth <= e.clientWidth).map(e => e.textContent) };
      })()`);
      assert.deepEqual(compte.visibles, ['Administrateur', 'Compte et sécurité', 'administrateur-fictif']);
      assert.ok(compte.nom.includes('administrateur-fictif'), 'le nom accessible conserve le pseudonyme');
      // Reflet de verre commun sur la barre et sur les groupes du contenu.
      assert.ok(await evaluer('document.querySelector(".ios-liste-col").classList.contains("verre-reflet") && !!document.querySelector(".ios-detail-col .ios-liste.verre-reflet")'), 'reflet de verre');
      // Les cartes du contenu sont en « reflet-seul » : opaques, sans flou d’arrière-plan (WebKit les peignait mal).
      assert.equal(await evaluer('getComputedStyle(document.querySelector(".ios-detail-col .ios-liste.verre-reflet")).backdropFilter'), 'none', 'pas de flou sur les groupes');
      // Pictogrammes : couleur et tracé uniques par rubrique.
      const picts = await evaluer('[...document.querySelectorAll("#ios-groupes [data-destination] .ios-pict")].map((p) => p.dataset.c + p.innerHTML)');
      assert.equal(new Set(picts).size, picts.length, 'pictogrammes uniques');
      // « Pages privées » suit immédiatement la carte de compte.
      assert.equal(await evaluer(`(() => {
        const carte = document.querySelector('.ios-liste-col button.compte-portail[data-destination="securite"]');
        const suivant = carte?.closest('.compte-bloc')?.querySelector('[role="switch"]');
        return suivant?.getAttribute('aria-label');
      })()`), 'Pages privées');
    }

    // La carte ouvre Compte et sécurité, qui garde « Se déconnecter ».
    await evaluer('document.querySelector(\'.ios-liste-col button.compte-portail[data-destination="securite"]\').click()');
    await attendre('document.querySelector("#reglages .ios-titre-barre")?.textContent === "Compte et sécurité"');
    assert.equal(await evaluer('document.querySelector(\'.ios-liste-col button.compte-portail\').getAttribute("aria-current")'), 'page');
    assert.equal(await evaluer('!!document.querySelector(".ios-detail-contenu .compte-deconnexion")'), true, 'déconnexion dans Compte et sécurité');

    // La recherche retrouve Compte et sécurité, qui n’a plus de ligne dans les groupes.
    await evaluer(`(() => { const c = document.querySelector('#reglages input.ios-recherche'); c.value = 'mot de passe'; c.dispatchEvent(new Event('input')); })()`);
    await attendre('!!document.querySelector(\'#ios-groupes [data-destination="securite"]\')');
    await evaluer(`(() => { const c = document.querySelector('#reglages input.ios-recherche'); c.value = ''; c.dispatchEvent(new Event('input')); })()`);
    await attendre('!document.querySelector(\'#ios-groupes [data-destination="securite"]\')');

    await evaluer(`(() => { const c = document.querySelector('#reglages input.ios-recherche'); c.value = 'activité'; c.dispatchEvent(new Event('input')); })()`);
    assert.equal(await evaluer(`document.querySelectorAll('#ios-groupes [data-destination="activite"]').length`), 0);
    await evaluer(`(() => { const c = document.querySelector('#reglages input.ios-recherche'); c.value = ''; c.dispatchEvent(new Event('input')); })()`);

    // Flèche bas depuis la recherche : la carte Administrateur reçoit le focus (elle n’est pas sautée).
    await evaluer('document.querySelector("#reglages input.ios-recherche").focus()');
    await appeler('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
    await appeler('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
    assert.equal(await evaluer('document.activeElement?.dataset.destination'), 'securite', 'flèche bas depuis la recherche');

    // Flèches : de Notifications à Journal, puis retour.
    await evaluer('document.querySelector(\'#ios-groupes [data-destination="notifications"]\').focus()');
    await appeler('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
    await appeler('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
    assert.equal(await evaluer('document.activeElement?.dataset.destination'), 'journal', 'flèche bas');
    await appeler('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 });
    await appeler('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 });
    assert.equal(await evaluer('document.activeElement?.dataset.destination'), 'notifications', 'flèche haut');
    // Fenêtre étroite : Carte → Compte et sécurité → Retour rend le focus à la carte.
    await appeler('Emulation.setDeviceMetricsOverride', { width: 420, height: 900, deviceScaleFactor: 1, mobile: true });
    await evaluer('document.querySelector(\'.ios-liste-col button.compte-portail[data-destination="securite"]\').click()');
    await attendre('document.querySelector("#reglages .ios-titre-barre")?.textContent === "Compte et sécurité"');
    assert.ok(await evaluer(`(() => {
      const retour = document.querySelector('#reglages .ios-retour');
      return retour.offsetHeight >= 44 && retour.offsetWidth >= 44;
    })()`), 'Retour conserve une cible de 44 px');
    await evaluer('document.querySelector("#reglages .ios-retour").click()');
    await attendre('!!document.querySelector(\'.ios-liste-col button.compte-portail\')');
    assert.equal(await evaluer('document.activeElement?.dataset.destination'), 'securite', 'retour de focus sur la carte');
    assert.deepEqual([...navigateur.erreurs], [], 'aucune erreur navigateur');
  } finally {
    await navigateur?.fermer();
    await app.arreterModules?.();
    app.admin.closeAllConnections();
    if (app.admin.listening) await new Promise((resolve) => app.admin.close(resolve));
    await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

const lireAdmin = (chemin) => readFileSync(new URL(`../web/admin/${chemin}`, import.meta.url), 'utf8');

test('Compte et sécurité montre un indicateur pendant sa vérification (#838)', () => {
  assert.match(lireAdmin('reglages-securite.js'), /indicateur-chargement', role: 'status', texte: 'Vérification en cours…'/);
});

test('Crédits et Mentions légales gardent la barre des autres rubriques (#838)', () => {
  assert.match(lireAdmin('reglages-ipados.css'), /\.ios-detail-informations \.informations-barre \{ border-bottom: 0; background: transparent; \}/);
});
