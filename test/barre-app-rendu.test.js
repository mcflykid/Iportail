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
import { ouvrirChromium } from '../outils/banc/chromium.mjs';
import { chromiumPourTests } from '../outils/navigateur.mjs';

const chromium = await chromiumPourTests();
// Météo garde son ciel plein écran sans barre ; Atelier 3D suit sa propre passe (iportail-29).
const APPS = (process.env.BARRE_APPS?.split(',')) ?? ['horloge', 'calendrier', 'fichiers', 'maison', 'actualites', 'serveur', 'synology', 'freebox', 'xbox', 'playstation', 'appstore', 'airvpn'];

// Apps dont l’identité vit dans une variable de module : l’accent du socle doit la reprendre (thème clair).
// Variante à contrôle segmenté (comme iPadOS) : le segmenté occupe le centre à la place du titre ; sur téléphone, la recherche passe dessous.
// Apps dont le milieu de barre est un contrôle (segments, onglets) au lieu du titre. AirVPN garde une forme étroite :
// ses onglets passent en bas de la fenêtre, elle est donc aussi mesurée à 320 px.
const SEGMENTEES = new Set(['calendrier', 'appstore', 'airvpn', 'horloge']);
const SANS_FORME_ETROITE = new Set(['calendrier', 'appstore', 'horloge']);
// Accent attendu par thème (clair, sombre).
const ACCENTS = { xbox: ['rgb(50, 100, 29)', 'rgb(171, 223, 149)'], freebox: ['rgb(155, 61, 65)', 'rgb(255, 171, 177)'],
  serveur: ['rgb(67, 91, 104)', 'rgb(171, 208, 224)'], airvpn: ['rgb(22, 103, 168)', 'rgb(140, 203, 247)'] };

test('chaque app porte la barre d’app commune', { skip: !chromium }, async (t) => {
  const dossier = await mkdtemp(join(tmpdir(), 'barre-app-rendu-'));
  const app = creerApplication({ modulesActifs: APPS, dossierDonnees: dossier, role: 'prive', env: { SUPERVISION_ACTIVE: '0' }, journal() {} });
  let navigateur;
  await new Promise((ok) => app.admin.listen(0, '127.0.0.1', ok));
  t.after(async () => {
    await navigateur?.fermer();
    await app.arreterModules?.();
    await new Promise((ok) => { app.admin.close(ok); app.admin.closeAllConnections(); });
    await rm(dossier, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const origine = 'http://127.0.0.1:' + app.admin.address().port;
  navigateur = await ouvrirChromium(chromium, join(dossier, 'chromium'), origine);
  const { appeler, evaluer } = navigateur;
  const session = app.auth.creerSession();
  await appeler('Network.setCookie', { name: app.auth.nomCookie, value: session.jeton, url: origine, httpOnly: true });
  // Attentes de conditions, jamais de délais fixes : sous charge (suite en parallèle), la reprise de session et
  // l’ouverture animée des fenêtres peuvent être lentes. La limite (15 s) n’est qu’un plafond.
  const attendre = async (expression, quoi) => {
    for (let i = 0; i < 300; i++) { if (await evaluer(expression)) return; await pause(50); }
    assert.fail('absent : ' + quoi);
  };
  // Fenêtre stable avant la mesure : polices chargées et animations d’ouverture finies (boucles infinies exclues, 5 s au plus).
  const stabiliser = () => evaluer(`(async () => {
    const d = [...document.querySelectorAll('dialog[open]')].find((n) => n.querySelector('.barre-fenetre'));
    const finies = Promise.all([document.fonts.ready, ...(d?.getAnimations({ subtree: true }) ?? [])
      .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))]);
    await Promise.race([finies, new Promise((r) => setTimeout(r, 5000))]);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return true;
  })()`);
  // Quatrième cas : mode Fenêtres du bureau, fenêtre réduite à sa largeur minimale (320 px).
  // Le thème est imposé (et non celui du poste) : tous les formats en clair, le bureau aussi en sombre.
  for (const [width, height, etroite = false, theme = 'light'] of [[1440, 900], [820, 1180], [390, 844], [320, 700], [1440, 900, true], [1440, 900, false, 'dark']]) {
    await appeler('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
    await appeler('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    for (const id of APPS) {
      // Les variantes segmentées n’ont pas de forme étroite en fenêtre : leur recherche ne passe sous la barre que sur téléphone.
      if (etroite && SANS_FORME_ETROITE.has(id)) continue;
      await appeler('Page.navigate', { url: origine + '/' });
      await attendre("document.readyState === 'complete'", 'page chargée');
      await evaluer(`(() => { localStorage.clear(); if (${etroite}) { localStorage.setItem('nexus-ouverture-apps', 'fenetres');
        localStorage.setItem('nexus-fenetre-' + ${JSON.stringify(id)}, JSON.stringify({ x: 40, y: 40, w: 320, h: 640 })); } })()`);
      await appeler('Page.navigate', { url: origine + '/' });
      // Les apps privées ne s’ouvrent qu’une fois la session reconnue.
      await attendre("document.readyState === 'complete' && document.body?.classList.contains('pret') && document.body.classList.contains('session-ouverte')", 'portail prêt');
      await evaluer(`dispatchEvent(new CustomEvent('ouvrir-app-systeme', { detail: { id: ${JSON.stringify(id)} } }))`);
      await attendre("!!document.querySelector('dialog[open] .barre-fenetre')", `barre de ${id} (${width}×${height})`);
      // La transition depuis l’icône anime la racine du document, hors du dialogue.
      await attendre("!document.documentElement.classList.contains('transition-app')", `fin de la transition de ${id} (${width}×${height})`);
      await stabiliser();
      const m = await evaluer(`(() => {
        const d = [...document.querySelectorAll('dialog[open]')].find((n) => n.querySelector('.barre-fenetre'));
        const b = d.querySelector('.barre-fenetre'), r = b.getBoundingClientRect(), sb = getComputedStyle(b);
        const visible = (n) => { const x = n.getBoundingClientRect(); return x.width > 0 && x.height > 0 && getComputedStyle(n).visibility !== 'hidden'; };
        const sonde = document.createElement('i'); sonde.style.color = 'var(--accent)'; b.append(sonde);
        // Cible tactile du socle en pixels de mise en page (elle compense la réduction d’échelle de la page).
        const cible = document.createElement('i'); cible.style.cssText = 'display:block;position:absolute;inline-size:var(--cible-tactile, var(--cible))'; b.append(cible);
        const cibleTactile = cible.offsetWidth; cible.remove();
        const accent = getComputedStyle(sonde).color; sonde.remove();
        const titre = b.querySelector(':scope > .barre-app-titre');
        const st = titre && getComputedStyle(titre), rt = titre?.getBoundingClientRect();
        // Centre de la zone utile de la barre (hors marges réservées aux commandes de la fenêtre).
        const gauche = r.left + parseFloat(sb.paddingLeft), droite = r.right - parseFloat(sb.paddingRight);
        const actions = [...b.querySelectorAll(':scope > .barre-app-fin :is(button, a)')].filter(visible).map((a) => ({
          texte: a.textContent.trim(), icone: !!a.querySelector('svg'), nom: a.getAttribute('aria-label') ?? '', bulle: a.title,
          ecran: [Math.round(a.getBoundingClientRect().width), Math.round(a.getBoundingClientRect().height)],
          couleur: getComputedStyle(a).color }));
        // Hauteur de mise en page : la fenêtre peut être réduite à l’échelle sur tablette (transform).
        // Tout pictogramme seul de la barre (retour, options, actions) porte une infobulle égale à son libellé.
        const sansBulle = [...b.querySelectorAll('button, a')].filter(visible).filter((n) => !n.textContent.trim() && n.title !== (n.getAttribute('aria-label') ?? ''))
          .map((n) => n.getAttribute('aria-label') || n.outerHTML.slice(0, 60));
        // Titre très long (nom choisi dans les réglages) : réduit par des points de suspension, sans chevaucher les commandes.
        const zone = (sel) => { const n = [...b.querySelectorAll(sel)].filter(visible).map((x) => x.getBoundingClientRect());
          return n.length ? { gauche: Math.min(...n.map((x) => x.left)), droite: Math.max(...n.map((x) => x.right)), bas: Math.max(...n.map((x) => x.bottom)) } : null; };
        const chevauche = () => { const t = titre?.getBoundingClientRect(), g = zone(':scope > .barre-app-debut > *'), f = zone(':scope > .barre-app-fin > *');
          const fautes = [];
          if (t && g && t.left < g.droite - 1) fautes.push('titre sur le début');
          if (t && f && t.right > f.gauche + 1) fautes.push('titre sur les actions');
          if (f && f.droite > b.getBoundingClientRect().right + 1) fautes.push('actions hors de la barre');
          if (f && f.bas > b.getBoundingClientRect().bottom + 1) fautes.push('fin sous la barre');
          // Le milieu (segments du Calendrier) ne recouvre pas la fin, même replié sur deux lignes.
          const m = zone(':scope > .barre-app-centre'), fh = [...b.querySelectorAll(':scope > .barre-app-fin > *')].filter(visible).map((x) => x.getBoundingClientRect());
          if (m && fh.length && fh.some((x) => x.top < m.bas - 1 && x.bottom > m.bas - 40 && x.left < m.droite && x.right > m.gauche)) fautes.push('milieu sur la fin');
          return fautes; };
        const fautes = chevauche();
        let fautesLong = [];
        if (titre && ${width < 600 || etroite}) {
          const avant = titre.textContent; titre.textContent = 'NAS Synology DS1813+ du bureau, au fond du couloir';
          fautesLong = chevauche(); titre.textContent = avant;
        }
        return { cibleTactile, fautes, fautesLong, sansBulle, app: b.classList.contains('barre-app'), hauteur: b.offsetHeight, accent, actions,
          titre: titre && { texte: titre.textContent.trim(), taille: st.fontSize, graisse: Number(st.fontWeight), visible: visible(titre),
            ecart: Math.round(rt.left + rt.width / 2 - (gauche + droite) / 2), coupe: titre.scrollWidth > titre.clientWidth + 1 },
          doubleTitre: !!d.querySelector('.horloge-titre') };
      })()`);
      const ou = `${id} ${width}×${height}${etroite ? ' fenêtre de 320 px' : ''} ${theme === 'dark' ? 'sombre' : 'clair'}`;
      assert.deepEqual(m.fautes, [], `${ou} : commandes et titre sans chevauchement ${JSON.stringify(m)}`);
      assert.deepEqual(m.fautesLong, [], `${ou} : titre long sans chevauchement`);
      assert.ok(m.app, `${ou} : barre d’app commune`);
      // Sur téléphone, le Calendrier peut passer sa recherche sous la barre.
      // Variante segmentée : 56 px au moins ; elle grandit pour garder des cibles de 44 px à l’écran quand la fenêtre est réduite,
      // sans dépasser la cible tactile réelle + 14 px (72 px à l’échelle 1).
      if (SEGMENTEES.has(id)) assert.ok(m.hauteur >= 56 && (width < 600 || m.hauteur <= Math.max(72, Math.ceil(m.cibleTactile) + 14)), `${ou} : barre de 56 px au moins ${JSON.stringify(m)}`);
      // 56 px, ou plus quand la page est réduite : la barre contient des cibles de 44 points à l’écran.
      else assert.ok(Math.abs(m.hauteur - Math.max(56, m.cibleTactile + 8)) <= 1, `${ou} : barre de 56 px (ou la cible tactile + 8) ${JSON.stringify(m)}`);
      if (!SEGMENTEES.has(id)) {
        assert.ok(m.titre?.visible, `${ou} : titre visible ${JSON.stringify(m)}`);
        assert.equal(m.titre.taille, '15.64px', `${ou} : titre partagé compact et agrandissable`);
        assert.ok(m.titre.graisse >= 600, `${ou} : titre semi-gras`);
        // En fenêtre étroite, le début (capsule, retour nommé) peut décaler le titre ; il reste entier et sans chevauchement.
        if (!etroite) assert.ok(Math.abs(m.titre.ecart) <= 2, `${ou} : titre centré (écart ${m.titre.ecart} px)`);
        assert.equal(m.titre.coupe, false, `${ou} : titre entier`);
      }
      for (const a of m.actions) {
        assert.equal(a.texte, '', `${ou} : action en icône seule (« ${a.texte} »)`);
        assert.ok(a.icone, `${ou} : action avec pictogramme`);
        assert.ok(a.nom, `${ou} : libellé accessible`);
        assert.equal(a.bulle, a.nom, `${ou} : infobulle identique au libellé`);
        assert.ok(a.ecran[0] >= 44 && a.ecran[1] >= 44, `${ou} : « ${a.nom} » mesure ${a.ecran.join('×')} à l’écran (44 au moins)`);
        assert.equal(a.couleur, m.accent, `${ou} : « ${a.nom} » à la couleur d’accent`);
      }
      if (ACCENTS[id]) assert.equal(m.accent, ACCENTS[id][theme === 'dark' ? 1 : 0], `${ou} : accent de l’app`);
      assert.deepEqual(m.sansBulle, [], `${ou} : infobulle sur chaque pictogramme`);
      assert.equal(m.doubleTitre, false, `${ou} : un seul titre`);
    }
  }
});
