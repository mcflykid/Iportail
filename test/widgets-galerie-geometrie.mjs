import assert from 'node:assert/strict';
import { titreWidget } from '../web/public/widgets-variantes.js';

const DELAI = 7_000;
const SELECTEUR_CARTE = '.galerie-widget-apercu > .carte';
const ETAT_ABSENT = '.galerie-etat-source:not([hidden])';
const PIED = ':scope > .widget-releve';
const CONTENEURS_TEMOINS = '.conteneurs li:nth-child(13)';

const EDITORIAUX = {
  actualites: {
    groupe: 'Actualités', nom: 'Actualités - À la une', selecteur: '.actu-titre', texte: 'Éclairage des quais',
    routes: ['/api/actualites', '/admin/api/prive/actualites'], erreur: 'Actualités indisponibles',
  },
  'media-livres': {
    groupe: 'Kavita', nom: 'Kavita - Ajouts récents', selecteur: '.piste figcaption strong', texte: 'À l’orée des forêts',
    routes: ['/admin/api/prive/medias/livres'], erreur: 'Indisponible pour le moment',
  },
  'media-recents': {
    groupe: 'Plex', nom: 'Plex - Ajouts récents', selecteur: '.piste figcaption strong', texte: 'Échos du littoral',
    routes: ['/admin/api/prive/medias/recents'], erreur: 'Indisponible pour le moment',
  },
  'media-classement': {
    groupe: 'Plex', nom: 'Plex - Classement annuel', selecteur: '.rangs strong', texte: 'L’Équipée des grandes marées',
    routes: ['/admin/api/prive/widget/classement'], erreur: '.widget-indisponible',
  },
};

function temoinEditorial(type, format, maintenant, phase) {
  const temoin = EDITORIAUX[type];
  if (!temoin) return null;
  const texte = phase === 'reprise' ? 'Retour de collecte · ' + temoin.texte : temoin.texte;
  return { ...temoin, texte, pied: type !== 'actualites', editorial: true, verifierDates: type === 'actualites' && /×[46]$/.test(format), maintenant };
}

function temoinSupervision(type, format) {
  if (type === 'prive-stats-cpu') return {
    selecteur: format === '4×4' ? '.stats-legende b' : '.viz-heros-valeur', texte: /^63\s*%$/, pied: true,
  };
  if (type === 'prive-stats-disques') return {
    selecteur: format === '4×6' ? '.stats-carte-valeur' : '.stats-legende b', texte: /^2,5\s*Mo\/s$/, pied: true,
  };
  return null;
}

function temoin(groupe, nom, format, type) {
  if (groupe === 'Serveur') return temoinSupervision(type, format);
  if (groupe === 'Horloge') return { selecteur: '.cad-zone, .heure, .horloge-villes-liste li', local: true };
  if (groupe === 'Météo') {
    const prevision = nom === 'Prévisions horaires' ? '.m-heure:nth-child(4)'
      : nom === 'Prévisions sur 5 jours' ? '.m-jour:nth-child(5)' : '.m-temp';
    return { selecteur: prevision, texte: nom === 'Conditions actuelles' ? '17°' : undefined, pied: false };
  }
  if (groupe === 'Disques') {
    return format === '2×2'
      ? { selecteur: '.baies strong', texte: '7 / 8', pied: true }
      : { selecteur: '.baies .baie:nth-child(8)', pied: true };
  }
  if (groupe === 'Synology' && nom === 'Résumé') {
    return { selecteur: 'dd', texte: /37\s*%/, pied: true };
  }
  if (groupe === 'Conteneurs') {
    if (!nom.startsWith('Santé')) return { selecteur: CONTENEURS_TEMOINS, pied: true };
    if (format === '2×2') return { texte: '13 / 13', pied: true };
    if (format === '4×2') return { texte: 'Tout est en service', pied: true };
    return { selecteur: '.sante-liste li:nth-child(13)', pied: true };
  }
  if (groupe === 'Xbox') return { texte: format === '2×2' ? 'Profil de la source' : '731', pied: true };
  if (groupe === 'PlayStation') return { absent: true };
  return null;
}

function releverBoites(carte) {
  return carte.evaluate(noeud => {
    const boite = element => {
      const r = element.getBoundingClientRect();
      return { x: r.x, y: r.y, largeur: r.width, hauteur: r.height, droite: r.right, bas: r.bottom };
    };
    const visible = element => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.visibility === 'visible' && Number(style.opacity) > 0 && rect.width > 0 && rect.height > 0;
    };
    const pied = noeud.querySelector(':scope > .widget-releve');
    const enfants = [...noeud.children].filter(element => {
      const style = getComputedStyle(element);
      return element !== pied && style.visibility === 'visible' && Number(style.opacity) > 0
        && style.position !== 'absolute' && style.position !== 'fixed'
        && !element.classList.contains('description-releve-widget');
    });
    const titre = enfants.find(element => element.matches('header, h2, h3'));
    const contenus = [];
    const releverContenu = element => {
      const style = getComputedStyle(element);
      if (element === pied || style.visibility !== 'visible' || Number(style.opacity) <= 0
        || style.position === 'absolute' || style.position === 'fixed'
        || element.classList.contains('description-releve-widget')) return;
      const rect = element.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        contenus.push({ ...boite(element), hauteurInterne: element.scrollHeight, largeurInterne: element.scrollWidth });
        return;
      }
      // Les wrappers `display: contents` n’ont pas de rectangle propre, même
      // si leurs enfants occupent réellement l’espace du widget.
      for (const enfant of element.children) releverContenu(enfant);
    };
    for (const enfant of enfants) if (enfant !== titre) releverContenu(enfant);
    return {
      carte: boite(noeud), titre: titre ? boite(titre) : null, contenus,
      cadre: noeud.parentElement.matches('.galerie-widget-apercu') ? boite(noeud.parentElement) : null,
      pied: pied ? {
        ...boite(pied), visible: visible(pied), texte: pied.textContent.trim(),
        tronque: pied.scrollWidth > pied.clientWidth + 1,
      } : null,
    };
  });
}

function verifierBoites(mesures, exigePied, exigeContenu) {
  const { carte, titre, contenus, cadre, pied } = mesures;
  const marge = 2; // pixels CSS, incluant les arrondis au zoom de l’aperçu
  const tient = b => b.x >= carte.x - marge && b.droite <= carte.droite + marge
    && b.y >= carte.y - marge && b.bas <= carte.bas + marge;
  assert.ok(carte.largeur > 0 && carte.hauteur > 0, 'surface de carte non nulle');
  if (cadre) {
    assert.ok(Math.abs(cadre.largeur - carte.largeur) <= marge && Math.abs(cadre.hauteur - carte.hauteur) <= marge,
      'carte aux dimensions du cadre d’aperçu');
  }
  if (titre) assert.ok(tient(titre), 'titre dans la carte');
  if (exigeContenu) {
    assert.ok(contenus.length > 0, 'contenu visible');
    assert.ok(contenus.every(tient), 'boîtes de contenu dans la carte');
    if (titre) assert.ok(contenus.every(b => b.y >= titre.bas - marge), 'données sous le titre');
  }
  if (exigePied) assert.ok(pied?.visible, 'pied de relevé visible');
  if (pied?.visible) {
    assert.ok(tient(pied) && !pied.tronque, 'pied entier dans la carte');
    assert.match(pied.texte, /^(?:Indisponible|\d+ (?:s|min|h|j))$/, 'état ou âge seul dans le pied');
    assert.ok([titre, ...contenus].filter(Boolean).every(b => b.bas <= pied.y + marge), 'titre et données au-dessus du pied');
  }
}

async function verifierTemoin(carte, attendu) {
  let contenu = attendu.selecteur ? carte.locator(attendu.selecteur) : carte;
  if (attendu.texte) contenu = attendu.selecteur ? contenu.filter({ hasText: attendu.texte })
    : carte.getByText(attendu.texte, { exact: typeof attendu.texte === 'string' });
  await contenu.first().waitFor({ state: 'visible', timeout: DELAI }).catch(async () => {
    const rendu = await carte.innerText().catch(() => '');
    throw new Error(`témoin visible absent (${attendu.selecteur ?? attendu.texte ?? 'carte'}); rendu=${JSON.stringify(rendu)}`);
  });
  if (attendu.pied) {
    const pied = carte.locator(PIED);
    await pied.waitFor({ state: 'visible', timeout: DELAI }).catch(() => {
      throw new Error('pied de relevé attendu absent');
    });
    assert.match(await pied.innerText(), /^\d+ (?:s|min|h|j)$/, 'âge obtenu avec les en-têtes de la fixture');
  }
}

async function verifierEditorial(carte, attendu) {
  await verifierTemoin(carte, attendu);
  const pied = carte.locator(PIED);
  if (attendu.pied) {
    assert.match(await pied.getAttribute('aria-label') ?? '', /^(?:Dernier relevé|Collecte) il y a \d+ min$/);
    assert.ok(Number.isFinite(Date.parse(await pied.getAttribute('datetime'))), 'collecte datée dans le pied');
  } else {
    await pied.waitFor({ state: 'hidden' });
  }
  if (attendu.verifierDates) {
    const age = titre => carte.locator('.actu-lien').filter({ hasText: titre }).locator('.actu-age');
    const connue = age(attendu.texte);
    const minutes = 12 + Math.round((Date.now() - attendu.maintenant) / 60_000);
    const texte = await connue.textContent();
    const valeur = /^il y a (\d+) min$/.exec(texte);
    assert.ok(valeur && Math.abs(Number(valeur[1]) - minutes) <= 1, 'âge relatif de la date fictive');
    assert.equal(await age('À vélo sur les chemins côtiers').textContent(), '', 'date inconnue sans âge inventé');
  }
}

async function choisirPage(page, id) {
  const section = page.locator(`#pages [data-page-id="${id}"]`);
  const cible = await section.getAttribute('data-p');
  await page.locator(`#points [data-page-cible="${cible}"]`).click();
  await section.waitFor({ state: 'visible', timeout: DELAI });
  return section;
}

export async function verifierGeometrieWidgets({ page, viewport, colorScheme, nomMoteur, hits, sourcesNonSimulees, inventaire, disposition, editoriauxSeuls, phase, requetesEditoriales, maintenant }) {
  const contexte = { moteur: nomMoteur, formatEcran: `${viewport.width}×${viewport.height}`, theme: colorScheme, phase };
  const anomalies = [];
  const comptes = {};
  const requetesDisques = [];
  page.on('request', requete => {
    const url = new URL(requete.url());
    if (/disques/.test(url.pathname)) requetesDisques.push({ methode: requete.method(), chemin: url.pathname });
  });
  page.on('requestfailed', requete => {
    const url = new URL(requete.url());
    if (/disques/.test(url.pathname)) requetesDisques.push({ methode: requete.method(), chemin: url.pathname, echec: requete.failure()?.errorText });
  });
  async function relever(cas, operation) {
    let mesures, etat;
    try {
      ({ mesures, etat } = await operation());
      if (mesures) verifierBoites(mesures, cas.piedAttendu, etat === 'données fictives' || etat === 'contenu local');
    } catch (erreur) {
      anomalies.push({ ...cas, erreur: erreur.message.split('\n')[0] });
      etat = 'échec';
    }
    const cle = `${cas.surface} · ${etat}`;
    comptes[cle] = (comptes[cle] ?? 0) + 1;
    console.log(JSON.stringify({ ...contexte, ...cas, etat, mesures, ...(etat === 'échec' ? { erreur: anomalies.at(-1)?.erreur } : {}) }));
  }

  await choisirPage(page, 'page-1');
  await page.locator(colorScheme === 'dark' ? 'body.sombre' : 'body:not(.sombre)').waitFor();
  await page.locator('#cadenas').click();
  async function ouvrirGalerie() {
    await page.locator('.menu-pinceau').click();
    await page.locator('#menu-personnaliser').getByRole('button', { name: 'Ajouter un widget', exact: true }).click();
  }
  await ouvrirGalerie();

  const panneau = page.locator('#panneau');
  const lignes = panneau.locator('.galerie-ligne');
  await lignes.first().waitFor();
  // L’éditeur initialise l’inventaire Docker en arrière-plan. Rouvrir le panneau
  // si la première construction précède l’arrivée de la réponse.
  const inventaireErreur = await inventaire;
  if (inventaireErreur) throw inventaireErreur;
  const groupeDocker = lignes.filter({ hasText: 'fixture-conteneur-1' }).first();
  if (!await groupeDocker.isVisible()) {
    await panneau.getByRole('button', { name: 'Fermer' }).click();
    await ouvrirGalerie();
    await groupeDocker.waitFor();
  }
  const tousLesGroupes = await lignes.evaluateAll(elements => elements.map(element => ({
    groupe: element.querySelector('b').textContent,
    variantes: Number(element.querySelector('small').textContent.match(/^\d+/)[0]),
  })));
  assert.ok(tousLesGroupes.some(({ groupe }) => groupe === 'fixture-conteneur-1'), 'les groupes dynamiques sont présents');
  assert.ok(['Horloge', 'Météo', 'Disques', 'Conteneurs', 'Xbox', 'PlayStation'].every(nom => tousLesGroupes.some(g => g.groupe === nom)));
  const filtreGroupe = process.env.IPORTAIL_GEOMETRIE_GROUPE;
  const filtrePlacement = process.env.IPORTAIL_GEOMETRIE_PLACEMENT;
  const groupes = tousLesGroupes.map((groupe, index) => ({ ...groupe, index }))
    .filter(({ groupe }) => editoriauxSeuls
      ? Object.values(EDITORIAUX).some(temoin => temoin.groupe === groupe)
      : !filtrePlacement && (!filtreGroupe || groupe === filtreGroupe));
  assert.ok(groupes.length || filtrePlacement, `groupe à parcourir présent : ${filtreGroupe ?? 'tous'}`);

  const registre = await page.evaluate(async () => {
    const { NOMS_TYPES, TAILLES_AUTORISEES } = await import('/admin/app/editeur.js');
    const { VARIANTES_WIDGETS } = await import('/app/widgets-variantes.js');
    return { NOMS_TYPES, VARIANTES_WIDGETS, TAILLES_AUTORISEES };
  });
  const appareils = { Synology: 'synology', Freebox: 'freebox', Électricité: 'enedis',
    Imprimante: 'imprimante', PlayStation: 'playstation', Xbox: 'xbox', 'Apple TV': 'appletv' };
  function identifier(groupe, nom) {
    for (const [type, variantes] of Object.entries(registre.VARIANTES_WIDGETS)) {
      for (const [variante, entree] of Object.entries(variantes)) {
        if (titreWidget({ type, label: entree.nom, config: { variante } }).texte === nom && (!entree.appareil || entree.appareil === appareils[groupe])) {
          return { type, variante };
        }
      }
    }
    if (nom === groupe && appareils[groupe]) return { type: 'prive-appareil', variante: appareils[groupe] };
    const type = Object.keys(registre.NOMS_TYPES).find(type => titreWidget({ type, label: registre.NOMS_TYPES[type] }).texte === nom);
    if (type) return { type };
    const configure = Object.values(disposition.widgets).find(widget => widget.label === nom);
    if (configure) return { type: configure.type, variante: configure.config?.variante ?? configure.config?.service ?? nom };
    return { type: 'prive-conteneur', variante: nom };
  }

  const inventaireApercus = new Set();
  const formatsEditoriaux = new Map();
  let total = 0;
  let variantes = 0;
  for (const { index: indexGroupe, groupe, variantes: attendues } of groupes) {
    await lignes.nth(indexGroupe).click();
    const slides = panneau.locator('.galerie-slide');
    const piste = panneau.locator('.galerie-piste');
    await slides.first().waitFor({ state: 'attached' });
    const libelles = await slides.evaluateAll(elements => elements.map(element => ({
      nom: element.querySelector('.galerie-nom').textContent,
      variante: element.querySelector('.galerie-variante')?.textContent ?? 'Variante unique',
      libelle: element.getAttribute('aria-label'),
    })));
    assert.equal(new Set(libelles.map(x => x.variante)).size, attendues, groupe);
    variantes += editoriauxSeuls ? new Set(libelles.filter(({ nom }) =>
      Object.values(EDITORIAUX).some(temoin => temoin.nom === nom)).map(({ nom }) => nom)).size : attendues;
    for (const [index, { nom, variante, libelle }] of libelles.entries()) {
      const identite = identifier(groupe, nom);
      if (editoriauxSeuls && !Object.hasOwn(EDITORIAUX, identite.type)) continue;
      total++;
      const slide = slides.nth(index);
      await piste.evaluate((element, rang) => element.scrollTo({ left: rang * element.clientWidth, behavior: 'instant' }), index);
      await slide.and(panneau.locator('.galerie-slide[aria-hidden="false"]')).waitFor({ state: 'attached' });
      const format = (await panneau.locator('.galerie-carrousel ~ [role="status"]').textContent())
        .match(/(\d+) × (\d+) cases$/).slice(1).join('×');
      const cle = JSON.stringify([groupe, variante, nom, format]);
      assert.ok(!inventaireApercus.has(cle), `format visité deux fois : ${libelle}`);
      inventaireApercus.add(cle);
      const editorial = temoinEditorial(identite.type, format, maintenant, phase);
      if (editorial) {
        const formats = formatsEditoriaux.get(identite.type) ?? new Set();
        formats.add(format);
        formatsEditoriaux.set(identite.type, formats);
      }
      const attendu = editorial ?? temoin(groupe, nom, format, identite.type);
      const carte = slide.locator(SELECTEUR_CARTE);
      await relever({ surface: 'galerie', groupe, nom, varianteGalerie: variante, ...identite, libelle, format, piedAttendu: phase !== 'panne' && attendu?.pied === true }, async () => {
        await carte.waitFor({ state: 'attached', timeout: DELAI });
        const indisponible = slide.locator(ETAT_ABSENT);
        if (attendu?.absent || editorial && phase === 'panne') {
          await indisponible.waitFor({ state: 'visible', timeout: DELAI });
          // Cause nommée (#685) : une source éditoriale en panne, ou une source absente de la fixture (503 ou démonstration).
          if (editorial && phase === 'panne') assert.equal(await indisponible.innerText(), 'Source en panne');
          else assert.match(await indisponible.innerText(), /^(?:Source en panne|Source non configurée)$/);
          assert.equal(await carte.isVisible(), false, 'la démonstration est masquée');
          const cadre = await slide.locator('.galerie-widget-apercu').evaluate(element => {
            const { x, y, height, width } = element.getBoundingClientRect();
            return { x, y, height, width };
          });
          const statut = await indisponible.boundingBox();
          assert.ok(cadre && statut && statut.width > 0 && statut.height > 0, 'le statut et le cadre ont une surface');
          assert.ok(statut.x >= cadre.x - 2 && statut.x + statut.width <= cadre.x + cadre.width + 2
            && statut.y >= cadre.y - 2 && statut.y + statut.height <= cadre.y + cadre.height + 2,
          'l’état d’absence tient dans le cadre');
          return { etat: editorial ? 'panne fictive affichée' : 'absence explicite sur fixture' };
        }
        if (attendu) {
          await (editorial ? verifierEditorial : verifierTemoin)(carte, attendu);
          return { etat: attendu.local ? 'contenu local' : 'données fictives', mesures: await releverBoites(carte) };
        }
        // Un échec injecté pour un endpoint sans fixture ne qualifie pas le contenu métier.
        // On attend la fin d’un chargement affiché, à défaut on le consigne avec le cas.
        const chargement = carte.getByText(/chargement/i).first();
        const rendu = await chargement.waitFor({ state: 'hidden', timeout: DELAI }).then(() => true, () => false);
        return {
          etat: !rendu ? 'source non simulée · chargement persistant'
            : await indisponible.isVisible() ? 'source non simulée · absence affichée' : 'source non simulée',
          mesures: await releverBoites(carte),
        };
      });
    }
    if (viewport.width <= 760) await panneau.getByRole('button', { name: 'Retour aux widgets' }).click();
  }

  await panneau.getByRole('button', { name: 'Fermer' }).click();
  // En format mobile, la barre d’édition peut être masquée à la fermeture de
  // la galerie. L’inspection des placements n’a pas besoin de basculer ce mode.
  const cadenas = page.locator('#cadenas');
  if (await cadenas.isVisible()) await cadenas.click();
  const placementsComplets = [
    ['page-1', 'horloge', { selecteur: '.cad-zone, .heure', local: true }],
    // La Météo masque son pied de relevé par choix d’interface (style.css), comme dans la galerie.
    ['page-1', 'meteo', { selecteur: '.m-temp', texte: '17°', pied: false }],
    ['page-2', 'disques-nexus', { selecteur: '.baies .baie:nth-child(8)', pied: true }],
    ['page-2', 'disques-synology', { selecteur: '.synology-baies .baie.attention', pied: true }],
    ['page-4', 'app-xbox', { texte: 'Profil de la source', pied: true }],
    ['page-8', 'stats-cpu', temoinSupervision('prive-stats-cpu', '4×2')],
    ['page-8', 'stats-disques-fixture', temoinSupervision('prive-stats-disques', '4×6')],
  ];
  const placementsEditoriaux = [
    ['page-1', 'recents'], ['page-1', 'livres'], ['page-2', 'classement'], ['page-3', 'actualites-fixture'],
  ].map(([idPage, id]) => {
    const { w, h } = disposition.pages.find(page => page.id === idPage).elements.find(element => element.id === id);
    return [idPage, id, temoinEditorial(disposition.widgets[id].type, `${w}×${h}`, maintenant, phase)];
  });
  const placements = editoriauxSeuls ? placementsEditoriaux : filtreGroupe ? [] : [...placementsComplets, ...placementsEditoriaux]
    .filter(([, id]) => !filtrePlacement || id === filtrePlacement);
  for (const [idPage, id, attendu] of placements) {
    const section = await choisirPage(page, idPage);
    const carte = section.locator(`.carte[data-type="widget"][data-id="${id}"]`);
    const { type, config } = disposition.widgets[id];
    const placement = disposition.pages.find(p => p.id === idPage).elements.find(e => e.id === id);
    await carte.scrollIntoViewIfNeeded({ timeout: DELAI });
    await relever({ surface: 'accueil', idPage, id, type, variante: config.variante ?? config.appareil ?? config.source ?? config.style,
      format: `${placement.w}×${placement.h}`, piedAttendu: phase !== 'panne' && attendu.pied === true }, async () => {
      if (phase === 'panne') {
        const erreur = attendu.erreur.startsWith('.') ? carte.locator(attendu.erreur)
          : carte.getByText(attendu.erreur, { exact: true });
        await erreur.waitFor({ state: 'visible', timeout: DELAI });
        await carte.locator(attendu.selecteur).first().waitFor({ state: 'hidden', timeout: DELAI });
        return { etat: 'panne fictive affichée', mesures: await releverBoites(carte) };
      }
      await (attendu.editorial ? verifierEditorial : verifierTemoin)(carte, attendu);
      return { etat: attendu.local ? 'contenu local' : 'données fictives', mesures: await releverBoites(carte) };
    });
  }

  console.log(JSON.stringify({ ...contexte, groupes: groupes.length, variantes, apercus: total,
    placements: placements.length, formatsEditoriaux: Object.fromEntries([...formatsEditoriaux].map(([type, tailles]) => [type, [...tailles]])),
    reponsesEditoriales: Object.fromEntries(requetesEditoriales), comptes, requetesDisques, reponsesFictives: [...new Set(hits)].sort(),
    routesSansFixture: [...sourcesNonSimulees].sort(), anomalies }));
  assert.equal(inventaireApercus.size, total, 'chaque aperçu visité est unique');
  assert.ok(total >= variantes && variantes >= groupes.length, 'chaque groupe, variante et format est comptabilisé');
  assert.deepEqual(anomalies, [], 'anomalies du parcours géométrique');
  if (!editoriauxSeuls && !filtrePlacement && (!filtreGroupe || filtreGroupe === 'Serveur')) {
    for (const [type, nom] of [['prive-stats-cpu', 'Serveur - Utilisation CPU'], ['prive-stats-disques', 'Serveur - E/S des disques']]) {
      for (const taille of registre.TAILLES_AUTORISEES[type]) {
        assert.ok([...inventaireApercus].some(cle => {
          const [groupe, , widget, format] = JSON.parse(cle);
          return groupe === 'Serveur' && widget === nom && format === taille.join('×');
        }), `aperçu évalué : ${nom} ${taille.join('×')}`);
      }
    }
    assert.ok(hits.includes('supervision-cpu') && hits.includes('supervision-disques'), 'les deux routes de supervision ont fourni leurs fixtures');
  }
  if (editoriauxSeuls) {
    const statut = phase === 'panne' ? 503 : 200;
    assert.equal(placements.length, 4, 'quatre placements éditoriaux par phase');
    for (const [type, temoin] of Object.entries(EDITORIAUX)) {
      assert.deepEqual(formatsEditoriaux.get(type), new Set(registre.TAILLES_AUTORISEES[type].map(taille => taille.join('×'))), type);
      for (const route of temoin.routes) assert.equal(requetesEditoriales.get(route), statut, route);
    }
  }
}
