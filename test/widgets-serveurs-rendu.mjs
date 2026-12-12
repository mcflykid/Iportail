// Recette manuelle avec une installation Playwright déjà présente hors du dépôt.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { creerApplication } from './serveur-fixture.mjs';
import { NOMS_SERVEURS, VARIANTES_WIDGETS } from '../web/public/widgets-variantes.js';
import { creerSourcesPrivees } from '../server/prive/sources/index.js';
import { exigerNavigateur, argumentsChromium } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { playwright: PLAYWRIGHT } = await exigerNavigateur('Widgets des serveurs', { playwright: true });

const moteur = process.env.PLAYWRIGHT_BROWSER ?? 'chromium';
const { [moteur]: navigateurPlaywright } = PLAYWRIGHT;
const dossier = await mkdtemp(join(tmpdir(), 'nexus-127-donnees-'));
const images = await mkdtemp(join(tmpdir(), 'nexus-127-captures-'));
const utilisateur = 'recette-widgets';
const motDePasse = randomBytes(24).toString('hex');
let application, code;

async function ecouter(serveur) {
  serveur.listen(0, '127.0.0.1');
  await once(serveur, 'listening');
  return `http://127.0.0.1:${serveur.address().port}`;
}

const d = JSON.parse(await readFile(new URL('./exemples/catalogue.json', import.meta.url), 'utf8'));
d.reglages.apparence = 'automatique';
d.reglages.apparenceAuto = { mode: 'systeme' };
d.reglages.aujourdhui = [];
d.widgets = {};
d.piles = {};
d.pages = [{ id: 'public', elements: [] }];

const variantes = VARIANTES_WIDGETS['prive-appareil'];
const emplacements = {
  synology: [[0, 0, 4, 2], [0, 2, 4, 4], [4, 0, 6, 4], [4, 4, 4, 2]],
  freebox: [[0, 0, 4, 4], [4, 0, 4, 2], [4, 2, 4, 2], [0, 4, 2, 2]],
};
for (const machine of ['synology', 'freebox']) {
  const elements = Object.entries(variantes).filter(([, v]) => v.appareil === machine).map(([variante, v], i) => {
    const [col, lig, w, h] = emplacements[machine][i];
    d.widgets[variante] = { type: 'prive-appareil', label: v.nom, config: { appareil: machine, variante } };
    return { type: 'widget', id: variante, col, lig, w, h };
  });
  d.pages.push({ id: machine, prive: true, elements });
}
await writeFile(join(dossier, 'disposition.json'), JSON.stringify(d));

const m = (libelle, valeur, unite) => ({ libelle, valeur, unite });
const section = (titre, ...mesures) => ({ titre, mesures });
const date = Date.now();
const disques = (n) => Array.from({ length: n }, (_, i) => ({
  position: i + 1, modele: 'Disque SATA', etat: i === 2 ? 'attention' : 'ok', temperature: 33 + i,
}));
const commun = [m('Processeur', 25, '%'), m('RAM', 48, '%'), m('En service', 180_000, 's'),
  m('Démarrage', date - 180_000_000, 'date')];
const cartes = {
  synology: { mesures: [...commun, m('Temp. NAS', 41, '°C'), m('RAID', 'Dégradé')], disques: disques(8),
    sections: [section('Conseiller de sécurité', m('État', 'À surveiller'), m('Alertes', 2)), section('Mises à jour DSM', m('État', 'Disponible'))],
    volumes: [{ position: 1, utilise: 19.37e12, libre: 1.63e12, total: 21e12, etat: 'attention', raid: 'RAID 6', reconstruction: 36 }] },
  freebox: { mesures: [m('Débit ↓', 3_700_000, 'o/s'), m('Débit ↑', 420_000, 'o/s'), m('Manqués', 0), m('Démarrage', date - 180_000_000, 'date')],
    sections: [
      section('Températures', ...['CP maître', 'CPU AP', 'CP esclave', 'Sonde 1', 'Sonde 2', 'Sonde 3'].map((nom, i) => m(nom, 42 + i, '°C'))),
      section('Ventilation', m('Ventilo 1', 975, 'tr/min'), m('Ventilo 2', 0, 'tr/min')),
      section('Disque', m('Libre (o)', 770e9, 'o'), m('Temp. HDD', 43, '°C')),
      section('Appareils', m('En ligne', 11), m('Wi-Fi', 7), m('Ethernet', 4)),
    ] },
};
cartes.synology.disques[1].smart = { etat: 'ok', vieRestante: 79, secteursRealloues: 0 };

const points = (v, amplitude) => Array.from({ length: 25 }, (_, i) => ({ date: date - (24 - i) * 120_000,
  valeurs: [v + amplitude * Math.sin(i * .9), v * .4 + amplitude * .4 * Math.cos(i * .7)] }));
const series = (noms, unite) => noms.map((nom) => ({ nom, unite }));
const sourcesPrivees = creerSourcesPrivees({ env: {} });
const lire = sourcesPrivees.lire.bind(sourcesPrivees);
sourcesPrivees.lire = (nom, arg) => {
  if (nom === 'serveur') return cartes[arg];
  if (nom === 'service' && arg === 'freebox') {
    return { valeurs: [m('Historique des débits', points(3_000_000, 1_000_000))] };
  }
  return lire(nom, arg);
};
application = creerApplication({
  dossierDonnees: dossier, sourcesPrivees, env: { DEV: '1', EXIGER_2FA: '0' },
  journal(message) { code ??= message.match(/Code d'installation .* : ([A-Z0-9-]+)$/)?.[1]; },
});
assert.ok((await application.auth.installer(code, motDePasse, utilisateur)).ok);
application.supervision.lire = (nom) => nom === 'temperatures'
  ? { series: series(['Disque SATA', 'Processeur'], '°C'), points: points(55, 14) }
  : { series: series(['Réception', 'Émission'], 'o/s'), points: points(3_000_000, 1_000_000) };

const [origine, publicOrigine] = await Promise.all([ecouter(application.admin), ecouter(application.publique)]);
const taillesRecette = process.env.WIDGETS_VUEPORT === '430' ? [[430, 932]]
  : process.env.WIDGETS_VUEPORT === '1280' ? [[1280, 800]]
  : [[1280, 800], [1920, 1080], [1080, 1920], [430, 932]];
try {
  for (const [width, height] of taillesRecette) {
    for (const colorScheme of ['light', 'dark']) {
      const nom = width + 'x' + height + '-' + colorScheme;
      const navigateur = await navigateurPlaywright.launch(moteur === 'chromium' ? { args: argumentsChromium() } : {});
      let page;
      try {
        const contexte = await navigateur.newContext({ viewport: { width, height }, colorScheme, reducedMotion: 'reduce', hasTouch: width === 430 });
        page = await contexte.newPage();
        await page.addLocatorHandler(page.locator('dialog.nouveautes-feuille[open]'),
          (feuille) => feuille.getByRole('button', { name: 'J’ai vu' }).click());
        page.setDefaultTimeout(7000);
        const erreurs = [];
        page.on('pageerror', (e) => erreurs.push(e.message));
        await page.route('**/*', (r) => [origine, publicOrigine].includes(new URL(r.request().url()).origin) ? r.continue() : r.abort());
        await page.goto(publicOrigine);
        assert.deepEqual(await page.evaluate(async () => {
          const d = await (await fetch('/api/disposition')).json();
          const codes = await Promise.all(['nexus', 'synology', 'freebox'].map(async (id) => (await fetch('/admin/api/prive/serveur/' + id)).status));
          return [Object.keys(d.widgets), codes];
        }), [[], [404, 404, 404]]);
        await page.goto(origine);
        assert.equal(await page.evaluate(async () => (await fetch('/admin/api/prive/serveur/nexus')).status), 401);
        assert.equal(await page.evaluate(async (data) => (await fetch('/admin/api/connexion', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
        })).status, { utilisateur, motDePasse }), 200);
        await page.evaluate(() => sessionStorage.setItem('nexus-privees', '1'));
        await page.goto(origine);
        await page.locator('body.session-ouverte').waitFor();
        assert.equal(await page.locator('body').evaluate((e) => e.classList.contains('sombre')), colorScheme === 'dark');
        let fondWidgetCommun;
        const cartesPage = {
          synology: ['RAID : Dégradé', 'RAID 6', 'Baie 1', 'Conseiller de sécurité'],
          freebox: ['Trafic · 1 h', 'CP esclave', 'Appels manqués', 'Ethernet'],
        };
        for (const [i, [machine, attentes]] of Object.entries(cartesPage).entries()) {
          const point = page.locator('#points button.point:not(.nouvelle)').nth(i + 1);
          if (width === 430) await point.tap();
          else await point.click();
          await page.waitForFunction((nom) => {
            const page = document.querySelector(`[data-page-id="${nom}"]`);
            return page && !page.inert && Math.abs(page.getBoundingClientRect().left) < 2;
          }, machine);
          const widgets = page.locator(`.serveur-variante[data-machine="${machine}"]`);
          for (const [j, attendu] of attentes.entries()) {
            const variante = Object.keys(variantes).filter((id) => variantes[id].appareil === machine)[j];
            const widget = widgets.and(page.locator(`[data-id="${variante}"]`));
            // Sur téléphone, la page défile : un widget hors écran ne charge ses données qu’une fois visible.
            await widget.evaluate((e) => e.scrollIntoView({ block: 'center' }));
            // La carte compacte peut replier une section sur téléphone.
            await widget.getByText(attendu, { exact: true }).first().waitFor({ state: width === 430 ? 'attached' : 'visible' });
            if (machine === 'synology' && variante === 'synology-disques') {
              const etatBaie = widget.locator('.serveur-baies button small').first();
              const couleurEtat = await etatBaie.evaluate((e) => getComputedStyle(e).color);
              const couleurTexte = await widget.evaluate((e) => getComputedStyle(e).color);
              assert.equal(couleurEtat, couleurTexte, 'l’état de baie doit garder le contraste du texte principal');
            }
            const couleur = await page.waitForFunction((id) => {
              const carte = document.querySelector(`.serveur-variante[data-id="${id}"]`);
              return carte && getComputedStyle(carte).backgroundColor;
            }, variante);
            const fondWidget = await couleur.jsonValue();
            await couleur.dispose();
            if (fondWidgetCommun === undefined) fondWidgetCommun = fondWidget;
            else assert.equal(fondWidget, fondWidgetCommun, 'les identités des machines ne doivent pas réintroduire des fonds colorés');
            assert.ok(await widget.locator('.serveur-corps').evaluate((e) => e.scrollWidth <= e.clientWidth + 1));
            // Mesurer la taille affichée après compensation du zoom de la grille.
            const tailleTitre = await widget.locator('h3').evaluate((e) => {
              const style = getComputedStyle(e);
              const zoom = (parseFloat(style.getPropertyValue('--zoom-page')) || 1) * (parseFloat(style.getPropertyValue('--zoom-el')) || 1);
              return parseFloat(style.fontSize) * Math.min(1, zoom);
            });
            assert.ok(Math.abs(tailleTitre - 12) < 0.05, 'titre du widget à 12 px, lu ' + tailleTitre);
            if (machine === 'freebox' && variante === 'freebox-thermique') {
              const dernier = widget.locator('.serveur-mesures dd').nth(5);
              await dernier.waitFor();
              const mesure = await dernier.evaluate((e) => {
                const corps = e.closest('.serveur-corps');
                const valeur = e.getBoundingClientRect(), limite = corps.getBoundingClientRect();
                return { texte: e.textContent.trim(), valeur: [valeur.top, valeur.bottom], limite: [limite.top, limite.bottom], hauteur: corps.clientHeight, defilement: corps.scrollHeight };
              });
              assert.equal(mesure.texte, '47 °C');
              assert.ok(mesure.valeur[1] <= mesure.limite[1] + 1, JSON.stringify(mesure));
              assert.ok(mesure.valeur[0] >= mesure.limite[0] - 1, JSON.stringify(mesure));
            }
          }
          if (machine === 'synology' && width !== 430) {
            const chassis = widgets.and(page.locator('[data-variante="synology-disques"]'));
            assert.equal(await chassis.locator('.serveur-baies > *').count(), 8);
            assert.equal(await chassis.getByText('Vie restante', { exact: true }).count(), 0);
            const baie = chassis.getByRole('button', { name: /^Baie 2 ·/ });
            await baie.evaluate((bouton) => bouton.focus({ preventScroll: true }));
            await page.keyboard.press('Enter');
            await chassis.getByText('Vie restante', { exact: true }).waitFor();
            assert.equal(await baie.getAttribute('aria-pressed'), 'true');
            assert.equal(await chassis.getByText('79 %', { exact: true }).count(), 1);
          }
          await page.screenshot({ animations: 'disabled', path: join(images, nom + '-' + machine + '.png') });
        }
        if (width === 1920 && colorScheme === 'light') {
          await page.locator('#points button.point:not(.nouvelle)').nth(1).click();
          await page.locator('#cadenas').click();
          const barre = page.locator('#barre');
          await barre.getByRole('button', { name: 'Modifier l’écran d’accueil', exact: true }).click();
          await page.locator('#menu-personnaliser').getByRole('button', { name: 'Ajouter un widget', exact: true }).click();
          const panneau = page.locator('#panneau');
          const actif = panneau.locator('.galerie-slide[aria-hidden="false"]');
          for (const [machine, titre] of Object.entries(NOMS_SERVEURS).filter(([id]) => id !== 'nexus')) {
            const nomEchappe = titre.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            await panneau.getByRole('button', { name: new RegExp('^' + nomEchappe + ' : \\d+ widgets$') }).click();
            // Le débit historique et le débit de la box ont le même titre. Les flèches changent de widget.
            if (machine === 'freebox') {
              assert.equal(await actif.locator('.galerie-nom').textContent(), 'Freebox - Débits');
              await panneau.getByRole('button', { name: 'Widget suivant' }).click();
            }
            let premier = true;
            for (const [id, v] of Object.entries(variantes).filter(([, fiche]) => fiche.appareil === machine)) {
              if (!premier) await panneau.getByRole('button', { name: 'Widget suivant' }).click();
              premier = false;
              const apercu = actif.locator(`[data-variante="${id}"]`);
              await apercu.locator('.serveur-corps > :first-child').first().waitFor();
              assert.equal(await actif.locator('.galerie-nom').textContent(), titre + ' - ' + v.nom);
              assert.equal(await apercu.getByText('Chargement…', { exact: true }).count(), 0);
              const tailles = panneau.locator('.galerie-points button');
              for (const [index, [w, h]] of v.tailles.entries()) {
                if (v.tailles.length > 1) await tailles.nth(index).click();
                else assert.equal(await tailles.count(), 0);
                const format = w === 2 ? 'petit' : w === 6 ? 'large' : h >= 4 ? 'grand' : 'moyen';
                await page.waitForFunction(({ id, format }) =>
                  document.querySelector(`#panneau .galerie-slide[aria-hidden="false"] [data-variante="${id}"]`)?.getAttribute('data-format') === format,
                { id, format });
                assert.equal(await apercu.getAttribute('data-format'), format);
              }
            }
          }
          await panneau.getByRole('button', { name: new RegExp('^' + NOMS_SERVEURS.synology + ' : \\d+ widgets$') }).click();
          await panneau.getByRole('button', { name: 'Ajouter le widget', exact: true }).click();
          await panneau.getByText('Ajouté à la page.').waitFor();
          await panneau.getByRole('button', { name: 'Fermer', exact: true }).click();
          const ajoute = page.locator('[data-page-id="synology"] .serveur-variante[data-variante="synology-resume"]:not([data-id="synology-resume"])');
          await ajoute.waitFor();
          const id = await ajoute.getAttribute('data-id');
          await ajoute.press('Enter');
          await panneau.getByRole('radiogroup', { name: 'Variante du widget' }).getByRole('radio', { name: 'Santé', exact: true }).click();
          await page.locator(`[data-id="${id}"][data-variante="synology-sante"]`).waitFor();
          await page.keyboard.press('Escape');
          await panneau.waitFor({ state: 'hidden' });
          await barre.getByRole('button', { name: 'Terminé', exact: true }).click();
          await page.waitForFunction(async (id) => {
            const r = await fetch('/admin/api/disposition');
            if (!r.ok) return false;
            const d = await r.json();
            const e = d.pages?.find((p) => p.id === 'synology')?.elements.find((e) => e.id === id);
            return e?.w === 4 && e?.h === 2 && d.widgets[id].config.variante === 'synology-sante';
          }, id);
        }
        assert.deepEqual(erreurs, []);
        console.log(nom + ' vérifié');
      } finally {
        try { await page?.unrouteAll({ behavior: 'ignoreErrors' }); }
        finally { await navigateur.close(); }
      }
    }
  }
} finally {
  application.admin.close();
  application.publique.close();
}
console.log('Captures ' + images);
