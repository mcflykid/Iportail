// Harnais des tests de la fenêtre Réglages : serveur de test, session réelle, Chromium et page témoin (données fictives).
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { chromiumPourTests } from '../outils/navigateur.mjs';

export const chromium = await chromiumPourTests();
const TEMOIN = '<!doctype html><html lang="fr"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="data:,">'
  + '<link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><link rel="stylesheet" href="/admin/app/fenetre-reglages.css"><link rel="stylesheet" href="/admin/app/reglages-ipados.css"><body></body></html>';

// Ouvre Réglages sur `section` au format donné ; renvoie { evaluer, attendre, ouvrir, fermer }.
export async function temoinReglages({ env = {}, modulesActifs } = {}) {
  const dossier = await mkdtemp(join(tmpdir(), 'reglages-temoin-'));
  const app = creerApplication({ dossierDonnees: dossier, role: 'prive', modulesActifs, env: { AUTH_DESACTIVEE: '1', ...env }, journal() {} });
  const servir = app.admin.listeners('request')[0];
  app.admin.removeListener('request', servir);
  app.admin.on('request', (req, res) => req.url === '/temoin'
    ? res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(TEMOIN) : servir(req, res));
  await new Promise((resolve) => app.admin.listen(0, '127.0.0.1', resolve));
  const origine = `http://127.0.0.1:${app.admin.address().port}`;
  const profil = join(dossier, 'chromium');
  await mkdir(profil);
  const navigateur = await ouvrirChromium(chromium, profil, origine);
  const { appeler, evaluer } = navigateur;
  await appeler('Network.setCookie', { url: origine, name: app.auth.nomCookie, value: app.auth.creerSession().jeton });
  const attendre = async (expression) => {
    for (let i = 0; i < 150 && !(await evaluer(expression)); i++) await pause(40);
    assert.ok(await evaluer(expression), expression);
  };
  async function ouvrir(section, largeur, hauteur, sombre = false) {
    await appeler('Emulation.setDeviceMetricsOverride', { width: largeur, height: hauteur, deviceScaleFactor: 1, mobile: false });
    // La CI macOS hérite de réglages système (transparence réduite…) qui activent les replis : on les fixe.
    await appeler('Emulation.setEmulatedMedia', { features: [
      { name: 'prefers-color-scheme', value: sombre ? 'dark' : 'light' },
      { name: 'prefers-reduced-transparency', value: 'no-preference' },
      { name: 'prefers-contrast', value: 'no-preference' },
      { name: 'forced-colors', value: 'none' },
    ] });
    await appeler('Page.navigate', { url: origine + '/temoin' });
    await attendre('document.readyState === "complete"');
    await evaluer(`(async () => {
      document.body.classList.toggle('sombre', ${sombre});
      const module = await import('/admin/app/fenetre-reglages.js');
      const connexion = performance.getEntriesByType('resource').find((r) => r.name.includes('/app/connexion.js'));
      const { setCsrf } = await import(connexion?.name || '/app/connexion.js');
      setCsrf((await (await fetch('/admin/api/etat')).json()).csrf);
      const modele = await (await fetch('/admin/api/disposition')).json();
      let privees = true;
      window.fenetre = module.creerFenetre({ modele: () => modele, privees: () => privees, setPrivees: (v) => { privees = v; },
        ressources: () => ({ icones: [] }), conteneursInfos: () => [], conteneursConnus: () => [], pageActuelle: () => 0,
        modifie: () => false, marquer() {}, redessiner() {}, apresFermeture() {}, nomAdministrateur: 'administrateur-fictif', verrouiller: async () => null,
        contenuPages: () => document.createTextNode('') });
      window.fenetre.ouvrir(${JSON.stringify(section)});
    })()`);
    await attendre('!!document.querySelector("#reglages[open] .ios-detail-contenu")');
    await pause(450);   // animation d’entrée et chargements locaux
  }
  async function ouvrirAccueil() {
    await appeler('Emulation.setDeviceMetricsOverride', { width: 1180, height: 820, deviceScaleFactor: 1, mobile: false });
    await appeler('Page.navigate', { url: origine + '/' });
    await attendre("!!document.querySelector('body.pret.session-ouverte')");
    await evaluer("document.querySelector('dialog.nouveautes-feuille[open]')?.close()");
  }
  async function fermer() {
    await navigateur.fermer();
    await app.arreterModules?.();
    app.admin.closeAllConnections();
    if (app.admin.listening) await new Promise((resolve) => app.admin.close(resolve));
    await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
  // Appui clavier réel (Chromium), par exemple touche('ArrowDown', 40).
  async function touche(key, code) {
    for (const type of ['keyDown', 'keyUp']) await appeler('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code });
  }
  // Arbre d’accessibilité calculé par Chromium : nœuds dont le nom contient `texte` (nom et description).
  async function noeudsAccessibles(texte) {
    const { nodes } = await appeler('Accessibility.getFullAXTree');
    return nodes.filter((n) => !n.ignored && String(n.name?.value ?? '').includes(texte))
      .map((n) => ({ role: n.role?.value, nom: n.name?.value ?? '', description: n.description?.value ?? '' }));
  }
  return { evaluer, attendre, ouvrir, ouvrirAccueil, fermer, touche, noeudsAccessibles, erreurs: navigateur.erreurs };
}
