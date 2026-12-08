import { graduations } from './graduations.js';
import { carteVarianteServeur } from './widgets-serveurs.js';
import { cielHoraire } from './meteo-heures.js';
import { lireSource, surveillerSource } from './rafraichissement.js';
import { CADENCES } from './cadences-sources.js';
import { infoReleveDepuisDate, marquerReleve } from './releve.js';
import { montrerBulleDisque, masquerBulleDisque } from './infobulles-disques.js';
import { moduleDisponible } from './modules-apps.js';
import { creerCommandesLampe, envoyerCommandeLampe } from './maison-commandes.js';
import { chargerFeuilleMaison, creerFeuilleLampe, installerAppuiLong } from './maison-lampe.js';
import { ATELIER_MAISON, DEMO_ENERGIE, bilanEnergie, formatWh, joursEnergie } from './maison-energie.js';
import { serviceSansDocker, SERVICES_RICHES, SERVICES_DOCKER_SEUL, APPAREILS_MULTIMEDIAS, modeReseauWidget } from './services-modele.js';
import { afficheMesuresService, afficheService, estMoyenArr, estPetitConteneur } from './services-cartes.js';
import { VILLES_DEFAUT, villeDuFuseau } from './widgets-variantes.js';
import { widgetSupervisionServices } from './widgets-supervision-services.js';
import { carteAppareilMultimedia } from './widgets-appareils.js';
import { carteFreebox } from './widgets-freebox.js';
import { carteEnedis } from './widget-enedis.js';
import { equiperFenetre, fermerFenetreReduite } from './fenetres.js';
import { ICONES_APPS, cheminsIconeApp, imageIconeApp } from './icones-apps.js';
import { barreCapacite, chiffreHeros, etat, miniCourbe, niveauRatio } from './visualisation.js';
// Widgets du portail. Chacun reçoit son bloc et se remplit lui-même (sans innerHTML).
import { auNettoyage, el, svg, lireReponsePortail, joindreReleve, planifier, lienSur, tenirSurUneLigne, iconeMono, sansDonnees, fermerAuClicExterieur, RELEVE,
  messageDockerNonConfiguree } from './dom.js';
import { equipementSynology, valeur as valeurEquipement, equipementActualites, equipementActivite } from './widgets-maison.js';
import { ouvrirDetailMeteo, texteVigilance } from './meteo-detail.js';
import { lectureIOS } from './widget-lecture.js';
import { formaterHeure, partiesHeure, fuseauReglages, localeReglages, temperature as enTemperature } from './region.js';
import { api } from './connexion.js';
import { moisAnneePortail, actualiserSelectionAnnuelle } from './classement-interface.js';
import { ageConteneur, aSurveiller, libelleMaj, niveauConteneur, nombreMaj, raisonMaj, resumeMaj, statutSante } from './widgets-sante.js';
import { widgetReservePrive } from './widgets-visibilite.js';

import { carteServiceRiche, carteServiceMoyen, carteMachines } from './widgets-services.js';

let compteur = 0;
const carte = (classe, ...e) => el('article', { classe: 'carte verre-reflet ' + classe }, ...e);

// ---------- Horloge : analogique façon iOS (par défaut) ou numérique ----------
function heureDans(f) {
  const o = {}; for (const p of f.formatToParts(new Date())) if (p.type !== 'literal') o[p.type] = Number(p.value);
  return { h: o.hour, m: o.minute, s: o.second };
}
// Deux styles au choix dans la fenêtre du widget : analogique (cadran d'iPadOS, par défaut) ou numérique (heure bleue, minutes roses).
function horloge(w, it) {
  const variante = w.config.variante ?? w.config.style;
  if (variante === 'mondiale' || variante === 'ville') return horlogeVilles(w, it);
  return variante === 'numerique' ? horlogeNumerique(w, it) : horlogeAnalogique(w, it);
}
function horlogeVilles(w, it) {
  const mondiale = w.config.variante === 'mondiale';
  const fuseaux = mondiale ? w.config.fuseaux ?? VILLES_DEFAUT : [w.config.fuseau || fuseauReglages()];
  const liste = el('ul', { classe: 'horloge-villes-liste' });
  const titre = mondiale ? 'Horloge mondiale' : villeDuFuseau(fuseaux[0]);
  const noeud = carte('horloge-villes', el('header', {}, el('h3', {}, iconeMono('activite'), el('span', { texte: titre }))), liste);
  noeud.dataset.variante = w.config.variante;
  noeud.dataset.format = it.h >= 4 ? 'grand' : 'compact';
  const villes = fuseaux.map((fuseau) => {
    const ville = villeDuFuseau(fuseau);
    const heure = el('time');
    const date = el('small');
    liste.append(el('li', {}, mondiale ? el('span', { texte: ville, title: ville }) : null, heure, date));
    const fd = new Intl.DateTimeFormat(localeReglages(), { weekday: 'short', day: 'numeric', month: 'short', timeZone: fuseau });
    return (maintenant) => {
      heure.textContent = formaterHeure(maintenant, { fuseau });   // 24 h ou 12 h selon Langue et région
      heure.dateTime = maintenant.toISOString();
      date.textContent = fd.format(maintenant);
    };
  });
  function tick() {
    const maintenant = new Date();
    villes.forEach((mettreAJour) => mettreAJour(maintenant));
    if (!it.apercu) planifier(tick, 60_050 - maintenant.getTime() % 60_000, { repete: false });
  }
  tick();
  return noeud;
}
function horlogeAnalogique(w, it) {
  const fuseau = w.config.fuseau || fuseauReglages(), ville = (fuseau.split('/')[1] || fuseau).replace(/_/g, ' ');
  // Deux tracés suffisent pour les 60 graduations : 12 heures (épaisses) et 48 minutes (fines).
  const graduation = (haut, heures) => Array.from({ length: 60 }, (_, i) => i).filter((i) => (i % 5 === 0) === heures)
    .map((i) => { const a = i * Math.PI / 30, c = Math.cos(a), sn = Math.sin(a); return `M${(sn * haut).toFixed(3)} ${(-c * haut).toFixed(3)}L${(sn * 92).toFixed(3)} ${(-c * 92).toFixed(3)}`; }).join('');
  const traits = [svg('path', { d: graduation(88, false), class: 'cad-minute' }), svg('path', { d: graduation(80, true), class: 'cad-heure' })];
  const chiffres = [[12, 0, -64], [3, 64, 0], [6, 0, 64], [9, -64, 0]].map(([n, x, y]) => svg('text', { x, y, class: 'cad-chiffre', 'text-anchor': 'middle', 'dominant-baseline': 'central', texte: String(n) }));
  const aigH = svg('line', { x1: 0, y1: 8, x2: 0, y2: -46, class: 'cad-aig-h' }), aigM = svg('line', { x1: 0, y1: 10, x2: 0, y2: -68, class: 'cad-aig-m' });
  const aigS = svg('g', {}, svg('line', { x1: 0, y1: 16, x2: 0, y2: -76, class: 'cad-aig-s' }), svg('circle', { cx: 0, cy: 0, r: 4.5, class: 'cad-sec-pivot' }));
  const cadran = svg('svg', { viewBox: '-100 -100 200 200', class: 'cadran', 'aria-hidden': 'true' },
    svg('circle', { cx: 0, cy: 0, r: 99, class: 'cad-face' }), ...traits, ...chiffres,
    svg('text', { x: 0, y: -30, class: 'cad-ville', 'text-anchor': 'middle', texte: ville.toUpperCase() }), aigH, aigM, aigS, svg('circle', { cx: 0, cy: 0, r: 3, class: 'cad-pivot' }));
  const numerique = el('div', { classe: 'cad-num' }), date = el('div', { classe: 'cad-date' });
  const noeud = carte('horloge-ios' + (it.w >= 4 ? ' large' : ''), el('div', { classe: 'cad-zone' }, cadran), it.w >= 4 ? el('div', { classe: 'cad-texte' }, numerique, date) : null);
  if (w.config.variante) noeud.dataset.cadran = w.config.variante === 'analogique-sombre' ? 'sombre' : 'clair';
  noeud.setAttribute('role', 'img');
  const formatHorloge = new Intl.DateTimeFormat('en-GB', { hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23', timeZone: fuseau });
  const fd = new Intl.DateTimeFormat(localeReglages(), { weekday: 'long', day: 'numeric', month: 'long', timeZone: fuseau });
  function tick() {
    const { h, m, s } = heureDans(formatHorloge);
    aigH.setAttribute('transform', `rotate(${(h % 12) * 30 + m * 0.5})`);
    aigM.setAttribute('transform', `rotate(${m * 6 + s * 0.1})`);
    aigS.setAttribute('transform', `rotate(${s * 6})`);
    numerique.textContent = formaterHeure(new Date(), { fuseau }); date.textContent = fd.format(new Date());
    noeud.setAttribute('aria-label', `${ville} : ${numerique.textContent}`);
  }
  tick(); planifier(tick, 1000);
  return noeud;
}

// ---------- Horloge numérique : heure bleue, minutes roses, croisement violet ----------
function horlogeNumerique(w, it) {
  const id = 'mm-' + (++compteur);
  const fuseau = w.config.fuseau || fuseauReglages();
  const hh = svg('text', { x: 12, y: 82 }), mm = svg('text', { x: 52, y: 116 });
  const hhSur = svg('text', { class: 'chiffre croise', x: 12, y: 82, 'clip-path': `url(#${id})` });
  const mmForme = svg('text', { class: 'chiffre', x: 52, y: 116 });
  hh.setAttribute('class', 'chiffre h'); mm.setAttribute('class', 'chiffre m');
  const dessin = svg('svg', { viewBox: '2.5 1 148 148', 'aria-hidden': 'true' },
    svg('defs', {}, svg('clipPath', { id }, mmForme)), mm, hh, hhSur);
  const noeud = carte('horloge', el('div', { classe: 'heure' }, dessin));
  noeud.setAttribute('role', 'img');
  // Chiffres seuls : en-GB évite le « 17 h » du format français.
  const fl = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'full', timeStyle: 'short', timeZone: fuseau });
  function tick() {
    const n = new Date();
    const { heure: h, minute: m } = partiesHeure(n, fuseau);   // Langue et région : 24 h ou 12 h
    for (const t of [hh, hhSur]) t.textContent = h;
    for (const t of [mm, mmForme]) t.textContent = m;
    noeud.setAttribute('aria-label', fl.format(n));
    planifier(tick, 60000 - (n.getSeconds() * 1000 + n.getMilliseconds()) + 50, { repete: false });
  }
  tick();
  return noeud;
}

// ---------- Météo ----------
function iconeMeteo(code, jour) {
  const soleil = () => svg('g', {}, svg('circle', { cx: 40, cy: 40, r: 14, class: 'soleil' }),
    ...[0, 45, 90, 135, 180, 225, 270, 315].map((a) => svg('line', { x1: 40, y1: 14, x2: 40, y2: 20, class: 'rayon', transform: `rotate(${a} 40 40)` })));
  const lune = () => svg('path', { d: 'M52 50a20 20 0 1 1-18-34a16 16 0 0 0 18 34z', class: 'lune' });
  const nuage = (y = 0) => svg('path', { d: `M24 ${58 + y}a13 13 0 0 1 2-26a17 17 0 0 1 32 4a11 11 0 0 1-2 22z`, class: 'nuage' });
  const gouttes = () => [28, 40, 52].map((x) => svg('line', { x1: x, y1: 64, x2: x - 4, y2: 74, class: 'pluie' }));
  const flocons = () => [28, 40, 52].map((x) => svg('circle', { cx: x, cy: 69, r: 2.4, class: 'neige' }));
  let contenu;
  if (code === 0 || code === 1) contenu = [jour ? soleil() : lune()];
  else if (code === 2) contenu = [jour ? soleil() : lune(), nuage(6)];
  else if (code === 3) contenu = [nuage()];
  else if (code === 45 || code === 48) contenu = [nuage(), ...[62, 68].map((y) => svg('line', { x1: 22, y1: y, x2: 58, y2: y, class: 'brume' }))];
  else if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) contenu = [nuage(-4), ...gouttes()];
  else if ((code >= 71 && code <= 77) || code === 85 || code === 86) contenu = [nuage(-4), ...flocons()];
  else if (code >= 95) contenu = [nuage(-4), svg('path', { d: 'M42 58l-8 12h7l-3 10l12-15h-7z', class: 'eclair' })];
  else contenu = [nuage()];
  return svg('svg', { viewBox: '0 0 80 80', class: 'meteo-ico', 'aria-hidden': 'true' }, ...contenu);
}
const LIBELLES = (c) => c === 0 ? 'Dégagé' : c <= 2 ? 'Peu nuageux' : c === 3 ? 'Couvert' : (c === 45 || c === 48) ? 'Brouillard' : (c >= 51 && c <= 57) ? 'Bruine' : (c >= 61 && c <= 67) || (c >= 80 && c <= 82) ? 'Pluie' : (c >= 71 && c <= 77) || c === 85 || c === 86 ? 'Neige' : c >= 95 ? 'Orage' : 'Variable';

function meteo(w, it) {
  const nom = tenirSurUneLigne(el('span', { classe: 'm-ville-nom', texte: w.config.ville || '' }), 9);
  const fleche = svg('svg', { viewBox: '0 0 24 24', class: 'm-fleche', 'aria-hidden': 'true' }, svg('path', { d: 'M3 11l18 -8l-8 18l-2 -8z' }));
  const temp = el('div', { classe: 'm-temp', texte: '–' }), ico = el('div', { classe: 'm-ico' }), cond = el('div', { classe: 'm-cond' }), maxmin = el('div', { classe: 'm-maxmin' });
  const prevision = el('div', { classe: 'm-heures' });
  const gauche = el('div', { classe: 'm-gauche' }, el('div', { classe: 'm-ville' }, nom, fleche), temp, el('div', { classe: 'm-bas' }, ico, cond, maxmin));
  // Petit : le temps actuel. Moyen (4×2) : + les prochaines heures. Grand (4×4) : + les prévisions sur 5 jours, avec barres de températures.
  const variante = w.config.variante;
  const haut = variante ? variante === 'jours' : it.w >= 4 && it.h >= 4;
  const avecHeures = variante ? variante === 'heures' : it.w >= 4;
  const joursEl = haut ? el('div', { classe: 'm-jours' }) : null;
  const corps = el('div', { classe: 'm-corps' },
    ...(haut ? [el('div', { classe: 'm-tete' }, gauche, avecHeures ? prevision : null), joursEl] : [gauche, avecHeures ? prevision : null]));
  const noeud = carte('meteo' + (it.w >= 4 ? ' large' : '') + (haut ? ' haut' : ''), corps);
  if (variante) noeud.dataset.variante = variante;
  const nf = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
  const ciel = (code, jour) => (!jour ? 'nuit' : code >= 95 ? 'orage' : code === 45 || code === 48 ? 'brouillard' : (code >= 51 && code <= 67) || (code >= 80 && code <= 82) ? 'pluie' : (code >= 71 && code <= 77) || code === 85 || code === 86 ? 'neige' : code >= 2 ? 'nuageux' : 'jour');
  let derniere = null;
  // Un clic ouvre le détail, comme l'app Météo d'iOS (inactif pendant la modification de l'écran d'accueil).
  noeud.setAttribute('role', 'button'); noeud.setAttribute('tabindex', '0'); noeud.classList.add('cliquable');
  const ouvrir = () => { if (derniere && !document.body.classList.contains('edition')) ouvrirDetailMeteo(derniere, { iconeMeteo, libelle: LIBELLES, ciel, depuis: noeud }); };
  noeud.addEventListener('click', ouvrir);
  // En modification, la touche reste à l’éditeur, qui ouvre les réglages du widget.
  noeud.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && !document.body.classList.contains('edition')) { e.preventDefault(); ouvrir(); } });
  async function maj(lire) {
    try {
      const m = it.apercu ? exempleMeteo(w.config.ville) : await lire();
      derniere = m;
      const alerte = m.vigilance?.[0];
      const texte = alerte ? texteVigilance(alerte) : '';
      nom.textContent = m.ville; nom.title = m.ville;
      if (!Number.isFinite(m.temperature)) {
        cond.textContent = 'Prévisions indisponibles';
        for (const champ of [temp, ico, maxmin, prevision, joursEl]) champ?.replaceChildren();
        noeud.setAttribute('aria-label', `${m.ville} · ${texte}`);
        return;
      }
      noeud.dataset.ciel = ciel(m.code, m.jour); noeud.classList.toggle('nuit', !m.jour);
      ico.replaceChildren(iconeMeteo(m.code, m.jour));
      cond.textContent = LIBELLES(m.code);
      temp.textContent = nf.format(enTemperature(m.temperature)) + '°';
      maxmin.textContent = m.max == null || m.min == null ? '' : `Max ${enTemperature(m.max)}° · Min ${enTemperature(m.min)}°`;
      prevision.replaceChildren(...(m.heures || []).slice(0, it.w >= 6 ? 6 : 4).map((h, i) => el('div', { classe: 'm-heure' }, el('span', { classe: 'm-h', texte: i === 0 ? 'Maint.' : String(h.h).padStart(2, '0') + ' h' }), el('div', { classe: 'm-h-ico' }, iconeMeteo(...cielHoraire(m, h, i))), el('b', { texte: enTemperature(h.temperature) + '°' }))));
      if (joursEl) {
        const jours = (Array.isArray(m.jours) ? m.jours : []).slice(0, 5);
        const bas = jours.length ? Math.min(...jours.map((j) => j.min)) : 0, hautT = jours.length ? Math.max(...jours.map((j) => j.max)) : 1, etendue = Math.max(1, hautT - bas);
        joursEl.replaceChildren(...jours.map((j, i) => {
          const barre = el('i', { classe: 'm-jour-barre' });
          barre.style.setProperty('--g', ((j.min - bas) / etendue * 100).toFixed(1) + '%'); barre.style.setProperty('--d', ((hautT - j.max) / etendue * 100).toFixed(1) + '%');
          const nomJour = i === 0 ? 'Auj.' : new Date(j.date + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'short' }).replace('.', '');
          return el('div', { classe: 'm-jour' }, el('span', { classe: 'm-jour-nom', texte: nomJour }), el('span', { classe: 'm-jour-ico' }, iconeMeteo(j.code, true)),
            el('span', { classe: 'm-jour-min', texte: nf.format(enTemperature(j.min)) + '°' }), el('span', { classe: 'm-jour-piste' }, barre), el('span', { classe: 'm-jour-max', texte: nf.format(enTemperature(j.max)) + '°' }));
        }));
      }
      noeud.setAttribute('aria-label', `${m.ville} : ${LIBELLES(m.code)}, ${nf.format(enTemperature(m.temperature))} degrés${texte ? ' · ' + texte : ''}`);
    } catch {
      derniere = null;
      noeud.removeAttribute('aria-label');
      cond.textContent = 'Indisponible'; temp.textContent = '';
    }
  }
  if (it.apercu) void maj();
  else surveillerSource(noeud, '/api/meteo', maj, {
    lireReleve: (valeur) => valeur?.[RELEVE] ?? { etat: 'inconnu' },
  });
  return noeud;
}

function exempleMeteo(ville) {
  const date = new Date();
  return {
    ville, temperature: 19, code: 2, jour: true, min: 14, max: 21,
    heures: [19, 20, 21, 20].map((temperature, i) => ({ h: 13 + i, code: i < 2 ? 2 : 0, temperature })),
    jours: [2, 0, 3, 61, 2].map((code, i) => ({
      date: new Date(date.getTime() + i * 86_400_000).toISOString().slice(0, 10), code, min: 14 - i, max: 21 - i,
    })),
  };
}

// ---------- Carrousels Plex / Kavita ----------
const teinte = (s) => { let h = 0; for (const c of s) h = (h * 31 + c.codePointAt(0)) % 360; return h; };
function affiche(e, cheminImage = '/api/image/') {
  if (e.imageId) return el('img', { classe: 'affiche', src: cheminImage + e.imageId, alt: '', loading: 'lazy', decoding: 'async' });
  const p = el('div', { classe: 'affiche vide', 'aria-hidden': 'true' }, el('span', { texte: [...e.titre][0] || '?' }));
  p.style.setProperty('--t', teinte(e.titre));
  return p;
}
function media(sorte, titre) {
  return (w, it) => {
    const cheminListe = (it.sourcesPrivees ? '/admin/api/prive/medias/' : '/api/medias/') + sorte;
    const cheminImage = it.sourcesPrivees ? '/admin/api/prive/medias/image/' : '/api/image/';
    const piste = el('div', { classe: 'piste', hidden: true });
    const prec = el('button', { type: 'button', classe: 'nav', 'aria-label': 'Précédent', texte: '‹' });
    const suiv = el('button', { type: 'button', classe: 'nav', 'aria-label': 'Suivant', texte: '›' });
    const etat = el('p', { classe: 'media-message', role: 'status', texte: 'Chargement…' });
    const demo = el('span', { classe: 'media-demo', hidden: true, texte: 'Démonstration' });
    const format = it.w === 2 ? 'petit' : it.h <= 2 ? 'moyen' : it.h >= 6 ? 'enorme' : 'grand';
    const parVue = { petit: 1, moyen: 3, grand: 2, enorme: 4 }[format];
    const noeud = carte('media', el('header', {},
      el('h3', {}, iconeMono(sorte === 'livres' ? 'livre' : 'plex'), el('span', { texte: w.label || titre, title: w.label || titre })),
      el('span', { classe: 'espace' }), demo, prec, suiv), piste, etat);
    noeud.classList.add('avec-age-collecte');
    noeud.dataset.format = format;
    let elements = [], page = 0;
    function dessiner() {
      page = Math.min(page, Math.max(0, Math.ceil(elements.length / parVue) - 1));
      piste.replaceChildren(...elements.slice(page * parVue, (page + 1) * parVue).map((e) => el('figure', {}, affiche(e, cheminImage),
        el('figcaption', {}, el('strong', { texte: e.titre, title: e.titre }),
          format === 'petit' || !e.sousTitre ? null : el('span', { texte: e.sousTitre, title: e.sousTitre })))));
      prec.hidden = suiv.hidden = elements.length <= parVue;
      prec.disabled = page === 0; suiv.disabled = (page + 1) * parVue >= elements.length;
    }
    prec.addEventListener('click', () => { if (page > 0) page--; dessiner(); });
    suiv.addEventListener('click', () => { page++; dessiner(); });
    async function maj(lire) {
      try {
        const r = await lire();
        if (it.rafraichir === false) marquerReleve(noeud, r?.[RELEVE]);
        elements = r.elements;
        demo.hidden = !r.demo;
        etat.textContent = elements.length ? '' : 'Aucun ajout récent';
        etat.hidden = elements.length > 0;
        piste.hidden = !elements.length;
        dessiner();
      } catch {
        if (it.rafraichir === false) marquerReleve(noeud);
        etat.hidden = false;
        etat.textContent = 'Indisponible pour le moment';
      }
    }
    if (it.rafraichir === false) void maj(() => lireSource(cheminListe));
    else surveillerSource(noeud, cheminListe, maj);
    return noeud;
  };
}

// ---------- Widgets alimentés par /api/widget/<nom> ----------
// Charge les données, redessine à chaque réponse, affiche un message sobre en cas d'échec.
function vivant(noeud, chemin, dessiner) {
  surveillerSource(noeud, chemin, async (lire) => {
    try { dessiner(await lire()); noeud.classList.remove('hors-ligne'); sansDonnees(noeud, false); retablirLienDocker(noeud); }
    catch (e) {
      // Premier chargement encore en cours côté serveur (#529) : l'état « Chargement… » reste affiché, sans alerte.
      if (e?.preparation && !('donneesRecues' in noeud.dataset)) return;
      if (e?.nonConfiguree === 'docker' && !('donneesRecues' in noeud.dataset)) {
        const message = noeud.querySelector(':scope > .widget-indisponible') ?? noeud.appendChild(el('div', { classe: 'widget-indisponible' }));
        noeud.classList.add('sans-donnees');
        signalerDockerNonConfigure(noeud, message, 'widget-docker-message');
        return;
      }
      noeud.classList.add('hors-ligne'); sansDonnees(noeud, true);
    }
  });
}

function vitrine(w, it) {
  const valeurs = el('dl', { classe: 'vitrine-valeurs' });
  const graphe = el('div', { classe: 'vitrine-graphe', hidden: true });
  const noeud = carte('vitrine', el('header', {}, el('h3', {}, iconeMono('appareil'), el('span', { texte: w.label }))), graphe, valeurs);
  vivant(noeud, '/api/vitrine/' + encodeURIComponent(w.config.id), (donnees) => {
    const lignes = Array.isArray(donnees?.lignes) ? donnees.lignes.slice(0, 6) : [];
    valeurs.replaceChildren(...lignes.map(({ nom, valeur }) => el('div', {}, el('dt', { texte: nom || w.label }), el('dd', { texte: String(valeur) }))));
    const points = Array.isArray(donnees?.points) ? donnees.points.filter(Number.isFinite).slice(-24) : [];
    if (points.length >= 2) {
      const min = Math.min(...points), ecart = Math.max(1, Math.max(...points) - min);
      const d = points.map((v, i) => `${i ? 'L' : 'M'}${i / (points.length - 1) * 300} ${68 - (v - min) / ecart * 56}`).join(' ');
      graphe.hidden = false;
      graphe.replaceChildren(svg('svg', { viewBox: '0 0 300 72', preserveAspectRatio: 'none', role: 'img', 'aria-label': 'Évolution de la mesure' },
        svg('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': 2, 'vector-effect': 'non-scaling-stroke' })));
    } else { graphe.hidden = true; graphe.replaceChildren(); }
    if (!lignes.length) valeurs.replaceChildren(el('p', { classe: 'etat', texte: 'Aucune valeur disponible' }));
  });
  return noeud;
}
const nombreFr = new Intl.NumberFormat('fr-FR');
const MOIS_COURT = new Intl.DateTimeFormat('fr-FR', { weekday: 'short' });
const dateParis = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Europe/Paris' });
function jourParis() {
  const morceaux = Object.fromEntries(dateParis.formatToParts(new Date()).map((p) => [p.type, p.value]));
  return `${morceaux.year}-${morceaux.month}-${morceaux.day}`;
}
const cheminWidget = (it, source) => (it.sourcesPrivees ? '/admin/api/prive/widget/' : '/api/widget/') + source;
const cheminImageWidget = it => it.sourcesPrivees ? '/admin/api/prive/widget-image/' : '/api/image/';

function sorties(w, it) {
  const liste = el('ul');
  const petit = it.w === 2, grand = it.h >= 4;
  const demo = el('span', { classe: 'media-demo', hidden: true, texte: 'Démonstration' });
  const noeud = carte('sorties', el('header', {},
    el('h3', {}, iconeMono('sorties'), el('span', { texte: w.label || 'Sorties', title: w.label || 'Sorties' })), demo), liste);
  if (petit) noeud.classList.add('sorties-petit');
  if (grand) noeud.classList.add('sorties-semaine');
  noeud.append(el('button', { type: 'button', classe: 'sorties-ouvrir', 'data-ouvrir-calendrier': '',
    'aria-label': (w.label || 'Sorties') + ' · Ouvrir Calendrier' }));
  vivant(noeud, cheminWidget(it, 'sorties'), (d) => {
    const aujourdHui = jourParis();
    const limite = new Date(aujourdHui + 'T12:00:00Z');
    limite.setUTCDate(limite.getUTCDate() + (it.h >= 6 ? 14 : 7));
    const elements = grand ? d.elements.filter((e) => e.date >= aujourdHui && e.date < limite.toISOString().slice(0, 10))
      : d.elements.slice(0, petit ? 1 : 3);
    const lignes = [];
    let dernierJour;
    for (const e of elements) {
      const dt = new Date(e.date + 'T12:00:00');
      if (grand && dernierJour !== e.date) lignes.push(el('li', { classe: 'sortie-jour', texte: `${MOIS_COURT.format(dt)} ${dt.getDate()}` }));
      dernierJour = e.date;
      lignes.push(el('li', { classe: 'sortie ' + e.type },
        grand ? null : el('div', { classe: 'quand' }, el('b', { texte: MOIS_COURT.format(dt) }), el('small', { texte: e.heure || String(dt.getDate()) })),
        el('span', { classe: 'trait' }),
        el('div', { classe: 'quoi' }, el('strong', { texte: e.titre, title: e.titre }), el('span', { texte: e.detail, title: e.detail }))));
    }
    liste.replaceChildren(...(lignes.length ? lignes : [el('li', { classe: 'sorties-vides', texte: 'Aucune sortie prévue' })]));
    demo.hidden = !d.demo || petit;
  });
  return noeud;
}

// Santé SMART (#753) : rendu fourni par l'app Serveur, chargé à la demande (rien ne s'affiche si l'app est retirée).
function santeDisques(w, it) {
  const noeud = carte('sante-disques' + (it.w === 2 ? ' petit' : ''), el('header', {}, el('h3', {}, iconeMono('disques'), el('span', { texte: w.label }))));
  void import('/app/modules/serveur/widget-sante-disques.js').then(({ dessinerSanteDisques: dessiner, APERCU_SANTE_DISQUES }) => it.apercu
    ? dessiner(noeud, APERCU_SANTE_DISQUES, { petit: it.w === 2 }) : vivant(noeud, '/admin/api/prive/smart', (d) => dessiner(noeud, d, { petit: it.w === 2 })))
    .catch(() => sansDonnees(noeud, true));
  return noeud;
}

function disques(w, it) {
  if (w.config.source === 'smart') return santeDisques(w, it);
  const synology = w.config.source === 'synology';
  if (synology && (sessionWidgets || it.apercu)) return equipementSynology(w, it);
  const petit = it.w === 2;   // le format grand (4 × 4) n'existe plus (25 novembre 2026)
  // Le titre reste celui du widget : il ne se remplace plus par le nom reçu après le chargement (revue du 8 décembre 2026).
  const titreTexte = el('span', { texte: w.label || 'Disques' }), titre = el('header', {}, el('h3', {}, iconeMono('disques'), titreTexte)), baies = el('div', { classe: 'baies' });
  const bulle = el('div', { classe: 'chaleur-bulle dessous', role: 'tooltip', hidden: true });
  const noeud = carte('disques', titre, baies, bulle);
  if (petit) noeud.classList.add('disques-petit');
  // Infobulle immédiate (survol ou toucher) : nom du disque et température actuelle.
  // État écrit (26/11/2026) : une baie en panne ne se repérait qu'à la couleur de son voyant.
  const ETATS_BAIE = { ok: 'Bon état', attention: 'Attention', erreur: 'Erreur', vide: 'Baie vide' };
  const montrer = (b) => {
    // En visiteur, la route publique ne transmet pas la température : seul l'état est écrit.
    const t = b.dataset.temperature, etat = ETATS_BAIE[b.dataset.etat] ?? 'État inconnu';
    const temperature = t === undefined ? null : t ? `${t} °C` : 'température inconnue';
    bulle.replaceChildren(el('strong', { texte: b.dataset.nom }), el('span', { classe: 'bulle-total', texte: b.dataset.etat === 'vide' ? 'Baie vide' : [etat, temperature].filter(Boolean).join(' · ') }));
    montrerBulleDisque(bulle, b);
  };
  baies.addEventListener('pointerover', (e) => { const b = e.target.closest?.('.baie'); if (b && baies.contains(b)) montrer(b); });
  baies.addEventListener('focusin', (e) => { const b = e.target.closest?.('.baie'); if (b) montrer(b); });
  baies.addEventListener('pointerleave', e => { if (e.pointerType !== 'touch') masquerBulleDisque(bulle); });
  baies.addEventListener('focusout', e => { if (!baies.contains(e.relatedTarget)) masquerBulleDisque(bulle); });
  baies.addEventListener('pointerdown', e => {
    const baie = e.target.closest?.('.baie');
    if (e.pointerType === 'touch' && baie) { baie.focus({ preventScroll: true }); montrer(baie); }
  });
  const afficher = (d) => {
    if (petit) {
      baies.replaceChildren(el('strong', { texte: `${d.baies.filter((b) => b.etat === 'ok').length} / ${d.baies.length}` }),
        el('span', { texte: 'en bon état' }));
      return;
    }
    baies.style.setProperty('--n', String(Math.max(1, Math.min(10, d.baies.length))));   // autant de baies que de disques (8 pour le Synology)
    baies.replaceChildren(...d.baies.slice(0, 10).map((b) => {
      const etat = ETATS_BAIE[b.etat] ?? 'État inconnu';
      const c = el('div', { classe: 'baie ' + b.etat, tabindex: '0', role: 'img', 'aria-label': `${b.nom || 'Disque ' + b.numero} · ${etat}${b.temperature == null ? '' : ' · ' + b.temperature + ' °C'}` },
        el('i', { classe: 'led' }), el('span', { texte: b.etat === 'erreur' ? '!' : String(b.numero) }));
      c.dataset.nom = b.nom || 'Disque ' + b.numero; c.dataset.etat = b.etat;
      if (b.temperature !== undefined) c.dataset.temperature = b.temperature == null ? '' : String(b.temperature);
      return c;
    }));
  };
  if (it.apercu) {
    afficher({ nom: 'Disques du serveur',
      baies: Array.from({ length: 6 }, (_, i) => ({
        numero: i + 1, etat: 'ok', temperature: 32 + i,
      })) });
  } else vivant(noeud, cheminWidget(it, 'disques/' + (synology ? 'synology' : 'nexus')), afficher);
  return noeud;
}

// Classement annuel : on choisit le mois (de janvier au mois en cours) avec les flèches ; l'année est toujours l'année en cours (elle change toute seule).
function classement(w, it) {
  // « Chargement… » centré tant qu'aucun classement n'est arrivé (#529) : jamais une grande carte vide.
  const liste = el('ol', { classe: 'rangs' }), mois = el('p', { classe: 'etat', role: 'status', texte: 'Chargement…' });
  const initial = moisAnneePortail();
  let { mois: courant, annee: anneeCourante } = initial;
  let choisi = courant, anneeChoisie = anneeCourante;
  const prec = el('button', { type: 'button', classe: 'nav', 'aria-label': 'Mois précédent', texte: '‹' });
  const suiv = el('button', { type: 'button', classe: 'nav', 'aria-label': 'Mois suivant', texte: '›' });
  const nav = el('div', { classe: 'mois-nav' }, prec, suiv);
  const noeud = carte('classement', el('header', {}, el('h3', {}, iconeMono('classement'), el('span', { texte: w.label })), nav), mois, liste);
  if (it.h <= 2) noeud.classList.add('classement-podium');
  if (it.h === 4) noeud.classList.add('classement-cinq');
  noeud.classList.add('en-chargement');
  let derniereRequete = 0, cheminActuel, arreter;
  const cheminClassement = () => cheminWidget(it, 'classement' + (choisi === courant ? '' : '/' + choisi));
  const majBoutons = () => { prec.disabled = choisi <= 1; suiv.disabled = choisi >= courant; };
  async function charger(lire) {
    const date = moisAnneePortail();
    const selection = actualiserSelectionAnnuelle({
      moisChoisi: choisi, anneeSelection: anneeChoisie, moisPrecedent: courant,
      anneePrecedente: anneeCourante, moisCourant: date.mois, anneeCourante: date.annee,
    });
    choisi = selection.moisChoisi; anneeChoisie = selection.anneeSelection;
    courant = date.mois; anneeCourante = date.annee;
    if (cheminClassement() !== cheminActuel) { suivreMois(); return; }
    const requete = ++derniereRequete;
    majBoutons();
    try {
      const d = await lire();
      if (requete !== derniereRequete) return;
      nav.hidden = !Number.isInteger(d.numero);          // les flèches n'apparaissent que si la source sait servir un mois précis (champ `numero`)
      mois.textContent = d.mois + (d.demo ? ' · données de démonstration' : '');
      liste.replaceChildren(...d.elements.slice(0, it.h <= 2 ? 3 : it.h === 4 ? 5 : 6).map((e) => el('li', {}, affiche({ titre: e.titre, imageId: e.imageId }, cheminImageWidget(it)),
        el('div', {}, el('strong', { texte: e.titre, title: e.titre }), el('span', { texte: e.detail, title: e.detail })))));
      noeud.classList.remove('hors-ligne', 'en-chargement'); sansDonnees(noeud, false);
    } catch (e) {
      // Collecte Tautulli encore en préparation et rien d'affiché : l'état « Chargement… » reste, sans alerte.
      if (e?.preparation && noeud.classList.contains('en-chargement')) return;
      if (requete === derniereRequete) {
        noeud.classList.add('hors-ligne'); sansDonnees(noeud, true);
      }
    }
  }
  function suivreMois() {
    derniereRequete++;
    arreter?.();
    cheminActuel = cheminClassement();
    arreter = surveillerSource(noeud, cheminActuel, charger, { gererCycle: false });
  }
  prec.addEventListener('click', () => { if (choisi > 1) { choisi -= 1; anneeChoisie = anneeCourante; suivreMois(); } });
  suiv.addEventListener('click', () => { if (choisi < courant) { choisi += 1; anneeChoisie = anneeCourante; suivreMois(); } });
  suivreMois();
  auNettoyage(() => arreter?.());
  return noeud;
}

// Infobulle d’une semaine de l’activité Plex : l’année est toujours écrite, car la grille couvre douze mois glissants et la
// première case (la plus ancienne) tombe le même mois que la semaine en cours (revue du 8 décembre 2026).
const JOUR_MOIS = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const JOUR_SEUL = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', timeZone: 'UTC' });
export function texteSemainePlex(debut, fin) {
  const [a, b] = [debut, fin].map((iso) => new Date(iso + 'T12:00:00Z'));
  const memeAnnee = a.getUTCFullYear() === b.getUTCFullYear(), memeMois = memeAnnee && a.getUTCMonth() === b.getUTCMonth();
  const depart = memeMois ? JOUR_SEUL.format(a) : JOUR_MOIS.format(a) + (memeAnnee ? '' : ' ' + a.getUTCFullYear());
  return `Semaine du ${depart} au ${JOUR_MOIS.format(b)} ${b.getUTCFullYear()}`;
}
const dureePlex = (minutes) => minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`;
// Forme courte pour les colonnes étroites de la semaine (« 3 h 14 ») : la durée complète reste dans l'infobulle.
const dureePlexCourte = (minutes) => minutes >= 60 ? `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}` : `${minutes} min`;
function historique(w, it) {
  if (it.w === 2 || it.h >= 4) {
    const petit = it.w === 2;
    // État neutre jusqu'au premier agrégat : jamais une durée ni une barre inventée (#529).
    const corps = el('div', {}, el('p', { classe: 'etat', role: 'status', texte: 'Chargement…' }));
    if (petit) corps.classList.add('plex-jour');
    else corps.classList.add('plex-semaine');
    const noeud = carte('historique', el('header', {}, el('h3', {}, iconeMono('activite'), el('span', { texte: w.label }))), corps);
    vivant(noeud, cheminWidget(it, 'historique'), (d) => {
      const date = jourParis();
      const jours = d.jours.filter((j) => j.date <= date).slice(-7);
      if (petit) {
        const aujourdHui = jours.find((j) => j.date === date);
        corps.replaceChildren(el('strong', { texte: aujourdHui ? dureePlex(aujourdHui.minutes ?? 0) : '–' }), el('span', { texte: 'Aujourd’hui' }));
      } else {
        const max = Math.max(1, ...jours.map((j) => j.minutes ?? 0));
        corps.replaceChildren(...jours.map((j) => {
          const minutes = j.minutes ?? 0;
          const jour = MOIS_COURT.format(new Date(j.date + 'T12:00:00'));
          const barre = el('i');
          barre.style.setProperty('--barre', (minutes / max * 100) + '%');
          return el('div', { title: j.date + ' · ' + dureePlex(minutes) }, el('span', { texte: dureePlexCourte(minutes) }),
            el('div', { classe: 'plex-barre' }, barre), el('b', { texte: jour }));
        }));
      }
    });
    return noeud;
  }
  // Avant le premier agrégat, la grille et sa légende restent cachées derrière un état neutre (#529) :
  // une légende au-dessus d'une grille vide laissait croire à un an sans lecture.
  const grille = el('div', { classe: 'chaleur', role: 'img', 'aria-label': 'Activité Plex sur 12 mois', hidden: true });
  const total = el('p', { classe: 'etat', role: 'status', texte: 'Chargement…' });
  // Légende : de « moins » à « plus » de lecture dans la journée (mêmes couleurs que les carreaux).
  const legende = el('div', { classe: 'chaleur-legende', 'aria-hidden': 'true', hidden: true }, el('span', { texte: 'Moins' }),
    ...['0', '1', '2', '3', '4'].map((n) => { const c = el('i'); c.dataset.n = n; return c; }), el('span', { texte: 'Plus de lecture' }));
  const bulle = el('div', { classe: 'chaleur-bulle', role: 'tooltip', hidden: true });
  const noeud = carte('historique', el('header', {}, el('h3', {}, iconeMono('activite'), el('span', { texte: w.label }))), legende, grille, total);
  let courant = null;
  // Infobulle immédiate : le jour et le nombre de lectures (rien d'autre).
  function remplir(c) {
    const n = Number(c.dataset.lectures);
    bulle.replaceChildren(el('strong', { texte: texteSemainePlex(c.dataset.debut, c.dataset.fin) }),
      el('span', { classe: 'bulle-total', texte: n === 0 ? 'Aucune lecture' : n === 1 ? '1 lecture' : `${n} lectures` }));
    placer(c);
  }
  // L'infobulle flotte au-dessus de tout (la carte coupe ce qui dépasse) : au-dessus du carreau, ou dessous s'il n'y a pas la place.
  function placer(c) {
    bulle.classList.add('flottante');
    if (!bulle.isConnected) document.body.append(bulle);
    bulle.hidden = false;
    const r = c.getBoundingClientRect(), moitie = bulle.offsetWidth / 2, haut = bulle.offsetHeight;
    const x = Math.min(Math.max(r.left + r.width / 2, moitie + 8), innerWidth - moitie - 8);
    const y = r.top - haut - 8 >= 8 ? r.top - haut - 8 : r.bottom + 8;
    bulle.style.setProperty('--x', x + 'px'); bulle.style.setProperty('--y', y + 'px');
  }
  grille.addEventListener('pointerover', (e) => {
    const c = e.target.closest?.('i'); if (!c || !grille.contains(c) || c === courant) return;
    courant = c; remplir(c);
  });
  grille.addEventListener('pointerleave', () => { courant = null; bulle.hidden = true; bulle.remove(); });
  vivant(noeud, cheminWidget(it, 'historique'), (d) => {
    // Un carré = une semaine, sur 12 mois glissants : on regroupe les 364 jours fournis en 52 semaines (décision du propriétaire, 25 novembre 2026).
    // Du plus ancien au plus récent, quel que soit l’ordre reçu : la première case est la semaine d’il y a un an.
    const jours = (Array.isArray(d.jours) ? d.jours : []).toSorted((a, b) => String(a.date).localeCompare(String(b.date)));
    const semaines = [];
    for (let i = Math.max(0, jours.length - 364); i + 7 <= jours.length; i += 7) {
      const bloc = jours.slice(i, i + 7);
      semaines.push({ debut: bloc[0].date, fin: bloc[6].date, lectures: bloc.reduce((t, j) => t + (j.lectures ?? 0), 0) });
    }
    const max = Math.max(1, ...semaines.map((sem) => sem.lectures));
    grille.replaceChildren(...semaines.map((sem) => {
      const c = el('i', { 'data-debut': sem.debut, 'data-fin': sem.fin, 'data-lectures': String(sem.lectures) });
      c.dataset.n = sem.lectures === 0 ? '0' : String(1 + Math.min(3, Math.floor(((sem.lectures - 1) / max) * 4)));
      return c;
    }));
    grille.hidden = false; legende.hidden = false;
    total.hidden = !d.demo; total.textContent = d.demo ? 'Données de démonstration' : '';
  });
  return noeud;
}

// ---------- Vue privée (mêmes données que Homepage) : seulement avec une session ouverte ----------
const GO = 1024 ** 3;
const fmtMem = (o) => (o == null ? '–' : o >= GO ? (o / GO).toFixed(1).replace('.', ',') + ' Go' : Math.round(o / 1024 ** 2) + ' Mo');
// Pastille d'état d'un conteneur : mêmes règles que Homepage (docker status dot).
// vert = en cours / sain ; bleu = démarrage ; orange = défaillant, arrêté, redémarrage, introuvable ; gris = en pause, créé, inconnu ; rouge = Docker injoignable.
const ETATS_ARRETES = { exited: 'Arrêté', dead: 'Mort', restarting: 'Redémarrage' };
const ETATS_NEUTRES = { created: 'Créé', paused: 'En pause', removing: 'Suppression' };
function etatConteneur(c, erreur = false) {
  if (erreur) return ['rouge', 'Docker indisponible'];
  if (!c) return ['orange', 'Introuvable'];
  if (c.etat === 'running') {
    if (c.sante === 'unhealthy') return ['orange', 'Défaillant'];
    if (c.sante === 'starting') return ['bleu', 'Démarrage'];
    return ['vert', c.sante === 'healthy' ? 'Sain' : 'En cours'];
  }
  if (ETATS_ARRETES[c.etat]) return ['orange', ETATS_ARRETES[c.etat]];
  if (ETATS_NEUTRES[c.etat]) return ['gris', ETATS_NEUTRES[c.etat]];
  return ['gris', 'Inconnu'];
}

// Tri du widget Conteneurs (demande du propriétaire, 25 novembre 2026) : du plus gros consommateur de processeur au plus petit.
// On compare la valeur affichée (arrondie au dixième) puis le nom : deux conteneurs au même affichage ne s'échangent pas à chaque
// actualisation. Les conteneurs sans mesure viennent ensuite, puis ceux qui ne tournent pas (arrêtés, en pause…).
export function trierConteneursParCpu(elements) {
  const rang = (c) => (c?.etat !== 'running' ? 2 : Number.isFinite(c.cpu) ? 0 : 1);
  const cpu = (c) => (Number.isFinite(c?.cpu) ? Math.round(c.cpu * 10) : -1);
  return elements.toSorted((a, b) => rang(a) - rang(b) || cpu(b) - cpu(a) || String(a.nom).localeCompare(String(b.nom), 'fr'));
}

// Docker non raccordé : le widget dit quoi faire au lieu de rester vide. La carte cesse d’être un lien tant que le message
// porte son propre lien vers le guide (pas de lien dans un lien).
function signalerDockerNonConfigure(noeud, conteneur, classe) {
  if ('donneesRecues' in noeud.dataset) return false;
  // Déjà affiché : ne pas recréer le lien à chaque relève, le focus clavier y reste.
  if (!conteneur.querySelector('.docker-non-configure')) conteneur.replaceChildren(messageDockerNonConfiguree(classe));
  if (!('lienSuspendu' in noeud.dataset)) {
    noeud.dataset.lienSuspendu = JSON.stringify([noeud.getAttribute('role'), noeud.getAttribute('tabindex')]);
  }
  noeud.removeAttribute('role');
  noeud.removeAttribute('tabindex');
  return true;
}
// Docker raccordé depuis (portail redémarré sans recharger la page) : la carte redevient un lien.
function retablirLienDocker(noeud) {
  if (!noeud || !('lienSuspendu' in noeud.dataset)) return;
  const [role, tabindex] = JSON.parse(noeud.dataset.lienSuspendu);
  delete noeud.dataset.lienSuspendu;
  if (role !== null) noeud.setAttribute('role', role);
  if (tabindex !== null) noeud.setAttribute('tabindex', tabindex);
}
function conteneurs(w) {
  const liste = el('ul', { classe: 'conteneurs' }), titre = el('h3', {}, iconeMono('liste'), el('span', { texte: w.label, title: w.label })), resume = el('span', { classe: 'resume' });
  const noeud = carte('prive-carte', el('header', {}, titre, resume), liste);
  vivant(noeud, '/admin/api/prive/conteneurs', (d) => {
    const ok = d.elements.filter((c) => c.etat === 'running' && c.sante !== 'unhealthy').length;
    resume.textContent = `${ok} / ${d.elements.length} en bonne santé` + (d.demo ? ' · démo' : '');   // court : le titre du widget ne doit pas être tronqué
    if (liste.matches(':focus-within')) return;
    liste.replaceChildren(...trierConteneursParCpu(d.elements).map((c) => {
      const [couleur, libelle] = etatConteneur(c);
      const probleme = couleur === 'orange' || couleur === 'rouge';
      return el('li', { classe: 'conteneur-ligne' + (probleme ? ' souci' : '') },
        el('i', { classe: 'pastille ' + couleur, title: libelle, role: 'img', 'aria-label': libelle }),
        el('span', { classe: 'nom', texte: c.nom }),
        el('span', { classe: 'mesure', texte: c.cpu == null ? '–' : c.cpu.toFixed(1).replace('.', ',') + ' %' }),
        el('span', { classe: 'mesure', texte: fmtMem(c.memoire) }));
    }));
  });
  return noeud;
}
const nombreMetrique = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1, useGrouping: 'always' });
const unitesOctets = ['o', 'Ko', 'Mo', 'Go', 'To', 'Po'];
function formatOctets(o, suffixe = '') {
  let rang = 0; while (o >= 1000 && rang < unitesOctets.length - 1) { o /= 1000; rang++; }
  return `${nombreMetrique.format(o)} ${unitesOctets[rang]}${suffixe}`;
}

function formatMesure(valeur, unite) {
  if (valeur == null) return '–';
  if (typeof valeur !== 'number') return valeur;
  if (unite === 'kB/s') return valeur < 1000 ? nombreMetrique.format(valeur) + ' Ko/s' : formatOctets(valeur * 1000, '/s');
  if (unite === 'o' || unite === 'o/s') return formatOctets(valeur, unite === 'o/s' ? '/s' : '');
  if (unite === 'TiB') valeur /= 1024 ** 4;
  if (unite === 'jours' && valeur === 1) unite = 'jour';
  return nombreMetrique.format(valeur) + (unite ? ` ${unite}` : '');
}

// Courbes de supervision : aucune valeur n'est interpolée dans du HTML ou du CSS.
const STATS = {
  'prive-stats-cpu': { suffixe: 'cpu', titre: 'CPU', unite: '%' },
  'prive-stats-memoire': { suffixe: 'memoire', titre: 'Mémoire', unite: '%' },
  'prive-stats-reseau': { suffixe: 'reseau', titre: 'Réseau', unite: 'o/s' },
  'prive-stats-disques': { suffixe: 'disques', titre: 'Disques', unite: 'o/s' },
  'prive-stats-freebox': { suffixe: 'freebox', titre: 'Débits Freebox', unite: 'kB/s' },
  'prive-stats-temperatures': { suffixe: 'temperatures', titre: 'Disque température', unite: '°C' },
  'prive-stats-temperature-cpu': { suffixe: 'temperature-cpu', titre: 'Température CPU', unite: '°C' },
};
const TITRES_SERVEUR = {
  cpu: 'CPU', memoire: 'RAM', reseau: 'LAN', disques: 'Disque E/S', temperatures: 'Disque température', 'temperature-cpu': 'Température CPU', docker: 'Docker',   // nom propre, pas un sigle (revue du 8 décembre 2026)
};

const LIBELLES_SERVEUR_DEFAUT = {
  cpu: ['CPU', 'CPU du serveur'], memoire: ['RAM', 'Mémoire du serveur'],
  reseau: ['LAN', 'Réseau du serveur', 'Statistiques réseau'],
  disques: ['Disque', 'Disques', 'Statistiques disques'],
  temperatures: ['Température', 'Températures', 'Températures du serveur', 'Statistiques températures'],
  docker: ['DOCKER', 'Docker', 'Santé des conteneurs'],
};

function libelleServeur(ressource, nomServeur, enregistre) {
  const titre = TITRES_SERVEUR[ressource];
  const libelle = typeof enregistre === 'string' ? enregistre.trim() : '';
  const ancien = new RegExp(`^${titre}\\s+-\\s+Serveur\\s+(.+)$`, 'iu').exec(libelle);
  if (ancien) return `${titre} · ${ancien[1]}`;
  if (libelle && !LIBELLES_SERVEUR_DEFAUT[ressource]?.includes(libelle)) return libelle;
  const hote = typeof nomServeur === 'string' ? nomServeur.trim() : '';
  return hote && hote !== 'Serveur' ? `${titre} · ${hote}` : titre;
}

function titreServeur(texte) {
  return el('span', { classe: 'titre-serveur', texte });
}

const fenetresStats = { '24h': '24 h', '7j': '7 jours', '30j': '30 jours' };
const dateStats = new Intl.DateTimeFormat('fr-FR', {
  timeZone: 'Europe/Paris', weekday: 'short', day: 'numeric', month: 'short',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const couleurStats = (i) => 'stats-couleur-' + i;
// Heure du pic, dans le fuseau réglé du portail (lu à chaque rendu : un changement de réglage s’applique sans recharger).
const heureStats = (date) => new Intl.DateTimeFormat('fr-FR', { timeZone: fuseauReglages(), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date);
const valeurStats = (v, unite) => Number.isFinite(v) ? formatMesure(v, unite) : 'Indisponible';

export function placerBulleStats(x, haut, bas, largeur, hauteur, vueLarge, vueHaute) {
  const bord = 8;
  return {
    x: Math.max(bord, Math.min(x - largeur / 2, vueLarge - largeur - bord)),
    y: haut - hauteur - bord >= bord ? haut - hauteur - bord
      : Math.max(bord, Math.min(bas + bord, vueHaute - hauteur - bord)),
  };
}

function textePointStats(point, serie, i) {
  const details = point.details?.[i];
  return details
    ? 'lecture ' + valeurStats(details.lecture, serie.unite) + ' · écriture ' + valeurStats(details.ecriture, serie.unite)
    : valeurStats(point.valeurs[i], serie.unite);
}

export function lignesBulleStats(point, series) {
  return series.map((serie, i) => ({
    i, nom: serie.nom, valeur: point.valeurs[i], texte: textePointStats(point, serie, i),
  })).sort((a, b) => (b.valeur ?? -Infinity) - (a.valeur ?? -Infinity));
}

// Moyenne centrée sur trois mesures, sans franchir une interruption de collecte.
export function valeurLissee(points, i, serie) {
  const v = points[i].valeurs[serie];
  if (!Number.isFinite(v)) return v;
  const voisins = [points[i - 1]?.valeurs[serie], v, points[i + 1]?.valeurs[serie]].filter(Number.isFinite);
  return voisins.reduce((total, valeur) => total + valeur, 0) / voisins.length;
}

export function graphiqueStats({ points, series, escalier = false, historique = false, palette = false, ratio = 0, lisser = false }, titre) {
  const unite = series[0].unite;
  const debit = unite === 'o/s' || unite === 'kB/s';
  const largeur = 640, hauteur = ratio > 0 ? Math.round(Math.min(480, Math.max(110, 640 / ratio))) : 190, marge = { haut: 12, droite: 12, bas: historique ? 30 : 12, gauche: debit ? 92 : 70 };
  const valeurs = points.flatMap((point) => point.valeurs).filter(Number.isFinite);
  const brutMin = Math.min(...valeurs), brutMax = Math.max(...valeurs);
  const ecart = brutMax - brutMin || Math.max(Math.abs(brutMax) * 0.1, 1);
  const bas = unite === '°C' ? brutMin - ecart * 0.08 : Math.max(0, brutMin - ecart * 0.08);
  const haut = unite === '%' ? Math.min(100, brutMax + ecart * 0.08) : brutMax + ecart * 0.08;
  // Les débits s'affichent en unités binaires : une graduation « ronde » en octets n'y serait pas ronde.
  const reperesY = debit || !valeurs.length ? [haut, (haut + bas) / 2, bas] : graduations(brutMin, brutMax, unite);
  const [max, , min] = reperesY;
  const longueur = largeur - marge.gauche - marge.droite, pas = longueur / Math.max(1, points.length - 1);
  const x = (i) => marge.gauche + i * pas;
  const y = (v) => marge.haut + (max - v) * (hauteur - marge.haut - marge.bas) / (max - min);
  const axes = reperesY.flatMap((valeur) => {
    const yy = y(valeur);
    return [svg('line', { x1: marge.gauche, y1: yy, x2: largeur - marge.droite, y2: yy, class: 'stats-grille' }),
      svg('text', { x: marge.gauche - 6, y: yy, class: 'stats-axe', 'text-anchor': 'end', 'dominant-baseline': 'central', texte: valeurStats(valeur, unite) })];
  });
  const courbes = series.flatMap((_, si) => {
    let trace = '', ouvert = false;
    const seuls = [];
    for (const [i, point] of points.entries()) {
      const v = lisser ? valeurLissee(points, i, si) : point.valeurs[si];
      if (!Number.isFinite(v)) { ouvert = false; continue; }
      trace += ouvert && escalier ? 'H' + x(i).toFixed(1) + ' V' + y(v).toFixed(1) + ' '
        : (ouvert ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1) + ' ';
      if (!ouvert && !Number.isFinite(points[i + 1]?.valeurs[si])) {
        seuls.push(svg('circle', { cx: x(i), cy: y(v), r: 4.5, class: 'stats-point ' + couleurStats(si) }));
      }
      ouvert = true;
    }
    return trace ? [svg('path', { d: trace.trim(), class: 'stats-courbe ' + couleurStats(si), fill: 'none' }), ...seuls] : [];
  });
  const curseur = svg('line', { class: 'stats-curseur', y1: marge.haut, y2: hauteur - marge.bas });
  const reperes = svg('g', { visibility: 'hidden', 'aria-hidden': 'true' }, curseur);
  const formatHeure = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const heures = historique ? points.flatMap((pt, i) => {
    const heure = formatHeure.format(pt.date);
    if (!/^(00|04|08|12|16|20):00$/.test(heure) || i < 3 || i > points.length - 4) return [];
    return [svg('text', { x: x(i), y: hauteur - 5, 'text-anchor': 'middle', class: 'stats-axe', texte: heure })];
  }) : [];
  const graphe = svg('svg', {
    viewBox: '0 0 ' + largeur + ' ' + hauteur, class: 'stats-graphique', role: 'img',
    'aria-label': 'Courbes de supervision · ' + titre,
  }, ...axes, ...heures, ...courbes, reperes);

  const bulle = el('div', { classe: 'stats-bulle', popover: 'auto', role: 'tooltip', hidden: true });
  if (palette) bulle.classList.add('stats-historique');
  // L'infobulle n'est ajoutée à la page qu'au premier survol et retirée ensuite : vide et cachée, elle ne peut jamais s'afficher (ni laisser un coin sombre dans la carte).
  const zone = el('div', { classe: 'stats-trace' }, graphe);
  let selection = -1;
  function masquer() {
    if (selection < 0) return;
    selection = -1;
    reperes.setAttribute('visibility', 'hidden');
    if (bulle.matches?.(':popover-open')) bulle.hidePopover();
    bulle.hidden = true;
    bulle.remove();
  }
  bulle.addEventListener('toggle', (e) => { if (e.newState === 'closed') masquer(); });
  function pointer(e) {
    const repere = graphe.getScreenCTM();
    if (!repere) return;
    const local = new DOMPoint(e.clientX, e.clientY).matrixTransform(repere.inverse());
    if (e.pointerType === 'mouse' && (local.x < marge.gauche || local.x > largeur - marge.droite || local.y < 0 || local.y > hauteur)) {
      masquer(); return;
    }
    const i = Math.min(points.length - 1, Math.max(0, Math.round((local.x - marge.gauche) / pas)));
    if (selection === i) return;
    selection = i;
    const point = points[i];
    // Pastille de sélection façon iOS : taille fixe à l'écran (6 px de rayon), quelle que soit la taille du widget.
    const rondPx = 6, echelle = Math.max(.05, Math.hypot(repere.a, repere.b));
    curseur.setAttribute('x1', x(i));
    curseur.setAttribute('x2', x(i));
    reperes.replaceChildren(curseur, ...point.valeurs.flatMap((v, si) =>
      Number.isFinite(v) ? [svg('circle', { cx: x(i), cy: y(v), r: rondPx / echelle, class: 'stats-point stats-pastille ' + couleurStats(si) })] : []));
    reperes.setAttribute('visibility', 'visible');
    bulle.replaceChildren(el('strong', { texte: dateStats.format(point.date).replace(' à ', ', ') }),
      ...lignesBulleStats(point, series).map(({ i, nom, texte }) =>
        el('span', { classe: 'stats-ligne-bulle ' + couleurStats(i), texte: nom + ' : ' + texte })));
    if (bulle.hidden) {
      bulle.hidden = false;
      if (!bulle.isConnected) (typeof bulle.showPopover === 'function' ? zone : document.body).append(bulle);
      if (typeof bulle.showPopover === 'function') bulle.showPopover();
    }
    const rect = graphe.getBoundingClientRect();
    const position = placerBulleStats(new DOMPoint(x(i), 0).matrixTransform(repere).x,
      rect.top, rect.bottom, bulle.offsetWidth, bulle.offsetHeight, innerWidth, innerHeight);
    bulle.style.setProperty('--stats-x', position.x + 'px');
    bulle.style.setProperty('--stats-y', position.y + 'px');
    for (const ligne of bulle.children) tenirSurUneLigne(ligne, 9);
  }
  graphe.addEventListener('pointermove', pointer);
  graphe.addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse') pointer(e); });
  graphe.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse' || typeof bulle.showPopover !== 'function') masquer(); });
  graphe.addEventListener('pointercancel', masquer);
  return zone;
}

function remplirTableauStats(tableau, dernier, series) {
  tableau.replaceChildren(el('caption', { texte: dernier ? 'Dernier relevé · ' + dateStats.format(dernier.date) : 'Aucun relevé' }),
    el('tbody', {}, ...series.map((s, i) => el('tr', {}, el('th', { scope: 'row', texte: s.nom }),
      el('td', { texte: valeurStats(dernier?.valeurs[i], s.unite) })))));
}

export function creerHistoriqueMini(cartes) {
  const courbes = [];
  let selection = null, survol = null, affiche = null;
  const fermer = el('button', { type: 'button', classe: 'stats-mini-fermer', 'aria-label': 'Fermer le détail', texte: '×',
    onclick: fermerDetail, onkeydown: fermerAvecEchap });
  const heure = el('strong'), detail = el('span');
  const bulle = el('div', { classe: 'stats-bulle stats-bulle-mini' }, heure, detail, fermer);

  function rendre() {
    const courant = survol ?? selection;
    if (courant === affiche) return;
    affiche?.courbe.repere.setAttribute('visibility', 'hidden');
    affiche = courant;
    if (!courant) { if (bulle.isConnected) bulle.remove(); return; }
    const { courbe, k } = courant;
    const { date, texte } = courbe.decrire(k);
    const x = k / Math.max(1, courbe.points.length - 1) * 100;
    courbe.repere.setAttribute('x1', x);
    courbe.repere.setAttribute('x2', x);
    courbe.repere.setAttribute('visibility', 'visible');
    heure.textContent = date;
    detail.textContent = courbe.serie.nom + ' : ' + texte;
    fermer.hidden = !selection;
    if (!bulle.isConnected) {
      if (typeof bulle.showPopover === 'function') {
        bulle.setAttribute('popover', 'manual');
        cartes.append(bulle);
        bulle.showPopover();
      } else {
        document.body.append(bulle);
      }
    }
    const graphe = courbe.mini.getBoundingClientRect();
    const cadre = bulle.getBoundingClientRect();
    const position = placerBulleStats(graphe.left + graphe.width * x / 100, graphe.top, graphe.bottom,
      cadre.width, cadre.height, innerWidth, innerHeight);
    bulle.style.setProperty('--stats-x', position.x + 'px');
    bulle.style.setProperty('--stats-y', position.y + 'px');
  }

  function cacher() {
    survol = selection = null;
    rendre();
  }

  function fermerDetail() {
    if (document.activeElement === fermer) selection?.courbe.curseur.focus({ preventScroll: true });
    cacher();
  }

  function fermerAvecEchap(e) {
    if (e.key !== 'Escape' || !affiche) return;
    e.preventDefault();
    e.stopPropagation();
    fermerDetail();
  }

  function choisir(courbe, k, temporaire = false) {
    if (temporaire ? survol?.courbe === courbe && survol.k === k : selection?.courbe === courbe && selection.k === k && !survol) return;
    const point = { courbe, k };
    if (temporaire) survol = point;
    else {
      courbe.curseur.value = String(k);
      const { date, texte } = courbe.decrire(k);
      courbe.curseur.setAttribute('aria-valuetext', date + ' · ' + texte);
      selection = point;
      survol = null;
    }
    rendre();
  }

  function equiper(mini, repere, points, serie, i) {
    const decrire = (k) => ({
      date: dateStats.format(points[k].date),
      texte: textePointStats(points[k], serie, i),
    });
    const dernier = points.length - 1;
    const curseur = el('input', { type: 'range', classe: 'sr-only', min: 0, max: dernier, value: dernier,
      'aria-label': 'Historique · ' + serie.nom });
    const courbe = { curseur, mini, repere, points, serie, decrire };
    courbes.push(courbe);
    const initial = decrire(dernier);
    curseur.setAttribute('aria-valuetext', initial.date + ' · ' + initial.texte);
    const choisirAuPointeur = (e, temporaire) => {
      const r = mini.getBoundingClientRect();
      if (!r.width || !temporaire && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) return;
      const k = Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * dernier);
      choisir(courbe, k, temporaire);
    };
    curseur.addEventListener('focus', () => choisir(courbe, Number(curseur.value)));
    curseur.addEventListener('input', () => choisir(courbe, Number(curseur.value)));
    curseur.addEventListener('keydown', (e) => {
      fermerAvecEchap(e);
      if (e.key?.startsWith('Arrow')) e.stopPropagation();
    });
    mini.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') choisirAuPointeur(e, true); });
    mini.addEventListener('pointerup', (e) => {
      if (e.isPrimary && e.pointerType !== 'mouse') choisirAuPointeur(e, false);
    });
    const quitter = () => {
      if (survol?.courbe !== courbe) return;
      survol = null;
      rendre();
    };
    mini.addEventListener('pointerleave', quitter);
    mini.addEventListener('pointercancel', quitter);
    return el('div', { classe: 'stats-mini-interaction' }, curseur, mini);
  }

  function memoriser() {
    const focus = courbes.find(c => c.curseur === document.activeElement);
    const point = selection && {
      nom: selection.courbe.serie.nom, date: selection.courbe.points[selection.k].date,
    };
    const etat = { point, focus: focus?.serie.nom, fermer: document.activeElement === fermer };
    bulle.remove();
    return etat;
  }

  function restaurer(etat) {
    if (!etat) return;
    const courbe = courbes.find(c => c.serie.nom === etat.point?.nom);
    const k = courbe?.points.findIndex(p => p.date === etat.point.date);
    const focus = courbes.find(c => c.serie.nom === etat.focus);
    if (focus) {
      // Un remplacement de données ne doit pas rouvrir le détail fermé avec Échap.
      focus.curseur.focus({ preventScroll: true });
      cacher();
    }
    if (k >= 0) choisir(courbe, k);
    if (etat.fermer) (k >= 0 ? fermer : courbe?.curseur)?.focus({ preventScroll: true });
  }

  return { equiper, memoriser, restaurer, cacher };
}

// Courbe d’un petit format redessinée aux dimensions mesurées : toute la largeur, sans déformation. Carte cachée : proportions gardées.
function ajusterCourbe(courbe, valeurs, options) {
  const { width = 0, height = 0 } = courbe?.getBoundingClientRect() ?? {}, largeur = Math.round(width), hauteur = Math.round(height);
  if (largeur >= 8 && hauteur >= 8 && courbe.getAttribute('viewBox') !== `0 0 ${largeur} ${hauteur}`) courbe.replaceWith(miniCourbe(valeurs, { ...options, largeur, hauteur }));
}

function statsPrivees(w, it) {
  const metadonnees = STATS[w.type];
  const historiqueAppareils = metadonnees.suffixe === 'freebox';
  const periode = fenetresStats[w.config.fenetre] ? w.config.fenetre : '24h';
  const grand = it?.w >= 4 && it?.h >= 4;
  const petit = !(it?.w >= 4) && ['cpu', 'memoire', 'reseau', 'freebox', 'temperature-cpu'].includes(metadonnees.suffixe);   // petit 2×2 : la valeur en grand et une mini-courbe
  // Petit et moyen formats (idée 1, choix du propriétaire du 1er décembre 2026) : le chiffre d’abord, puis la mini-courbe du socle.
  const vueChiffre = !grand && ['cpu', 'memoire', 'reseau', 'freebox', 'temperature-cpu'].includes(metadonnees.suffixe);
  const enorme = it?.w >= 4 && it?.h >= 6 && ['disques', 'temperatures'].includes(STATS[w.type].suffixe);   // Énorme : une carte par disque sous le graphique
  const compactSansNoms = !grand && ['disques', 'temperatures'].includes(metadonnees.suffixe);
  const ressourceServeur = Object.hasOwn(TITRES_SERVEUR, metadonnees.suffixe);
  const titreTexte = ressourceServeur ? libelleServeur(metadonnees.suffixe, null, w.label) : w.label || metadonnees.titre;
  const texteTitre = ressourceServeur ? titreServeur(titreTexte) : tenirSurUneLigne(el('span', { texte: titreTexte }));
  const titre = el('h3', {}, texteTitre);
  const etat = el('p', { classe: 'stats-etat', role: 'status', texte: 'Chargement…' });
  const graphique = el('div', { classe: 'stats-zone' });
  const temperatureGrand = grand && !enorme && metadonnees.suffixe === 'temperatures';
  const legende = el('ul', { classe: 'stats-legende' });
  if (temperatureGrand) legende.classList.add('stats-legende-courte');
  let seriesCompletes = [];
  const autres = temperatureGrand ? el('button', { type: 'button', classe: 'stats-autres', hidden: true, onclick: () => {
    const dialogue = el('dialog', { classe: 'choix-ios-dialogue', 'aria-label': 'Températures des disques' },
      el('header', {}, el('strong', { texte: 'Températures des disques' }),
        el('button', { type: 'button', 'aria-label': 'Fermer', texte: '×', onclick: () => dialogue.close() })),
      el('ul', { classe: 'stats-legende choix-ios-liste' }, ...seriesCompletes.map(ligneLegende)));
    document.body.append(dialogue);
    dialogue.addEventListener('close', () => dialogue.remove(), { once: true });
    dialogue.showModal();
  } }) : null;
  const ligneLegende = ({ s, i, valeur, afficherValeur }) => el('li', { classe: couleurStats(i) },
    compactSansNoms ? null : el('span', { texte: s.nom, title: s.nom }),
    afficherValeur ? el('b', { texte: valeurStats(valeur, s.unite) }) : null);
  const resume = el('p', { classe: 'stats-resume' });
  const tableau = el('table', { classe: 'sr-only' });
  const machine = ['disques', 'temperatures'].includes(metadonnees.suffixe) ? null : tenirSurUneLigne(el('span', { classe: 'stats-machine', hidden: historiqueAppareils, texte: 'Serveur' }), 8);
  const cartes = el('div', { classe: 'stats-cartes' });
  const noeud = carte('prive-stats ' + (grand ? 'stats-grand' : 'stats-moyen') + (compactSansNoms ? ' stats-sans-noms' : '') + (enorme ? ' stats-enorme' : ''),
    el('header', {}, titre, machine, el('span', { classe: 'stats-periode', texte: fenetresStats[periode] })),
    graphique, cartes, el('div', { classe: 'stats-recapitulatif' }, legende, autres, resume), tableau, etat);
  if (historiqueAppareils) noeud.classList.add('stats-historique');
  if (petit) noeud.classList.add('stats-petit');
  // Petit 2 × 2 des mesures du serveur : la valeur en grand, la courbe dans toute la place restante, qui suit la taille de la tuile.
  const compacte = petit && metadonnees.suffixe !== 'freebox';
  if (compacte) noeud.classList.add('supervision-compacte');
  if (compacte && ressourceServeur) tenirSurUneLigne(texteTitre, 9);
  let ajusterCourbes = null;
  if (compacte && typeof ResizeObserver === 'function') new ResizeObserver(() => ajusterCourbes?.()).observe(graphique);
  let historique;
  // Un seul nettoyage par widget : l’historique est recréé à chaque actualisation.
  auNettoyage(() => historique?.cacher());
  async function maj(lire) {
    try {
      const d = await lire();
      if (ressourceServeur) texteTitre.textContent = libelleServeur(metadonnees.suffixe, d.nomServeur, w.label);
      const seriesBrutes = Array.isArray(d.series) ? d.series : [];
      const pointsBruts = Array.isArray(d.points) ? d.points : [];
      const type = metadonnees.suffixe;
      const thermique = type === 'temperatures' || type === 'temperature-cpu';
      // Les deux widgets partagent le relevé existant. Les indices restent alignés avec les valeurs.
      const indices = seriesBrutes.flatMap((serie, i) => {
        const processeur = serie.nom === 'Processeur';
        return !thermique || processeur === (type === 'temperature-cpu') ? [i] : [];
      });
      const series = indices.map((i) => seriesBrutes[i]);
      const points = thermique ? pointsBruts.map((point) => ({
        ...point, valeurs: indices.map((i) => point.valeurs[i]),
      })) : pointsBruts;
      const dernier = points.findLast((point) => point.valeurs.some(Number.isFinite));
      const mesuresDisponibles = Boolean(dernier);
      noeud.classList.toggle('sans-donnees', !mesuresDisponibles);
      if (metadonnees.suffixe === 'reseau') machine.textContent = 'interface ' + (d.interface || 'inconnue');
      if (enorme && mesuresDisponibles) graphique.replaceChildren();
      else if (!vueChiffre) graphique.replaceChildren(mesuresDisponibles && series.length ? graphiqueStats({ points, series, lisser: metadonnees.suffixe === 'temperatures', escalier: metadonnees.suffixe === 'buse', historique: historiqueAppareils && periode === '24h', palette: historiqueAppareils, ratio: graphique.clientHeight > 40 ? graphique.clientWidth / graphique.clientHeight : 0 }, metadonnees.titre) :
        el('p', { classe: 'stats-vide', texte: ['disques', 'temperatures'].includes(metadonnees.suffixe)
          ? 'Collecte en cours : les courbes par disque apparaissent dans quelques minutes.'
          : 'Aucune mesure disponible pour cette période.' }));
      seriesCompletes = series.map((s, i) => ({ s, i, valeur: dernier?.valeurs[i],
        afficherValeur: temperatureGrand || series.length <= 2 || historiqueAppareils }));
      legende.replaceChildren(...(temperatureGrand ? seriesCompletes.slice(0, 6) : seriesCompletes).map(ligneLegende));
      if (autres) { autres.hidden = series.length <= 6; autres.textContent = '+' + (series.length - 6) + ' autres'; }
      // Énorme : une carte par courbe (disque) = pastille de couleur, nom, valeur actuelle en grand, mini-courbe de la période et min–max.
      const selection = historique?.memoriser();
      historique = enorme && mesuresDisponibles ? creerHistoriqueMini(cartes) : null;
      cartes.replaceChildren(...(enorme && mesuresDisponibles ? series.map((s, i) => {
        const vals = points.map((pt) => pt.valeurs?.[i]);
        const reels = vals.filter(Number.isFinite);
        const actuel = dernier?.valeurs[i];
        const u = s.unite || metadonnees.unite;
        const mini = svg('svg', { viewBox: '0 0 100 24', preserveAspectRatio: 'none', class: 'stats-mini ' + couleurStats(i), 'aria-hidden': 'true' });
        if (reels.length > 1) {
          const bas = Math.min(...reels), haut = Math.max(...reels), ecart = haut - bas || 1;
          let d = '', ouvert = false;
          vals.forEach((v, k) => { if (!Number.isFinite(v)) { ouvert = false; return; } d += `${ouvert ? 'L' : 'M'}${(k / Math.max(1, vals.length - 1) * 100).toFixed(1)} ${(22 - ((v - bas) / ecart) * 20).toFixed(1)} `; ouvert = true; });
          mini.append(svg('path', { d: d.trim(), fill: 'none' }));
        }
        const repere = svg('line', { x1: 0, x2: 0, y1: 0, y2: 24, class: 'stats-repere', visibility: 'hidden' });
        mini.append(repere);
        const courbe = historique.equiper(mini, repere, points, { ...s, unite: u }, i);
        const chaud = u === '°C' && Number.isFinite(actuel) ? (actuel >= 70 ? ' tres-chaud' : actuel >= 55 ? ' chaud' : '') : '';
        return el('div', { classe: 'stats-carte ' + couleurStats(i) },
          el('span', { classe: 'stats-carte-tete' }, el('i', { classe: 'stats-carte-point' }), tenirSurUneLigne(el('span', { classe: 'stats-carte-nom', texte: s.nom }), 8)),
          tenirSurUneLigne(el('b', { classe: 'stats-carte-valeur' + chaud, texte: valeurStats(actuel, u) }), 10), courbe,
          reels.length ? ((minMax) => tenirSurUneLigne(el('small', { texte: minMax }), 8))(`${valeurStats(Math.min(...reels), u)} – ${valeurStats(Math.max(...reels), u)}`) /* « min – max » sans les mots : la ligne était coupée (26/11/2026) */ : el('small', { texte: 'Pas encore de mesure' }));
      }) : []));
      historique?.restaurer(selection);
      remplirTableauStats(tableau, dernier, series);
      resume.replaceChildren();   // plus de ligne « min · moy · max » sous la courbe (retirée à la demande du propriétaire) ; les valeurs restent dans l'infobulle
      if (vueChiffre) {
        // La valeur actuelle en grand, puis la courbe de la période (mêmes relevés, aucune donnée ajoutée) ; deux sens côte à côte.
        legende.replaceChildren();
        const unite = (i) => series[i]?.unite || metadonnees.unite;
        const valeursDe = (i) => points.map((pt) => pt.valeurs?.[i]);
        if (!mesuresDisponibles || !series.length) {
          graphique.replaceChildren(el('p', { classe: 'stats-vide', texte: 'Aucune mesure disponible pour cette période.' }));
        } else if (series.length === 1) {
          const vals = valeursDe(0), reels = vals.filter(Number.isFinite);
          const options = { libelle: titreTexte, unite: unite(0), formater: valeurStats, hauteur: petit ? 34 : 40 };
          const enfants = [chiffreHeros(valeurStats(dernier.valeurs[0], unite(0))), miniCourbe(vals, options)];
          if (!petit && reels.length) {
            const iPic = vals.indexOf(Math.max(...reels)), moyenne = reels.reduce((t, v) => t + v, 0) / reels.length;
            enfants.push(el('p', { classe: 'viz-resume', texte: `Moyenne ${valeurStats(moyenne, unite(0))} · pic ${valeurStats(vals[iPic], unite(0))} à ${heureStats(points[iPic].date)}` }));
          }
          graphique.replaceChildren(el('div', { classe: 'viz-chiffre' }, enfants));
          (ajusterCourbes = compacte ? () => ajusterCourbe(graphique.querySelector('.viz-courbe'), vals, options) : null)?.();
        } else {
          const toutes = [0, 1].flatMap(valeursDe).filter(Number.isFinite);
          const bas = Math.min(0, ...toutes), haut = Math.max(1, ...toutes);
          const sens = series.slice(0, 2).map((s, i) => {
            const valeur = valeurStats(dernier.valeurs[i], unite(i));
            const mesure = chiffreHeros(valeur, ['↓ ', '↑ '][i] + s.nom, petit ? { court: ['↓', '↑'][i] } : {});
            const debit = petit && metadonnees.suffixe === 'reseau' && valeur.match(/^(.+) (\S+\/s)$/u);
            if (debit) mesure.lastElementChild.replaceChildren(debit[1] + ' ', el('span', { classe: 'viz-heros-unite', texte: debit[2] }));
            const options = { libelle: s.nom, unite: unite(i), formater: valeurStats, min: bas, max: haut, largeur: 160, hauteur: 30 };
            return { bloc: el('div', { classe: 'viz-chiffre' }, mesure, miniCourbe(valeursDe(i), options)), vals: valeursDe(i), options };
          });
          graphique.replaceChildren(el('div', { classe: 'viz-duo' }, sens.map(({ bloc }) => bloc)));
          (ajusterCourbes = compacte ? () => sens.forEach(({ bloc, vals, options }) => ajusterCourbe(bloc.lastElementChild, vals, options)) : null)?.();
        }
      }
      etat.textContent = '';   // l’âge est porté une seule fois par le pied commun des widgets
      noeud.classList.remove('hors-ligne');
    } catch {
      etat.textContent = 'Supervision indisponible.';
      if (autres) autres.hidden = true;
      graphique.replaceChildren(); legende.replaceChildren(); resume.replaceChildren(); tableau.replaceChildren(); cartes.replaceChildren();
      historique?.cacher();
      historique = null;
      noeud.classList.add('hors-ligne');
    }
  }
  const source = metadonnees.suffixe === 'temperature-cpu' ? 'temperatures' : metadonnees.suffixe;
  surveillerSource(noeud, `/admin/api/prive/supervision/${source}?fenetre=${encodeURIComponent(periode)}`, maj, {
    lireReleve: (donnees) => {
      return infoReleveDepuisDate(donnees?.dateDernierReleve, CADENCES.supervisionCollecte, Date.now(), donnees?.[RELEVE]);
    },
  });
  return noeud;
}

const SERVICES_SANS_RESEAU = new Set(['homeassistant', 'cloudflared']);

// Libellés raccourcis pour gagner de la place dans les tuiles (affichage seulement ; les données gardent leur nom complet).
const LIBELLES_COURTS = { 'En téléchargement': 'En cours', 'Mises à jour en attente': 'Mises à jour', 'En cours d’exécution': 'En cours',
  'Captures échouées': 'Échecs', 'Demandes échouées': 'Erreurs', 'Indexeurs bloqués': 'Index. bloqués',
  'Connexion': 'Réseau', 'Transcodage': 'Transcod.', 'Alertes indexeurs': 'Indexeurs', 'Démarré depuis': 'Actif', 'Gamerscore': 'Score', 'Dernière mise à jour': 'Mis à jour' };
// Valeurs trop longues pour une tuile étroite : version courte affichée, texte complet dans l'infobulle.
const VALEURS_COURTES = { 'Veille ou injoignable': 'Veille' };
function celluleMetrique(libelle, valeur, minimumValeur = 8, infobulle = `${libelle} — ${valeur}`) {
  const classe = libelle === 'IP publique' ? 'metrique metrique-ip' : 'metrique';
  // Convention : jamais de retour à ligne. Libellé et valeur se réduisent (9 px au minimum) jusqu'à tenir dans la tuile.
  return el('div', { classe, title: infobulle },
    tenirSurUneLigne(el('span', { classe: 'lib', texte: LIBELLES_COURTS[libelle] ?? libelle }), 9), tenirSurUneLigne(el('b', { texte: VALEURS_COURTES[valeur] ?? valeur }), minimumValeur));   // convention : la police descend jusqu'à 6 px (libellé) / 8 px (valeur) plutôt que de déborder
}

function tuilesCatalogue(valeurs, limite, minimumValeur) {
  return valeurs.slice(0, limite).map((mesure) => {
    const [libelle, valeur, unite] = Array.isArray(mesure)
      ? mesure : [mesure.libelle, mesure.valeur, mesure.unite];
    const texte = formatMesure(valeur, unite);
    const cellule = celluleMetrique(libelle, texte, minimumValeur);
    if (/[A-Za-zÀ-ÿ]{4,}/.test(String(texte)) && libelle !== 'IP publique') cellule.classList.add('valeur-longue');
    return cellule;
  });
}

function conteneursSante(w, it) {
  const petit = it.w === 2, moyen = it.h === 2 && !petit, detaille = it.h >= 6;
  const texteTitre = titreServeur(libelleServeur('docker', null, w.label));
  const titre = el('h3', {}, texteTitre);
  const contenu = el('div', { classe: 'sante-contenu' });
  const noeud = carte('prive-carte conteneur sante-conteneurs',
    el('header', {}, titre), contenu);
  noeud.classList.toggle('sante-moyen', moyen);
  noeud.classList.toggle('sante-petit', petit);
  const message = (texte) => el('p', { classe: 'sante-message', role: 'status', texte });
  contenu.append(message('Chargement…'));
  async function maj(lire) {
    try {
      const d = await lire();
      retablirLienDocker(noeud);
      texteTitre.textContent = libelleServeur('docker', d.nomServeur, w.label);
      if (contenu.matches(':focus-within')) return;
      // Idée 7 (choix du propriétaire, 1er décembre 2026) : chaque état en forme + mot ; si tout va bien, un seul résumé,
      // sinon seulement les conteneurs en défaut (le grand format garde la liste complète, chacun avec sa forme).
      const surveiller = d.elements.filter(aSurveiller);
      if (petit) {
        const total = d.elements.length;
        const disponibles = total - surveiller.length;
        const compteur = chiffreHeros(disponibles + ' / ' + total);
        compteur.prepend(el('span', { classe: 'sr-only', texte: 'Conteneurs opérationnels : ' }));
        contenu.replaceChildren(compteur);
        return;
      }
      const nombreMajImages = nombreMaj(d.elements);
      const lignesMaj = nombreMajImages ? [Object.assign(etat('attention', resumeMaj(nombreMajImages)),
        { title: resumeMaj(nombreMajImages) })] : [];
      if (moyen && d.elements.length && !surveiller.length) {
        contenu.replaceChildren(etat('ok', 'Tout est en service'), ...lignesMaj);
        return;
      }
      const elements = moyen ? surveiller.slice(0, 3) : d.elements;
      const liste = el('ul', { classe: 'sante-liste', 'aria-label': moyen ? 'Conteneurs à surveiller' : 'Santé des conteneurs' });
      for (const c of elements) {
        const statut = statutSante(c);
        const ligne = etat(niveauConteneur(c), c.nom + ' · ' + statut);
        ligne.title = c.nom + ' · ' + statut;
        const age = 'Âge : ' + ageConteneur(c.age);
        const redemarrages = 'Redémarrages : ' + (c.redemarrages ?? 'inconnue');
        const textesMaj = libelleMaj(c) && 'Image : ' + libelleMaj(c).toLowerCase();
        const raison = raisonMaj(c);
        const infos = detaille ? el('span', { classe: 'sante-infos' },
          el('small', { texte: age, title: age }), el('small', { texte: redemarrages, title: redemarrages }),
          textesMaj ? el('small', { texte: textesMaj, title: textesMaj + (raison ? ' : ' + raison : '') }) : null) : null;
        liste.append(el('li', { classe: 'sante-tuile' }, el('span', { classe: 'sante-ligne' }, ligne), infos));
      }
      const defilement = contenu.firstElementChild?.scrollTop;
      contenu.replaceChildren(...(elements.length ? [liste] : [message('Aucun conteneur')]), ...lignesMaj);
      if (defilement) liste.scrollTop = defilement;
    } catch (e) {
      if (e?.nonConfiguree === 'docker' && signalerDockerNonConfigure(noeud, contenu, 'sante-message')) return;
      if (!contenu.matches(':focus-within')) {
        contenu.replaceChildren(message('Santé indisponible'));
      }
    }
  }
  surveillerSource(noeud, '/admin/api/prive/conteneurs-resume', maj);
  return noeud;
}

function carteCatalogue(nom, icone, [w, h]) {
  const grille = el('div', { classe: 'metriques metriques-service' });
  const etat = el('p', { classe: 'resume', role: 'status' });
  const detail = h >= 4 ? el('div', { classe: 'catalogue-liste', hidden: true }) : null;
  const image = icone ? el('img', { classe: 'ctr-icone', src: icone, alt: '', draggable: 'false' }) : iconeConteneur('', '');
  const noeud = carte('prive-carte conteneur' + (w >= 4 ? ' large' : '') + (h >= 4 ? ' haut' : ''),
    el('header', {}, el('h3', {}, image, tenirSurUneLigne(el('span', { texte: nom, title: nom }), 9))), grille, etat, detail);
  function remplirListe(liste) {
    if (!detail) return;
    detail.hidden = !liste;
    if (!liste) { detail.replaceChildren(); return; }
    const { champs, elements } = liste;
    const entete = el('thead', {}, el('tr', {}, champs.map(({ libelle }) => el('th', { scope: 'col', texte: libelle, title: libelle }))));
    const lignes = elements.map((ligne) => el('tr', {}, champs.map(({ unite }, i) => {
      const texte = ligne[i] === '—' ? '—' : formatMesure(ligne[i], unite);
      return el('td', { texte, title: texte });
    })));
    detail.replaceChildren(elements.length ? el('table', { 'aria-label': 'Détails du service' }, entete, el('tbody', {}, lignes))
      : el('p', { classe: 'tele-vide', texte: 'Aucun élément' }));
    if (elements.length && detail.scrollHeight > detail.clientHeight) detail.tabIndex = 0;
    else detail.removeAttribute('tabindex');
  }
  return { noeud, grille, etat, remplirListe, remplir(valeurs, liste) {
    const tuiles = tuilesCatalogue(valeurs, w >= 4 && h >= 4 && !liste ? 12 : 4, 12);
    grille.style.setProperty('--n', String(Math.max(1, tuiles.length)));
    grille.classList.remove('en-erreur'); grille.replaceChildren(...tuiles);
    remplirListe(liste);
  } };
}

function widgetCatalogue(w, it) {
  const avecDocker = Boolean(w.config.conteneur) && !serviceSansDocker(w.config.service);
  if (SERVICES_RICHES.includes(w.config.service) || SERVICES_CARTES.includes(w.config.service) ||
      avecDocker && (estPetitConteneur(it) || !afficheService(w, it, avecDocker))) return conteneurWidget(w, it);
  const c = carteCatalogue(w.label, w.config.icone, [it.w, it.h]);
  if (w.config.mesures === 'service') c.noeud.classList.add('service-seul');
  if (avecDocker && w.config.mesures !== 'service') {
    const docker = blocDocker(w, it);
    c.noeud.classList.add('avec-mesures-conteneur');
    c.noeud.querySelector('header').append(docker.pastille);
    c.noeud.append(docker.grille);
    docker.suivre(c.noeud);
  }
  const maj = async (lire) => {
    try {
      const r = await lire();
      c.remplir(r.valeurs ?? [], r.liste);
      c.etat.textContent = r.demo ? 'Démonstration' : '';
    } catch {
      c.grille.classList.add('en-erreur');
      c.grille.replaceChildren(messageCatalogueIndisponible());
      c.remplirListe();
      c.etat.textContent = '';
    }
  };
  surveillerSource(c.noeud, '/admin/api/prive/boutique/service/' + encodeURIComponent(w.config.service), maj);
  return c.noeud;
}

function messageCatalogueIndisponible() { return el('span', { classe: 'etat-service', texte: 'Service indisponible' }); }

// CPU sans jauge, comme les autres mesures Docker.
function celluleCpu(cpu, indisponible) {
  const cellule = celluleMetrique('CPU', formatMesure(cpu ?? indisponible, '%'), 12);
  cellule.classList.add('metrique-cpu');   // pas de barre sous le CPU (convention du propriétaire)
  return cellule;
}

// Icône devant le titre d'un widget de conteneur : l'icône de l'app du même nom si elle existe, sinon un petit cube générique.
const ALIAS_ICONES = { 'proxy-portail': 'socket-proxy', 'proxy-serveur': 'socket-proxy' };
const normaliser = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const ICONES_CONTENEURS = new Map(Object.keys(ICONES_APPS).map(id => [normaliser(id), id]));

function iconeConteneur(nom, service) {
  const cles = [ALIAS_ICONES[nom], nom, service].filter(Boolean).map(normaliser);
  const trouvee = Object.entries(appsConnues).find(([id]) => cles.includes(normaliser(id)));
  const attributs = { classe: 'ctr-icone' };
  if (nom === 'portail') return imageIconeApp('/assets/icons/portail.png', attributs);
  if (trouvee?.[1]?.icone) return imageIconeApp(trouvee[1].icone, attributs, { id: trouvee[0] });
  const id = cles.map(cle => ICONES_CONTENEURS.get(cle)).find(Boolean);
  if (id) return imageIconeApp(null, attributs, { id, catalogue: true });
  // Conteneur sans icône connue : l’icône de Serveur, l’app native des conteneurs (suit le thème comme les tuiles du Dock).
  const serveur = cheminsIconeApp('serveur');
  const sombre = document.body.classList.contains('sombre') && document.body.dataset.icones !== 'clair' || document.body.dataset.icones === 'sombre';
  return el('img', { ...attributs, src: sombre ? serveur.sombre : serveur.clair, alt: '', draggable: 'false', decoding: 'async', 'data-icone-systeme': 'serveur' });
}

function outilsServices(icone) {
  return { lire: (chemin) => lireSource(chemin), cellule: celluleMetrique, formater: formatMesure, graphe: graphiqueStats, couleur: couleurStats, icone };
}
function widgetMachines(w, it) {
  return carteMachines(w, it, outilsServices());
}

const SERVICES_CARTES = ['qbittorrent', 'gluetun', 'cloudflared'];
export const infobulleReseau = (sens, enDebit, texte) => enDebit
  ? `${sens} — débit actuel : ${texte}` : `${sens} — total depuis le démarrage du conteneur : ${texte}`;

function blocDocker(w, it) {
  const { conteneur: nom, service } = w.config;
  const avecService = Boolean(service);   // la partie service affiche déjà son propre message de panne
  const compact = normaliser(nom);
  // Home Assistant peut afficher ses mesures réseau et Cloudflare les masque en réseau hôte.
  const maison = service === 'homeassistant' || /^homeassistant(?:\d+)?$/.test(compact);
  const reseau = maison || !SERVICES_SANS_RESEAU.has(service) && !/^cloudflared?(?:\d+)?$/.test(compact);
  const sonarr = service === 'sonarr';
  const quatreMesures = sonarr || estPetitConteneur(it) || estMoyenArr(it, service);
  const indisponible = sonarr ? '—' : '–';
  const enDebit = modeReseauWidget(w.config) === 'debit';
  const grille = el('div', { classe: 'metriques mesures-conteneur sans-reseau',
    role: 'group', 'aria-label': 'Mesures du conteneur' });
  const pastille = el('i', { classe: 'badge-etat gris', role: 'img', 'aria-label': 'Chargement…' });
  const etat = el('span', { classe: 'resume' });
  let recu = false;

  function afficherMesures(c) {
    const mesures = [celluleCpu(c?.cpu, indisponible), celluleMetrique('RAM', c?.memoire == null ? indisponible : fmtMem(c.memoire), 12)];
    // Un conteneur sans réseau propre (Cloudflare en réseau hôte) n'affiche jamais RX ni TX, à aucun format (#568) ;
    // un conteneur avec réseau garde ses quatre tuiles en petit format, en tiret tant que la mesure manque.
    if (reseau) {
      const unite = enDebit ? 'o/s' : 'o';
      // RX et TX sont soit un débit, soit un total selon le réglage du widget : l’infobulle dit lequel (revue du 8 décembre 2026).
      for (const [libelle, valeur, sens] of [['↓ RX', enDebit ? c?.rx : c?.rxTotal, 'Reçu'], ['↑ TX', enDebit ? c?.tx : c?.txTotal, 'Envoyé']]) {
        const mesure = Number.isFinite(valeur);
        const texte = mesure ? formatMesure(valeur, unite) : indisponible;
        if (mesure || quatreMesures) mesures.push(celluleMetrique(libelle, texte, 12, infobulleReseau(sens, enDebit, mesure ? texte : 'mesure indisponible')));
      }
    }
    grille.classList.toggle('sans-reseau', mesures.length === 2);
    grille.classList.toggle('reseau-partiel', mesures.length === 3);
    grille.replaceChildren(...mesures);
  }

  function afficher(c, demo, erreur) {
    const [couleur, statut] = etatConteneur(c, erreur);
    pastille.className = 'badge-etat ' + couleur;
    pastille.setAttribute('aria-label', statut);
    pastille.title = statut;
    etat.textContent = demo && it.w >= 4 ? 'démonstration' : '';
    afficherMesures(c);
  }

  if (quatreMesures) afficherMesures();

  async function maj(lire) {
    try {
      const d = await lire();
      const c = d.elements.find((e) => e.nom === nom);
      recu = true;
      grille.classList.remove('grille-indisponible');
      retablirLienDocker(carteSuivie);
      afficher(c, d.demo);
    } catch (e) {
      afficher(null, false, true);
      if (e?.nonConfiguree === 'docker') {
        pastille.className = 'badge-etat gris';
        pastille.setAttribute('aria-label', pastille.title = 'Lecture de Docker non configurée');
      }
      // Convention « pas de données » : jamais reçu de mesures → « Indisponible » centré au lieu d'une rangée de tirets.
      if (!recu && !avecService && !quatreMesures) {
        grille.classList.add('grille-indisponible');
        if (e?.nonConfiguree === 'docker' && carteSuivie) signalerDockerNonConfigure(carteSuivie, grille, 'equipement-message');
        else grille.replaceChildren(el('p', { classe: 'equipement-message', texte: 'Indisponible' }));
      }
    }
  }
  let carteSuivie = null;
  return { grille, pastille, etat,
    suivre: (noeud) => { carteSuivie = noeud; return surveillerSource(noeud, '/admin/api/prive/conteneurs', maj); } };
}

// Imprimante HP en moyen et plus : ses deux cartouches (noire, trois couleurs) avec une jauge et le pourcentage restant
// (demande du propriétaire, 25 novembre 2026). Sans relevé, « — » : jamais de niveau inventé.
// Idée 2 de la planche (1er décembre 2026) : la jauge est la barre de capacité du socle ; une encre basse prend la couleur
// d’état et son mot (à surveiller à 15 % ou moins, critique à 5 % ou moins).
const CARTOUCHES = [['Encre N.', 'Noir', 'noir'], ['Encre coul', 'Couleur', 'couleur']];
const SEUILS_ENCRE = Object.freeze({ attention: 0.15, critique: 0.05, sens: 'bas' });
function jaugeEncre(v, nom) {
  if (!(Number.isFinite(v) && v >= 0 && v <= 100)) return el('span', { classe: 'viz-capacite', 'aria-hidden': 'true' });
  return barreCapacite(v / 100, { libelle: 'Cartouche ' + (nom === 'Noir' ? 'noire' : 'couleur'), texte: nombreMetrique.format(v) + ' %', seuils: SEUILS_ENCRE });
}
const encreConnue = (v) => Number.isFinite(v) && v >= 0 && v <= 100;
// Nom de la cartouche : une encre basse porte aussi la forme de son niveau (! ou ×), la couleur ne suffit jamais.
function nomEncre(nom, v, nomNormal) {
  const niveau = encreConnue(v) ? niveauRatio(v / 100, SEUILS_ENCRE) : 'normal';
  return niveau === 'normal' ? nomNormal : etat(niveau, nom);
}
function cartouchesImprimante(valeurs) {
  const lire = (cle) => (Array.isArray(valeurs) ? valeurs : []).find((v) => v?.libelle === cle)?.valeur;
  return CARTOUCHES.map(([cle, nom, teinte]) => {
    const v = lire(cle);
    return el('div', { classe: 'cartouche', 'data-teinte': teinte },
      el('span', { classe: 'cartouche-pastille', 'aria-hidden': 'true' }), nomEncre(nom, v, el('span', { classe: 'cartouche-nom', texte: nom })),
      jaugeEncre(v, nom), el('b', { texte: encreConnue(v) ? nombreMetrique.format(v) + ' %' : '—' }));
  });
}

function conteneurWidget(w, it) {
  const { conteneur: nomC, service } = w.config;
  const sansDocker = serviceSansDocker(service);
  const avecDocker = Boolean(nomC) && !sansDocker;
  const petitDocker = avecDocker && estPetitConteneur(it);
  const moyenArr = avecDocker && estMoyenArr(it, service);
  const avecService = afficheMesuresService(w, it, avecDocker);
  const docker = avecDocker && (petitDocker || moyenArr || w.config.mesures !== 'service' || !service || SERVICES_DOCKER_SEUL.includes(service))
    ? blocDocker(w, it) : null;
  const icone = iconeConteneur(nomC, service);
  if (avecService) {
    const outils = { ...outilsServices(icone), docker };
    if (SERVICES_RICHES.includes(service)) return carteServiceRiche(w, it, outils);
    if (SERVICES_CARTES.includes(service) && !(service === 'qbittorrent' && it.h >= 4)) return carteServiceMoyen(w, it, outils);
  }

  const sansApiMaison = service === 'homeassistant' || /^homeassistant(?:\d+)?$/.test(normaliser(nomC));
  const grandListe = avecService && it.h >= 4 && service === 'qbittorrent';
  const listeAPI = grandListe ? listePaginee(ligneTelechargement, 'Aucun téléchargement en cours') : null;
  const resumeAPI = grandListe ? el('p', { classe: 'liste-resume' }) : null;
  const valeursAPI = grandListe ? el('div', { classe: 'metriques metriques-service' }) : null;
  const encre = avecService && service === 'imprimante' && it.w >= 4;
  const extra = grandListe ? el('div', { classe: 'liste-api' }, valeursAPI, resumeAPI, listeAPI.element)
    : encre ? el('div', { classe: 'cartouches-imprimante' })
    : avecService && service && !SERVICES_DOCKER_SEUL.includes(service) ? el('div', { classe: 'metriques metriques-service' }) : null;
  const etat = docker?.etat ?? el('span', { classe: 'resume' });
  const titre = w.label || nomC;
  const titreConteneur = [icone, el('span', { texte: titre, title: titre })];
  const noeud = carte('prive-carte conteneur' + (it.w >= 4 ? ' large' : '') + (it.h >= 4 ? ' haut' : '')
    + (extra ? (docker ? ' avec-mesures-conteneur' : ' service-seul') : ' sans-extra') + (sansDocker ? ' synology' : '')
    + (sansApiMaison ? ' conteneur-maison' : ''),
    el('header', {}, el('h3', { classe: 'conteneur-titre' }, titreConteneur), etat, docker?.pastille), docker?.grille, extra);

  async function majService(lire) {
    try {
      const s = await lire();
      if (grandListe) {
        listeAPI.mettre(s.torrents || []);
        resumeAPI.textContent = '';
        valeursAPI.replaceChildren(...tuilesCatalogue(s.valeurs, 4, 12));
        return;
      }
      if (encre) {
        const lire = (cle) => s.valeurs?.find((v) => v.libelle === cle)?.valeur;
        const etatImprimante = [lire('État'), lire('Dernier relevé') ? 'relevé à ' + lire('Dernier relevé') : null].filter(Boolean).join(' · ');
        extra.classList.remove('en-erreur');
        extra.replaceChildren(el('p', { classe: 'cartouches-etat', texte: etatImprimante, title: etatImprimante }), ...cartouchesImprimante(s.valeurs));
        if (sansDocker) etat.textContent = s.demo ? 'démonstration' : '';
        return;
      }
      const cellules = tuilesCatalogue(s.valeurs, it.h >= 4 ? 8 : 4, 12);
      extra.classList.remove('en-erreur');
      extra.style.setProperty('--n', String(Math.max(1, cellules.length)));   // nombre de tuiles : la rangée se partage la largeur
      extra.replaceChildren(...cellules);
      if (sansDocker) etat.textContent = s.demo ? 'démonstration' : '';
    } catch {
      // Une actualisation ratée ne vide pas l'écran : on garde les dernières valeurs ; le message n'apparaît que si rien n'a jamais été reçu.
      if (grandListe) { if (!valeursAPI.childElementCount) { resumeAPI.textContent = 'Service indisponible'; listeAPI.mettre([]); } }
      else { extra.classList.add('en-erreur'); extra.replaceChildren(messageCatalogueIndisponible()); }   // même message, même place pour tous les widgets
    }
  }

  docker?.suivre(noeud);
  if (extra) surveillerSource(noeud, '/admin/api/prive/service/' + encodeURIComponent(service), majService);
  return noeud;
}

const APPAREILS = { enedis: 'Électricité', freebox: 'Freebox', netgear: 'Commutateur', imprimante: 'Imprimante', synology: 'Synology', playstation: 'PlayStation', xbox: 'Xbox', appletv: 'Apple TV' };
// Appareils dont le widget montre des valeurs détaillées (même affichage que les services) ; les autres (NetGear) n'ont qu'une pastille d'état.
// L’imprimante a une disposition adaptée à sa taille, indépendante des métriques Docker.
function imprimanteWidget(w, it) {
  const petit = it.w === 2;
  const etat = el('span', { classe: 'hp-widget-etat', texte: 'Connexion…' });
  const encres = el('div', { classe: 'hp-widget-encres' });
  const details = el('div', { classe: 'hp-widget-details' });
  const noeud = carte('prive-carte widget-imprimante',
    el('header', {}, el('h3', {}, svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' },
      svg('path', { d: 'M7 8V3h10v5M7 17H3V8h18v9h-4M7 14h10v7H7z' })),
      el('span', { texte: w.label || 'Imprimante' }))), etat, encres, details);
  noeud.dataset.format = petit ? 'petit' : 'moyen';
  const montrer = (valeurs = []) => {
    const lire = cle => valeurs.find(v => v.libelle === cle)?.valeur;
    etat.textContent = typeof lire('État') === 'string' ? lire('État') : 'État inconnu';
    etat.title = etat.textContent;
    encres.replaceChildren(...CARTOUCHES.map(([cle, nom, teinte]) => {
      const v = lire(cle);
      return el('div', { classe: 'hp-widget-cartouche', 'data-teinte': teinte },
        nomEncre(nom, v, el('span', { texte: nom })), el('strong', { texte: encreConnue(v) ? nombreMetrique.format(v) + ' %' : '—' }), jaugeEncre(v, nom));
    }));
    details.replaceChildren(...[['Impressions', lire('Impressions')], ['Connexion', lire('Connexion')]]
      .filter(([, v]) => v !== undefined && v !== null)
      .map(([cle, v]) => el('div', {}, el('span', { texte: cle }), el('b', { texte: String(v) }))));
  };
  montrer();
  async function actualiser(lire) {
    try { const d = await lire(); montrer(d.valeurs); }
    catch { etat.textContent = 'Lecture indisponible'; }
  }
  surveillerSource(noeud, '/admin/api/prive/service/imprimante', actualiser);
  return noeud;
}

// « perime » : relevé de plus de 2 cycles (voir releve.js), jamais affiché en vert.
const ETATS_APPAREILS = { ok: ['vert', 'En ligne'], 'hors-ligne': ['rouge', 'Hors ligne'], perime: ['gris', 'Relevé périmé'], inconnu: ['gris', 'État inconnu'] };
function appareilWidget(w, it) {
  const id = w.config.appareil;
  if (!Object.hasOwn(APPAREILS, id)) return null;
  if (w.config.variante && ['freebox', 'synology'].includes(id)) {
    return carteVarianteServeur({ ...w, config: { machine: id, variante: w.config.variante } }, it, valeurEquipement);
  }
  if (id === 'synology') return equipementSynology(w, it);
  if (id === 'freebox') return carteFreebox(w.label || APPAREILS[id], it, outilsServices());
  if (id === 'enedis') return carteEnedis(w.label || APPAREILS[id], it, { variante: w.config.variante });
  if (APPAREILS_MULTIMEDIAS.includes(id)) return carteAppareilMultimedia(w.label || APPAREILS[id], id, it,
    el('img', { classe: 'ctr-icone', src: '/assets/icons-v2/' + id + '.svg', alt: '', draggable: 'false' }),
    '/admin/api/prive/service/' + id);
  if (id === 'imprimante') return imprimanteWidget(w, it);
  const pastille = el('i', { classe: 'badge-etat gris', role: 'img', 'aria-label': 'État inconnu' });
  // L'état s'écrit aussi en toutes lettres : une simple pastille n'était pas reconnaissable (audit du 25/11/2026).
  const libelleEtat = el('p', { classe: 'appareil-simple-etat', role: 'status', texte: 'Chargement…' });
  const noeud = carte('prive-carte appareil-simple', el('header', {}, el('h3', {}, iconeMono('appareil'), tenirSurUneLigne(el('span', { texte: w.label || APPAREILS[id], title: w.label || APPAREILS[id] }), 9)), pastille), libelleEtat);
  function afficher(etat, ms) {
    const etatValide = Object.hasOwn(ETATS_APPAREILS, etat) ? etat : 'inconnu';
    const [couleur, texte] = ETATS_APPAREILS[etatValide];
    pastille.className = `badge-etat ${couleur}`;
    pastille.setAttribute('aria-label', texte);
    pastille.title = texte;
    const detail = Number.isFinite(ms) && etatValide === 'ok' ? `${texte} · ${ms} ms` : texte;
    libelleEtat.dataset.etat = etatValide;
    libelleEtat.textContent = detail;
    libelleEtat.title = detail;
  }
  async function maj(lire) {
    try { const d = await lire(); afficher(d.etat, d.ms); }
    catch { afficher('inconnu'); }
  }
  surveillerSource(noeud, '/admin/api/prive/appareil/' + id, maj);
  return noeud;
}

// Liste paginée (10 lignes par page, flèches au-delà) : utilisée par le grand widget qBittorrent (téléchargements),
// sous les mesures du conteneur.
const PAR_PAGE = 10;
const ETATS_TELECHARGEMENT = { telechargement: 'Télécharge', attente: 'En attente', pause: 'En pause', erreur: 'Erreur', verification: 'Vérification', metadonnees: 'Métadonnées' };
function listePaginee(creerLigne, texteVide) {
  const liste = el('ul', { classe: 'telechargements' });
  const info = el('span', { classe: 'tele-page', role: 'status', texte: '' });
  const precedent = el('button', { type: 'button', classe: 'tele-fleche', 'aria-label': 'Page précédente', texte: '‹' });
  const suivant = el('button', { type: 'button', classe: 'tele-fleche', 'aria-label': 'Page suivante', texte: '›' });
  const pied = el('footer', { classe: 'tele-pied', hidden: true }, precedent, info, suivant);
  let items = [], page = 0, parPage = PAR_PAGE;
  function dessiner() {
    const pages = Math.max(1, Math.ceil(items.length / parPage));
    page = Math.min(page, pages - 1);
    const vus = items.slice(page * parPage, (page + 1) * parPage);
    liste.replaceChildren(...(vus.length ? vus.map(creerLigne) : [el('li', { classe: 'tele-vide', texte: texteVide })]));
    pied.hidden = pages < 2;
    info.textContent = `${page + 1} / ${pages}`;
    precedent.disabled = page === 0; suivant.disabled = page >= pages - 1;
  }
  precedent.addEventListener('click', () => { page = Math.max(0, page - 1); dessiner(); });
  suivant.addEventListener('click', () => { page += 1; dessiner(); });
  dessiner();
  // Nombre de lignes par page = ce qui tient dans la hauteur disponible (34 px par ligne), au plus 10.
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => {
    const h = liste.clientHeight, n = h > 0 ? Math.max(1, Math.min(PAR_PAGE, Math.floor(h / 34))) : PAR_PAGE;
    if (n !== parPage) { parPage = n; dessiner(); }
  }).observe(liste);
  return { element: el('div', { classe: 'liste-paginee' }, liste, pied), mettre(nouveaux) { items = Array.isArray(nouveaux) ? nouveaux : []; dessiner(); } };
}
function ligneTelechargement(t) {
  const barre = el('span', { classe: 'tele-barre', 'aria-hidden': 'true' }, el('i'));
  barre.firstChild.style.setProperty('--v', String(Math.max(0, Math.min(100, t.progression))));
  return el('li', { classe: 'tele-ligne etat-' + t.etat, title: t.nom },
    el('span', { classe: 'tele-nom', texte: t.nom }),
    el('span', { classe: 'tele-detail', texte: `${nombreFr.format(t.progression)} % · ${t.debit > 0 ? formatMesure(t.debit, 'o/s') : ETATS_TELECHARGEMENT[t.etat] || ''}` }), barre);
}

const atelierMaison = () => globalThis.location?.pathname === ATELIER_MAISON;

function consommationWidget(w) {
  const bouton = el('button', { type: 'button', classe: 'raccourci-maison', texte: w.label, 'data-onglet-maison': 'Énergie' });
  bouton.addEventListener('click', () => {
    if (atelierMaison()) void import('/app/modules/maison/maison.js').then(({ ouvrirMaison }) => ouvrirMaison({ onglet: 'Énergie', exemple: true, source: bouton, autorise: atelierMaison })).catch(() => {});
  });
  const corps = el('div', { classe: 'consommation-mesures', role: 'status', texte: 'Chargement…' });
  const noeud = carte('prive-carte consommation', el('header', {}, el('h3', {}, iconeMono('activite'), bouton)), corps);
  async function actualiser(lire) {
    try {
      const d = await lire();
      const lampes = bilanEnergie(joursEnergie(d, 'jour', d.lampes.filter((l) => !l.prise)));
      const maison = d.maison ? bilanEnergie(joursEnergie(d, 'jour', [d.maison])) : null;
      const lignes = [
        Number.isFinite(lampes.wh) ? celluleMetrique(lampes.estimee ? 'Lampes · estimée' : 'Lampes · mesurée', formatWh(lampes.wh)) : null,
        Number.isFinite(maison?.wh) ? celluleMetrique('Maison · mesurée', formatWh(maison.wh)) : null,
      ].filter(Boolean);
      noeud.classList.toggle('sans-donnees', lignes.length === 0);
      corps.replaceChildren(...(lignes.length ? lignes : [el('small', { texte: 'Aucun relevé aujourd’hui' })]));
    } catch { corps.textContent = 'Consommation indisponible'; }
  }
  if (atelierMaison()) void actualiser(() => DEMO_ENERGIE);
  else surveillerSource(noeud, '/admin/api/prive/maison/energie', actualiser, {
    lireReleve: (donnees) => {
      return infoReleveDepuisDate(donnees?.dateDernierReleve, CADENCES.energieMaison, Date.now(), donnees?.[RELEVE]);
    },
  });
  return noeud;
}

// Lumières de la maison (Hue et AiDot), façon app Maison d'iOS : une tuile-bouton par lampe, ambre quand elle est allumée ; toucher = allumer / éteindre.
// Moyen : une rangée de 4 tuiles, flèches pour voir les suivantes ; Grand : 3 rangées. Jamais de débordement.
const LUMIERES_ATELIER = [
  { id: 'chambre', nom: 'Lampe de la chambre principale', etat: 'on', luminosite: 75 },
  { id: 'cuisine', nom: 'Suspension cuisine', etat: 'off' },
  { id: 'salon', nom: 'Lampadaire du salon', etat: 'on' },
  { id: 'entree', nom: 'Entrée', etat: 'off' },
];

function lumieresWidget(w, it) {
  const moyen = it.h < 4;
  const parPage = moyen ? 4 : 8;
  let toutes = [], page = 0, demo = false, lecture, relecture, revision = 0;
  const grille = el('div', { classe: 'lumieres-grille' });
  const message = el('p', { classe: 'lumieres-message', role: 'status', hidden: true });
  const prec = el('button', { type: 'button', classe: 'nav', 'aria-label': 'Lumières précédentes', texte: '‹' });
  const suiv = el('button', { type: 'button', classe: 'nav', 'aria-label': 'Lumières suivantes', texte: '›' });
  const nav = el('div', { classe: 'mois-nav lumieres-nav', hidden: true }, prec, suiv);
  const titre = el('button', { type: 'button', classe: 'raccourci-maison', texte: w.label || 'Lumières', 'data-onglet-maison': 'Lumières' });
  const noeud = carte('prive-carte lumieres', el('header', {}, el('h3', {}, iconeMono('lampe'), titre), nav), grille, message);
  if (moyen) noeud.classList.add('lumieres-moyen');
  const dire = (t) => { message.textContent = t; message.hidden = !t; };
  // Emplacements fixes : les tuiles sont créées une seule fois par lampe et seulement mises à jour sur place (jamais reconstruites), dans un ordre stable.
  const tuiles = new Map();
  const texteEtat = (l) => (l.etat === 'on' ? (l.luminosite ? `${l.luminosite} %` : 'Allumée') : l.etat === 'off' ? 'Éteinte' : 'Indisponible');
  function relire() {
    clearTimeout(relecture);
    relecture = setTimeout(() => {
      if (!noeud.isConnected) return;
      if (lecture) void lecture.then(relire);
      else void maj();
    }, 900);
  }
  function tuileDe(l) {
    let t = tuiles.get(l.id);
    if (!t) {
      const bouton = el('button', { type: 'button', classe: 'lumiere' });
      const nom = tenirSurUneLigne(el('b'), 9), etat = el('small');   // « Lampadaire » en entier plutôt que « Lampada… » (8/12/2026)
      bouton.append(svg('svg', { viewBox: '0 0 24 24', class: 'lumiere-ico', 'aria-hidden': 'true' },
        ['M12 3a6 6 0 00-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0012 3z', 'M10 19h4'].map((p) => svg('path', { d: p }))), nom, etat);
      const autorise = () => !demo && bouton.isConnected && !document.body.classList.contains('edition')
        && document.body.classList.contains('session-ouverte');
      const file = creerCommandesLampe(l, (action, valeur) => envoyerCommandeLampe(l.id, action, valeur),
        () => { majTuile(t); t.feuille?.actualiser(); });
      t = { bouton, nom, etat, file, revision: 0 };
      async function commander(action, valeur, pause) {
        if (!autorise() || file.etat().etat === 'indisponible') return;
        t.revision = ++revision;
        const ok = await file.ajouter(action, valeur, pause);
        if (ok === false) dire('La commande a échoué.');
        if (ok) dire('');
        if (ok !== null && bouton.isConnected) relire();
        return ok;
      }
      bouton.addEventListener('click', () => void commander(file.etat().etat === 'on' ? 'eteindre' : 'allumer'));
      installerAppuiLong(bouton, async () => {
        try { await chargerFeuilleMaison(); }
        catch { dire('Réglages indisponibles.'); return; }
        if (!autorise() || document.querySelector('.maison-detail-lampe[open]')) return;
        const { dialogue, actualiser } = creerFeuilleLampe({ file, commander, source: bouton, autorise });
        t.feuille = { actualiser };
        const surveiller = new MutationObserver(() => { if (!autorise()) dialogue.close(); });
        surveiller.observe(document.body, { attributes: true, attributeFilter: ['class'], childList: true, subtree: true });
        dialogue.addEventListener('close', () => { surveiller.disconnect(); t.feuille = null; }, { once: true });
        document.body.append(dialogue);
        dialogue.showModal();
      }, { widget: true, autorise });
      tuiles.set(l.id, t);
    }
    return t;
  }
  function majTuile(t) {
    const l = t.file.etat();
    t.bouton.title = `${l.nom}${l.piece ? ' · ' + l.piece : ''}`;
    t.bouton.setAttribute('aria-pressed', String(l.etat === 'on'));
    t.bouton.disabled = l.etat === 'indisponible' || demo;
    t.bouton.classList.toggle('on', l.etat === 'on');
    t.bouton.classList.toggle('indisponible', l.etat === 'indisponible');
    if (t.nom.textContent !== l.nom) t.nom.textContent = l.nom;
    const e = t.file.enAttenteAffichee() ? 'En cours…' : texteEtat(l); if (t.etat.textContent !== e) t.etat.textContent = e; t.etat.title = l.etat === 'indisponible' && typeof l.cause === 'string' ? l.cause : '';
  }
  function dessiner() {
    const pages = Math.max(1, Math.ceil(toutes.length / parPage));
    page = Math.min(page, pages - 1);
    nav.hidden = pages < 2; prec.disabled = page === 0; suiv.disabled = page >= pages - 1;
    const visibles = toutes.slice(page * parPage, (page + 1) * parPage).map((l) => { const t = tuileDe(l); majTuile(t); return t.bouton; });
    const memes = grille.children.length === visibles.length && visibles.every((b, i) => grille.children[i] === b);
    if (!memes) grille.replaceChildren(...visibles);
  }
  prec.addEventListener('click', () => { page = Math.max(0, page - 1); dessiner(); });
  suiv.addEventListener('click', () => { page += 1; dessiner(); });
  function maj(lire = () => lireSource('/admin/api/prive/lumieres')) {
    if (lecture) return lecture;
    const avant = revision;
    const occupees = new Set([...tuiles].filter(([, t]) => t.file.enCours()).map(([id]) => id));
    lecture = (async () => {
      const d = atelierMaison() ? { demo: true, elements: LUMIERES_ATELIER }
        : await lire();
      toutes = d.elements.filter((l) => l.id && !l.groupe).sort((x, y) => String(x.piece || '').localeCompare(String(y.piece || ''), 'fr') || String(x.nom).localeCompare(String(y.nom), 'fr') || String(x.id).localeCompare(String(y.id)));
      demo = Boolean(d.demo);
      for (const lampe of toutes) {
        const t = tuiles.get(lampe.id);
        if (t && t.revision <= avant && !occupees.has(lampe.id)) {
          t.file.synchroniser(lampe);
          t.feuille?.actualiser();
        }
      }
      const ids = new Set(toutes.map((l) => l.id));
      for (const [id, t] of tuiles) if (!ids.has(id) && !t.file.enCours()) tuiles.delete(id);
      // Une source en panne s'explique (« Pont Hue injoignable ») ; sinon des messages de repli sobres (décision du 25/11/2026 :
      // les lampes ne dépendent plus de Home Assistant, donc on ne renvoie plus vers lui).
      const probleme = Array.isArray(d.problemes) && typeof d.problemes[0] === 'string' ? d.problemes[0] : '';
      const MESSAGES_FIXES = ['Aucune lampe : à ajouter dans Maison', 'Aucune lampe ne répond : vérifier AiDot et Hue', 'Aucune lumière', 'Lumières indisponibles'];
      if (probleme) dire(probleme);
      else if (!toutes.length) dire('Aucune lampe : à ajouter dans Maison');
      else if (toutes.every((l) => l.etat === 'indisponible')) dire('Aucune lampe ne répond : vérifier AiDot et Hue');
      else if (MESSAGES_FIXES.includes(message.textContent) || message.dataset.cause) dire('');
      if (probleme) message.dataset.cause = '1'; else delete message.dataset.cause;
      dessiner();
    })().catch(() => {
      dire('Lumières indisponibles');
      for (const t of tuiles.values()) {
        t.file.indisponible();
        majTuile(t);
        t.feuille?.actualiser();
      }
    }).finally(() => {
      lecture = null;
      if ([...tuiles.values()].some((t) => t.file.enAttenteConfirmation())) relire();
    });
    return lecture;
  }
  if (atelierMaison()) void maj();
  else surveillerSource(noeud, '/admin/api/prive/lumieres', maj);
  return noeud;
}

// ISO BMFF : les tailles incluent l'en-tête. Les boîtes partielles ne sont
// acceptées que pendant la réception du segment d'initialisation.
function boiteCamera(vue, debut, fin, partielle = false) {
  if (fin - debut < 8 && partielle) return null;
  if (fin - debut < 8) throw new Error('En-tête MP4 incomplet');
  const taille = vue.getUint32(debut);
  const entete = taille === 1 ? 16 : 8;
  if (fin - debut < entete && partielle) return null;
  if (fin - debut < entete) throw new Error('En-tête MP4 incomplet');
  const longueur = taille === 1 ? Number(vue.getBigUint64(debut + 8)) : taille;
  if (longueur < entete || longueur > fin - debut) {
    if (partielle && longueur >= entete) return null;
    throw new Error('Taille MP4 invalide');
  }
  const type = String.fromCharCode(...new Uint8Array(vue.buffer, vue.byteOffset + debut + 4, 4));
  return { type, corps: debut + entete, fin: debut + longueur };
}

function* boitesCamera(vue, debut, fin) {
  while (debut < fin) {
    const boite = boiteCamera(vue, debut, fin);
    yield boite;
    debut = boite.fin;
  }
}

function typeAac(vue, debut, fin) {
  // Descripteurs MPEG-4 ES, DecoderConfig puis DecoderSpecificInfo.
  for (const [attendu, minimum] of [[3, 3], [4, 13], [5, 1]]) {
    if (debut >= fin || vue.getUint8(debut++) !== attendu) break;
    let longueur = 0, octet;
    for (let n = 0; n < 4 && debut < fin; n++) {
      octet = vue.getUint8(debut++);
      longueur = longueur * 128 + (octet & 127);
      if (!(octet & 128)) break;
    }
    if (octet === undefined || octet & 128 || longueur < minimum || debut + longueur > fin) break;
    fin = debut + longueur;
    if (attendu === 3) {
      const options = vue.getUint8(debut + 2);
      debut += 3;
      if (options & 128) debut += 2;
      if (options & 64) {
        if (debut >= fin) break;
        debut += 1 + vue.getUint8(debut);
      }
      if (options & 32) debut += 2;
    } else if (attendu === 4) {
      if (vue.getUint8(debut) !== 0x40) break;
      debut += 13;
    } else {
      const premier = vue.getUint8(debut);
      const objet = premier >> 3;
      if (objet && objet < 31) return objet;
      if (objet === 31 && longueur >= 2) return 32 + ((premier & 7) << 3) + (vue.getUint8(debut + 1) >> 5);
    }
  }
  throw new Error('Configuration AAC inconnue');
}

function codecCamera(vue, entree) {
  const { type, corps, fin } = entree;
  const audio = type === 'mp4a';
  const avc = type === 'avc1' || type === 'avc3';
  if (!audio && !avc && type !== 'hvc1' && type !== 'hev1') throw new Error('Codec MP4 inconnu');
  const debut = corps + (audio ? 28 : 78);
  const attendu = audio ? 'esds' : avc ? 'avcC' : 'hvcC';
  const config = [...boitesCamera(vue, debut, fin)].find((b) => b.type === attendu);
  const p = config?.corps;
  if (!config || config.fin - p < (audio ? 5 : avc ? 7 : 23)) throw new Error('Configuration MP4 incomplète');
  if (audio) return 'mp4a.40.' + typeAac(vue, p + 4, config.fin);
  const hex = (i) => vue.getUint8(i).toString(16).padStart(2, '0');
  if (avc) return type + '.' + hex(p + 1) + hex(p + 2) + hex(p + 3);
  const profil = vue.getUint8(p + 1);
  const flags = vue.getUint32(p + 2);
  let compatibilite = 0;
  for (let i = 0; i < 32; i++) compatibilite = (compatibilite * 2) + ((flags >>> i) & 1);
  const contraintes = Array.from({ length: 6 }, (_, i) => hex(p + 6 + i).toUpperCase());
  while (contraintes.at(-1) === '00') contraintes.pop();
  const espace = ['', 'A', 'B', 'C'][profil >> 6];
  const niveau = (profil & 32 ? 'H' : 'L') + vue.getUint8(p + 12);
  return [type, espace + (profil & 31), compatibilite.toString(16).toUpperCase(), niveau, ...contraintes].join('.');
}

export function typeInitialisationCamera(octets) {
  const vue = new DataView(octets.buffer, octets.byteOffset, octets.byteLength);
  const moov = [...boitesCamera(vue, 0, vue.byteLength)].find((b) => b.type === 'moov');
  if (!moov) throw new Error('Initialisation MP4 absente');
  function* descriptions(parent, chemin) {
    if (!chemin.length) {
      if (parent.fin - parent.corps < 8) throw new Error('Descriptions MP4 incomplètes');
      yield* boitesCamera(vue, parent.corps + 8, parent.fin);
      return;
    }
    for (const enfant of boitesCamera(vue, parent.corps, parent.fin)) {
      if (enfant.type === chemin[0]) yield* descriptions(enfant, chemin.slice(1));
    }
  }
  const pistes = [...descriptions(moov, ['trak', 'mdia', 'minf', 'stbl', 'stsd'])];
  if (!pistes.some(({ type }) => type !== 'mp4a')) throw new Error('Piste vidéo absente');
  return 'video/mp4; codecs="' + [...new Set(pistes.map((piste) => codecCamera(vue, piste)))].join(',') + '"';
}

// Les lectures réseau et les opérations du SourceBuffer restent séquentielles.
// Seul l'en-tête, avant moov, doit être réassemblé indépendamment de MSE.
async function lireInitialisationCamera(lire) {
  const entete = new Uint8Array(512 * 1024);
  const vue = new DataView(entete.buffer);
  let longueur = 0, debut = 0;
  for (;;) {
    const bloc = await lire();
    const copie = Math.min(bloc.length, entete.length - longueur);
    entete.set(bloc.subarray(0, copie), longueur);
    longueur += copie;
    while (debut < longueur) {
      const boite = boiteCamera(vue, debut, longueur, true);
      if (!boite) break;
      debut = boite.fin;
      if (boite.type === 'moov') {
        const reste = bloc.subarray(copie - (longueur - debut));
        return { initialisation: entete.subarray(0, debut), reste };
      }
    }
    if (longueur === entete.length) throw new Error('Initialisation MP4 trop volumineuse');
  }
}

export function ajusterDirectCamera(video) {
  const plages = video.buffered;
  if (!plages.length) return null;
  const fin = plages.end(plages.length - 1), debut = plages.start(plages.length - 1);
  const position = video.currentTime, retard = fin - position;
  if (fin - debut >= .12 && (position < debut || retard > .95)) {
    video.currentTime = Math.max(debut, fin - .35);
    video.playbackRate = 1;
  } else video.playbackRate = retard > .65 ? 1.04 : 1;
  return Math.max(0, fin - 6);
}

function attendreCamera(cible, type, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const retirer = () => {
      cible.removeEventListener(type, reussi);
      cible.removeEventListener('error', echec);
      cible.removeEventListener('abort', echec);
      signal.removeEventListener('abort', echec);
    };
    const reussi = () => { retirer(); resolve(); };
    const echec = () => { retirer(); reject(new Error('Lecture du direct interrompue')); };
    cible.addEventListener(type, reussi);
    cible.addEventListener('error', echec);
    cible.addEventListener('abort', echec);
    signal.addEventListener('abort', echec, { once: true });
  });
}

export function lireDirectCamera(video, chemin, {
  environnement = globalThis, appeler = fetch, delai = 5000,
  indisponible = () => {}, reprise = () => {},
} = {}) {
  const sources = [environnement.ManagedMediaSource, environnement.MediaSource].filter(Boolean);
  let ferme = false, nettoyer = () => {}, reprises = 0, attenteReprise;
  const vider = () => {
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.playbackRate = 1;
  };
  function hls() {
    if (!video.canPlayType('application/vnd.apple.mpegurl')) return indisponible();
    const controles = new AbortController();
    const fin = () => { nettoyer(); nettoyer = () => {}; indisponible(); };
    const attente = setTimeout(fin, 15_000);
    video.addEventListener('playing', () => clearTimeout(attente), { signal: controles.signal });
    video.addEventListener('error', () => { if (video.error) fin(); }, { signal: controles.signal });
    video.addEventListener('ended', fin, { signal: controles.signal });
    const rattrapage = setInterval(() => {
      if (video.paused || !video.seekable.length) return;
      const bord = video.seekable.end(video.seekable.length - 1);
      if (bord - video.currentTime > 7) video.currentTime = bord - 2;
      video.playbackRate = bord - video.currentTime > 3 ? 1.08 : 1;
    }, 2000);
    nettoyer = () => { controles.abort(); clearTimeout(attente); clearInterval(rattrapage); vider(); };
    video.src = chemin + '/hls/stream.m3u8';
  }
  async function mse() {
    const controle = new AbortController(), { signal } = controle;
    let timer, url, lecteur, premier = false, bord = -1;
    const sansFragment = () => controle.abort();
    const surveiller = () => { clearTimeout(timer); timer = setTimeout(sansFragment, delai); };
    const distant = video.disableRemotePlayback;
    nettoyer = () => {
      clearTimeout(timer);
      controle.abort();
      if (lecteur) void lecteur.cancel().catch(() => {});
      if (url) {
        vider();
        if (distant !== undefined) video.disableRemotePlayback = distant;
        environnement.URL.revokeObjectURL(url);
      }
    };
    try {
      surveiller();
      video.addEventListener('error', () => { if (video.error) controle.abort(); }, { signal });
      video.addEventListener('ended', sansFragment, { signal });
      // L'abandon déclenche aussi le repli si l'implémentation de fetch tarde à se terminer.
      const interrompu = new Promise((_, rejet) => signal.addEventListener('abort', () => rejet(signal.reason), { once: true }));
      await Promise.race([interrompu, (async () => {
        const reponse = await appeler(chemin + '/flux', { signal, credentials: 'same-origin', cache: 'no-store', redirect: 'error' });
        signal.throwIfAborted();
        if (!reponse.ok || !reponse.body || reponse.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'video/mp4') {
          void reponse.body?.cancel().catch(() => {});
          throw new Error('Direct MP4 indisponible');
        }
        lecteur = reponse.body.getReader();
        const lire = async () => {
          const { value, done } = await lecteur.read();
          signal.throwIfAborted();
          if (done) throw new Error('Fin du direct MP4');
          return value;
        };
        const { initialisation, reste } = await lireInitialisationCamera(lire);
        const mime = typeInitialisationCamera(initialisation);
        const Source = sources.find((candidate) => candidate.isTypeSupported(mime));
        if (!Source) throw new Error('Codec du direct non pris en charge');
        const media = new Source();
        url = environnement.URL.createObjectURL(media);
        if (Source === environnement.ManagedMediaSource) video.disableRemotePlayback = true;
        const ouverture = attendreCamera(media, 'sourceopen', signal);
        video.src = url;
        await ouverture;
        signal.throwIfAborted();
        const tampon = media.addSourceBuffer(mime);
        const ajouter = async (bloc) => {
          tampon.appendBuffer(bloc);
          await attendreCamera(tampon, 'updateend', signal);
          signal.throwIfAborted();
        };
        await ajouter(initialisation);
        let bloc = reste;
        do {
          if (bloc.length) {
            await ajouter(bloc);
            const coupe = ajusterDirectCamera(video);
            const plages = video.buffered;
            if (plages.length) {
              const fin = plages.end(plages.length - 1);
              if (fin > bord) { bord = fin; surveiller(); }
              if (!premier) {
                premier = true;
                video.play().catch(() => {});
              }
            }
            if (coupe > 0 && tampon.buffered.length && coupe - tampon.buffered.start(0) >= .25) {
              tampon.remove(0, coupe);
              await attendreCamera(tampon, 'updateend', signal);
              signal.throwIfAborted();
            }
          }
          bloc = await lire();
        } while (!signal.aborted);
      })()]);
    } catch {
      if (ferme) return;
      nettoyer();
      nettoyer = () => {};
      reprise();
      if (premier && reprises++ === 0) attenteReprise = setTimeout(mse, 250);
      else hls();
    }
  }
  if (sources.length) void mse();
  else hls();
  return () => {
    if (ferme) return;
    ferme = true;
    clearTimeout(attenteReprise);
    nettoyer();
  };
}

// Caméra (Freebox, pièce) : l'aperçu est FLOU par défaut ; seule la fenêtre ouverte en cliquant montre l'image nette en direct
// (une image renouvelée toutes les ~1,2 s). Rien ne tourne quand la fenêtre est fermée ou que la page est cachée ; fermeture automatique après 2 minutes.
let dialogueCamera, fermerFluxCamera;
export function fermerDirectCamera() {
  fermerFluxCamera?.();
  dialogueCamera?.close();
}
export function cameraWidget(w, { rafraichir = true, w: largeur, h: hauteur, apercu = false, signal, surFermeture, texteVoile } = {}) {
  const camera = w.config?.camera;
  const chemin = '/admin/api/prive/camera' + (camera ? '/' + encodeURIComponent(camera) : '');
  const image = el('img', { classe: 'camera-apercu', alt: '', draggable: 'false' });
  const titre = w.label || 'Caméra';
  const etat = hauteur >= 4 ? el('p', { classe: 'camera-etat', role: 'status', texte: 'Aperçu en cours de chargement' }) : null;
  const voile = texteVoile ?? (largeur === 2 ? 'Aperçu flouté' : 'Aperçu masqué · ouvrir le direct');
  const texte = el('small', { texte: voile });
  const noeud = carte('prive-carte camera' + (largeur === 2 ? ' camera-petit' : etat ? ' camera-grand' : ''),
    el('header', {}, el('h3', {}, iconeMono('camera'), el('span', { texte: titre, title: titre }))),
    el('div', { classe: 'camera-cadre' }, image, el('div', { classe: 'camera-voile' }, texte)), etat);
  noeud.setAttribute('role', 'button'); noeud.setAttribute('tabindex', '0'); noeud.setAttribute('aria-label', (w.label || 'Caméra') + ' : ouvrir le direct');
  let derniereImage = null;   // dernière image reçue (adresse objet) : la fenêtre du direct s'ouvre tout de suite avec elle
  const chargerImage = async () => {
    const r = await lireReponsePortail(chemin, { credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(8_000) });
    if (!r.ok) throw new Error('Caméra indisponible');
    return joindreReleve(await r.blob(), r.headers);
  };
  const actualiserApercu = async (lire) => {
    if (signal?.aborted || document.hidden || (!signal && dialogueCamera?.open)) return;
    try {
      const octets = await lire();
      if (etat) etat.textContent = 'Caméra disponible';
      if (signal?.aborted) return;
      // Sans image, la tuile le dit au lieu de promettre un aperçu (#510).
      noeud.classList.remove('camera-sans-apercu');
      texte.textContent = voile;
      const url = URL.createObjectURL(octets);
      if (apercu) {
        const liberer = () => URL.revokeObjectURL(url);
        image.addEventListener('load', liberer, { once: true });
        image.addEventListener('error', liberer, { once: true });
        image.src = url;
        return;
      }
      const ancienne = derniereImage; derniereImage = url; image.src = url; if (ancienne) URL.revokeObjectURL(ancienne);
    } catch {
      if (etat) etat.textContent = 'Caméra indisponible';
      if (signal?.aborted || image.getAttribute('src')) return;
      noeud.classList.add('camera-sans-apercu');
      texte.textContent = 'Aperçu indisponible';
    }
  };
  const libererApercu = () => {
    if (derniereImage) URL.revokeObjectURL(derniereImage);
    derniereImage = null;
    image.removeAttribute('src');
  };
  if (signal) signal.addEventListener('abort', libererApercu, { once: true });
  else if (rafraichir && !apercu) auNettoyage(libererApercu);
  if (rafraichir && !apercu) surveillerSource(noeud, chemin, actualiserApercu, { charger: chargerImage });
  else void actualiserApercu(() => lireSource(chemin, chargerImage));
  function ouvrirDirect() {
    fermerFenetreReduite('camera');
    fermerDirectCamera();
    const direct = el('img', { classe: 'camera-direct-image', alt: 'Image en direct de la caméra' });
    if (derniereImage) direct.src = derniereImage;   // image nette immédiate, remplacée par la suivante dès qu'elle arrive
    // Vidéo avec son (relayée par le portail depuis go2rtc) : le son est coupé au départ, le bouton l'active. Sans flux, les images continuent d'arriver.
    const video = el('video', { classe: 'camera-direct-video', autoplay: true, muted: true, playsinline: true, 'aria-label': 'Vidéo en direct de la caméra' });
    video.muted = true; video.hidden = true;
    const icoSon = (actif) => svg('svg', { viewBox: '0 0 24 24', class: 'camera-son-ico', 'aria-hidden': 'true' },
      svg('path', { d: 'M4 9v6h4l5 4V5L8 9z' }), ...(actif ? [svg('path', { d: 'M16 9a4 4 0 010 6M18.500 6.500a8 8 0 010 11' })] : [svg('path', { d: 'M16 9l5 6M21 9l-5 6' })]));
    const son = el('button', { type: 'button', classe: 'camera-direct-son', 'aria-label': 'Activer le son', 'aria-pressed': 'false' }, icoSon(false));
    son.addEventListener('click', () => {
      video.muted = !video.muted; if (!video.muted) video.play().catch(() => {});
      son.setAttribute('aria-pressed', String(!video.muted)); son.setAttribute('aria-label', video.muted ? 'Activer le son' : 'Couper le son');
      son.replaceChildren(icoSon(!video.muted));
    });
    // Volume : curseur à côté du bouton du son, réglage mémorisé dans ce navigateur (le son reste coupé à l'ouverture).
    let volumeInitial = 70;
    try { const brut = localStorage.getItem('nexus-camera-volume'); const v = Number(brut); if (brut !== null && Number.isFinite(v) && v >= 0 && v <= 100) volumeInitial = v; } catch { /* stockage indisponible */ }
    // Sur Safari mobile, le niveau peut rester piloté par le système.
    let volumeReglable = false;
    try {
      video.volume = 0.5;
      volumeReglable = video.volume === 0.5;
      if (volumeReglable) video.volume = volumeInitial / 100;
    } catch { /* niveau réservé au système */ }
    const volume = el('input', { type: 'range', classe: 'camera-direct-volume', min: '0', max: '100', step: '5', value: String(volumeInitial),
      'aria-label': 'Volume', title: 'Volume' });
    volume.addEventListener('input', () => {
      const v = Number(volume.value);
      video.volume = v / 100;
      try { localStorage.setItem('nexus-camera-volume', String(v)); } catch { /* stockage indisponible */ }
      if (v > 0 && video.muted) son.click();
      else if (v === 0 && !video.muted) son.click();
    });
    const fixe = el('span', { classe: 'camera-direct-fixe', role: 'status', hidden: true, texte: 'Image fixe' });
    const audio = el('div', { classe: 'camera-direct-audio', role: 'group', 'aria-label': 'Audio du direct', hidden: true },
      son, volumeReglable ? volume : el('span', { classe: 'camera-direct-volume-systeme', texte: 'Volume système' }));
    // Un dialogue ne peut pas être la cible de requestFullscreen.
    const scene = el('div', { classe: 'camera-direct-scene' }, direct, video, fixe);
    const demanderPleinEcran = scene.requestFullscreen || scene.webkitRequestFullscreen;
    const icone = (...traces) => svg('svg', { viewBox: '0 0 24 24', class: 'camera-son-ico', 'aria-hidden': 'true' },
      ...traces.map((d) => svg('path', { d })));
    const pleinEcran = el('button', { type: 'button', classe: 'camera-direct-plein-ecran', 'aria-label': 'Plein écran', title: 'Plein écran',
      hidden: !demanderPleinEcran && typeof video.webkitEnterFullscreen !== 'function' },
    icone('M4 9V4h5', 'M20 9V4h-5', 'M4 15v5h5', 'M20 15v5h-5'));
    // Barre de contrôles toujours visible, y compris en plein écran où la barre de fenêtre est masquée (#510).
    const fermerDirect = el('button', { type: 'button', classe: 'camera-direct-fermer', 'aria-label': 'Fermer le direct', title: 'Fermer' },
      icone('M6 6l12 12', 'M18 6L6 18'));
    const commandes = el('div', { classe: 'camera-direct-commandes', role: 'group', 'aria-label': 'Commandes du direct' },
      fermerDirect, el('span', { classe: 'camera-direct-espace' }), audio, pleinEcran);
    const barre = el('header', { classe: 'detail-entete camera-barre' });
    scene.append(commandes);
    const dialogue = el('dialog', { classe: 'camera-direct', 'aria-label': w.label || 'Caméra' }, barre, scene);
    fermerDirect.addEventListener('click', () => dialogue.close());
    dialogueCamera = dialogue;
    // Plein écran du navigateur : on demande la page entière (une fenêtre modale ne peut pas être mise seule en plein écran) ; Safari utilise l'écriture préfixée.
    const sortirPleinEcran = () => (document.exitFullscreen || document.webkitExitFullscreen)?.call(document);
    pleinEcran.addEventListener('click', () => {
      if (document.fullscreenElement || document.webkitFullscreenElement) { try { Promise.resolve(sortirPleinEcran()).catch(() => {}); } catch { /* déjà sorti */ } }
      else if (demanderPleinEcran) { try { Promise.resolve(demanderPleinEcran.call(scene)).catch(() => {}); } catch { /* refusé par le navigateur */ } }
      else if (!video.hidden) video.webkitEnterFullscreen?.();
    });
    dialogue.addEventListener('close', () => { if (document.fullscreenElement || document.webkitFullscreenElement) { try { Promise.resolve(sortirPleinEcran()).catch(() => {}); } catch { /* déjà sorti */ } } }, { once: true });
    let boucle, arret, arreterFlux;
    let ouvert = true, lecture = false;
    const controleApercu = new AbortController();
    // La dernière image reste visible pendant le chargement ou si le direct est indisponible.
    const suivante = async () => {
      if (!ouvert || lecture) return;
      const debut = Date.now();
      try {
        const r = await lireReponsePortail(chemin + '?t=' + debut, { credentials: 'same-origin', cache: 'no-store', signal: controleApercu.signal });
        if (r.ok) {
          const image = await r.blob();
          if (ouvert && !lecture) {
            const ancienne = direct.dataset.objet;
            direct.src = direct.dataset.objet = URL.createObjectURL(image);
            if (ancienne) URL.revokeObjectURL(ancienne);
          }
        }
      } catch { /* on réessaie tant que la fenêtre est ouverte */ }
      if (ouvert && !lecture) boucle = setTimeout(suivante, Math.max(0, 400 - (Date.now() - debut)));
    };
    const montrerImage = (indisponible) => {
      if (!ouvert || !dialogue.open) return;
      const relancer = lecture;
      lecture = false;
      fixe.hidden = !indisponible;
      direct.hidden = false;
      video.hidden = true;
      if (audio.contains(document.activeElement)) (pleinEcran.hidden ? fermerDirect : pleinEcran).focus();
      audio.hidden = true;
      if (relancer) suivante();
    };
    video.addEventListener('playing', () => {
      if (!ouvert || !dialogue.open) return;
      lecture = true;
      clearTimeout(boucle);
      video.hidden = false; direct.hidden = true; fixe.hidden = true; audio.hidden = false;
    });
    const quandMasquee = () => { if (document.hidden) dialogue.close(); };
    document.addEventListener('visibilitychange', quandMasquee);
    const fin = () => {
      ouvert = false;
      arreterFlux?.();
      controleApercu.abort();
      clearTimeout(boucle); clearTimeout(arret);
      document.removeEventListener('visibilitychange', quandMasquee);
      if (direct.dataset.objet) URL.revokeObjectURL(direct.dataset.objet);
      if (dialogueCamera === dialogue) {
        dialogueCamera = null;
        fermerFluxCamera = null;
      }
      dialogue.remove();
      surFermeture?.();
    };
    dialogue.addEventListener('close', fin);
    fermerAuClicExterieur(dialogue);
    document.body.append(dialogue);
    equiperFenetre(dialogue, barre, { id: 'camera', titre, privee: true, conserver: false,
      source: noeud, rappel: () => { if (noeud.isConnected) ouvrirDirect(); } });
    if (dialogue.open) void api('prive/camera/' + encodeURIComponent(camera || 'chambre') + '/direct', { method: 'POST' }).catch(() => {});
    arreterFlux = fermerFluxCamera = lireDirectCamera(video, chemin, {
      reprise: () => montrerImage(false),
      indisponible: () => montrerImage(true),
    });
    suivante();
    arret = setTimeout(() => dialogue.close(), 120_000);
  }
  noeud.addEventListener('click', () => { if (!document.body.classList.contains('edition')) ouvrirDirect(); });
  noeud.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && !document.body.classList.contains('edition')) { e.preventDefault(); ouvrirDirect(); } });
  return noeud;
}

const REGISTRE = {
  vitrine,
  'prive-services': widgetSupervisionServices,
  'prive-conteneurs': conteneurs, 'prive-conteneurs-sante': conteneursSante, 'prive-conteneur': conteneurWidget, 'prive-catalogue': widgetCatalogue,
  'prive-machines': widgetMachines, actualites: equipementActualites, 'prive-actualites': equipementActualites, 'prive-activite': equipementActivite,
  'prive-appareil': appareilWidget, 'prive-consommation': consommationWidget, 'prive-lumieres': lumieresWidget, 'prive-camera': cameraWidget,
  ...Object.fromEntries(Object.keys(STATS).map((type) => [type, statsPrivees])),
  horloge, meteo,
  'media-recents': media('recents', 'Ajouts récents Plex'),
  'media-livres': media('livres', 'Ajouts récents Kavita'),
  lecture: lectureIOS, sorties, disques, 'media-classement': classement, 'media-historique': historique,
};

// Comme sur iPad, toucher un widget ouvre son application : l'app choisie dans le widget (config.app), sinon l'app qui correspond à son service.
let appsConnues = {}, sessionWidgets = false;
export const definirApps = (apps, session = false) => { appsConnues = apps || {}; sessionWidgets = session; };
const normal = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
function appDuWidget(w) {
  const choix = w.config && w.config.app;
  if (choix && appsConnues[choix]) return appsConnues[choix];
  const prive = sessionWidgets;
  const natifs = {
    horloge: 'horloge', meteo: 'meteo', sorties: 'calendrier',
    actualites: 'actualites', 'prive-actualites': 'actualites',
    'prive-lumieres': 'maison', 'prive-camera': 'maison',
    'prive-consommation': 'maison', 'prive-activite': 'maison', 'prive-machines': 'serveur', 'prive-conteneurs': 'serveur',
    'prive-services': 'serveur', 'prive-conteneurs-sante': 'serveur',
    disques: w.config?.source === 'synology' ? 'synology' : 'serveur',
  };
  const appareil = w.config?.appareil;
  const idNatif = w.type === 'prive-appareil' ? ({ imprimante: 'hp', enedis: 'maison', netgear: 'reseau' }[appareil] || appareil)
    : w.type.startsWith('prive-stats-') ? 'serveur' : natifs[w.type];
  if (idNatif && moduleDisponible(idNatif) && (prive || ['meteo', 'horloge', 'actualites', 'calendrier'].includes(idNatif))) {
    return { systeme: idNatif };
  }
  const parType = { lecture: 'plex', 'media-recents': 'plex', 'media-livres': 'kavita', 'media-classement': 'plex', 'media-historique': 'plex' };
  if (parType[w.type] && appsConnues[parType[w.type]]) return appsConnues[parType[w.type]];
  if (w.type === 'disques' && w.config.source === 'synology') return appsConnues.synology || null;
  if (w.type === 'prive-conteneur' || w.type === 'prive-appareil' || w.type === 'prive-catalogue') {
    const noms = [w.config.service, w.config.conteneur, w.config.appareil].map(normal).filter(Boolean);
    for (const [id, a] of Object.entries(appsConnues)) if (noms.includes(normal(id)) || noms.includes(normal(a.label))) return a;
  }
  return null;
}
// Comme Homepage : un widget de conteneur dont le « site de référence » est réglé (config.app, choisi dans Réglages > Conteneurs) s'ouvre
// dans un nouvel onglet quand on le touche. Sans réglage, il reste un simple affichage (Plex / Kavita récents, etc. aussi).
function attacherLien(noeud, w) {
  if (['prive-services', 'prive-camera', 'meteo', 'prive-lumieres', 'actualites', 'prive-actualites'].includes(w.type) || w.type.startsWith('prive-stats-')) return noeud;
  const app = appDuWidget(w);
  if (app?.systeme) {
    noeud.dataset.systeme = app.systeme;
    noeud.title = 'Ouvrir l’app';

    noeud.tabIndex = 0; noeud.setAttribute('role', 'link');
    noeud.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target === noeud) noeud.click(); });
    return noeud;
  }
  const href = app && lienSur(app.href);
  if (!href) return noeud;
  const ouvrir = () => { if (!document.body.classList.contains('edition')) window.open(href, '_blank', 'noopener,noreferrer'); };
  noeud.dataset.lienWidget = href;
  noeud.classList.add('cliquable'); noeud.setAttribute('title', 'Ouvrir ' + app.label);
  noeud.setAttribute('tabindex', '0'); noeud.setAttribute('role', 'link');
  noeud.addEventListener('click', (e) => {
    if (!e.target.closest('button, a, input, select, .synology-baies, .equipement-synology:not(.synology-compact) .equipement-interieur')) ouvrir();
  });
  noeud.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target === noeud) ouvrir(); });
  return noeud;
}
// Mini-icône de l’app en couleur devant le titre (choix du propriétaire, 1er décembre 2026, proposition A) : l’app native ou tierce
// qui correspond au widget ; sans app propre, l’app native associée (Serveur pour la supervision et la vitrine). Les conteneurs
// gardent leur logo du catalogue (iconeConteneur). Rendu par style.css à partir de deux variables : il survit aux en-têtes redessinés.
const ICONES_NATIVES = {
  horloge: 'horloge', meteo: 'meteo', sorties: 'calendrier', actualites: 'actualites', 'prive-actualites': 'actualites',
  'prive-lumieres': 'maison', 'prive-camera': 'maison', 'prive-consommation': 'maison', 'prive-activite': 'maison',
  'prive-machines': 'serveur', 'prive-conteneurs': 'serveur',
  lecture: 'plex', 'media-recents': 'plex', 'media-classement': 'plex', 'media-historique': 'plex', 'media-livres': 'kavita', vitrine: 'serveur',
};
export function appIconeWidget(w) {
  if (!w?.type || ['prive-conteneur', 'prive-catalogue'].includes(w.type)) return null;
  if (w.type === 'disques') return w.config?.source === 'synology' ? 'synology' : 'serveur';
  if (w.type === 'prive-serveur' || w.type === 'prive-stats-freebox') return /freebox/.test(`${w.type} ${w.config?.variante ?? ''} ${w.config?.machine ?? ''}`) ? 'freebox' : 'serveur';
  if (w.type.startsWith('prive-stats-') || ['prive-services', 'prive-conteneurs-sante'].includes(w.type)) return null;
  if (w.type === 'prive-appareil') {
    const id = ({ imprimante: 'hp', enedis: 'maison' })[w.config?.appareil] ?? w.config?.appareil;
    return cheminsIconeApp(id) ? id : 'serveur';
  }
  return ICONES_NATIVES[w.type] ?? 'serveur';
}
function poserIconeApp(noeud, w) {
  const chemins = cheminsIconeApp(appIconeWidget(w));
  if (!chemins) return;
  noeud.classList.add('icone-app-widget');
  noeud.style.setProperty('--icone-app-clair', `url("${chemins.clair}")`);
  noeud.style.setProperty('--icone-app-sombre', `url("${chemins.sombre}")`);
}
export function fabriquerWidget(w, it) {
  const f = w && REGISTRE[w.type];
  const noeud = f ? f(w, it) : null;
  if (noeud) poserIconeApp(noeud, w);
  if (noeud && ['prive-conteneur', 'prive-catalogue'].includes(w.type)
      && w.config.conteneur && !serviceSansDocker(w.config.service)) {
    noeud.classList.add('carte-docker');
  }
  if (noeud && document.body.classList.contains('edition') && widgetReservePrive(w)) {
    noeud.classList.add('widget-prive-verrouille');
    noeud.append(el('span', { classe: 'widget-verrou-prive', titre: 'Privé uniquement', ariaLabel: 'Privé uniquement' },
      svg('svg', { viewBox: '0 0 16 16', focusable: 'false' }, svg('path', { d: 'M4.5 7V5a3.5 3.5 0 017 0v2M3.5 7h9v7h-9z' }))));
  }
  return noeud ? attacherLien(noeud, w) : null;
}

// ---------- Pile de widgets (comme sur iOS) : plusieurs widgets de même taille l'un sur l'autre ----------
// On change de widget avec la molette ou un glissement vertical, en cliquant un point sur le côté, avec les flèches du clavier,
// ou automatiquement (réglage « Rotation intelligente », en pause au survol ou au focus).
export function fabriquerPile(pile, widgets, it) {
  const noeuds = pile.widgets.map((id) => {
    const noeud = fabriquerWidget(widgets[id], it);
    if (noeud) noeud.dataset.pileWidget = id;
    return noeud;
  }).filter(Boolean);
  if (noeuds.length === 0) return null;
  if (noeuds.length === 1) return noeuds[0];
  const piste = el('div', { classe: 'pile-piste' }, noeuds.map((n) => { n.classList.add('pile-element'); return n; }));
  const points = el('div', { classe: 'pile-points', role: 'group', 'aria-label': 'Widgets de la pile' });
  const boite = el('div', { classe: 'pile', role: 'group', 'aria-roledescription': 'pile de widgets', 'aria-label': pile.label, tabindex: '0' }, piste, points);
  let courant = 0, dernierChangement = 0;
  const boutons = noeuds.map((_, i) => el('button', { type: 'button', classe: 'pile-point', 'aria-label': widgets[noeuds[i].dataset.pileWidget]?.label || `Widget ${i + 1} sur ${noeuds.length}`, onclick: (e) => { e.stopPropagation(); aller(i); } }));
  points.append(...boutons);
  function aller(i) {
    courant = ((i % noeuds.length) + noeuds.length) % noeuds.length;
    dernierChangement = Date.now();
    if (noeuds.some((n, k) => k !== courant && n.contains(document.activeElement))) boite.focus({ preventScroll: true });
    noeuds.forEach((n, k) => {
      n.classList.toggle('actif', k === courant);
      n.classList.toggle('avant', k < courant);
      n.setAttribute('aria-hidden', k === courant ? 'false' : 'true');
      n.inert = k !== courant;
    });
    boutons.forEach((b, k) => { b.classList.toggle('actif', k === courant); b.setAttribute('aria-pressed', String(k === courant)); });
  }
  aller(0);
  // Molette (limitée pour ne pas défiler trop vite) et glissement vertical
  let verrou = 0;
  boite.addEventListener('wheel', (e) => {
    if (!e.deltaY || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    if (!e.ctrlKey) e.preventDefault();
    if (e.ctrlKey || Math.abs(e.deltaY) < 8 || Date.now() < verrou) return;
    verrou = Date.now() + 350; aller(courant + (e.deltaY > 0 ? 1 : -1));
  }, { passive: false });
  let depart;
  boite.addEventListener('pointerdown', (e) => {
    if (e.isPrimary && e.pointerType === 'touch' && !document.body.classList.contains('edition')) depart = [e.clientX, e.clientY];
  });
  boite.addEventListener('pointerup', (e) => {
    if (!depart) return;
    const dy = e.clientY - depart[1];
    if (Math.abs(dy) > 36 && Math.abs(dy) > Math.abs(e.clientX - depart[0])) aller(courant + (dy < 0 ? 1 : -1));
    depart = null;
  });
  boite.addEventListener('pointercancel', () => { depart = null; });
  boite.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !boite.contains(e.target)) return;
    const delta = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!delta || e.target !== boite && !points.contains(e.target)) return;
    e.preventDefault(); e.stopPropagation();
    aller(courant + delta);
    if (points.contains(e.target)) boutons[courant].focus();
  });
  // Rotation automatique : jamais en mode modification, ni si l'utilisateur réduit les animations / vient de changer à la main
  if (pile.auto) {
    const delai = (pile.secondes || 10) * 1000;
    planifier(() => {
      if (boite.matches(':hover, :focus-within') || document.hidden || document.body.classList.contains('edition') ||
        document.body.classList.contains('reduire-animations') || matchMedia('(prefers-reduced-motion: reduce)').matches ||
        Date.now() - dernierChangement < delai - 200) return;
      aller(courant + 1);
    }, 1000);
  }
  return boite;
}
