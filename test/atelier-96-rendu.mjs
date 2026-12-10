// Chromium via DevTools, avec réponses locales et données fictives, sans ouvrir de port.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as pause } from 'node:timers/promises';
import { avecChromium } from './chromium-94.mjs';
import { projectionPublique, valider } from '../server/disposition.js';
import { lireManifestesModules, widgetsDesModules } from '../server/prive/modules.js';
import brut from './exemples/catalogue.json' with { type: 'json' };
import { exigerNavigateur } from '../outils/navigateur.mjs';
// Sans navigateur, la recette échoue ; RECETTE_SANS_NAVIGATEUR=1 la saute explicitement (code 77).
const { chromium: CHROMIUM } = await exigerNavigateur('Atelier 96', { chromium: true });

const executable = CHROMIUM;
const racine = new URL('../', import.meta.url);
const travail = await mkdtemp(fileURLToPath(new URL('test/.atelier-96-', racine)));
// Captures facultatives, hors du dépôt : CAPTURES=/dossier node test/atelier-96-rendu.mjs
const captures = process.env.CAPTURES;
const origine = 'http://atelier.nexus.test';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2' };
const profil = join(travail, 'profil');
const disposition = valider(brut).disposition;
// Comme le serveur (assemblage.js) : les widgets de l'accueil sont fournis par leurs apps, déclarées actives.
const manifestes = lireManifestesModules(fileURLToPath(new URL('../modules', import.meta.url)));
const modulesActifs = [...manifestes.keys()];
const accueil = { modulesActifs, widgetsModules: widgetsDesModules(manifestes, modulesActifs) };
const atelier = '/admin/app/atelier.html';
const cartes = ['horloge', 'meteo', 'sorties', 'lecture'].map((id) => '#' + id);

async function servir(adresse) {
  const { origin, pathname } = new URL(adresse);
  if (origin !== origine) return [404, 'text/plain', ''];
  if (pathname === '/modele.json') return [200, types['.json'], JSON.stringify({ ...disposition, ...accueil })];
  if (pathname === '/public.json') return [200, types['.json'], JSON.stringify({ ...projectionPublique(disposition, new Set(modulesActifs)), ...accueil })];
  if (pathname === '/api/meteo') return [200, types['.json'], JSON.stringify({
    temperature: 18, ville: 'Paris', code: 2, jour: true, vent: 8, humidite: 62, jours: [{ date: '2026-11-24' }], details: { lever: '08:10', coucher: '17:00' },
  })];
  if (pathname === '/api/widget/sorties') return [200, types['.json'], JSON.stringify({ elements: [
    { date: '2026-11-24', titre: 'Une sortie en novembre', detail: 'Film', type: 'film' },
  ] })];
  if (pathname === '/api/widget/lecture') return [200, types['.json'], JSON.stringify({ lectures: [
    { titre: 'Projection du soir', sousTitre: 'Un exemple de lecture', progression: 42, etat: 'lecture', imageId: null },
  ] })];
  // Depuis le lot 7, les widgets de l'accueil vivent dans leur app : /app/modules/<id>/… sert modules/<id>/portail/….
  const module = /^\/app\/modules\/([a-z][a-z0-9-]*)\/(.+)$/.exec(pathname);
  if (module && types[extname(pathname)] && !module[2].split('/').includes('..')) {
    const contenu = await readFile(new URL(`modules/${module[1]}/portail/${module[2]}`, racine)).catch(() => null);
    if (contenu) return [200, types[extname(pathname)], contenu];
  }
  const correspondance = [['/admin/app/', 'web/admin/'], ['/app/', 'web/public/'], ['/assets/', 'assets/']]
    .find(([prefixe]) => pathname.startsWith(prefixe));
  if (correspondance) {
    const [prefixe, dossier] = correspondance;
    const type = types[extname(pathname)];
    if (type) {
      const contenu = await readFile(new URL(dossier + pathname.slice(prefixe.length), racine)).catch(() => null);
      if (contenu) return [200, type, contenu];
    }
  }
  return [404, 'text/plain', ''];
}

try {
  await avecChromium(executable, profil, async (envoyer, ecouter) => {
    const erreurs = [];
    ecouter('Runtime.exceptionThrown', ({ exceptionDetails }) => erreurs.push(exceptionDetails.exception?.description ?? exceptionDetails.text));
    ecouter('Fetch.requestPaused', ({ requestId, request: { url } }) => {
      void servir(url).then(([responseCode, type, contenu]) => envoyer('Fetch.fulfillRequest', {
        requestId, responseCode, responseHeaders: [{ name: 'Content-Type', value: type }],
        body: Buffer.from(contenu).toString('base64'),
      })).catch((e) => erreurs.push(e.message));
    });
    const evaluer = async (expression) => {
      const { result, exceptionDetails } = await envoyer('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
      return result.value;
    };
    const capturer = async (nom) => {
      if (!captures) return;
      await mkdir(captures, { recursive: true });
      const { data } = await envoyer('Page.captureScreenshot', { format: 'png' });
      await writeFile(join(captures, nom + '.png'), Buffer.from(data, 'base64'));
    };
    const dimensions = (width, height) => envoyer('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await envoyer('Runtime.enable');
    await envoyer('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
    await dimensions(1150, 560);
    // Le filtre évite d’interroger les services hors de cette recette.
    await envoyer('Page.navigate', { url: origine + atelier + '?q=horloge&case=72' });
    for (let i = 0; i < 50 && !(await evaluer("!!document.querySelector('.atelier-cadre > .carte')")); i++) await pause(60);
    await evaluer(`(async () => {
      const { appliquerAccessibilite } = await import('/app/accessibilite.js');
      const { ouvrirReglagesVisiteur, reglagesVisiteur } = await import('/app/reglages-visiteur.js');
      const { creerFenetre } = await import('/admin/app/fenetre-reglages.js');
      const { appliquerFond } = await import('/app/affichage.js');
      const publicModele = await (await fetch('/public.json')).json();
      const publicReglages = publicModele.reglages;
      const modele = await (await fetch('/modele.json')).json();
      // Comme main.js : déclarer les apps actives et leurs widgets avant de dessiner la galerie (lot 7).
      const { definirModules, definirWidgetsModules } = await import('/app/modules-apps.js');
      definirModules(modele.modulesActifs);
      definirWidgetsModules(modele.widgetsModules);
      for (const href of ['/admin/app/fenetre-reglages.css', '/admin/app/editeur.css']) {
        const lien = document.createElement('link');
        lien.rel = 'stylesheet'; lien.href = href;
        await new Promise((resolve, reject) => { lien.onload = resolve; lien.onerror = reject; document.head.append(lien); });
      }
      const filtre = document.querySelector('#atelier-barre input');
      const corps = document.querySelector('#atelier-corps');
      const sections = [];
      // Un seul affichage de la galerie : depuis le lot 7, les widgets d'app se montent à la demande, et une section
      // retirée par un nouveau filtrage serait nettoyée avant d'avoir été remplie.
      filtre.value = ''; filtre.dispatchEvent(new Event('input'));
      for (const nom of ['meteo', 'sorties', 'lecture', 'horloge']) {
        const section = [...corps.children].find(s => s.querySelector('h2').textContent.endsWith(' · ' + nom));
        if (!section) throw Error('Widget absent : ' + nom);
        section.id = nom;
        const formats = [...section.querySelectorAll('.atelier-taille')];
        const cadre = formats.find(f => f.querySelector('small').textContent.includes(nom === 'horloge' || nom === 'meteo' ? '2×2' : '4×2')) ?? formats[0];
        formats.filter(f => f !== cadre).forEach(f => f.remove());
        sections.push(section);
      }
      filtre.value = '';
      corps.replaceChildren(...sections);
      corps.style.gridTemplateColumns = 'repeat(2, minmax(0, 1fr))';
      corps.style.maxWidth = '960px';
      const element = (tag, id, classe) => {
        const e = document.createElement(tag); e.id = id; e.className = classe;
        return e;
      };
      const ecran = element('div', 'ecran', '');
      const fond = element('div', 'fond', '');
      const dock = element('nav', 'dock', '');
      dock.style.cssText = 'position: relative; left: auto; transform: none; width: max-content';
      const bouton = element('button', 'bouton-recette', '');
      bouton.textContent = 'Réglages';
      dock.append(bouton);
      const pages = element('div', 'pages', '');
      pages.hidden = true;
      const biblio = element('div', '', 'page bibliotheque');
      biblio.append(element('div', '', 'biblio-recherche'));
      pages.append(biblio);
      ecran.append(fond, dock, pages);
      const banniere = element('aside', '', 'notification-banniere');
      banniere.textContent = 'Notification d’essai';
      const feuille = element('dialog', '', 'connexion-carte');
      document.body.append(ecran, banniere, feuille);
      const admin = creerFenetre({ modele: () => modele, conteneursConnus: () => [], privees: () => false,
        modifie: () => false, marquer() {}, redessiner: () => appliquerAccessibilite(modele.reglages.accessibilite), apresFermeture() {} });
      window.recette = { appliquerAccessibilite, admin, modele, publicModele, bouton, ouvrirVisiteur: () => ouvrirReglagesVisiteur({
        lireReglages: () => reglagesVisiteur(publicReglages), actualiser: () => appliquerAccessibilite(reglagesVisiteur(publicReglages).accessibilite),
      }), appliquerFond };
      return true;
    })()`);

    const media = (motion, contraste, transparence) => envoyer('Emulation.setEmulatedMedia', { features: [
      { name: 'prefers-reduced-motion', value: motion ? 'reduce' : 'no-preference' },
      { name: 'prefers-contrast', value: contraste ? 'more' : 'no-preference' },
      { name: 'prefers-reduced-transparency', value: transparence ? 'reduce' : 'no-preference' },
    ] });
    const etats = () => evaluer(`['reduire-animations', 'contraste', 'transparence-reduite', 'etiquettes-io']
      .map(c => document.body.classList.contains(c))`);
    await media(false, false, false);
    await evaluer('recette.appliquerAccessibilite()');
    await media(true, true, true);
    await pause(100);
    assert.deepEqual(await etats(), [true, true, true, false]);
    await evaluer(`recette.appliquerAccessibilite({ choixVisiteur: { animations: false, contraste: false, transparenceReduite: false } })`);
    // La réduction de transparence demandée par le système reste suivie, comme sur iOS.
    assert.deepEqual(await etats(), [false, false, true, false]);
    await media(false, false, false);

    // Les widgets d'app se montent à la demande (lot 7) : attendre la carte Météo réelle avant de lire ses styles.
    for (let i = 0; i < 100 && !(await evaluer("Boolean(document.querySelector('#meteo .carte.meteo'))")); i++) await pause(50);
    const commande = `[...document.querySelectorAll('dialog[open] input[role=switch]')]`;
    for (const sombre of [false, true]) {
      if (sombre) await evaluer("[...document.querySelectorAll('#atelier-barre button')].find(b => b.textContent === 'Sombre').click()");
      for (const [i, cle] of ['animations', 'contraste', 'transparenceReduite', 'etiquettesIO'].entries()) {
        await evaluer(`recette.appliquerAccessibilite({ choixVisiteur: { ${cle}: true } })`);
        assert.deepEqual(await etats(), [0, 1, 2, 3].map((n) => n === i));
        if (i === 1 || i === 2) {
          const styles = await evaluer(`[...document.querySelectorAll('${cartes.map((id) => id + ' .carte').join(',')}')]
            .map(c => { const s = getComputedStyle(c); return [s.backgroundColor, Math.round(parseFloat(s.borderTopWidth) * (c.currentCSSZoom ?? 1)) + 'px', s.backdropFilter]; })`);
          assert.equal(styles.length, 4);
          assert.equal(styles[0][0], 'rgb(32, 87, 157)');
          assert.equal(styles[2][0], sombre ? 'rgb(15, 15, 16)' : 'rgb(24, 24, 27)');
          for (const [fond, liseret, flou] of styles) {
            assert.match(fond, /^rgb\(/);
            assert.equal(liseret, '1px');
            assert.equal(flou, 'none');
          }
        }
      }
      // Sans fenêtre au premier plan, Chromium n’affiche aucun contour de focus : on le simule.
      await envoyer('Emulation.setFocusEmulationEnabled', { enabled: true });
      await evaluer(`recette.appliquerAccessibilite({ animations: true, contraste: true, transparenceReduite: true, gras: true,
        choixVisiteur: { etiquettesIO: true } }); recette.bouton.focus({ focusVisible: true });`);
      assert.deepEqual(await etats(), [true, true, true, true]);
      const styles = await evaluer(`(() => {
        const dock = getComputedStyle(document.querySelector('#dock'));
        const biblio = getComputedStyle(document.querySelector('.bibliotheque'));
        const feuille = getComputedStyle(document.querySelector('.connexion-carte'));
        const banniere = getComputedStyle(document.querySelector('.notification-banniere'));
        // Sous zoom, un trait est calé sur un pixel entier de l’écran : on le ramène à la taille affichée.
        const affiche = (n, valeur) => Math.round(parseFloat(valeur) * (n.currentCSSZoom ?? 1)) + 'px';
        return [dock.backgroundColor, biblio.backgroundColor,
          affiche(document.querySelector('.connexion-carte'), feuille.borderTopWidth),
          affiche(document.querySelector('.notification-banniere'), banniere.borderTopWidth),
          banniere.animationName, recette.bouton.matches(':focus-visible'),
          affiche(recette.bouton, getComputedStyle(recette.bouton).outlineWidth)];
      })()`);
      assert.deepEqual(styles, [sombre ? 'rgb(11, 11, 31)' : 'rgb(219, 227, 236)',
        sombre ? 'rgb(68, 68, 70)' : 'rgb(100, 100, 102)', '1px', '1px', 'none', true, '2px']);   // contour de 3 px sous un zoom de 0,7
      await evaluer("document.querySelector('#ecran').hidden = true; document.querySelector('.notification-banniere').style.display = \"none\"; window.scrollTo(0,0)");
      await pause(300);
      await capturer(sombre ? 'atelier-sombre' : 'atelier-clair');
      await evaluer("document.querySelector('#ecran').hidden = false; document.querySelector('.notification-banniere').style.removeProperty('display')");
    }

    await dimensions(1150, 920);
    await evaluer("recette.admin.ouvrir('accessibilite')");
    await evaluer(`${commande}.find(i => i.parentElement.textContent === 'Repères I et O sur les interrupteurs').click()`);
    assert.equal((await etats())[3], true);
    await evaluer(`${commande}.find(i => i.parentElement.textContent === 'Contraste renforcé').click()`);
    await evaluer("recette.admin.ouvrir('animation')");
    await evaluer(`${commande}.find(i => i.parentElement.textContent === 'Réduire les animations').click()`);
    await evaluer("recette.admin.ouvrir('texte')");
    await evaluer(`${commande}.find(i => i.parentElement.textContent === 'Réduire la transparence').click()`);
    assert.deepEqual(await etats(), [true, true, true, true]);
    // La barre latérale compacte garde des lignes de même hauteur ; seule la recherche suit la taille du texte.
    for (const [taille, recherche] of [[85, 34], [92, 36], [100, 40], [115, 43], [140, 61]]) {
      const mesures = await evaluer(`(() => {
        const range = document.querySelector('.taille-texte-controles input');
        range.value = '${taille}'; range.dispatchEvent(new Event('input'));
        const ligne = document.querySelector('.ios-liste-col [data-destination=general]');
        const picto = ligne.querySelector('.ios-pict');
        const texte = ligne.querySelector('.ios-texte');
        return [range.value, Math.round(ligne.getBoundingClientRect().height),
          Math.round(document.querySelector('.ios-recherche-cadre').getBoundingClientRect().height),
          picto.offsetWidth, picto.offsetHeight, texte.getBoundingClientRect().top >= picto.getBoundingClientRect().bottom];
      })()`);
      assert.deepEqual(mesures, [String(taille), 40, recherche, 28, 28, false]);
    }
    const mouvement = await evaluer(`(() => {
      const zone = document.querySelector('#pages');
      const carte = document.createElement('div');
      carte.className = 'element';
      zone.append(carte);
      document.body.classList.add('edition');
      const tremblement = getComputedStyle(carte).animationName;
      document.body.classList.remove('edition');
      carte.remove();
      return tremblement;
    })()`);
    assert.equal(mouvement, 'none');
    const interrupteur = await evaluer(`(() => {
      const i = ${commande}.find(i => i.parentElement.textContent === 'Texte en gras');
      const ligne = i.parentElement;
      const avant = ligne.offsetHeight, hauteur = i.offsetHeight, largeur = i.offsetWidth;
      const arret = getComputedStyle(i).backgroundImage;
      i.click();
      return [largeur, hauteur, avant, ligne.offsetHeight, arret.includes('radial-gradient'), getComputedStyle(i).backgroundImage.includes('linear-gradient')];
    })()`);
    assert.deepEqual(interrupteur, [62, 28, interrupteur[2], interrupteur[2], true, true]);
    await pause(300);
    await capturer('reglages-accessibilite');
    await evaluer("recette.admin.ouvrir('apparence')");
    const nuit = await evaluer(`(() => {
      const auto = document.querySelector('[aria-label="Automatique"]');
      if (!auto.checked) auto.click();
      document.querySelector('[data-destination="programme-soleil"]').click();
      const r = recette.modele.reglages;
      const DateReelle = Date;
      window.Date = class extends DateReelle { constructor(...args) { super(...(args.length ? args : ['2026-11-24T20:00:00Z'])); } };
      recette.appliquerFond(r, recette.modele);
      window.Date = DateReelle;
      return [r.apparence, r.apparenceAuto.mode, document.body.classList.contains('sombre'),
        document.querySelector('.ios-mode-sombre .ios-apercu-fond').style.backgroundImage];
    })()`);
    assert.deepEqual(nuit.slice(0, 3), ['automatique', 'soleil', true]);
    assert.match(nuit[3], /ardoise\.webp/);
    await pause(320);
    assert.match(await evaluer("getComputedStyle(document.querySelector('#fond')).backgroundImage"), /ardoise\.webp/);

    // Le repli suit le système : on le fixe en clair pour ne pas dépendre du réglage de la machine.
    await envoyer('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    const themesPublics = await evaluer(`(async () => {
      const d = recette.publicModele;
      const { appliquerApparence } = await import('/app/affichage.js');
      const { coordonneesMeteo } = await import('/app/heure-apparence.js');
      const meteo = coordonneesMeteo(d);
      let heure = '2026-11-24T20:00:00Z';
      const DateReelle = Date;
      window.Date = class extends DateReelle { constructor(...args) { super(...(args.length ? args : [heure])); } };
      try {
        const appliquer = () => appliquerApparence('automatique', { mode: 'soleil' }, meteo);
        appliquer();
        for (let i = 0; i < 30 && !document.body.classList.contains('sombre'); i++) await new Promise(r => setTimeout(r, 20));
        const soir = document.body.classList.contains('sombre');
        heure = '2026-11-24T12:00:00Z';
        const jour = appliquer();
        appliquerApparence('sombre');
        return [meteo.lat, soir, jour];
      } finally { window.Date = DateReelle; }
    })()`);
    assert.deepEqual(themesPublics, [null, true, false]);

    const images = await evaluer(`(() => {
      recette.admin.detruire();
      const visiteur = recette.ouvrirVisiteur();
      const animation = visiteur.getAnimations().find(a => a.effect.target === visiteur);
      visiteur.querySelector('.visiteur-navigation [data-destination=accessibilite]').click();
      return Boolean(animation);
    })()`);
    assert.equal(images, false, '« Réduire les animations » ouvre le panneau sans animation');
    const visiteur = await evaluer(`(() => {
      const curseur = document.querySelector('.taille-texte-controles input');
      curseur.value = '115'; curseur.dispatchEvent(new Event('input'));
      const i = ${commande}.find(i => i.parentElement.textContent === 'Réduire la transparence');
      i.click();
      const enregistre = JSON.parse(localStorage.getItem('nexus-reglages-visiteur')).accessibilite;
      return [enregistre.tailleTexte, enregistre.transparenceReduite, document.body.classList.contains('transparence-reduite')];
    })()`);
    assert.deepEqual(visiteur, [115, false, false]);
    assert.deepEqual(erreurs, []);
  });
  console.log('Atelier 96 : quatre cartes, deux thèmes, quatre options, les cinq paliers et le fond solaire.');
} finally {
  await rm(travail, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
