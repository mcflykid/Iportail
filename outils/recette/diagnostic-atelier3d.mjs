import { pathToFileURL } from 'node:url';
import { cas, instant } from '../../test/exemples/diagnostic-atelier3d.mjs';

import { FRAICHEUR_S, horodater, decrireReleve } from '../../modules/atelier3d/qualite.mjs';
const MODELES_KOBRA = new Set(['Kobra S1', 'Kobra S1 Combo']);
const ETATS_KOBRA = new Set(['au_repos', 'en_cours', 'en_pause', 'hors_ligne', 'erreur']);

function codeApplicatif(reponse) {
  const code = reponse?.corps?.code;
  return Number.isSafeInteger(code) || (typeof code === 'string' && /^\d{1,6}$/.test(code))
    ? Number(code) : null;
}

function sessionRefusee(reponse) {
  return reponse?.corps?.data == null
    && (reponse?.http === 401 || (reponse?.http === 200 && codeApplicatif(reponse) === 10001));
}

function etatSession(reponse) {
  if (sessionRefusee(reponse)) return 'session_refusee';
  if (reponse?.http === 200 && codeApplicatif(reponse) === 0 && reponse.corps.data == null
    && typeof reponse.corps.msg === 'string' && reponse.corps.msg.includes('请求过于频繁')) return 'echange_limite';
  if (reponse?.http === 200 && codeApplicatif(reponse) === 1 && reponse.corps.data?.sessionValide === true) return 'valide';
  return 'session_indeterminee';
}

function etatCatalogue(reponse) {
  if (reponse?.http !== 200) return 'catalogue_indisponible';
  const code = codeApplicatif(reponse);
  if (code !== null && code !== 1) return 'catalogue_refuse';
  const data = reponse.corps?.data;
  if (code === null || !Array.isArray(data)) return 'catalogue_invalide';
  return data.length === 0 ? 'catalogue_vide' : 'lu';
}

function dernierRapport(rapports, maintenant) {
  return rapports.reduce((dernier, rapport) => {
    const date = horodater(rapport.horodatage, maintenant).horodatage;
    const dateDernier = horodater(dernier?.horodatage, maintenant).horodatage;
    if (dateDernier && (!date || date < dateDernier)) return dernier;
    return rapport;
  }, null);
}

function mesure(valeur, min = -Infinity, max = Infinity) {
  return Number.isFinite(valeur) && valeur >= min && valeur <= max ? valeur : null;
}

function lireReleves(kobra, rapports, maintenant) {
  const rapportsMachine = rapports.filter(rapport => rapport.imprimante === kobra.id);
  const releve = dernierRapport(rapportsMachine.filter(rapport => rapport.type === 'kobra'), maintenant);
  const machine = decrireReleve(releve, {
    statut: ETATS_KOBRA.has(releve?.statut) ? releve.statut : null,
    buse_c: mesure(releve?.buse_c),
    plateau_c: mesure(releve?.plateau_c),
  }, maintenant);

  if (!Array.isArray(kobra.ace)) return { machine, ace: { etat: 'inventaire_inconnu' } };
  if (kobra.ace.length === 0) return { machine, ace: { etat: 'kobra_sans_ace' } };
  const boitiers = kobra.ace.filter(boitier => boitier?.model_id === 40002);
  if (boitiers.length === 0) return { machine, ace: { etat: 'ace_2_pro_non_identifie' } };
  if (boitiers.some(boitier => !Number.isSafeInteger(boitier.id))
    || new Set(boitiers.map(boitier => boitier.id)).size !== boitiers.length) {
    return { machine, ace: { etat: 'inventaire_invalide' } };
  }

  const ace = boitiers.map(({ id }) => {
    const rapport = dernierRapport(rapportsMachine.filter(r => r.type === 'ace' && r.boitier === id), maintenant);
    return decrireReleve(rapport, {
      temperature_c: mesure(rapport?.temperature_c),
      humidite_pct: mesure(rapport?.humidite_pct, 0, 100),
    }, maintenant);
  });
  return { machine, ace: { etat: 'ace_2_pro_identifie', boitiers: ace } };
}

export function diagnostiquer(scenario, maintenant = instant) {
  const rapport = {
    source: 'fixture',
    simulation: true,
    seuil_ancien_s: FRAICHEUR_S,
    materiel_client: {
      etat: scenario.profil === 'absent' ? 'materiel_client_absent'
        : scenario.profil === 'disponible' ? 'profil_disponible' : 'profil_invalide',
      profil: scenario.profil,
      mqtt: scenario.mqtt,
    },
    etapes_session: [],
    catalogue: { etat: 'non_tente' },
    machine: { etat: 'non_tentee' },
    ace: { etat: 'non_tente' },
  };

  // L’instantané conservé reste distinct de la lecture courante, même si son âge est faible.
  function avecInstantane() {
    const precedent = scenario.precedent;
    if (precedent && MODELES_KOBRA.has(precedent.kobra.modele)) {
      rapport.instantane_precedent = {
        etat: 'archive',
        ...lireReleves(precedent.kobra, precedent.rapports, maintenant),
      };
    }
    return rapport;
  }

  if (scenario.profil !== 'disponible') return avecInstantane();

  // Les deux tours au maximum représentent des observations fictives de la reprise.
  for (const tentative of (scenario.tentatives ?? []).slice(0, 2)) {
    const session = etatSession(tentative.session);
    rapport.etapes_session.push(session);
    if (session === 'session_refusee') continue;
    if (session !== 'valide') return avecInstantane();
    if (sessionRefusee(tentative.catalogue)) {
      rapport.catalogue = { etat: 'bloque_session', code: codeApplicatif(tentative.catalogue) };
      rapport.etapes_session.push('session_refusee');
      continue;
    }

    const etat = etatCatalogue(tentative.catalogue);
    rapport.catalogue = { etat, code: codeApplicatif(tentative.catalogue) };
    if (etat === 'catalogue_refuse' || etat === 'catalogue_indisponible' || etat === 'catalogue_invalide') return avecInstantane();
    if (etat === 'catalogue_vide') return rapport;

    const kobras = tentative.catalogue.corps.data.filter(appareil => MODELES_KOBRA.has(appareil?.modele));
    if (kobras.length !== 1 || !Number.isSafeInteger(kobras[0].id)) {
      rapport.machine.etat = kobras.length === 0 ? 'kobra_introuvable'
        : kobras.length > 1 ? 'kobra_ambigue' : 'kobra_invalide';
      return rapport;
    }
    return Object.assign(rapport, lireReleves(kobras[0], tentative.rapports ?? [], maintenant));
  }
  return avecInstantane();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [nom = '--tous', ...suite] = process.argv.slice(2);
  if (suite.length || (nom !== '--tous' && !Object.hasOwn(cas, nom))) {
    process.stderr.write('Usage : node outils/recette/diagnostic-atelier3d.mjs [--tous|cas fictif]\n');
    process.stderr.write(Object.keys(cas).join(', ') + '\n');
    process.exitCode = 2;
  } else {
    const noms = nom === '--tous' ? Object.keys(cas) : [nom];
    const resultats = Object.fromEntries(noms.map(cle => [cle, diagnostiquer(cas[cle])]));
    process.stdout.write(JSON.stringify(resultats, null, 2) + '\n');
  }
}
