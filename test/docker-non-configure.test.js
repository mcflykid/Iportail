// Installation sans gardien Docker : les widgets et les Réglages disent « Lecture de Docker non configurée » avec un lien
// vers le guide, au lieu d’une carte vide ou d’une panne. Données fictives uniquement.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { chromiumPourTests } from '../outils/navigateur.mjs';

const chromium = await chromiumPourTests();
const GUIDE = 'https://github.com/mcflykid/Iportail/blob/main/docs/installation.md#lecture-de-docker';
const ROUTES = ['/admin/api/prive/conteneurs', '/admin/api/prive/conteneurs-resume', '/admin/api/prive/conteneur/exemple'];

async function ecouter(serveur) {
  await new Promise((resolve) => serveur.listen(0, '127.0.0.1', resolve));
  return 'http://127.0.0.1:' + serveur.address().port;
}
const fermer = (s) => new Promise((resolve) => { s.close(resolve); s.closeAllConnections(); });

test('sans DOCKER_SOCKET, les routes Docker annoncent une lecture non configurée', async (t) => {
  for (const env of [{}, { DOCKER_SOCKET: '/docker-lecture/proxy.sock' }]) {
    const dossier = await mkdtemp(join(tmpdir(), 'docker-non-configure-'));
    const app = creerApplication({ dossierDonnees: dossier, env: { ROLE: 'tout', ...env }, journal() {} });
    const admin = await ecouter(app.admin);
    t.after(async () => {
      await fermer(app.admin);
      await app.supervision?.arreter?.();
      await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    });
    const cookie = app.auth.nomCookie + '=' + app.auth.creerSession().jeton;
    for (const chemin of ROUTES) {
      // Sans session : refus, sans indice sur la configuration.
      const anonyme = await fetch(admin + chemin);
      assert.equal(anonyme.status, 401, chemin);
      assert.equal(anonyme.headers.get('x-source-non-configuree'), null, chemin);
      const r = await fetch(admin + chemin, { headers: { cookie } });
      await r.arrayBuffer();
      assert.equal(r.headers.get('x-source-non-configuree'), env.DOCKER_SOCKET ? null : 'docker', `${chemin} ${JSON.stringify(env)}`);
    }
  }
});

const SANS_DOCKER = { status: 503, entetes: { 'X-Source-Non-Configuree': 'docker' }, corps: { erreur: 'Indisponible' } };
const DEMO = { status: 200, entetes: { 'X-Source-Non-Configuree': 'docker' }, corps: { demo: true, elements: [] } };
const REPONSES = {
  '/admin/api/prive/conteneurs': DEMO,
  '/admin/api/prive/conteneurs-resume': SANS_DOCKER,
};
const WIDGETS = [
  ['docker', { type: 'prive-conteneurs', label: 'Docker', config: {} }, 4, 4],
  ['sante-petit', { type: 'prive-conteneurs-sante', label: 'Santé des conteneurs', config: {} }, 2, 2],
  ['sante-moyen', { type: 'prive-conteneurs-sante', label: 'Santé des conteneurs', config: {} }, 4, 2],
  ['conteneur', { type: 'prive-conteneur', label: 'Exemple', config: { conteneur: 'exemple' } }, 4, 2],
];
// Téléphone, tablette, bureau : la carte garde la taille de sa grille, la page change de largeur. La hauteur laisse toutes
// les cartes visibles : un widget hors de l’écran ne lit sa source qu’une fois affiché.
const FORMATS = [['telephone', 390, 1400, true], ['tablette', 820, 1180, true], ['bureau', 1280, 900, false]];

test('les widgets Docker affichent le message et le lien du guide sans Docker', { skip: !chromium }, async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'docker-non-configure-rendu-'));
  t.after(() => rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  const app = creerApplication({ dossierDonnees: dossier, role: 'public', env: { DEV: '1' }, journal() {} });
  const gerer = app.publique.listeners('request')[0];
  app.publique.removeListener('request', gerer);
  app.publique.on('request', (req, res) => {
    if (req.url === '/temoin-docker') return res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(
      '<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/app/jetons.css"><link rel="stylesheet" href="/app/style.css"><body class="pret session-ouverte"><main id="pages"><div class="page"><div id="grille" style="display:flex;flex-wrap:wrap;gap:12px;padding:12px"></div></div></main></body></html>');
    return gerer(req, res);
  });
  let navigateur;
  try {
    const origine = await ecouter(app.publique);
    navigateur = await ouvrirChromium(chromium, join(dossier, 'chromium'), origine);
    const { appeler, evaluer } = navigateur;
    for (const [format, largeur, hauteur, mobile] of FORMATS) {
      for (const theme of ['clair', 'sombre']) {
        const cas = `${format}, ${theme}`;
        await appeler('Emulation.setDeviceMetricsOverride', { width: largeur, height: hauteur, deviceScaleFactor: 1, mobile });
        await appeler('Page.navigate', { url: origine + '/temoin-docker' });
        await pause(100);
        for (let i = 0; i < 100 && !(await evaluer('document.readyState === "complete"')); i++) await pause(30);
        await evaluer(`(() => { const reponses = ${JSON.stringify(REPONSES)};
          window.fetch = async (url) => { const u = new URL(url, location.href); const r = reponses[u.pathname];
            return r ? new Response(JSON.stringify(r.corps), { status: r.status, headers: { 'Content-Type': 'application/json', ...r.entetes } })
              : new Response('{}', { status: 404 }); }; })()`);
        await evaluer(`document.body.classList.toggle('sombre', ${theme === 'sombre'})`);
        await evaluer(`(async () => {
          const { fabriquerWidget } = await import('/app/widgets.js');
          const grille = document.querySelector('#grille');
          for (const [id, w, l, h] of ${JSON.stringify(WIDGETS)}) {
            const n = fabriquerWidget({ ...w }, { w: l, h, rafraichir: false });
            n.dataset.test = id; n.style.inlineSize = (l === 2 ? 172 : 364) + 'px'; n.style.blockSize = (h === 2 ? 172 : 364) + 'px';
            grille.append(n);
          }
        })()`);
        await pause(900);
        const resultats = await evaluer(`(() => Object.fromEntries([...document.querySelectorAll('[data-test]')].map((n) => {
          const message = n.querySelector('.docker-non-configure');
          const lien = message?.querySelector('a');
          const boite = n.getBoundingClientRect();
          const visible = (x) => x && x.getClientRects().length && getComputedStyle(x).visibility !== 'hidden';
          const dedans = (x) => { const r = x.getBoundingClientRect();
            return r.left >= boite.left - 1 && r.right <= boite.right + 1 && r.top >= boite.top - 1 && r.bottom <= boite.bottom + 1; };
          return [n.dataset.test, {
            texte: message?.querySelector('span')?.textContent ?? null,
            visible: Boolean(visible(message) && visible(lien)),
            dedans: Boolean(message && dedans(message) && dedans(lien)),
            href: lien?.href ?? null, cible: lien?.target ?? null, rel: lien?.rel ?? null, statut: message?.getAttribute('role') ?? null,
            hauteurLien: lien ? Math.round(lien.getBoundingClientRect().height) : 0,
            carteLien: n.getAttribute('role'), indisponible: /Indisponible|Santé indisponible/.test(n.textContent),
          }];
        })))()`);
        for (const [id, r] of Object.entries(resultats)) {
          assert.equal(r.texte, 'Lecture de Docker non configurée', `${id} (${cas}) ${JSON.stringify(r)}`);
          assert.equal(r.visible, true, `${id} (${cas}) : message et lien visibles`);
          assert.equal(r.dedans, true, `${id} (${cas}) : rien ne déborde de la carte`);
          assert.equal(r.href, GUIDE, `${id} (${cas})`);
          assert.equal(r.cible, '_blank');
          assert.match(r.rel, /noopener/);
          assert.equal(r.statut, 'status');
          assert.ok(r.hauteurLien >= 24, `${id} (${cas}) : cible du lien ${r.hauteurLien} px`);
          assert.notEqual(r.carteLien, 'link', `${id} (${cas}) : pas de lien dans un lien`);
          assert.equal(r.indisponible, false, `${id} (${cas}) : pas de panne affichée`);
        }
        if (process.env.IPORTAIL_CAPTURES) {
          const { data } = await appeler('Page.captureScreenshot', { format: 'png' });
          await writeFile(join(process.env.IPORTAIL_CAPTURES, `docker-non-configure-${format}-${theme}.png`), Buffer.from(data, 'base64'));
        }
      }
    }
    // Le lien se joint au clavier : Tab depuis le début de la page atteint le lien du premier widget.
    await evaluer('document.activeElement?.blur()');
    await appeler('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    await appeler('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
    assert.equal(await evaluer(`document.activeElement?.closest('.docker-non-configure') ? document.activeElement.textContent : document.activeElement?.outerHTML.slice(0, 120)`),
      'Voir le guide');

    // Docker raccordé ensuite (portail redémarré, page non rechargée) : chaque carte retrouve son rôle de lien d’origine.
    await appeler('Page.navigate', { url: origine + '/temoin-docker' });
    await pause(100);
    for (let i = 0; i < 100 && !(await evaluer('document.readyState === "complete"')); i++) await pause(30);
    // Horloge de la page avançable : la relève qui suit un échec attend son délai de recul sans ralentir le test.
    await evaluer(`(() => { window.__decalage = 0; const n0 = performance.now.bind(performance);
      performance.now = () => n0() + window.__decalage; window.__reponses = ${JSON.stringify(REPONSES)};
      window.fetch = async (url) => { const r = window.__reponses[new URL(url, location.href).pathname];
        return r ? new Response(JSON.stringify(r.corps), { status: r.status, headers: { 'Content-Type': 'application/json', ...r.entetes } })
          : new Response('{}', { status: 404 }); }; })()`);
    const origines = await evaluer(`(async () => {
      const { fabriquerWidget } = await import('/app/widgets.js');
      const roles = {};
      for (const [id, w, l, h] of ${JSON.stringify(WIDGETS)}) {
        const n = fabriquerWidget({ ...w }, { w: l, h });
        n.dataset.test = id; n.style.inlineSize = '364px'; n.style.blockSize = '364px';
        roles[id] = [n.getAttribute('role'), n.getAttribute('tabindex')];
        document.querySelector('#grille').append(n);
      }
      return roles;
    })()`);
    await pause(900);
    assert.equal(await evaluer('document.querySelectorAll("[data-test] .docker-non-configure").length'), WIDGETS.length);
    const present = { nom: 'exemple', etat: 'running', sante: 'healthy', cpu: 1, memoire: 1000, limiteMemoire: 4000 };
    await evaluer(`window.__reponses = Object.fromEntries(${JSON.stringify(ROUTES.slice(0, 2))}.map((p) => [p,
      { status: 200, entetes: {}, corps: { demo: false, nomServeur: 'serveur-fictif', elements: [${JSON.stringify(present)}] } }]));
      window.__decalage = 3_600_000; document.dispatchEvent(new Event('visibilitychange'));`);
    for (let i = 0; i < 60 && await evaluer('document.querySelector("[data-test] .docker-non-configure") !== null'); i++) await pause(100);
    const apres = await evaluer(`Object.fromEntries([...document.querySelectorAll('[data-test]')].map((n) => [n.dataset.test,
      { roles: [n.getAttribute('role'), n.getAttribute('tabindex')], message: Boolean(n.querySelector('.docker-non-configure')),
        suspendu: 'lienSuspendu' in n.dataset }]))`);
    for (const [id, r] of Object.entries(apres)) {
      assert.deepEqual(r, { roles: origines[id], message: false, suspendu: false }, id);
    }
  } finally {
    await navigateur?.fermer?.();
    await fermer(app.publique);
    await app.supervision?.arreter?.();
  }
});
