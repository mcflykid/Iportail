import { lireAnomalies, pageAnomalies } from './serveur-anomalies.js';
import { actionsModule, equiperFenetre, restaurerFenetre, equiperBarreApp, api, lireCsrf, el, svg, duree, bandeau, carte, creerHistoriqueMachine, creerOnglets, creerPeriodesActivite, disques, etatAppareil, feuilleMachine, ligne, lignes, ouvrirFiche, point, tuileCourbe, vide, volume } from '/app/socle.js';
import { creerVueCapteurs } from './serveur-capteurs.js';
import { ficheSmart } from './serveur-smart.js';
import { ETAT_SMART, TON_SMART, age, causesSmart, lireSmart, phraseSmart, resume } from './smart-modele.js';
import { aideSmart, aideVolumes } from './serveur-aide-volumes.js';
import { SEUILS_JAUGE, activite, degres, lireServeur, octets, pct, rubriques, sante } from './serveur-modele.js';

const HEURE = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Europe/Paris' });
const JOUR = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
const NOMBRE = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });

// Pictogrammes des onglets (visibles sur téléphone) et de l’actualisation.
const ICONES = {
  apercu: 'M4 4h16v6H4zM4 14h16v6H4zM8 7h.01M8 17h.01M12 7h4M12 17h4',
  activite: 'M3 12h4l2-5 4 10 2-5h6',
  stockage: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  inhabituel: 'M12 3l10 18H2zM12 10v5M12 18h.01',
  materiel: 'M7 7h10v10H7zM9 3v4M15 3v4M9 17v4M15 17v4M3 9h4M3 15h4M17 9h4M17 15h4',
  actualiser: 'M20 11a8 8 0 1 0-2.3 6.1M20 4v7h-7',
};
const icone = (nom) => svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false', class: 'srv-icone' }, svg('path', { d: ICONES[nom] }));

const TONS = { ok: 'En bon état', attention: 'À surveiller', erreur: 'En défaut', inconnu: 'État inconnu' };
const GRAVITE = { inconnu: 0, ok: 1, attention: 2, erreur: 3 };
const SEUILS_VOLUMES = { attention: SEUILS_JAUGE.attention / 100, critique: SEUILS_JAUGE.critique / 100 };
// Séries conservées par la supervision de l’hôte, pour que la courbe ne parte pas de zéro à l’ouverture.
const HEURE_MS = 3_600_000, PAS_HISTORIQUE = 300_000;
const CLES_ACTIVITE = ['cpu', 'ram', 'reception', 'emission'];
const SOURCES = [['prive/supervision/cpu', ['cpu']], ['prive/supervision/memoire', ['ram']], ['prive/supervision/reseau', ['reception', 'emission']]];

export async function ouvrirApp({ autorise = () => document.body.classList.contains('session-ouverte'), source } = {}) {
  if (!autorise() || document.body.classList.contains('edition')) return null;
  if (restaurerFenetre('serveur')) return document.querySelector('dialog.serveur-fenetre[open]');
  feuilleMachine();
  if (!document.querySelector('link[href="/app/modules/serveur/serveur.css"]')) {
    document.head.append(el('link', { rel: 'stylesheet', href: '/app/modules/serveur/serveur.css' }));
  }

  // Pas de croix : on quitte par la barre d’accueil du portail.
  const titre = el('h1', { classe: 'srv-titre', texte: 'Serveur', tabindex: '-1' });
  const actualiser = el('button', { type: 'button', classe: 'srv-actualiser verre-reflet', 'aria-label': 'Actualiser le serveur' }, icone('actualiser'));
  const barre = equiperBarreApp(el('header', { classe: 'vm-barre' }), { titre, fin: [actualiser] });
  const onglets = creerOnglets('Rubriques du serveur', (id) => choisir(id));
  const lecture = el('p', { classe: 'vm-lecture' });
  const zone = el('div', { classe: 'vm-zone', role: 'tabpanel' });
  const periodes = creerPeriodesActivite('serveur', (semaine) => amorcer('7j', semaine), () => {
    if (donnees && dialogue.isConnected && autorise()) rendre();
  });
  const corps = el('main', { classe: 'vm-corps', tabindex: '-1', 'aria-busy': 'true' }, el('div', { classe: 'vm-entete-contenu' }, lecture, periodes.noeud), zone);
  const annonce = el('p', { classe: 'vm-invisible', role: 'status', 'aria-live': 'polite' });
  const dialogue = el('dialog', { classe: 'vm-fenetre serveur-fenetre', 'aria-label': 'Serveur', 'data-vue': 'chargement' }, barre, onglets.noeud, corps, annonce);

  let smart = lireSmart(null), ecarts = null;
  let vue = 'chargement', donnees = null, rubrique = 'apercu', lu = null, generation = 0, minuterie, amorce = false;
  const historique = creerHistoriqueMachine('serveur', 24 * HEURE_MS, PAS_HISTORIQUE);
  let series = historique.courant();
  const capteurs = creerVueCapteurs(dialogue);

  const listeRubriques = (s) => [...rubriques(s, smart.disponible),
    ...(ecarts && !s.demo ? [{ id: 'inhabituel', libelle: 'Inhabituel' }] : [])];
  // Les disques à surveiller selon SMART s’ajoutent aux causes de l’aperçu.
  function etatGlobal(s, constat) {
    const occupation = s.reconstruction !== null && s.reconstruction >= 0 && s.raid?.etat !== 'erreur'
      ? 'Protection des données en cours de reconstruction' : null;
    const causes = constat.causes.filter((c) => !occupation || c.id !== 'raid')
      .map((c) => c.id === 'raid' ? { ...c, texte: 'Protection des données à vérifier' } : c);
    return etatAppareil({ repond: true, causes: [...causes, ...causesSmart(smart)], occupation });
  }

  // ----- Disques : le relevé du serveur et la santé SMART, réunis par le nom de l’appareil -----
  function listeDisques(s) {
    const restants = new Set(smart.disques);
    const liste = s.disques.map((d) => {
      const sd = smart.disques.find((x) => d.appareil && (d.appareil === x.nom || d.appareil.startsWith(x.nom + 'n')));
      restants.delete(sd);
      return { cle: 'disque-' + d.position, nom: 'Disque ' + d.position, releve: d, smart: sd };
    });
    for (const sd of restants) liste.push({ cle: 'disque-' + sd.nom, nom: sd.nom, releve: null, smart: sd });
    return liste.map((d) => {
      const thermique = d.releve?.etat ?? 'inconnu', sante_ = d.smart ? TON_SMART[d.smart.etat] : 'inconnu';
      const ton = GRAVITE[sante_] > GRAVITE[thermique] ? sante_ : thermique;
      const temperature = d.releve?.temperature ?? d.smart?.temperature ?? null;
      return { ...d, ton, etat: TONS[ton], temperature: degres(temperature) ?? '—' };
    });
  }
  function ficheDisque(d) {
    ouvrirFiche(dialogue, d.nom, [
      lignes(ligne('État', point(d.ton, d.etat)), ligne('Température', d.temperature === '—' ? null : d.temperature),
        ligne('Modèle', d.releve?.modele ?? d.smart?.modele ?? 'Non remonté')),
      ...d.smart ? [el('h3', { texte: 'Santé SMART : ' + ETAT_SMART[d.smart.etat] }), ...ficheSmart(d.smart)]
        : [el('p', { classe: 'vm-note', texte: smart.disponible ? 'Pas de santé SMART pour ce disque.' : 'Santé SMART non activée.' })],
    ]);
  }

  // ----- Rubriques -----
  const volumes = (s) => s.volumes.length
    ? el('div', { classe: 'vm-volumes' }, s.volumes.map((v) => volume({ nom: v.nom, part: v.occupation === null ? null : v.occupation / 100,
      occupation: pct(v.occupation) ?? 'Occupation inconnue', seuils: SEUILS_VOLUMES,
      detail: v.total !== null ? (octets(v.utilise) ?? '—') + ' utilisés sur ' + octets(v.total) : 'Capacité non remontée' })))
    : (s.volumesManquent ? aideVolumes() : vide('Aucun volume remonté par le serveur.'));
  const raid = (s) => s.raidManque ? vide(s.raidManque) : !s.raid ? vide('État RAID non remonté.')
    : lignes(ligne('Grappe RAID', point(s.raid.etat, s.raid.libelle ?? TONS[s.raid.etat]),
      s.reconstruction !== null ? 'Reconstruction : ' + pct(s.reconstruction) : null));

  const COURBES = { Processeur: ['cpu', 100], 'Mémoire': ['ram', 100], 'Réception': ['reception'], 'Émission': ['emission'] };
  const tuile = (t, liens, parPeriode = false) => {
    const [cle, max] = COURBES[t.nom];
    const courbe = parPeriode ? periodes.courbe(cle, series, PAS_HISTORIQUE)
      : { points: series.lire(cle).filter((p) => p.date >= Date.now() - HEURE_MS) };
    return tuileCourbe({ nom: t.nom, valeur: t.valeur, aide: t.aide, ...courbe, max,
      action: liens && t.cible ? () => choisir(t.cible, true) : null, classe: liens ? '' : 'vm-grande vm-moitie' });
  };

  function pageApercu(s) {
    const constat = sante(s);
    const aller = (id) => choisir(id, true);
    return [
      vue === 'perime' ? null : bandeau(etatGlobal(s, constat), aller),
      vue !== 'perime' && constat.ton === 'inconnu' && !smart.disponible ? vide('Relevés indisponibles') : null,
      !s.demo && (s.cpu !== null || s.ram !== null) ? actionsModule('bilan-serveur', () => ({ cpu: s.cpu, ram: s.ram })) : null,
      !s.demo && ecarts?.episodes.some(e => e.enCours) ? el('button', { type: 'button', classe: 'vm-carte', texte: 'Voir les écarts inhabituels',
        onclick: () => choisir('inhabituel', true) }) : null,
      ...activite(s).map((t) => tuile(t, true)),
      carte('vm-moitie', 'Stockage', volumes(s)),
      carte('vm-moitie', 'Santé', lignes(
        ligne('RAID', s.raid ? point(s.raid.etat, s.raid.libelle ?? TONS[s.raid.etat]) : null),
        ligne('Disques', smart.disponible ? point(TON_SMART[resume(smart).pire], phraseSmart(smart)) : s.disques.length ? String(s.disques.length) : null),
        ligne('Température du processeur', s.temperature.valeur === null ? null : point(s.temperature.etat, degres(s.temperature.valeur))))),
    ];
  }

  const pageActivite = (s) => [
    ...activite(s).map((t) => tuile(t, false, true)),
    carte('', null, lignes(ligne('Charge moyenne sur 5 min', s.charge === null ? null : NOMBRE.format(s.charge), 'Tâches en attente de calcul'))),
  ];

  function pageStockage(s) {
    const liste = listeDisques(s);
    const quand = smart.disponible ? age(smart.releve) : null;
    return [
      carte('vm-moitie', 'Volumes', volumes(s)),
      carte('vm-moitie', 'RAID', raid(s)),
      carte('', 'Disques : touchez-en un pour son détail', liste.length
        ? disques('Disques', liste.map((d) => ({ ...d, ouvrir: () => ficheDisque(d) }))) : vide('Aucun disque remonté par le serveur.'),
      smart.disponible ? el('p', { classe: 'vm-note', texte: phraseSmart(smart) + (quand ? ' · relevé ' + quand : '') }) : aideSmart()),
    ];
  }

  function pageMateriel(s) {
    return [
      !s.demo && carte('vm-moitie', 'Températures par capteur', capteurs.noeud),
      carte('vm-moitie', 'Système', lignes(
        ligne('Température du processeur', degres(s.temperature.valeur), s.temperature.valeur === null ? 'Sonde non remontée' : TONS[s.temperature.etat]),
        ligne('En service depuis', duree(s.enService)),
        ligne('Dernier démarrage', s.demarrage ? JOUR.format(new Date(s.demarrage)) : null),
        ...s.ventilation.map((v) => ligne(v.nom, v.rpm + ' tr/min'))),
      s.ventilation.length ? null : el('p', { classe: 'vm-note', texte: 'Aucun ventilateur lisible sur ce serveur.' })),
    ];
  }

  const PAGES = { apercu: pageApercu, activite: pageActivite, stockage: pageStockage, materiel: pageMateriel, inhabituel: () => pageAnomalies(ecarts) };

  // ----- États sans données -----
  function pageErreur() {
    const horsLigne = vue === 'erreur' && etatAppareil({ repond: false, horsLigne: true,
      texte: 'Le serveur ne répond pas. Vérifiez le serveur puis réessayez.' });
    const [t, contenu] = vue === 'expiree' ? ['Session expirée', 'Reconnectez-vous au portail pour relire l’état du serveur.']
      : vue === 'non-configure' ? ['Supervision non configurée', 'La lecture du serveur n’est pas activée sur cette installation. Les valeurs affichées ailleurs sont des données de démonstration.']
        : [horsLigne.titre, horsLigne.texte];
    return el('section', { classe: 'vm-carte vm-central verre-reflet', 'aria-label': horsLigne ? 'État général' : null }, el('h2', { texte: t, tabindex: '-1' }), el('p', { texte: contenu }),
      vue === 'erreur' ? el('button', { type: 'button', classe: 'vm-primaire', onclick: () => void charger(), texte: 'Réessayer' }) : null);
  }

  function rendre(focus) {
    const actif = document.activeElement;
    const dedans = zone.contains(actif);
    const cle = dedans ? actif.dataset?.cle : null;
    const defilement = corps.scrollTop;
    const s = donnees ? lireServeur(donnees) : null;
    dialogue.dataset.vue = vue;
    corps.setAttribute('aria-busy', String(vue === 'chargement'));
    onglets.noeud.hidden = lecture.hidden = !s;
    if (!s) {
      periodes.suivre(false, historique.estDemo());
      capteurs.suivre(false);
      const derniers = vue === 'chargement' ? series.derniers() : null;
      const tuiles = derniers && Object.keys(derniers).length
        ? activite({ ...lireServeur(null), ...derniers }).map((t) => tuile(t, false)) : [];
      if (tuiles.length && historique.estDemo()) {
        lecture.hidden = false;
        lecture.textContent = 'Données de démonstration';
      }
      zone.replaceChildren(derniers ? vide(tuiles.length ? 'Actualisation des derniers relevés…' : 'Lecture du serveur…') : pageErreur(), ...tuiles);
      if (focus || dedans) (zone.querySelector('h2') ?? titre).focus({ preventScroll: true });
      return;
    }
    const liste = listeRubriques(s);
    if (!liste.some((r) => r.id === rubrique)) rubrique = 'apercu';
    periodes.suivre(rubrique === 'activite', historique.estDemo());
    onglets.suivre(liste.map((r) => ({ ...r, icone: icone(r.id) })), rubrique);
    titre.textContent = s.nom;
    zone.dataset.rubrique = rubrique;
    const horsLigne = vue === 'perime' && bandeau(etatAppareil({ repond: false, horsLigne: true,
      texte: 'Le serveur ne répond plus. La dernière lecture est conservée.' }));
    zone.replaceChildren(...[horsLigne, ...PAGES[rubrique](s)].filter(Boolean));
    capteurs.suivre(rubrique === 'materiel' && !s.demo);
    lecture.textContent = [lu ? 'Lu à ' + HEURE.format(lu) : null, s.demo ? 'Données de démonstration' : null].filter(Boolean).join(' · ');
    // Depuis l’Aperçu, le focus suit sur l’onglet ouvert ; une relecture le laisse où il était.
    if (focus === 'onglet') onglets.noeud.querySelector('[aria-selected="true"]').focus({ preventScroll: true });
    else if (focus === 'titre') titre.focus({ preventScroll: true });
    else if (dedans) (cle && zone.querySelector(`[data-cle="${CSS.escape(cle)}"]:not(:disabled)`) || titre).focus({ preventScroll: true });
    corps.scrollTop = focus ? 0 : defilement;
  }

  function choisir(id, deplacerFocus = false) {
    if (id === rubrique) return;
    rubrique = id;
    rendre(deplacerFocus ? 'onglet' : undefined);
    periodes.actualiser();
  }

  async function amorcer(fenetre, destination) {
    if (lireCsrf() === 'essai') return false;
    const resultats = await Promise.all(SOURCES.map(async ([chemin, cles]) => {
      const r = await api(chemin + '?fenetre=' + fenetre, { signal: AbortSignal.timeout(5000) });
      // Des relevés de démonstration ne sont jamais mêlés à la courbe.
      if (!dialogue.isConnected || !autorise() || !r.ok || r.donnees?.demo || !Array.isArray(r.donnees?.points)) return false;
      cles.forEach((cle, i) => {
        const facteur = /^k/i.test(r.donnees.series?.[i]?.unite ?? '') ? 1000 : 1;
        destination.amorcer(cle, r.donnees.points.map((p) => ({ date: p.date, valeur: typeof p.valeurs?.[i] === 'number' ? p.valeurs[i] * facteur : null })));
      });
      return true;
    }));
    return resultats.every(Boolean);
  }

  // ----- Chargement : la dernière lecture réussie est conservée si une actualisation échoue -----
  async function charger({ silencieux = false } = {}) {
    const revision = ++generation;
    if (!silencieux) { actualiser.disabled = true; annonce.textContent = 'Actualisation…'; }
    // La santé SMART est lue à part : son absence ou son échec ne bloque jamais le relevé du serveur.
    const [r, rs] = await Promise.all([api('prive/serveur/nexus?inhabituel=1'), api('prive/smart')]);
    if (revision !== generation || !dialogue.isConnected || !autorise()) return;
    if (rs.ok) smart = lireSmart(rs.donnees);
    if (r.statut === 401) dispatchEvent(new CustomEvent('session-expiree'));
    actualiser.disabled = false;
    if (r.ok && r.donnees && typeof r.donnees === 'object') {
      ecarts = lireAnomalies(r.donnees.inhabituel);
      donnees = r.donnees; lu = new Date(); vue = 'ok'; annonce.textContent = silencieux ? '' : 'Serveur actualisé.';
      const releve = lireServeur(donnees);
      series = historique.relever(donnees, releve, CLES_ACTIVITE);
      if (!amorce && !releve.demo) {
        amorce = true;
        void amorcer('24h', historique.reel).then((reussie) => {
          amorce = reussie;
          if (dialogue.isConnected && autorise() && donnees) rendre();
        });
      }
    } else if (donnees) {
      vue = 'perime'; annonce.textContent = 'Actualisation impossible. La dernière lecture est conservée.';
    } else {
      vue = r.statut === 401 ? 'expiree' : r.statut === 404 ? 'non-configure' : 'erreur'; annonce.textContent = '';
    }
    rendre();
    if (vue === 'ok') periodes.actualiser();
  }
  actualiser.addEventListener('click', () => void charger());

  document.body.append(dialogue);
  dialogue.addEventListener('close', () => { generation++; clearInterval(minuterie); capteurs.suivre(false); dialogue.remove(); }, { once: true });
  equiperFenetre(dialogue, barre, { id: 'serveur', titre: 'Serveur', systeme: 'serveur', privee: true, autorise, source });
  dialogue.showModal();
  rendre('titre');
  void charger();
  // Le serveur met ses relevés en cache 15 s : une relecture discrète par minute suffit tant que l’app est visible.
  // Elle continue après un échec passager (« perime ») pour que l’état à jour revienne sans geste.
  minuterie = setInterval(() => {
    if (document.visibilityState === 'visible' && (vue === 'ok' || vue === 'perime')) void charger({ silencieux: true });
  }, 60_000);
  return dialogue;
}
