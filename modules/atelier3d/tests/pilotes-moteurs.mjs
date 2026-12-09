// Pilote commun des recettes de rendu de l’Atelier 3D (#438).
// Avec Playwright (PLAYWRIGHT_MODULE, fourni à la CI par .github/actions/navigateurs), les recettes tournent sous
// Chromium et WebKit, le moteur de Safari. Sans Playwright, elles gardent le pilotage direct de Chromium.
// ATELIER3D_MOTEURS (« chromium,webkit » par défaut) restreint les moteurs ; un seul navigateur est ouvert à la fois.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ouvrirChromium } from '../../../outils/banc/chromium.mjs';
import { chargerPlaywright, chromiumPourTests } from '../../../outils/navigateur.mjs';

const FUSEAU = 'Europe/Paris';
const TOUCHES = { Enter: ['Enter', 13, '\r'], Escape: ['Escape', 27], Tab: ['Tab', 9] };

// Même forme de message dans les deux pilotes : adresses locales réduites à leur chemin, adresses externes masquées.
function noteur(origine, erreurs) {
  return (texte) => erreurs.add(String(texte).replace(/https?:\/\/[^\s)]+/g,
    (v) => v.startsWith(origine) ? v.slice(origine.length).split('?')[0] : '[adresse externe]').slice(0, 220));
}

function piloteCdp(chemin) {
  return { moteur: 'chromium', async ouvrir(origine, { cookie, dossier }) {
    const n = await ouvrirChromium(chemin, join(dossier, 'chromium'), origine);
    await n.appeler('Network.setCookie', { ...cookie, url: origine, httpOnly: true });
    await n.appeler('Emulation.setTimezoneOverride', { timezoneId: FUSEAU });
    // Chrome n’autorise à retenir Échap qu’après un geste réel ; la page doit aussi se croire au premier plan.
    await n.appeler('Emulation.setFocusEmulationEnabled', { enabled: true });
    let horlogeActive;
    const dimensionner = (width, height) => n.appeler('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    return {
      erreurs: n.erreurs, evaluer: n.evaluer, dimensionner,
      async page({ width, height, horloge }) {
        if (horlogeActive) await n.appeler('Page.removeScriptToEvaluateOnNewDocument', { identifier: horlogeActive });
        horlogeActive = horloge ? (await n.appeler('Page.addScriptToEvaluateOnNewDocument', { source: horloge })).identifier : undefined;
        await dimensionner(width, height);
        await n.appeler('Page.navigate', { url: origine + '/' });
      },
      async touche(nom) {
        const [code, windowsVirtualKeyCode, text] = TOUCHES[nom];
        for (const type of ['keyDown', 'keyUp']) {
          await n.appeler('Input.dispatchKeyEvent', { type, key: nom, code, windowsVirtualKeyCode, ...(type === 'keyDown' && text && { text }) });
        }
      },
      // Vrai geste de souris (appui puis relâchement) : déclenche aussi les événements pointer.
      async cliquer(x, y) {
        for (const type of ['mousePressed', 'mouseReleased']) {
          await n.appeler('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
        }
      },
      async capture(fichier) {
        const { data } = await n.appeler('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
        await writeFile(fichier, Buffer.from(data, 'base64'));
      },
      fermer: () => n.fermer(),
    };
  } };
}

function pilotePlaywright(playwright, moteur) {
  return { moteur, async ouvrir(origine, { cookie }) {
    const navigateur = await playwright[moteur].launch(moteur === 'chromium' && process.env.CHROMIUM_BIN
      ? { executablePath: process.env.CHROMIUM_BIN } : {});
    const erreurs = new Set(), noter = noteur(origine, erreurs);
    let contexte, page;
    return {
      erreurs,
      evaluer: (expression) => page.evaluate(expression),
      dimensionner: (width, height) => page.setViewportSize({ width, height }),
      // Un contexte par format : la taille mobile et l’horloge figée s’appliquent dès le premier script de la page.
      async page({ width, height, horloge }) {
        await contexte?.close();
        contexte = await navigateur.newContext({ viewport: { width, height }, deviceScaleFactor: 1, isMobile: width < 600,
          timezoneId: FUSEAU, locale: 'fr-FR' });
        await contexte.addCookies([{ ...cookie, url: origine, httpOnly: true }]);
        await contexte.route('**/*', (route) => {
          const url = route.request().url();
          if (url.startsWith(origine + '/') || /^(data|blob):/.test(url)) return route.continue();
          noter('Requête externe bloquée');
          return route.abort('blockedbyclient');
        });
        if (horloge) await contexte.addInitScript({ content: horloge });
        page = await contexte.newPage();
        if (process.env.ATELIER3D_RALENTI && moteur === 'chromium') {
          await (await contexte.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.ATELIER3D_RALENTI) });
        }
        page.on('pageerror', (e) => noter(e.message));
        page.on('console', (m) => { if (m.type() === 'error') noter([m.text(), m.location()?.url].filter(Boolean).join(' · ')); });
        await page.goto(origine + '/');
      },
      touche: (nom) => page.keyboard.press(nom),
      cliquer: (x, y) => page.mouse.click(x, y),
      // Pour la capture, Playwright injecte une feuille de style que la CSP du portail refuse, à juste titre.
      // Seul ce refus, apparu pendant la capture, est retiré des erreurs de la page.
      async capture(fichier) {
        const avant = new Set(erreurs);
        await page.screenshot({ path: fichier, caret: 'initial' });
        for (const e of erreurs) if (!avant.has(e) && /^Refused to apply a stylesheet\b/.test(e)) erreurs.delete(e);
      },
      async fermer() { await contexte?.close(); await navigateur.close(); },
    };
  } };
}

// Liste des pilotes disponibles ; vide quand aucun navigateur n’est trouvé (le test est alors sauté, sauf en mode exigé).
// Échelle portrait de l’accueil ramenée à 1 (#863) : un accueil léger ne réduit pas l’interface.
export const imposerZoom = "for (const p of ['zoom', '--zoom-page']) document.documentElement.style.setProperty(p, '1'); getComputedStyle(document.documentElement).zoom";

export async function pilotesRendu() {
  const playwright = await chargerPlaywright();
  if (playwright) {
    const moteurs = (process.env.ATELIER3D_MOTEURS ?? 'chromium,webkit').split(',').map((m) => m.trim()).filter(Boolean);
    return moteurs.map((moteur) => pilotePlaywright(playwright, moteur));
  }
  const chemin = await chromiumPourTests();
  return chemin ? [piloteCdp(chemin)] : [];
}
