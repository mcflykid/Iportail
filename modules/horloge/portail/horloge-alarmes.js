export const CLE_ALARMES = 'iportail-horloge-alarmes';
export const ALARMES_MAX = 24;
const JOUR = 86_400_000;
const RETARD_MAX = 60_000;

export const heureValide = (heure) => typeof heure === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(heure);
const dateValide = (date) => Number.isSafeInteger(date) && date > 0 && date <= 8.64e15;
const joursValides = (jours) => Array.isArray(jours) && jours.length <= 7
  && jours.every((j, i) => Number.isInteger(j) && j >= 0 && j <= 6 && (i === 0 || j > jours[i - 1]));

export function lireAlarmes(texte) {
  if (typeof texte !== 'string' || texte.length > 16_384) return [];
  let liste;
  try { liste = JSON.parse(texte); } catch { return []; }
  if (!Array.isArray(liste)) return [];
  const alarmes = new Map();
  for (const a of liste) {
    if (!a || typeof a.id !== 'string' || !/^[a-z0-9]{1,32}$/.test(a.id) || alarmes.has(a.id)
      || !heureValide(a.heure) || !joursValides(a.jours) || typeof a.active !== 'boolean'
      || (a.active ? !dateValide(a.prochaine) : a.prochaine !== null)) continue;
    const signal = dateValide(a.signal?.date) && ['sonnee', 'manquee'].includes(a.signal.etat)
      ? { date: a.signal.date, etat: a.signal.etat } : null;
    alarmes.set(a.id, { id: a.id, heure: a.heure, jours: a.jours, active: a.active, prochaine: a.prochaine, signal });
    if (alarmes.size === ALARMES_MAX) break;
  }
  return [...alarmes.values()];
}

// En date civile locale : une heure sautée avance de la durée du saut, une heure doublée
// se déclenche au premier passage. Contrôler le jour de semaine avant de régler l’heure.
export function prochaineOccurrence(heure, jours, apres) {
  const [h, min] = heure.split(':').map(Number);
  const t = new Date(apres);
  for (let i = 0; i <= 7; i++) {
    const jour = new Date(t.getFullYear(), t.getMonth(), t.getDate() + i, 12);
    if (!jours.length || jours.includes(jour.getDay())) {
      const occurrence = jour.setHours(h, min, 0, 0);
      if (occurrence > apres) return occurrence;
    }
  }
  return null;
}

function releverOccurrence(alarme, maintenant) {
  let date = alarme.prochaine;
  if (alarme.jours.length) {
    // Une récurrence peut avoir été suspendue des mois. Seule sa dernière occurrence compte.
    for (let suivante = prochaineOccurrence(alarme.heure, alarme.jours, Math.max(date, maintenant - 8 * JOUR));
      suivante !== null && suivante <= maintenant;
      suivante = prochaineOccurrence(alarme.heure, alarme.jours, date)) date = suivante;
  }
  const active = alarme.jours.length > 0;
  return { ...alarme, active, prochaine: active ? prochaineOccurrence(alarme.heure, alarme.jours, maintenant) : null,
    signal: { date, etat: maintenant - date < RETARD_MAX ? 'sonnee' : 'manquee' } };
}

const stockageNavigateur = {
  getItem: (cle) => localStorage.getItem(cle),
  setItem: (cle, texte) => localStorage.setItem(cle, texte),
};

export function creerServiceAlarmes({ stockage = stockageNavigateur, verrous = globalThis.navigator?.locks,
  heureCourante = Date.now, sonner = () => {} } = {}) {
  let alarmes = [], persistantes = true;
  const ecoutes = new Set();

  function lire() {
    try { if (persistantes) return lireAlarmes(stockage.getItem(CLE_ALARMES)); }
    catch { persistantes = false; }
    return alarmes;
  }

  async function actualiser(modifier = (liste) => liste) {
    const operation = () => {
      const avant = JSON.stringify(alarmes);
      const persistait = persistantes;
      const liste = lire();
      const maintenant = heureCourante();
      const declenchees = [];
      const nouvelles = modifier(liste, maintenant).map((a) => {
        if (!a.active || a.prochaine > maintenant) return a;
        const relevee = releverOccurrence(a, maintenant);
        if (relevee.signal.etat === 'sonnee') declenchees.push(relevee.id);
        return relevee;
      });
      const texte = JSON.stringify(nouvelles);
      try { if (persistantes && JSON.stringify(liste) !== texte) stockage.setItem(CLE_ALARMES, texte); }
      catch { persistantes = false; }
      alarmes = nouvelles;
      // Persister sous le verrou avant d’alerter : l’autre onglet relira l’occurrence déjà traitée.
      if (declenchees.length) sonner(declenchees);
      if (avant !== texte || persistait !== persistantes) for (const ecoute of ecoutes) ecoute();
    };
    if (!verrous) { operation(); return; }
    let entre = false;
    try {
      await verrous.request(CLE_ALARMES, () => { entre = true; operation(); });
    } catch (erreur) {
      if (entre) throw erreur;
      // Certains contextes refusent Web Locks. La lecture puis l’écriture restent synchrones.
      operation();
    }
  }

  function enregistrer(id, heure, jours) {
    if (!heureValide(heure) || !joursValides(jours)) return Promise.resolve();
    return actualiser((liste, t) => {
      const ancienne = liste.find((a) => a.id === id);
      if (id && !ancienne) return liste;
      const active = ancienne?.active ?? true;
      const nouvelle = { id: id ?? crypto.getRandomValues(new Uint32Array(4)).reduce((s, n) => s + n.toString(16).padStart(8, '0'), ''),
        heure, jours, active, prochaine: active ? prochaineOccurrence(heure, jours, t) : null, signal: null };
      if (id) return liste.map((a) => a.id === id ? nouvelle : a);
      return liste.length >= ALARMES_MAX ? liste : [...liste, nouvelle];
    });
  }

  return {
    lire: () => alarmes, persistantes: () => persistantes, actualiser, enregistrer,
    ecouter(ecoute) { ecoutes.add(ecoute); return () => ecoutes.delete(ecoute); },
    activer(id, active) {
      return actualiser((liste, t) => liste.map((a) => a.id !== id || a.active === active ? a
        : { ...a, active, prochaine: active ? prochaineOccurrence(a.heure, a.jours, t) : null, signal: null }));
    },
    supprimer(id) { return actualiser((liste) => liste.filter((a) => a.id !== id)); },
    acquitter(id, date) {
      return actualiser((liste) => liste.map((a) => a.id === id && a.signal?.date === date ? { ...a, signal: null } : a));
    },
  };
}
