import { chargerInterface } from './charger-interface.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import modele from './exemples/catalogue.json' with { type: 'json' };
import { valider, projectionPublique } from '../server/disposition.js';
import { basculeTheme, debitOctets, grilleCentre, piecesMaison, planPiece, resumeFreebox, resumeImpression, resumeLecture, resumeVpn, tuilesActives } from '../web/public/centre-controle.js';
import { lignesEmpilees } from '../web/public/grille-accueil.js';
import { definirRegion, exemple, formaterHeure, jourCivil, ordreSemaine, partiesHeure, rangDansSemaine, temperature } from '../web/public/region.js';
import { reglagesCorrespondants } from '../web/public/recherche-reglages.js';
import { sectionsRecherche } from '../web/public/recherche.js';
import { contraste } from '../outils/banc/mesure-atelier.mjs';
const { calendrierMois } = await chargerInterface('calendrier', 'calendrier.js');

const lire = (chemin) => readFileSync(new URL('../' + chemin, import.meta.url), 'utf8');

test('le résumé de la Freebox donne l’état, les appareils Wi-Fi et le débit descendant', () => {
  const carte = { etatConnexion: 'En ligne', mesures: [{ libelle: 'Débit ↓', valeur: 2_800_000 }, { libelle: 'Débit ↑', valeur: 82_000 }],
    complements: { bornes: [{ numero: 0, bande: '2,4 GHz', total: 9 }, { numero: 1, bande: '5 GHz', total: 5 }] } };
  assert.deepEqual(resumeFreebox(carte), { etat: 'en-ligne', libelle: 'En ligne', appareilsWifi: 14, debit: 2_800_000 });
  assert.deepEqual(resumeFreebox({ etatConnexion: 'Hors ligne', mesures: [] }),
    { etat: 'hors-ligne', libelle: 'Hors ligne', appareilsWifi: null, debit: null });
  // Valeurs étrangères : jamais d’état inventé, jamais de total négatif ou non entier.
  assert.deepEqual(resumeFreebox({ etatConnexion: { piege: 1 }, complements: { bornes: [{ total: -3 }, { total: 2.5 }, 'x'] } }),
    { etat: 'inconnu', libelle: '', appareilsWifi: null, debit: null });
  assert.deepEqual(resumeFreebox(null), { etat: 'inconnu', libelle: '', appareilsWifi: null, debit: null });
});

test('le débit s’écrit en octets par seconde lisibles', () => {
  assert.equal(debitOctets(2_800_000), '2,8 Mo/s');
  assert.equal(debitOctets(82_000), '82 Ko/s');
  assert.equal(debitOctets(640), '640 o/s');
  assert.equal(debitOctets(null), '—');
  assert.equal(debitOctets(-1), '—');
});

test('les tuiles suivent les modules actifs, dans l’ordre fixe de la maquette', () => {
  const tous = () => true;
  // Tuile Notifications retirée à l'étape 2 : le Centre de notifications s'ouvre par son geste, la touche N et le bouton date et heure.
  assert.deepEqual(tuilesActives(tous).map((t) => t.cle),
    ['reseau', 'lecture', 'maison', 'theme', 'verrou', 'silence', 'reglages', 'telecommande', 'imprimante', 'soiree', 'eteindre']);
  assert.ok(!tuilesActives((id) => id !== 'appletv').some((t) => t.cle === 'telecommande'), 'sans le module Apple TV, aucune tuile');
  assert.deepEqual(tuilesActives((id) => id !== 'maison' && id !== 'atelier3d').map((t) => t.cle), ['reseau', 'lecture', 'theme', 'verrou', 'silence', 'reglages', 'telecommande']);
  assert.deepEqual(tuilesActives(tous)[0].ronds, ['vpn', 'freebox', 'wifi', 'internet']);
  const sansFreebox = (id) => id !== 'freebox';
  assert.deepEqual(tuilesActives(sansFreebox)[0].ronds, ['vpn']);
  const aucun = (id) => id === 'reglages';
  assert.deepEqual(tuilesActives(aucun).map((t) => t.cle), ['lecture', 'theme', 'verrou', 'silence', 'reglages']);
});

// Lampes fictives : deux au salon (dont une à variateur), une en cuisine, une indisponible, et un groupe à ignorer.
const LAMPES = [
  { id: 'a1', nom: 'Plafonnier', piece: 'Salon', etat: 'on', luminosite: 80, capacites: { luminosite: true } },
  { id: 'a2', nom: 'Lampadaire', piece: 'Salon', etat: 'off', luminosite: null, capacites: { luminosite: true } },
  { id: 'a3', nom: 'Suspension', piece: 'Cuisine', etat: 'off', luminosite: null, capacites: {} },
  { id: 'a4', nom: 'Chevet', piece: 'Chambre', etat: 'indisponible', luminosite: null, capacites: { luminosite: true } },
  { id: 'g1', nom: 'Tout le salon', piece: 'Salon', etat: 'on', groupe: true, capacites: { luminosite: true } },
];

test('grille du centre de contrôle sans trou ni doublon de pièce, quels que soient les modules (revue du 8/12/2026)', () => {
  const modules = ['airvpn', 'freebox', 'maison', 'atelier3d', 'appletv'];
  for (let masque = 0; masque < 2 ** modules.length; masque++) {
    const actif = (id) => !modules.includes(id) || Boolean(masque & (1 << modules.indexOf(id)));
    for (const lecture of [true, false]) for (const sansVerrou of [false, true]) for (const sansSilence of [false, true]) {
      const tuiles = tuilesActives(actif, { lecture }).filter(({ cle }) => !(sansVerrou && cle === 'verrou') && !(sansSilence && cle === 'silence'));
      assert.ok(!tuiles.some((t) => t.cle === 'intensite'), 'plus de curseur qui répète une pièce de Maison');
      assert.equal(tuiles.find((t) => t.cle === 'lecture').taille, lecture ? '2x2' : '2x1', 'rien en lecture : une bande, pas un carré vide');
      for (const large of [false, true]) {
        const { colonnes, tuiles: equilibrees } = grilleCentre(tuiles, large);
        const placees = equilibrees.map((t, i) => ({ col: i, lig: 0, w: Number(t.taille[0]), h: Number(t.taille[2]) }));
        const cases = placees.reduce((n, t) => n + t.w * t.h, 0);
        assert.equal(lignesEmpilees(placees, colonnes) * colonnes, cases, `trou : modules ${masque}, lecture ${lecture}, ${colonnes} colonnes`);
      }
    }
  }
});

test('la tuile Maison résume chaque pièce, sans compter les groupes', () => {
  const pieces = piecesMaison(LAMPES);
  assert.deepEqual(pieces.map(({ nom, etat, texte }) => ({ nom, etat, texte })), [
    { nom: 'Chambre', etat: 'indisponible', texte: 'Indisponible' },
    { nom: 'Cuisine', etat: 'off', texte: 'Éteinte' },
    { nom: 'Salon', etat: 'on', texte: '1 sur 2 · 80 %' },
  ]);
  // Au plus quatre pièces, les pièces allumées d'abord quand il faut choisir.
  const beaucoup = ['A', 'B', 'C', 'D', 'E'].map((p, i) => ({ id: 'x' + i, nom: p, piece: p, etat: i === 4 ? 'on' : 'off', capacites: {} }));
  assert.deepEqual(piecesMaison(beaucoup).map((p) => p.nom), ['A', 'B', 'C', 'E']);
  assert.deepEqual(piecesMaison(null), []);
});

test('basculer une pièce éteint ce qui est allumé, sinon allume, sans toucher l’indisponible', () => {
  const [chambre, cuisine, salon] = piecesMaison(LAMPES);
  assert.deepEqual(planPiece(salon).map(({ lampe, action }) => [lampe.id, action]), [['a1', 'eteindre']]);
  assert.deepEqual(planPiece(cuisine).map(({ lampe, action }) => [lampe.id, action]), [['a3', 'allumer']]);
  assert.deepEqual(planPiece(chambre), []);
});

test('la tuile Thème passe à l’inverse de l’apparence affichée', () => {
  assert.equal(basculeTheme('clair', false), 'sombre');
  assert.equal(basculeTheme('sombre', true), 'clair');
  assert.equal(basculeTheme('automatique', true), 'clair');
  assert.equal(basculeTheme('automatique', false), 'sombre');
  assert.equal(basculeTheme('inconnu', false), 'sombre');
});

test('le résumé du VPN n’expose jamais l’adresse IP', () => {
  const service = { valeurs: [{ libelle: 'IP publique', valeur: '203.0.113.11' }, { libelle: 'Pays', valeur: 'Pays-Bas' }] };
  const r = resumeVpn(service);
  assert.deepEqual(r, { etat: 'securise', lieu: 'Pays-Bas' });
  assert.ok(!JSON.stringify(r).includes('203.0.113'));
  assert.deepEqual(resumeVpn({ valeurs: [{ libelle: 'IP publique', valeur: '—' }, { libelle: 'Pays', valeur: '—' }] }), { etat: 'coupe', lieu: '' });
  assert.deepEqual(resumeVpn(null), { etat: 'inconnu', lieu: '' });
});

test('le centre de contrôle n’invente aucune route de redémarrage (tuile Conteneurs retirée ; Ne pas déranger remise le 26/11/2026)', () => {
  const source = lire('web/public/centre-controle.js');
  assert.doesNotMatch(source, /api\('[^']*(redemarr|restart)/i);
  assert.doesNotMatch(source, /conteneurs-resume/);
  assert.doesNotMatch(source, /innerHTML/);
  // Tuiles retirées le 1er décembre 2026 (maquette validée) : Serveur et Pages privées.
  assert.doesNotMatch(source, /prive\/serveur\/nexus|supervision\/reseau/);
  assert.doesNotMatch(source, /data-tuile['"]?: ?['"]privees|basculerPrivees/);
  // Étape 1c : Lecture en cours en affichage seul, Imprimante 3D en lecture seule (décision du propriétaire).
  assert.doesNotMatch(source, /prive\/telecommande|atelier3d\/commandes|atelier3d\/pilotage/);
  // Apple TV (maquette validée le 8 décembre 2026) : le panneau ouvre seulement la télécommande existante, il n’envoie rien lui-même.
  assert.deepEqual(source.match(/ouvrirTelecommande\([^)]*\)/g), ["ouvrirTelecommande('appletv')"]);
  // La tuile reste en lecture sans l'afficher : badge retiré à la demande du propriétaire.
  assert.doesNotMatch(source + lire('web/public/centre-controle.css'), /cc-lecture-seule|Lecture seule/);
  // Étape 2 : plus de tuile ni de pastille de notifications dans le Centre de contrôle.
  assert.doesNotMatch(source, /'notifications'|badge-notifications|ouvrirNotifications/);
  assert.doesNotMatch(source, /\.style\./);
  assert.doesNotMatch(lire('web/public/centre-controle.css'), /!\s*important/);
});

test('les libellés complets du Centre peuvent passer à la ligne sur tous les formats', () => {
  const css = lire('web/public/centre-controle.css');
  assert.match(css, /\.cc-tuile :is\(strong, small\)\s*\{[^}]*overflow-wrap:\s*anywhere/);
  assert.doesNotMatch(css, /\.cc-tuile (?:strong|small)\s*\{[^}]*(?:ellipsis|nowrap)/);
  assert.match(css, /\.cc-grille\s*\{[^}]*grid-auto-rows:\s*minmax\(var\(--cc-u\), auto\)/);
  assert.match(css, /--cc-tuile:\s*color-mix\([^;]+var\(--carte-verre\)[^;]+transparent/);
});

test('les états des tuiles en clair atteignent 4,5:1 sur un fond gris en plein écran', (t) => {
  const css = lire('web/public/centre-controle.css');
  const jetons = lire('web/public/jetons.css');
  const [, transparence] = css.match(/--cc-tuile:\s*color-mix\(in srgb, var\(--carte-verre\), transparent calc\((\d+)% \* var\(--reflet-permis\)\)\)/);
  assert.match(css, /--cc-voile:\s*color-mix\(in srgb, var\(--fond-app\), var\(--voile\) calc\(100% \* var\(--reflet-permis\)\)\)/);
  assert.match(css, /\.cc-tuile\s*\{[^}]*background:\s*var\(--cc-tuile\)/);
  const rgb = (nom) => jetons.match(new RegExp(`--${nom}: rgb\\(([^)]+)\\)`))[1].split(/[ /]+/).map(Number);
  const superposer = (fond, [r, g, b, alpha]) => [r, g, b].map((c, i) => c * alpha + fond[i] * (1 - alpha));
  const [r, g, b, alpha] = rgb('carte-verre');
  const voile = superposer([204, 204, 204], rgb('voile'));
  const tuile = superposer(voile, [r, g, b, alpha * (1 - transparence / 100)]);
  const [, role] = css.match(/\.cc-tuile small\s*\{[^}]*color:\s*var\(--([\w-]+)\)/);
  const texte = jetons.match(new RegExp(`--${role}: #([a-f0-9]{6})`))[1].match(/../g).map((c) => parseInt(c, 16));
  const rapport = contraste(texte, tuile);
  const mesure = `Contraste des états sur #ccc : ${rapport.toFixed(2)}:1`;
  assert.ok(rapport >= 4.5, mesure);
  t.diagnostic(mesure);
});

test('le titre du média conserve sa balise sans classe inutilisée', () => {
  const source = lire('web/public/centre-controle.js');
  assert.match(source.split('\n').find((ligne) => ligne.includes('el(\'strong\'') && ligne.includes('texte: l.titre')) ?? '',
    /el\('strong', \{ texte: l\.titre \}\)/);
});

test('la région est validée et projetée au public', () => {
  const d = valider(modele).disposition;
  assert.deepEqual(d.reglages.region, { heures: '24', semaine: 'lundi', unites: 'metrique', fuseau: 'Europe/Paris', locale: 'fr-FR' });
  for (const region of [{ heures: '13' }, { semaine: 'mardi' }, { unites: 'kelvin' }, { fuseau: 'Non/Valide' }, { locale: 'x-toto' }, { inconnu: true }]) {
    const r = valider({ ...modele, reglages: { ...modele.reglages, region } });
    assert.equal(r.ok, false, JSON.stringify(region));
  }
  const region = { heures: '12', semaine: 'dimanche', unites: 'imperial', fuseau: 'America/New_York', locale: 'en-US' };
  const choisi = valider({ ...modele, reglages: { ...modele.reglages, region } });
  assert.equal(choisi.ok, true);
  assert.deepEqual(projectionPublique(choisi.disposition).reglages.region, region);
});

test('le nom privé du NAS et les associations de pastilles ne sont jamais publiés', () => {
  const id = Object.keys(modele.apps)[0];
  const choix = { ...modele.reglages, equipements: { synology: '  NAS de test  ' }, pastillesAppareils: { netgear: id } };
  const r = valider({ ...modele, reglages: choix });
  assert.equal(r.ok, true);
  assert.equal(r.disposition.reglages.equipements.synology, 'NAS de test');
  assert.equal(r.disposition.reglages.pastillesAppareils.netgear, id);
  const publique = projectionPublique(r.disposition);
  assert.equal(publique.reglages.equipements, undefined);
  assert.equal(publique.reglages.pastillesAppareils, undefined);
  assert.equal(valider({ ...modele, reglages: { ...choix, pastillesAppareils: { arbitraire: id } } }).ok, false);
});

test('Langue et région : heure, semaine, unités et exemple', () => {
  const date = new Date('2026-11-25T17:07:00Z');   // 18:07 à Paris
  definirRegion({});
  assert.equal(formaterHeure(date), '18:07');
  assert.deepEqual(partiesHeure(date), { heure: '18', minute: '07' });
  assert.equal(temperature(5), 5);
  assert.equal(rangDansSemaine(1), 0);
  definirRegion({ region: { heures: '12', semaine: 'dimanche', unites: 'imperial' } });
  assert.match(formaterHeure(date), /^6:07\s?PM$/);
  assert.deepEqual(partiesHeure(date), { heure: '6', minute: '07' });
  assert.equal(temperature(5), 41);
  assert.deepEqual(ordreSemaine(['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim']), ['dim', 'lun', 'mar', 'mer', 'jeu', 'ven', 'sam']);
  assert.ok(exemple().temperature.endsWith('°F'));
  // Le calendrier du mois commence le premier jour choisi (dimanche) : le 1er novembre 2026 est un dimanche.
  assert.equal(calendrierMois('2026-11-15').jours[0], '2026-11-01');
  definirRegion({ region: { fuseau: 'America/New_York', locale: 'en-US' } });
  assert.equal(formaterHeure(date), '12:07');
  assert.equal(exemple(undefined, date).date, 'Wednesday, November 25, 2026');
  assert.equal(jourCivil(new Date('2026-11-25T01:07:00Z')), '2026-11-24');
  definirRegion({ region: { heures: '24', semaine: 'samedi', unites: 'metrique' } });
  assert.deepEqual(ordreSemaine(['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim']), ['sam', 'dim', 'lun', 'mar', 'mer', 'jeu', 'ven']);
  definirRegion({});
  assert.equal(calendrierMois('2026-11-15').jours[0], '2026-10-26');
});

test('la recherche propose les pages de Réglages avec leur chemin, aux administrateurs seulement', () => {
  assert.equal(reglagesCorrespondants('activité', { session: true }).some((r) => r.section === 'activite'), false);
  const r = reglagesCorrespondants('discord', { session: true });
  assert.deepEqual(r.map((x) => x.chemin), [['Notifications', 'Salons Discord']]);
  assert.equal(r[0].section, 'notifications');
  assert.equal(r[0].sous, 'discord');
  assert.deepEqual(reglagesCorrespondants('discord', { session: false }), []);
  assert.ok(reglagesCorrespondants('heure 24', { session: true }).some((x) => x.label === 'Langue et région'));
  const d = valider(modele).disposition;
  assert.equal(sectionsRecherche(d, 'discord', { session: true }).reglages.length, 1);
  assert.equal(sectionsRecherche(d, 'discord', { session: false }).reglages.length, 0);
});

test('le manifeste web et les métas « app » sont en place', () => {
  const manifeste = JSON.parse(lire('web/public/manifest.webmanifest'));
  assert.equal(manifeste.display, 'standalone');
  assert.equal(manifeste.start_url, '/');
  assert.ok(manifeste.icons.every((i) => i.src.startsWith('/assets/icons/')));
  const html = lire('web/public/index.html');
  assert.match(html, /<link rel="manifest" href="\/manifest\.webmanifest">/);
  assert.match(html, /apple-mobile-web-app-capable/);
  assert.match(lire('server/statique.js'), /'\.webmanifest': 'application\/manifest\+json'/);
});

test('Lecture en cours : Plex d’abord (en lecture plutôt qu’en pause), puis Apple TV, sinon rien', () => {
  const plex = { demo: false, lectures: [
    { titre: 'Série fictive · Épisode', sousTitre: 'S1 · É5', etat: 'pause', progression: 20, imageId: 'aaa' },
    { titre: 'Film fictif', sousTitre: '', etat: 'lecture', progression: 47.6, imageId: 'bbb' }] };
  const appletv = { valeurs: [{ libelle: 'État', valeur: 'Allumée' }, { libelle: 'App', valeur: 'Musique' }, { libelle: 'Titre', valeur: 'Morceau fictif' }] };
  assert.deepEqual(resumeLecture(plex, appletv),
    { etat: 'lecture', source: 'Plex', titre: 'Film fictif', sousTitre: '', progression: 48, imageId: 'bbb' });
  assert.deepEqual(resumeLecture(null, appletv),
    { etat: 'lecture', source: 'Apple TV', titre: 'Morceau fictif', sousTitre: 'Musique', progression: null, imageId: null });
  // Démonstration Plex ignorée ; Apple TV en veille ou sans titre : rien en lecture.
  assert.equal(resumeLecture({ demo: true, lectures: plex.lectures }, null).etat, 'aucune');
  assert.equal(resumeLecture(null, { valeurs: [{ libelle: 'État', valeur: 'Veille' }, { libelle: 'Titre', valeur: '—' }] }).etat, 'aucune');
  assert.equal(resumeLecture(undefined, undefined).etat, 'aucune');
  // Identifiant d'affiche étranger : jamais repris dans une adresse.
  assert.equal(resumeLecture({ demo: false, lectures: [{ titre: 'x', etat: 'lecture', imageId: '../secret' }] }, null).imageId, null);
});

test('Imprimante 3D : statut, progression et temps restant, sans rien inventer', () => {
  const m = (valeur) => ({ valeur });
  const etat = { etat: 'disponible', imprimante: 'p1', imprimantes: [{ id: 'p1', nom: 'Imprimante fictive' }],
    machine: { statut: m('en_cours'), progression_pct: m(47), temps_restant_min: m(72) } };
  assert.deepEqual(resumeImpression(etat), { nom: 'Imprimante fictive', statut: 'Impression en cours', enCours: true, progression: 47, restant: '1 h 12' });
  assert.deepEqual(resumeImpression({ etat: 'disponible', machine: { statut: m('au_repos') } }),
    { nom: 'Imprimante 3D', statut: 'Au repos', enCours: false, progression: null, restant: '' });
  assert.equal(resumeImpression({ etat: 'disponible', machine: { statut: m('inconnu_xyz') } }).statut, 'État inconnu');
  assert.equal(resumeImpression({ etat: 'disponible', machine: { statut: m('en_cours'), temps_restant_min: m(45) } }).restant, '45 min');
  assert.equal(resumeImpression(null).statut, 'Indisponible');
  assert.equal(resumeImpression({ etat: 'compte_absent' }).statut, 'Indisponible');
});

test('chaque tuile du centre de contrôle prend la taille calculée par l’équilibrage', () => {
  // Une taille écrite en dur (« cc-1x1 ») annulait l’élargissement et laissait un trou à côté de « Tout éteindre ».
  const source = lire('web/public/centre-controle.js');
  assert.doesNotMatch(source, /classe: ['"`]cc-tuile cc-[12]x1/, 'aucune tuile élargissable à taille figée (Réseau et Maison restent 2×2)');
  assert.match(source, /tuileScene\('eteindre', 'Tout éteindre', 'eteindre', taille\)/);
});
