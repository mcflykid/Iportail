const ETATS = {
  printing: 'En impression', preheating: 'Préchauffage', paused: 'En pause', finished: 'Terminée',
  idle: 'Inactive', stopped: 'Arrêtée', error: 'En erreur', failed: 'Échec', downloading: 'Téléchargement',
  checking: 'Vérification', slicing: 'Préparation', leveling: 'Nivellement', unknown: 'Inconnue',
};
const DISPONIBILITES = new Set(['online', 'offline', 'unknown', 'stale', 'unmonitored', 'unavailable']);
const ETATS_TRAVAIL = new Set(Object.keys(ETATS));
const borne = (valeur, minimum, maximum) => typeof valeur === 'number' && Number.isFinite(valeur)
  && valeur >= minimum && valeur <= maximum ? valeur : null;
const mesure = (libelle, valeur, unite) => valeur === null ? [libelle, '—'] : [libelle, valeur, unite];

function presenterAce(boite) {
  const sechage = typeof boite?.drying?.is_drying === 'boolean' ? boite.drying.is_drying : null;
  const temperature = borne(boite?.temperature, -40, 150);
  const humidite = borne(boite?.humidity, 0, 100);
  const restant = borne(boite?.drying?.remaining_time, 0, 10_000);
  return {
    lignes: [
      ['Séchage', sechage === true ? 'En cours' : sechage === false ? 'Inactif' : '—'],
      mesure('Temp.', temperature, '°C'),
      mesure('Humidité', humidite, '%'),
      mesure('Restant', restant, 'min'),
    ],
    temperature,
    humidite,
    sechage,
  };
}

export function presenterKobra(snapshot, diagnostic = '') {
  const availability = DISPONIBILITES.has(snapshot?.availability)
    ? snapshot.availability
    : 'unknown';
  const printer = availability === 'online' ? snapshot?.printer : null;
  const boites = Array.isArray(printer?.boxes) ? printer.boxes : [];
  const valeursAces = boites.map(presenterAce);
  const premierAce = valeursAces[0] ?? presenterAce(null);
  const aces = valeursAces.map((ace) => ace.lignes);
  const buse = borne(printer?.curr_nozzle_temp, -40, 500);
  const plateau = borne(printer?.curr_hotbed_temp, -40, 200);
  const avancement = borne(printer?.job_progress, 0, 100);
  const restant = borne(printer?.job_time_remaining, 0, 100_000);
  const derniere = borne(snapshot?.updated_at, 0, 4_102_444_800);
  const etatTravail = printer && typeof printer.job_state === 'string' && ETATS_TRAVAIL.has(printer.job_state)
    ? printer.job_state
    : null;
  const etatKobra = printer ? etatTravail ?? 'unknown' : 'unavailable';
  const etatAce = !printer || !boites.length || premierAce.sechage === null
    ? 'unavailable'
    : premierAce.sechage ? 'on' : 'off';
  const libelleEtat = printer
    ? etatTravail === null ? '—' : ETATS[etatTravail] ?? '—'
    : {
      offline: 'Hors ligne', stale: 'Données périmées', unavailable: 'Cloud indisponible',
      unknown: 'État inconnu', unmonitored: 'Non suivie',
    }[availability] ?? 'Indisponible';

  return {
    availability,
    ...(diagnostic ? { diagnostic } : {}),
    kobra: [
      ['État', libelleEtat],
      mesure('Avancement', avancement, '%'),
      mesure('Restant', restant, 'min'),
      mesure('Buse', buse, '°C'),
      mesure('Plateau', plateau, '°C'),
      ['Relevé', derniere === null ? '—' : new Date(derniere * 1000).toISOString()],
    ],
    ace: premierAce.lignes,
    aces,
    boitiers: boites.map(b => ({ box_id: b?.box_id ?? null, model: b?.model ?? null, loaded_slot: b?.loaded_slot ?? null, spools: b?.spools ?? [] })),
    mesures: {
      kobra_buse: buse,
      kobra_plateau: plateau,
      ace_humidite: premierAce.humidite,
      ace_temperature: premierAce.temperature,
    },
    etats: { kobra: etatKobra, ace: etatAce },
  };
}

// Une collecte partagée entre les vues et la supervision. Le moteur embarqué conserve la fraîcheur par capteur.
export function creerLecteurKobra(env, lireReleve, { horloge = Date.now } = {}) {
  if (typeof lireReleve !== 'function') return env.ANYCUBIC_URL ? async () => presenterKobra(null, 'configuration_compte_absente') : null;
  const cle = env.ANYCUBIC_IMPRIMANTE || undefined;
  if (cle && !/^[a-zA-Z0-9_-]{1,64}$/.test(cle)) return async () => presenterKobra(null, 'identifiant_imprimante_invalide');
  let cache, enCours, expire = 0;
  return async () => {
    if (cache && horloge() < expire) {
      // Le cache d’une minute ne prolonge pas la fraîcheur de deux minutes du moteur Python.
      if (['online', 'offline', 'unknown'].includes(cache.availability) && cache.updated_at != null
          && horloge() / 1000 - cache.updated_at > 120) return presenterKobra({ ...cache, availability: 'stale', printer: null });
      return presenterKobra(cache, cache.diagnostic);
    }
    if (!enCours) enCours = Promise.resolve().then(() => lireReleve(cle)).then(r => {
      if (!DISPONIBILITES.has(r?.availability) || r.availability === 'online' && !r.printer) throw new Error();
      return r;
    }).catch(e => ({ availability: 'unavailable', diagnostic: e?.diagnostic === 'imprimante_introuvable'
      ? 'imprimante_introuvable' : 'transport_indisponible' })).then(r => {
      cache = r; expire = horloge() + 60_000;
      return presenterKobra(r, r.diagnostic);
    }).finally(() => { enCours = null; });
    return enCours;
  };
}
