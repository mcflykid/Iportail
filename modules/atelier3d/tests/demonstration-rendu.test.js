// Mode démonstration de l’Atelier 3D (lot J) : trois machines fictives (impression, repos, erreur) au téléphone, en
// tablette et sur bureau, en clair et en sombre. Contrôle : pastille « Démonstration » toujours visible avec son
// infobulle, aucun débordement horizontal, navigation au clavier dans la fenêtre, et figures du guide d’entretien
// (titre accessible, sans débordement, focus rendu au bouton à la fermeture). Données fictives, aucune écriture.
// Captures facultatives : ATELIER3D_CAPTURES=/dossier hors du dépôt. Chromium et WebKit si Playwright est disponible.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from '../../../test/serveur-fixture.mjs';
import { MACHINES, reponseDemo } from './donnees-demo.mjs';
import { GUIDE } from '../portail/guide-entretien.js';
import { pilotesRendu } from './pilotes-moteurs.mjs';

const pilotes = await pilotesRendu();
const BASE = '/admin/api/prive/atelier3d/';
const FORMATS = [['telephone', 390, 844], ['tablette', 834, 1194], ['bureau', 1440, 900]];

test('la démonstration de l’Atelier 3D reste lisible, identifiée et utilisable au clavier', { skip: !pilotes.length }, async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'atelier3d-demo-'));
  const app = creerApplication({ dossierDonnees: dossier, modulesActifs: ['atelier3d'], role: 'prive', env: { SUPERVISION_ACTIVE: '0' }, journal() {} });
  let selection = MACHINES[0].id;
  const ecritures = [];
  const [servir] = app.admin.listeners('request');
  app.admin.off('request', servir);
  app.admin.on('request', (req, res) => {
    const json = (statut, corps) => { res.writeHead(statut, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(corps)); };
    if (req.url === '/api/meteo') return json(200, {});
    if (!req.url.startsWith(BASE)) return servir(req, res);
    if (!app.auth.session(req)) return json(401, { ok: false });
    if (req.method !== 'GET') { ecritures.push(req.url); return json(403, { ok: false }); }
    const [chemin, requete = ''] = req.url.slice(BASE.length).split('?');
    const reponse = reponseDemo(chemin, new URLSearchParams(requete), { selection });
    return reponse ? json(reponse.statut, reponse.corps) : json(404, {});
  });
  await new Promise((ok) => app.admin.listen(0, '127.0.0.1', ok));
  t.after(async () => {
    await app.arreterModules?.();
    await new Promise((ok) => { app.admin.close(ok); app.admin.closeAllConnections(); });
    await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  const session = app.auth.creerSession();
  const captures = process.env.ATELIER3D_CAPTURES;
  if (captures) await mkdir(captures, { recursive: true });

  // Un moteur après l’autre : un seul navigateur ouvert à la fois.
  for (const pilote of pilotes) await t.test(pilote.moteur, async () => {
    const navigateur = await pilote.ouvrir(origine, { cookie: { name: app.auth.nomCookie, value: session.jeton }, dossier });
    try {
      const { evaluer } = navigateur;
      const attendre = async (expression, quoi) => {
        for (let i = 0; i < 300; i++) { if (await evaluer(expression)) return; await pause(50); }
        const actif = await evaluer("(() => { const a = document.activeElement; return a ? a.localName + '.' + a.className + ' « ' + a.textContent.trim().slice(0, 30) + ' »' : 'aucun'; })()");
        assert.fail('absent : ' + quoi + ' ; élément actif : ' + actif);
      };
      const stabiliser = () => evaluer(`(async () => {
        await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 3000))]);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        return true;
      })()`);
      // Vrai geste de souris : il donne l’activation utilisateur. Sans lui, Chrome regroupe les fenêtres empilées et
      // un seul Échap ferme le carnet et la fenêtre de l’Atelier, ce qui n’arrive pas à un vrai utilisateur.
      const cliquer = async (libelle) => {
        const point = await evaluer(`(() => { const b = [...document.querySelectorAll('.atelier3d-fenetre button, .atelier3d-entretien:not([hidden]) button')]
          .find((b) => b.textContent.trim() === ${JSON.stringify(libelle)} && b.getClientRects().length);
          if (!b) return null; b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        if (point) await navigateur.cliquer(point.x, point.y);
      };
      const nom = (format, machine, sombre, vue) => `${pilote.moteur}-${format}-${machine.scenario}-${sombre ? 'sombre' : 'clair'}-${vue}.png`;

      for (const [format, width, height] of FORMATS) for (const machine of MACHINES) {
        selection = machine.id;
        await navigateur.page({ width, height });
        await attendre("document.readyState === 'complete' && document.body?.classList.contains('pret') && document.body.classList.contains('session-ouverte')", 'portail');
        await evaluer("dispatchEvent(new CustomEvent('ouvrir-app-systeme', { detail: { id: 'atelier3d' } }))");
        await attendre("document.querySelector('.atelier3d-grille')?.getAttribute('aria-busy') === 'false'", `résumé (${format} ${machine.scenario})`);
        for (const sombre of [false, true]) {
          const cas = `${format} ${machine.scenario} ${sombre ? 'sombre' : 'clair'}`;
          await evaluer(`document.body.classList.toggle('sombre', ${sombre})`);
          await stabiliser();
          const m = await evaluer(`(() => {
            const c = document.querySelector('.atelier3d-contenu');
            const p = document.querySelector('.atelier3d-demonstration');
            const r = p?.getBoundingClientRect();
            const barre = document.querySelector('.atelier3d-entete').getBoundingClientRect();
            return { pastille: !!p && !p.hidden && r.width > 0, titre: p?.title, texte: p?.textContent,
              dedans: !!r && r.left >= barre.left - 1 && r.right <= barre.right + 1,
              statut: document.querySelector('.atelier3d-statut').textContent, h: c.scrollWidth - c.clientWidth,
              page: document.documentElement.scrollWidth - innerWidth, nom: document.querySelector('#atelier3d-suivi').textContent };
          })()`);
          assert.ok(m.pastille, `pastille visible (${cas})`);
          assert.equal(m.texte, 'Démonstration');
          assert.match(m.titre, /fictives/, `infobulle de la pastille (${cas})`);
          assert.ok(m.dedans, `pastille dans la barre (${cas})`);
          assert.match(m.statut, /^Démonstration : données fictives\./, `message d’état (${cas})`);
          assert.ok(m.h <= 1 && m.page <= 1, `aucun débordement horizontal (${cas})`);
          if (machine.scenario === 'erreur') assert.match(m.nom, /Code 10107/, `erreur machine affichée (${cas})`);
          if (machine.scenario === 'impression') assert.match(m.nom, /47\s?%|47/, `progression affichée (${cas})`);
          assert.match(m.nom, /Restant\s?(3|5|7)\s?%/, `bobine presque vide affichée (${cas})`);
          if (captures) await navigateur.capture(join(captures, nom(format, machine, sombre, 'resume')));
        }
      }

      // Clavier : Tab reste dans la fenêtre de l’Atelier et chaque arrêt est visible à l’écran.
      selection = MACHINES[0].id;
      await navigateur.page({ width: 1440, height: 900 });
      await attendre("document.body?.classList.contains('session-ouverte')", 'portail');
      await evaluer("dispatchEvent(new CustomEvent('ouvrir-app-systeme', { detail: { id: 'atelier3d' } }))");
      await attendre("document.querySelector('.atelier3d-grille')?.getAttribute('aria-busy') === 'false'", 'résumé clavier');
      for (let i = 0; i < 12; i++) {
        // Safari ne parcourt les boutons qu’avec Alt+Tab (réglage par défaut du Mac).
        await navigateur.touche(pilote.moteur === 'webkit' ? 'Alt+Tab' : 'Tab');
        const arret = await evaluer(`(() => { const a = document.activeElement; const r = a.getBoundingClientRect();
          return { dans: !!a.closest('.atelier3d-fenetre'), visible: r.width > 0 && r.bottom > 0 && r.top < innerHeight, nom: a.textContent.trim().slice(0, 30) }; })()`);
        assert.ok(arret.dans && arret.visible, `Tab ${i + 1} reste dans l’Atelier et visible (« ${arret.nom} »)`);
      }

      // Rubrique Entretien, guide : figures titrées, sans débordement, focus sur le segment au retour.
      for (const [format, width, height] of FORMATS) for (const sombre of [false, true]) {
        const cas = `${format} ${sombre ? 'sombre' : 'clair'}`;
        await navigateur.page({ width, height });
        await attendre("document.body?.classList.contains('session-ouverte')", 'portail');
        await evaluer("dispatchEvent(new CustomEvent('ouvrir-app-systeme', { detail: { id: 'atelier3d' } }))");
        await attendre("document.querySelector('.atelier3d-grille')?.getAttribute('aria-busy') === 'false'", `résumé (${cas})`);
        await evaluer(`document.body.classList.toggle('sombre', ${sombre})`);
        await cliquer('Entretien');
        await attendre("document.querySelector('.atelier3d-entretien:not([hidden]) .atelier3d-entretien-liste')", `rappels (${cas})`);
        await cliquer('Guide');
        await attendre("document.querySelectorAll('.atelier3d-entretien:not([hidden]) .atelier3d-figure').length > 0", `figures (${cas})`);
        // Un second appui sur le segment actif ne relit pas le carnet : la vue en cours (ici le guide) reste affichée.
        await cliquer('Entretien');
        assert.ok(await evaluer("document.querySelectorAll('.atelier3d-entretien:not([hidden]) .atelier3d-figure').length > 0"), `guide conservé (${cas})`);
        await evaluer(`document.querySelectorAll('.atelier3d-entretien:not([hidden]) details').forEach((d) => { d.open = true; })`);
        await stabiliser();
        const g = await evaluer(`(() => {
          const d = document.querySelector('.atelier3d-entretien:not([hidden])');
          const figures = [...d.querySelectorAll('.atelier3d-figure')];
          return { figures: figures.length, nommees: figures.every((s) => {
              const t = document.getElementById(s.getAttribute('aria-labelledby'));
              return s.getAttribute('role') === 'img' && t?.localName === 'title' && t.textContent.length > 10; }),
            utiles: figures.every((s) => s.getBoundingClientRect().width > 60),
            externe: d.querySelectorAll('svg image, svg use, svg foreignObject, img').length,
            h: d.scrollWidth - d.clientWidth };
        })()`);
        assert.equal(g.figures, Object.keys(GUIDE).length, `une figure par étape du guide (${cas})`);
        assert.ok(g.nommees, `figures titrées (${cas})`);
        assert.ok(g.utiles, `figures visibles (${cas})`);
        assert.equal(g.externe, 0, `aucune image externe (${cas})`);
        assert.ok(g.h <= 1, `guide sans débordement horizontal (${cas})`);
        if (captures) await navigateur.capture(join(captures, `${pilote.moteur}-${format}-entretien-guide-${sombre ? 'sombre' : 'clair'}.png`));
        await cliquer('Maintenant');
        await attendre("document.querySelector('.atelier3d-entretien')?.hidden", `retour à Maintenant (${cas})`);
        await attendre("document.activeElement?.textContent === 'Maintenant'", `focus sur « Maintenant » (${cas})`);
      }
      assert.deepEqual(ecritures, [], 'aucune écriture');
      assert.deepEqual([...navigateur.erreurs], [], 'aucune erreur navigateur');
    } finally {
      await navigateur.fermer();
    }
  });
});
