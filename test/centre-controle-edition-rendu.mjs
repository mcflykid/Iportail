// Recette du Centre de contrôle personnalisable (maquette validée le 8 décembre 2026), Chromium et WebKit, données fictives :
// entrée par « + », clic droit ou appui long ; retrait, taille, déplacement au clavier et à la souris ; feuille d'ajout ;
// OK garde la disposition dans le navigateur, Annuler, Échap et Rétablir reviennent ; une valeur hostile est ignorée.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from '../server/index.js';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Centre de contrôle personnalisable', { playwright: true });

const { chromium, webkit } = PLAYWRIGHT;
const CLE = 'iportail-centre-controle';
const CAPTURES = process.env.CAPTURES_CENTRE; // dossier facultatif, hors dépôt, pour la revue visuelle
const dossierDonnees = await mkdtemp(join(tmpdir(), 'iportail-centre-edition-'));
let code;
const application = creerApplication({
  role: 'unique', dossierDonnees, env: { EXIGER_2FA: '0' },
  sources: {}, sourcesPrivees: { lire: async () => ({}) },
  journal(texte) { code ??= /15 minutes\) : (\S+)/.exec(texte)?.[1]; },
});
const serveur = application.admin;

try {
  assert.ok((await application.auth.installer(code, randomBytes(24).toString('hex'), 'recette')).ok);
  serveur.listen(0, '127.0.0.1');
  await once(serveur, 'listening');
  const origine = 'http://127.0.0.1:' + serveur.address().port;
  const session = { name: application.auth.nomCookie, value: application.auth.creerSession().jeton, url: origine, httpOnly: true };
  if (CAPTURES) await mkdir(CAPTURES, { recursive: true });

  for (const moteur of [chromium, webkit]) {
    const navigateur = await moteur.launch();
    try {
      const contexte = await navigateur.newContext({ viewport: { width: 1194, height: 834 }, colorScheme: 'light', reducedMotion: 'reduce' });
      await contexte.addCookies([session]);
      await contexte.route('**/*', route => new URL(route.request().url()).origin === origine ? route.continue() : route.abort());
      const page = await contexte.newPage();
      page.setDefaultTimeout(8000);
      const erreurs = [];
      page.on('pageerror', e => erreurs.push(e.message));
      const centre = page.locator('#centre-controle');
      const ouvrirCentre = async () => { await page.locator('#bouton-centre-controle').click(); await centre.waitFor(); };
      const fermerCentre = async () => { await page.keyboard.press('Escape'); await centre.waitFor({ state: 'detached' }); };
      const ordreAffiche = () => centre.locator('.cc-grille > [data-tuile]').evaluateAll(n => n.map(x => x.dataset.tuile));
      const ordreEdition = () => centre.locator('.cc-grille > .cc-case').evaluateAll(n => n.map(x => `${x.dataset.cle}:${x.dataset.taille}`));
      const enEdition = () => centre.evaluate(c => c.classList.contains('cc-edition'));
      const stocke = () => page.evaluate(cle => localStorage.getItem(cle), CLE);

      // Valeur hostile ou périmée : ignorée, sans rien injecter, et le Centre garde son ordre par défaut.
      await page.goto(origine);
      await page.locator('body.session-ouverte').waitFor({ state: 'attached' });
      await ouvrirCentre();
      const parDefaut = await ordreAffiche();
      assert.ok(parDefaut.length >= 3, 'au moins trois tuiles à personnaliser');
      await fermerCentre();
      await page.evaluate(cle => localStorage.setItem(cle, JSON.stringify({ version: 1, tuiles: [
        { cle: '<img src=x onerror=alert(1)>', taille: '1x1' }, { cle: '__proto__', taille: '1x1' }, { cle: 'theme', taille: '9x9' },
      ] })), CLE);
      await ouvrirCentre();
      assert.deepEqual(await ordreAffiche(), parDefaut, 'une disposition sans tuile valide est ignorée');
      assert.equal(await centre.locator('img').count(), 0);
      await fermerCentre();
      await page.evaluate(cle => localStorage.setItem(cle, '{"version":1,"tuiles":'), CLE);
      await ouvrirCentre();
      assert.deepEqual(await ordreAffiche(), parDefaut, 'un texte illisible laisse la disposition par défaut');
      await fermerCentre();
      await page.evaluate(cle => localStorage.removeItem(cle), CLE);

      // « + » : entrée en modification et feuille d'ajout ; tout est déjà là, rien à ajouter.
      await ouvrirCentre();
      await centre.locator('.cc-plus').click();
      assert.deepEqual(erreurs, []);
      assert.ok(await enEdition());
      const feuille = centre.locator('.cc-feuille');
      await feuille.waitFor();
      assert.equal(await feuille.locator('.cc-ajouter:not(:disabled)').count(), 0, 'chaque tuile disponible est déjà dans le Centre');
      await feuille.getByRole('button', { name: 'OK' }).click();
      await feuille.waitFor({ state: 'hidden' });
      assert.ok(await centre.isVisible(), 'fermer la feuille laisse le Centre ouvert');
      assert.ok(await centre.locator('.cc-plus').evaluate(b => b === document.activeElement), 'focus rendu au bouton « + »');
      // Pendant la modification, le contenu des tuiles est inerte.
      assert.equal(await centre.locator('.cc-case > .cc-tuile').evaluateAll(n => n.every(x => x.inert)), true);

      // Retirer, changer de taille, déplacer au clavier.
      const debut = await ordreEdition();
      const [retiree] = debut[0].split(':');
      await centre.locator('.cc-case').first().locator('.cc-moins').click();
      assert.deepEqual(await ordreEdition(), debut.slice(1));
      const avecPoignee = centre.locator('.cc-case:has(.cc-poignee)').first();
      const clePoignee = await avecPoignee.getAttribute('data-cle');
      const tailleAvant = await avecPoignee.getAttribute('data-taille');
      await avecPoignee.locator('.cc-poignee').click();
      const tailleApres = await centre.locator(`.cc-case[data-cle="${clePoignee}"]`).getAttribute('data-taille');
      assert.notEqual(tailleApres, tailleAvant, 'la poignée change la taille');
      const avantClavier = await ordreEdition();
      await centre.locator('.cc-case').first().focus();
      await page.keyboard.press('Space');
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('Escape');
      assert.deepEqual(await ordreEdition(), avantClavier, 'Échap annule le déplacement en cours sans quitter la modification');
      assert.ok(await enEdition());
      await page.keyboard.press('Space');
      await page.keyboard.press('ArrowRight');
      await page.keyboard.press('Space');
      const apresClavier = await ordreEdition();
      assert.deepEqual(apresClavier, [avantClavier[1], avantClavier[0], ...avantClavier.slice(2)]);
      assert.ok(await centre.locator(`.cc-case[data-cle="${avantClavier[0].split(':')[0]}"]`).evaluate(c => c === document.activeElement),
        'le focus suit la tuile déplacée');

      // Glisser à la souris : la dernière tuile prend la place de la première.
      const cases = centre.locator('.cc-case');
      const source = await cases.last().boundingBox(), cible = await cases.first().boundingBox();
      const derniere = (await ordreEdition()).at(-1);
      await page.mouse.move(source.x + source.width / 2, source.y + source.height / 2);
      await page.mouse.down();
      for (let i = 1; i <= 8; i++) {
        await page.mouse.move(source.x + source.width / 2 + (cible.x + 10 - source.x - source.width / 2) * i / 8,
          source.y + source.height / 2 + (cible.y + 10 - source.y - source.height / 2) * i / 8);
      }
      await page.mouse.up();
      assert.equal((await ordreEdition())[0], derniere, 'le glissement réorganise la grille');
      assert.ok(await enEdition(), 'le glissement ne quitte pas la modification');

      // Ajouter la tuile retirée depuis la feuille : elle revient en fin de grille.
      await centre.locator('.cc-plus').click();
      await feuille.waitFor();
      await feuille.locator('.cc-recherche').fill('zzz');
      assert.equal(await feuille.locator('.cc-vide').count(), 1);
      await feuille.locator('.cc-recherche').fill('');
      await feuille.locator(`[data-ajout="${retiree}"]`).click();
      assert.equal(await feuille.locator(`[data-ajout="${retiree}"]`).isDisabled(), true);
      // Un appui sur le voile ferme la feuille seule : le Centre reste ouvert, toujours en modification.
      await page.mouse.click(3, page.viewportSize().height - 3);
      await feuille.waitFor({ state: 'hidden' });
      assert.ok(await centre.isVisible(), 'le voile de la feuille ne ferme pas le Centre');
      assert.ok(await enEdition());
      const finale = await ordreEdition();
      assert.equal(finale.at(-1).split(':')[0], retiree);

      // OK : la disposition est gardée sur cet appareil, puis relue à la réouverture.
      await centre.getByRole('button', { name: 'OK', exact: true }).click();
      assert.equal(await enEdition(), false);
      const enregistree = JSON.parse(await stocke());
      assert.deepEqual(enregistree, { version: 1, tuiles: finale.map(t => { const [cle, taille] = t.split(':'); return { cle, taille }; }) });
      assert.deepEqual(await ordreAffiche(), finale.map(t => t.split(':')[0]));
      await fermerCentre();
      await page.reload();
      await page.locator('body.session-ouverte').waitFor({ state: 'attached' });
      await ouvrirCentre();
      assert.deepEqual(await ordreAffiche(), finale.map(t => t.split(':')[0]), 'disposition relue après rechargement');

      // Clic droit puis Annuler, et Échap : rien ne change, le Centre reste ouvert.
      for (const sortie of ['Annuler', 'Escape']) {
        await centre.locator('.cc-panneau').click({ button: 'right', position: { x: 12, y: 60 } });
        assert.ok(await enEdition(), 'le clic droit entre en modification');
        await centre.locator('.cc-case').first().locator('.cc-moins').click();
        if (sortie === 'Escape') await page.keyboard.press('Escape');
        else await centre.getByRole('button', { name: 'Annuler' }).click();
        assert.equal(await enEdition(), false);
        assert.ok(await centre.isVisible());
        assert.deepEqual(await ordreAffiche(), finale.map(t => t.split(':')[0]), `${sortie} revient à la disposition gardée`);
        assert.deepEqual(JSON.parse(await stocke()), enregistree);
      }

      // Rétablir puis OK : la personnalisation est effacée.
      await centre.locator('.cc-plus').click();
      await page.keyboard.press('Escape');
      await centre.getByRole('button', { name: 'Rétablir la disposition par défaut' }).click();
      await centre.getByRole('button', { name: 'OK', exact: true }).click();
      assert.equal(await stocke(), null, 'Rétablir puis OK efface la clé');
      assert.deepEqual(await ordreAffiche(), parDefaut);
      await fermerCentre();

      // Formats téléphone, tablette et bureau, en clair et en sombre : rien ne déborde, cibles de 44 points.
      for (const viewport of [{ width: 390, height: 844 }, { width: 820, height: 1180 }, { width: 1440, height: 900 }]) {
        await page.setViewportSize(viewport);
        for (const colorScheme of ['light', 'dark']) {
          await page.emulateMedia({ colorScheme });
          await ouvrirCentre();
          await centre.locator('.cc-plus').click();
          await centre.locator('.cc-feuille').waitFor();
          if (CAPTURES) await page.screenshot({ path: join(CAPTURES, `${moteur.name()}-${viewport.width}-${colorScheme}-feuille.png`) });
          await page.keyboard.press('Escape');
          await centre.locator('.cc-feuille').waitFor({ state: 'hidden' });
          const mesure = await centre.evaluate(c => {
            const p = c.querySelector('.cc-panneau');
            const cibles = [...c.querySelectorAll('.cc-barre button:not([hidden]), .cc-moins, .cc-poignee')].map(b => b.getBoundingClientRect());
            const barre = [...c.querySelectorAll('.cc-barre button:not([hidden])')].map(b => b.getBoundingClientRect());
            return { deborde: p.scrollWidth > p.clientWidth + 1, petite: Math.min(...cibles.map(r => Math.min(r.width, r.height))),
              horsEcran: barre.some(r => r.left < 0 || r.right > innerWidth || r.top < 0) };
          });
          assert.equal(mesure.deborde, false, `${viewport.width} ${colorScheme} : pas de débordement horizontal`);
          assert.ok(mesure.petite >= 43.5, `${viewport.width} ${colorScheme} : cible de ${mesure.petite} px`);
          assert.equal(mesure.horsEcran, false, `${viewport.width} ${colorScheme} : barre visible`);
          if (CAPTURES) await page.screenshot({ path: join(CAPTURES, `${moteur.name()}-${viewport.width}-${colorScheme}.png`) });
          await centre.getByRole('button', { name: 'Annuler' }).click();
          await fermerCentre();
        }
      }
      assert.equal(await stocke(), null, 'parcourir les formats n’enregistre rien');
      assert.deepEqual(erreurs, []);
      await contexte.close();

      // Appui long au doigt sur une tuile : entrée en modification, sans déclencher la tuile.
      const tactile = await navigateur.newContext({ viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: moteur !== webkit });
      await tactile.addCookies([session]);
      await tactile.route('**/*', route => new URL(route.request().url()).origin === origine ? route.continue() : route.abort());
      const tablette = await tactile.newPage();
      await tablette.goto(origine);
      await tablette.locator('#bouton-centre-controle').tap();
      const panneau = tablette.locator('#centre-controle');
      await panneau.waitFor();
      // Le premier chargement redessine toute la grille : on attend sa fin pour que la tuile visée reste dans la page.
      await panneau.locator('.cc-maj').filter({ hasText: /^Mis à jour à / }).waitFor({ state: 'attached' });
      await panneau.locator('[data-tuile="theme"]').evaluate(t => {
        const r = t.getBoundingClientRect();
        t.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true, pointerId: 7, pointerType: 'touch',
          button: 0, clientX: r.left + 10, clientY: r.top + 10 }));
      });
      await tablette.locator('#centre-controle.cc-edition').waitFor();
      await tablette.evaluate(() => document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, isPrimary: true, pointerId: 7, pointerType: 'touch' })));
      assert.equal(await tablette.evaluate(cle => localStorage.getItem(cle), CLE), null, 'l’appui long n’enregistre rien');
      await panneau.getByRole('button', { name: 'Annuler' }).tap();
      assert.equal(await panneau.evaluate(c => c.classList.contains('cc-edition')), false);
      await tactile.close();
      console.log(moteur.name(), navigateur.version(), 'Centre de contrôle personnalisable vérifié');
    } finally { await navigateur.close(); }
  }
} finally {
  if (serveur.listening) await new Promise(resolve => serveur.close(resolve));
  await rm(dossierDonnees, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
