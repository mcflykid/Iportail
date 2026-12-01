// Barre d’app unique (décision du propriétaire, 1er décembre 2026) : 56 px, titre centré semi-gras de 17 px,
// actions en icônes à la couleur d’accent de l’app, chacune avec un libellé accessible et une infobulle.
// Le portail complet est ouvert en session réelle ; chaque app est ouverte comme depuis l’accueil.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as pause } from 'node:timers/promises';
import { creerApplication } from './serveur-fixture.mjs';
import { ouvrirChromium, trouverChromium } from '../outils/banc/chromium.mjs';

const chromium = await trouverChromium();
// Météo garde son ciel plein écran sans barre ; Atelier 3D suit sa propre passe (iportail-29).
const APPS = (process.env.BARRE_APPS?.split(',')) ?? ['horloge', 'calendrier', 'fichiers', 'maison', 'actualites', 'serveur', 'synology', 'freebox', 'xbox', 'playstation', 'appstore'];

// Apps dont l’identité vit dans une variable de module : l’accent du socle doit la reprendre (thème clair).
const ACCENTS = { xbox: 'rgb(50, 100, 29)', freebox: 'rgb(155, 61, 65)', serveur: 'rgb(67, 91, 104)' };

test('chaque app porte la barre d’app commune', { skip: !chromium }, async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'barre-app-rendu-'));
  const app = creerApplication({ dossierDonnees: dossier, role: 'prive', env: { SUPERVISION_ACTIVE: '0' }, journal() {} });
  let navigateur;
  await new Promise((ok) => app.admin.listen(0, '127.0.0.1', ok));
  t.after(async () => {
    await navigateur?.fermer();
    await app.arreterModules?.();
    await new Promise((ok) => { app.admin.close(ok); app.admin.closeAllConnections(); });
    await rm(dossier, { recursive: true, force: true });
  });
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  navigateur = await ouvrirChromium(chromium, join(dossier, 'chromium'), origine);
  const { appeler, evaluer } = navigateur;
  const session = app.auth.creerSession();
  await appeler('Network.setCookie', { name: app.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true });
  const attendre = async (expression, quoi) => {
    for (let i = 0; i < 150; i++) { if (await evaluer(expression)) return; await pause(40); }
    assert.fail('absent : ' + quoi);
  };
  for (const [width, height] of [[1440, 900], [820, 1180], [390, 844]]) {
    await appeler('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    for (const id of APPS) {
      await appeler('Page.navigate', { url: origine + '/' });
      // Les apps privées ne s’ouvrent qu’une fois la session reconnue.
      await attendre("document.readyState === 'complete' && document.body?.classList.contains('pret') && document.body.classList.contains('session-ouverte')", 'portail prêt');
      await evaluer(`dispatchEvent(new CustomEvent('ouvrir-app-systeme', { detail: { id: ${JSON.stringify(id)} } }))`);
      await attendre("!!document.querySelector('dialog[open] .barre-fenetre')", `barre de ${id} (${width}×${height})`);
      await pause(400);
      const m = await evaluer(`(() => {
        const d = [...document.querySelectorAll('dialog[open]')].find((n) => n.querySelector('.barre-fenetre'));
        const b = d.querySelector('.barre-fenetre'), r = b.getBoundingClientRect(), sb = getComputedStyle(b);
        const visible = (n) => { const x = n.getBoundingClientRect(); return x.width > 0 && x.height > 0 && getComputedStyle(n).visibility !== 'hidden'; };
        const sonde = document.createElement('i'); sonde.style.color = 'var(--accent)'; b.append(sonde);
        const accent = getComputedStyle(sonde).color; sonde.remove();
        const titre = b.querySelector(':scope > .barre-app-titre');
        const st = titre && getComputedStyle(titre), rt = titre?.getBoundingClientRect();
        // Centre de la zone utile de la barre (hors marges réservées aux commandes de la fenêtre).
        const gauche = r.left + parseFloat(sb.paddingLeft), droite = r.right - parseFloat(sb.paddingRight);
        const actions = [...b.querySelectorAll(':scope > .barre-app-fin :is(button, a)')].filter(visible).map((a) => ({
          texte: a.textContent.trim(), icone: !!a.querySelector('svg'), nom: a.getAttribute('aria-label') ?? '', bulle: a.title,
          couleur: getComputedStyle(a).color }));
        // Hauteur de mise en page : la fenêtre peut être réduite à l’échelle sur tablette (transform).
        // Tout pictogramme seul de la barre (retour, options, actions) porte une infobulle égale à son libellé.
        const sansBulle = [...b.querySelectorAll('button, a')].filter(visible).filter((n) => !n.textContent.trim() && n.title !== (n.getAttribute('aria-label') ?? ''))
          .map((n) => n.getAttribute('aria-label') || n.outerHTML.slice(0, 60));
        return { sansBulle, app: b.classList.contains('barre-app'), hauteur: b.offsetHeight, accent, actions,
          titre: titre && { texte: titre.textContent.trim(), taille: st.fontSize, graisse: Number(st.fontWeight), visible: visible(titre),
            ecart: Math.round(rt.left + rt.width / 2 - (gauche + droite) / 2), coupe: titre.scrollWidth > titre.clientWidth + 1 },
          doubleTitre: !!d.querySelector('.horloge-titre') };
      })()`);
      const ou = `${id} ${width}×${height}`;
      assert.ok(m.app, `${ou} : barre d’app commune`);
      // Sur téléphone, le Calendrier peut passer sa recherche sous la barre.
      if (!(id === 'calendrier' && width < 600)) assert.equal(m.hauteur, 56, `${ou} : barre de 56 px ${JSON.stringify(m)}`);
      if (id !== 'calendrier') {
        assert.ok(m.titre?.visible, `${ou} : titre visible ${JSON.stringify(m)}`);
        assert.equal(m.titre.taille, '17px', `${ou} : titre de 17 px`);
        assert.ok(m.titre.graisse >= 600, `${ou} : titre semi-gras`);
        assert.ok(Math.abs(m.titre.ecart) <= 2, `${ou} : titre centré (écart ${m.titre.ecart} px)`);
        assert.equal(m.titre.coupe, false, `${ou} : titre entier`);
      }
      for (const a of m.actions) {
        assert.equal(a.texte, '', `${ou} : action en icône seule (« ${a.texte} »)`);
        assert.ok(a.icone, `${ou} : action avec pictogramme`);
        assert.ok(a.nom, `${ou} : libellé accessible`);
        assert.equal(a.bulle, a.nom, `${ou} : infobulle identique au libellé`);
        assert.equal(a.couleur, m.accent, `${ou} : « ${a.nom} » à la couleur d’accent`);
      }
      if (ACCENTS[id]) assert.equal(m.accent, ACCENTS[id], `${ou} : accent de l’app`);
      assert.deepEqual(m.sansBulle, [], `${ou} : infobulle sur chaque pictogramme`);
      assert.equal(m.doubleTitre, false, `${ou} : un seul titre`);
    }
  }
});
