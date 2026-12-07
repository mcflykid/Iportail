// Recette facultative : PLAYWRIGHT_MODULE=<chemin du module> node test/fenetres-capsule-rendu.mjs [chromium|webkit]
// Sur écran tactile, en mode Fenêtres, aucun bouton d’app (Retour, Rubriques…) ne doit avoir son centre sous la
// capsule de commandes de fenêtre, que la fenêtre soit posée ou agrandie. Données de démonstration uniquement.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Capsule des fenêtres', { playwright: true });

const pw = PLAYWRIGHT;
const donnees = await mkdtemp(join(tmpdir(), 'iportail-capsule-'));
const masques = [];
const app = creerApplication({ dossierDonnees: donnees, role: 'prive', env: { SUPERVISION_ACTIVE: '0' }, journal() {} });
await new Promise((ok) => app.admin.listen(0, '127.0.0.1', ok));
const origine = 'http://127.0.0.1:' + app.admin.address().port;
const session = app.auth.creerSession();
const ouvrir = { reglages: '[data-dock="reglages"], [data-systeme="reglages"]', maison: '.app[data-systeme="maison"]', fichiers: '.app[data-systeme="fichiers"]', actualites: '.app[data-systeme="actualites"]' };
const nav = await pw[process.argv[2] || 'chromium'].launch();
try {
  for (const [l, h] of [[430, 932], [700, 1000], [820, 1180], [1180, 820]]) for (const agrandie of [false, true]) {
    const ctx = await nav.newContext({ viewport: { width: l, height: h }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' });
    await ctx.addCookies([{ name: app.auth.nomCookie, value: session.jeton, url: origine }]);
    await ctx.addInitScript(() => localStorage.setItem('nexus-ouverture-apps', 'fenetres'));
    const p = await ctx.newPage();
    await p.route('**/*', (r) => (r.request().url().startsWith(origine) ? r.continue() : r.abort()));
    for (const [nom, sel] of Object.entries(ouvrir)) {
      await p.goto(origine + '/'); await p.waitForFunction(() => document.body.classList.contains('pret')); await p.waitForTimeout(700);
      const present = await p.evaluate((s) => { const n = document.querySelector(s); if (!n) return false; n.scrollIntoView({ block: 'center', inline: 'center' }); n.click(); return true; }, sel);
      if (!present) { console.log(`${nom} absent de la disposition de démonstration`); continue; }
      await p.waitForTimeout(900);
      if (nom === 'reglages') await p.evaluate(() => document.querySelector('#reglages [data-destination="general"], #reglages .ios-liste-col .ios-ligne[data-destination]')?.click());
      await p.waitForTimeout(500);
      if (agrandie) { await p.evaluate(() => { const f = document.querySelector('dialog[open].fenetre-portail'); f.querySelector('.capsule-fenetre').click(); f.querySelector('[data-commande="agrandir"]').click(); document.activeElement?.blur(); }); await p.waitForTimeout(500); }
      const res = await p.evaluate(() => {
        const f = document.querySelector('dialog[open].fenetre-portail');
        const cap = f.querySelector('.capsule-fenetre'); const r = cap.getBoundingClientRect();
        if (getComputedStyle(cap).opacity === '0' || !r.width) return { capsule: 'invisible' };
        const touches = [...f.querySelectorAll('button, a[href], input, select, [role="button"], [tabindex="0"]')]
          .filter((n) => !n.closest('.commandes-flottantes') && n.getClientRects().length)
          .map((n) => { const b = n.getBoundingClientRect(); const x = b.left + b.width / 2, y = b.top + b.height / 2;
            const dessus = document.elementFromPoint(x, y);
            return { n: (n.getAttribute('aria-label') || n.textContent || n.className).trim().slice(0, 30), x: Math.round(x), y: Math.round(y), masque: !!dessus?.closest('.commandes-flottantes') }; })
          .filter((t) => t.masque);
        return { capsule: [r.left, r.top, r.width, r.height].map(Math.round).join(','), touches };
      });
      const contexte = `${l}×${h} ${agrandie ? 'agrandie' : 'fenêtre'} ${nom}`;
      console.log(contexte, JSON.stringify(res));
      for (const t of res.touches ?? []) masques.push(`${contexte} : « ${t.n} » sous la capsule`);
    }
    await ctx.close();
  }
} finally {
  await nav.close();
  await app.arreterModules?.();
  await new Promise((ok) => app.admin.close(ok));
  await rm(donnees, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
assert.deepEqual(masques, [], 'boutons masqués par la capsule');
console.log('Capsule de fenêtre : aucun bouton masqué.');
process.exit(0);
