// Recette navigateur NetGear sur l'index réel ; styles de banc externes pour respecter la CSP.
// Lancer avec PLAYWRIGHT_MODULE=/chemin/playwright/index.mjs et CHROMIUM_BIN=/chemin/chromium.
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { creerApplication } from './serveur-fixture.mjs';
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { chromium: CHROMIUM, playwright: PLAYWRIGHT } = await exigerNavigateur('Widget Netgear', { chromium: true, playwright: true });

const { chromium } = PLAYWRIGHT;
const CHROMIUM_BIN = CHROMIUM;
const donnees = await mkdtemp(join(tmpdir(), 'iportail-netgear-rendu-'));
const application = creerApplication({ role: 'tout', dossierDonnees: donnees, env: { DEV: '1', EXIGER_2FA: '0' }, journal() {} });
await new Promise((resolve) => application.admin.listen(0, '127.0.0.1', resolve));
const origine = 'http://127.0.0.1:' + application.admin.address().port;
const navigateur = await chromium.launch({ executablePath: CHROMIUM_BIN });
const feuille = `
#netgear-essai{position:fixed;inset:20px auto auto 20px;z-index:9999}
#netgear-essai[data-format='petit'] .carte{width:172px;height:172px;box-sizing:border-box}
#netgear-essai[data-format='moyen'] .carte{width:364px;height:172px;box-sizing:border-box}
`;

try {
  for (const [largeur, hauteur, sombre] of [[1280, 800, false], [1280, 800, true], [430, 932, false], [430, 932, true]]) {
    for (const format of ['petit', 'moyen']) for (const etatAttendu of ['ok', 'inconnu', 'indisponible']) {
    const contexte = await navigateur.newContext({ viewport: { width: largeur, height: hauteur }, colorScheme: sombre ? 'dark' : 'light' });
    const page = await contexte.newPage();
    await page.route('**/admin/api/prive/appareil/netgear', (route) => {
      const donnees = etatAttendu === 'ok' ? { etat: 'ok', ms: 72 } : { etat: etatAttendu, ms: null };
      return route.fulfill({ json: donnees });
    });
    await page.route('**/banc/netgear.css', (route) => route.fulfill({ contentType: 'text/css', body: feuille }));
    await page.goto(origine, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.body.classList.contains('pret'));
    const valeurs = await page.evaluate(async ({ sombre, format }) => {
      document.body.classList.add('session-ouverte');
      document.body.classList.toggle('sombre', sombre);
      document.body.dataset.icones = sombre ? 'sombre' : 'clair';
      const styles = document.createElement('link');
      styles.rel = 'stylesheet'; styles.href = '/banc/netgear.css';
      await new Promise((resolve, reject) => { styles.onload = resolve; styles.onerror = reject; document.head.append(styles); });
      const cadre = document.createElement('div'); cadre.id = 'netgear-essai'; document.body.append(cadre);
      cadre.dataset.format = format;
      const { fabriquerWidget, definirApps } = await import('/app/widgets.js');
      definirApps({}, true);
      cadre.append(fabriquerWidget({ type: 'prive-appareil', label: 'NetGear GS308E', config: { appareil: 'netgear' } },
        { w: format === 'petit' ? 2 : 4, h: 2 }));
      await new Promise((resolve) => setTimeout(resolve, 250));
      return [...cadre.querySelectorAll('.appareil-simple')].map((widget) => {
        const etat = widget.querySelector('.appareil-simple-etat');
        const a = etat.getBoundingClientRect(), b = widget.getBoundingClientRect(), style = getComputedStyle(etat);
        return { texte: etat.textContent, gauche: a.left, droite: a.right, haut: a.top, bas: a.bottom,
          carte: { gauche: b.left, droite: b.right, haut: b.top, bas: b.bottom }, largeur: style.width,
          hauteur: style.height, fond: style.backgroundColor, blanc: style.whiteSpace, couleur: style.color,
          couleurCarte: getComputedStyle(widget).color,
          scroll: etat.scrollWidth, client: etat.clientWidth, largeurCarte: b.width, hauteurCarte: b.height };
      });
    }, { sombre, format });
    assert.equal(valeurs.length, 1);
    assert.equal(valeurs[0].texte, etatAttendu === 'ok' ? 'En ligne · 72 ms' : 'État inconnu');
    const v = valeurs[0];
    assert.ok(v.gauche >= v.carte.gauche && v.droite <= v.carte.droite, JSON.stringify(v));
    assert.ok(v.haut >= v.carte.haut && v.bas <= v.carte.bas, JSON.stringify(v));
    assert.ok(v.client > 8, JSON.stringify(v));
    assert.ok(v.scroll <= v.client + 1, JSON.stringify(v));
    assert.equal(v.blanc, 'normal');
    assert.equal(v.fond, 'rgba(0, 0, 0, 0)');
    assert.equal(v.couleur, v.couleurCarte);
    assert.ok(v.carte.droite <= largeur && v.carte.bas <= hauteur, JSON.stringify(v));
    assert.ok(v.largeurCarte <= (format === 'petit' ? 172 : 364));
    assert.ok(v.hauteurCarte <= 172);
    assert.ok(Math.abs(v.largeurCarte / v.hauteurCarte - (format === 'petit' ? 1 : 364 / 172)) < .02);
    await page.screenshot({ path: join(donnees, `${largeur}x${hauteur}-${sombre ? 'sombre' : 'clair'}-${format}-${etatAttendu}.png`) });
    console.log(`${largeur}×${hauteur} ${sombre ? 'sombre' : 'clair'} ${format} ${etatAttendu} OK`);
    await contexte.close();
    }
  }
} finally {
  await navigateur.close();
  application.admin.closeAllConnections();
  await new Promise((resolve) => application.admin.close(resolve));
}
