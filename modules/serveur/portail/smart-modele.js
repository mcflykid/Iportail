// Santé SMART des disques (#753) : lecture de la route privée /admin/api/prive/smart, fonctions pures testées sous Node.
// La réponse reste une donnée non fiable : chaque champ est relu avec son type et ses bornes.

const NOMBRE = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const NOM = /^(?:sd[a-z]{1,2}|nvme\d{1,2}(?:n\d{1,2})?)$/;
const ETATS = ['ok', 'attention', 'critique', 'inconnu', 'veille'];
const fini = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const texte = (v, max = 80) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const objet = (v) => (v !== null && typeof v === 'object' && !Array.isArray(v) ? v : null);

// Tons des pastilles de l'app Serveur.
export const TON_SMART = { ok: 'ok', attention: 'attention', critique: 'erreur', inconnu: 'inconnu', veille: 'inconnu' };
export const ETAT_SMART = { ok: 'En bon état', attention: 'À surveiller', critique: 'Panne probable', inconnu: 'SMART illisible', veille: 'En veille' };
export const RAISONS_SMART = {
  'smart-echec': 'Autodiagnostic SMART en échec',
  'attribut-echec': 'Seuil du fabricant franchi',
  'attribut-echec-passe': 'Seuil du fabricant franchi par le passé',
  reallocations: 'Secteurs réalloués',
  'relances-rotation': 'Relances de rotation',
  'bout-en-bout': 'Erreurs de bout en bout',
  incorrigibles: 'Erreurs incorrigibles signalées',
  delais: 'Délais de commande dépassés',
  'evenements-reallocation': 'Événements de réallocation',
  'en-attente': 'Secteurs en attente de réallocation',
  'hors-ligne': 'Secteurs illisibles hors ligne',
  temperature: 'Température élevée',
  'nvme-alerte': 'Alerte critique du contrôleur',
  'nvme-reserve': 'Réserve de cellules sous le seuil',
  'nvme-usure': 'Usure annoncée',
  'nvme-erreurs-media': 'Erreurs de support',
  'auto-test-echec': 'Dernier auto-test en échec',
};
export const MOTIFS_SMART = {
  'sans-smart': 'Ce disque ne transmet pas de données SMART (boîtier USB, par exemple).',
  illisible: 'Réponse de smartctl illisible.',
  delai: 'smartctl n’a pas répondu à temps.',
  taille: 'Réponse de smartctl trop volumineuse : ignorée.',
  lancement: 'smartctl n’a pas pu être lancé.',
  veille: 'Disque en veille : il n’est pas réveillé pour être lu.',
};

const raison = (r) => {
  const x = objet(r);
  if (!x || !Object.hasOwn(RAISONS_SMART, x.code)) return null;
  return { code: x.code, niveau: x.niveau === 'critique' ? 'critique' : 'attention', valeur: fini(x.valeur), id: fini(x.id) };
};
const attribut = (a) => {
  const x = objet(a);
  if (!x || fini(x.id) === null) return null;
  return { id: x.id, nom: texte(x.nom, 40) ?? 'Attribut ' + x.id, valeur: fini(x.valeur), pire: fini(x.pire), seuil: fini(x.seuil),
    brut: fini(x.brut), niveau: ['attention', 'critique'].includes(x.niveau) ? x.niveau : 'ok' };
};

function disque(x) {
  const d = objet(x);
  if (!d || typeof d.nom !== 'string' || !NOM.test(d.nom)) return null;
  const nvme = objet(d.nvme);
  return {
    nom: d.nom, type: ['ata', 'nvme', 'scsi'].includes(d.type) ? d.type : null,
    modele: texte(d.modele, 64), capacite: fini(d.capacite), temperature: fini(d.temperature), heures: fini(d.heures),
    etat: ETATS.includes(d.etat) ? d.etat : 'inconnu', veille: d.veille === true,
    motif: Object.hasOwn(MOTIFS_SMART, d.motif) ? d.motif : null, releve: fini(d.releve),
    raisons: (Array.isArray(d.raisons) ? d.raisons : []).slice(0, 16).map(raison).filter(Boolean),
    attributs: (Array.isArray(d.attributs) ? d.attributs : []).slice(0, 32).map(attribut).filter(Boolean),
    nvme: nvme ? { usure: fini(nvme.usure), reserve: fini(nvme.reserve), seuilReserve: fini(nvme.seuilReserve),
      erreursMedia: fini(nvme.erreursMedia), arretsBrutaux: fini(nvme.arretsBrutaux) } : null,
    autoTest: typeof objet(d.autoTest)?.reussi === 'boolean' ? { reussi: d.autoTest.reussi, libelle: texte(d.autoTest.libelle, 60) } : null,
  };
}

export function lireSmart(reponse) {
  const r = objet(reponse);
  if (r?.disponible !== true) return { disponible: false, releve: null, disques: [] };
  const disques = (Array.isArray(r.disques) ? r.disques : []).slice(0, 16).map(disque).filter(Boolean);
  return { disponible: true, releve: fini(r.releve), disques };
}

// Durée de fonctionnement : ordre de grandeur lisible, pas de fausse précision.
export function dureeFonctionnement(h) {
  if (fini(h) === null || h < 0) return null;
  if (h < 48) return NOMBRE.format(h) + ' h';
  const jours = Math.floor(h / 24);
  if (jours < 60) return jours + ' j';
  const ans = Math.floor(h / 8766), mois = Math.floor((h % 8766) / 730.5);
  if (!ans) return mois + ' mois';
  return ans + (ans > 1 ? ' ans' : ' an') + (mois ? ' ' + mois + ' mois' : '');
}

export function valeurRaison(r) {
  if (r.valeur === null) return null;
  if (r.code === 'temperature') return NOMBRE.format(r.valeur) + ' °C';
  if (['nvme-usure', 'nvme-reserve'].includes(r.code)) return NOMBRE.format(r.valeur) + ' %';
  if (['reallocations', 'en-attente', 'hors-ligne'].includes(r.code)) return NOMBRE.format(r.valeur) + (r.valeur > 1 ? ' secteurs' : ' secteur');
  return NOMBRE.format(r.valeur);
}

export function resume(s) {
  const n = { total: s.disques.length, ok: 0, attention: 0, critique: 0, inconnu: 0, veille: 0 };
  for (const d of s.disques) n[d.etat]++;
  const pire = n.critique ? 'critique' : n.attention ? 'attention' : n.ok ? 'ok' : 'inconnu';
  return { ...n, pire };
}

const pluriel = (n, un, plusieurs) => n + ' ' + (n > 1 ? plusieurs : un);
// Phrase principale du widget et de l'aperçu : la plus grave d'abord.
export function phraseSmart(s) {
  if (!s.disponible) return 'Santé SMART non activée';
  const n = resume(s);
  if (!n.total) return s.releve === null ? 'Premier relevé en cours' : 'Aucun disque partagé';
  if (n.critique) return pluriel(n.critique, 'disque en panne probable', 'disques en panne probable');
  if (n.attention) return pluriel(n.attention, 'disque à surveiller', 'disques à surveiller');
  if (n.ok) return n.ok === n.total ? pluriel(n.ok, 'disque en bon état', 'disques en bon état') : `${n.ok} / ${n.total} en bon état`;
  return 'État des disques inconnu';
}

// Causes de l'aperçu de l'app Serveur, reliées à la rubrique Santé.
export function causesSmart(s) {
  return s.disques.filter((d) => ['attention', 'critique'].includes(d.etat)).map((d) => ({
    id: 'smart-' + d.nom, ton: TON_SMART[d.etat], rubrique: 'sante',
    texte: `Disque ${d.nom} : ${RAISONS_SMART[d.raisons[0]?.code] ?? ETAT_SMART[d.etat]}`,
  }));
}

// Âge du relevé, à l’horloge du navigateur. Un relevé daté légèrement dans le futur (horloges du serveur et du
// navigateur décalées) compte comme « à l’instant » plutôt que de faire disparaître l’indication.
export function age(releve, maintenant = Date.now()) {
  if (releve === null) return null;
  const minutes = Math.max(0, Math.floor((maintenant - releve) / 60_000));
  if (minutes < 1) return 'à l’instant';
  if (minutes < 60) return 'il y a ' + minutes + ' min';
  return 'il y a ' + Math.floor(minutes / 60) + ' h';
}

// Un disque à surveiller s’ouvre d’office. Seul un choix contraire de l’utilisateur est retenu : un <details> créé
// ouvert émet aussi « toggle », qui ne doit pas figer l’ouverture une fois le disque revenu en bon état.
export const ouvertParDefaut = (etat) => etat === 'attention' || etat === 'critique';
export function memoriserOuverture(ouverts, nom, ouvert, defaut) {
  if (ouvert === defaut) ouverts.delete(nom);
  else ouverts.set(nom, ouvert);
}
