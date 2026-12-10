// Lecture de la carte « Serveur » (route privée /serveur/nexus) : fonctions pures, sans DOM, testées sous Node.
// Rien n’est déduit au-delà de ce que la route expose : une valeur absente reste absente (null).

const NOMBRE = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const entier = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const CHARGE = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });

const fini = (v) => typeof v === 'number' && Number.isFinite(v) ? v : null;
const texte = (v, max = 80) => typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;
const tonValide = (e) => ['ok', 'attention', 'erreur'].includes(e) ? e : 'inconnu';

// Seuils d’affichage des jauges (processeur, mémoire, stockage). Ils colorent la jauge, rien d’autre :
// l’état du serveur, lui, ne vient que de ce que la route signale (RAID, températures, disques).
export const SEUILS_JAUGE = { attention: 80, critique: 92 };
export const tonJauge = (pct) => pct === null ? 'inconnu' : pct >= SEUILS_JAUGE.critique ? 'erreur' : pct >= SEUILS_JAUGE.attention ? 'attention' : 'ok';

export function octets(v) {
  if (fini(v) === null || v < 0) return null;
  const unites = ['o', 'Ko', 'Mo', 'Go', 'To', 'Po'];
  let x = v, i = 0;
  while (x >= 1000 && i < unites.length - 1) { x /= 1000; i++; }
  return NOMBRE.format(x) + ' ' + unites[i];
}
export const debit = (v) => { const o = octets(v); return o === null ? null : o + '/s'; };

export const pct = (v) => fini(v) === null ? null : (v >= 10 ? entier : NOMBRE).format(v) + ' %';
export const degres = (v) => fini(v) === null ? null : NOMBRE.format(v) + ' °C';

const MANQUES_RAID = {
  aucune: 'Aucune grappe RAID logicielle (Linux md) sur ce serveur.',
  'non-lu': 'L’état du RAID n’est pas lisible. Vérifiez que l’option « mesures de l’hôte » (IPORTAIL_MESURES_HOTE=1) est activée : elle monte le dossier /sys/block du serveur.',
};
// Aide pas à pas de la carte Stockage vide (texte seulement : le rendu est dans serveur-aide-volumes.js).
export const AIDE_VOLUMES = Object.freeze({
  titre: 'Aucun volume n’est encore mesuré.',
  etapes: Object.freeze([
    'Sur chaque disque à suivre, créez un dossier vide (par exemple /srv/donnees/iportail-mesure).',
    'Dans le compose, sous portail › volumes, ajoutez une ligne par volume : ce dossier, monté en lecture seule (:ro) sous /lecture/supervision/volumes/ suivi de systeme, data ou home.',
    'Relancez avec « docker compose up -d » : le volume apparaît ici en quelques secondes.',
  ]),
  exemple: 'services:\n  portail:\n    volumes:\n      - /srv/donnees/iportail-mesure:/lecture/supervision/volumes/data:ro',
  pourquoi: ['Pourquoi un dossier vide ?', 'Iportail mesure l’espace du disque qui contient ce dossier, sans voir vos fichiers.'],
  guide: 'https://github.com/mcflykid/Iportail/blob/main/docs/debutant.md#mesurer-lespace-dun-volume',
});

// Aide courte de la santé SMART non activée (texte seulement : le rendu est dans serveur-aide-volumes.js).
export const AIDE_SMART = Object.freeze({
  texte: 'Santé SMART non activée. Pour la lire, ajoutez IPORTAIL_SMART=1 dans .env, puis vos disques en lecture seule (:r) dans compose.smart.yaml, et relancez avec « docker compose up -d ».',
  guide: 'https://github.com/mcflykid/Iportail/blob/main/docs/debutant.md#lire-la-santé-smart-des-disques',
});

function mesure(liste, libelle) {
  const m = (Array.isArray(liste) ? liste : []).find((x) => x?.libelle === libelle);
  return m ? { valeur: m.valeur ?? null, unite: m.unite ?? null, etat: tonValide(m.etat) } : null;
}
const section = (d, titre) => (Array.isArray(d.sections) ? d.sections : []).find((s) => s?.titre === titre)?.mesures ?? [];

export function lireServeur(d) {
  d = d && typeof d === 'object' ? d : {};
  const m = (l) => mesure(d.mesures, l);
  const num = (l) => fini(m(l)?.valeur);
  const volumes = (Array.isArray(d.volumes) ? d.volumes : []).slice(0, 16).map((v, i) => {
    const total = fini(v?.total), utilise = fini(v?.utilise), libre = fini(v?.libre);
    const occupation = total > 0 && utilise !== null && utilise >= 0 && utilise <= total ? utilise / total * 100 : null;
    return { position: fini(v?.position) ?? i + 1, nom: texte(v?.nom) ?? 'Volume ' + (i + 1), total, utilise, libre, occupation };
  });
  const disques = (Array.isArray(d.disques) ? d.disques : []).slice(0, 24).map((x, i) => ({
    position: fini(x?.position) ?? i + 1, appareil: texte(x?.appareil, 16), modele: texte(x?.modele, 60), etat: tonValide(x?.etat), temperature: fini(x?.temperature),
  }));
  const ventilation = section(d, 'Ventilation').map((x) => ({ nom: texte(x?.libelle) ?? 'Ventilateur', rpm: fini(x?.valeur) })).filter((x) => x.rpm !== null);
  const raid = m('RAID');
  const temp = m('Temp. CPU');
  const debutDate = m('Démarrage')?.valeur;
  return {
    demo: d.demo === true,
    nom: texte(d.nom) ?? 'Serveur',
    cpu: num('Processeur'), charge: num('Charge 5m'), ram: num('RAM'),
    temperature: { valeur: fini(temp?.valeur), etat: temp?.etat ?? 'inconnu' },
    demarrage: fini(debutDate) !== null && Math.abs(debutDate) < 8.64e15 ? new Date(debutDate).toISOString() : null,
    enService: num('En service'),
    raid: raid ? { libelle: texte(raid.valeur, 30), etat: raid.etat } : null,
    reconstruction: num('Reconst.'),
    raidManque: Object.hasOwn(MANQUES_RAID, d.manques?.raid) ? MANQUES_RAID[d.manques.raid] : null,
    volumesManquent: d.manques?.volumes === true,
    configuration: fini(mesure(section(d, 'Espace disque'), 'Config.')?.valeur) ?? null,
    reception: fini(mesure(section(d, 'Réseau'), 'Réception')?.valeur), emission: fini(mesure(section(d, 'Réseau'), 'Émission')?.valeur),
    ventilation, volumes, disques,
  };
}

// Synthèse de l’aperçu : l’état le plus grave rencontré, avec ses causes lisibles.
export function sante(s) {
  const causes = [];
  const ajoute = (id, ton, texteCause, rubrique) => causes.push({ id, ton, texte: texteCause, rubrique });
  if (s.raid?.etat === 'erreur') ajoute('raid', 'erreur', 'RAID dégradé', 'stockage');
  else if (s.reconstruction !== null && s.reconstruction >= 0 || s.raid?.etat === 'attention') {
    ajoute('raid', 'attention', 'Reconstruction du RAID' + (s.reconstruction !== null ? ' : ' + pct(s.reconstruction) : ''), 'stockage');
  }
  if (s.temperature.etat === 'erreur') ajoute('temperature', 'erreur', 'Température processeur trop élevée', 'materiel');
  else if (s.temperature.etat === 'attention') ajoute('temperature', 'attention', 'Température processeur élevée', 'materiel');
  for (const x of s.disques) {
    if (x.etat === 'erreur') ajoute('disque-' + x.position, 'erreur', 'Disque ' + x.position + ' en défaut', 'stockage');
    else if (x.etat === 'attention') ajoute('disque-' + x.position, 'attention', 'Disque ' + x.position + ' à surveiller', 'stockage');
  }
  if (tonJauge(s.ram) !== 'ok' && s.ram !== null) ajoute('memoire', tonJauge(s.ram), 'Mémoire fortement utilisée (' + pct(s.ram) + ')', 'activite');
  if (tonJauge(s.cpu) !== 'ok' && s.cpu !== null) ajoute('processeur', tonJauge(s.cpu), 'Processeur très sollicité (' + pct(s.cpu) + ')', 'activite');
  for (const v of s.volumes) {
    if (v.occupation !== null && tonJauge(v.occupation) !== 'ok') ajoute('volume-' + v.position, tonJauge(v.occupation), v.nom + ' presque plein (' + pct(v.occupation) + ')', 'stockage');
  }
  // Aucun relevé exploitable : on ne rassure pas, on dit que l’état est inconnu.
  const releve = s.cpu !== null || s.ram !== null || s.charge !== null || s.temperature.valeur !== null
    || (s.raid && s.raid.etat !== 'inconnu') || s.volumes.some((v) => v.occupation !== null)
    || s.disques.some((d) => d.etat !== 'inconnu' || d.temperature !== null);
  if (!releve && !causes.length) return { ton: 'inconnu', titre: 'Relevés indisponibles', causes };
  const ton = causes.some((c) => c.ton === 'erreur') ? 'erreur' : causes.length ? 'attention' : 'ok';
  const titre = ton === 'ok' ? 'Serveur en bon état' : ton === 'attention' ? 'À surveiller' : 'Anomalie détectée';
  return { ton, titre, causes };
}

// Quatre rubriques au plus, pour tenir sur un téléphone. Une rubrique sans aucune donnée n’est pas proposée.
export function rubriques(s, avecSmart = false) {
  const r = [{ id: 'apercu', libelle: 'Aperçu' }];
  if (s.cpu !== null || s.ram !== null || s.charge !== null || s.reception !== null || s.emission !== null) r.push({ id: 'activite', libelle: 'Activité' });
  if (avecSmart || s.volumesManquent || s.volumes.length || s.disques.length || s.raid || s.configuration !== null) r.push({ id: 'stockage', libelle: 'Stockage' });
  if (!s.demo || s.ventilation.length || s.temperature.valeur !== null || s.enService !== null) r.push({ id: 'materiel', libelle: 'Matériel' });
  return r;
}

// Ce qui tourne, en tête de l’Aperçu : processeur, mémoire, réception et émission.
// Une mesure absente reste absente (null) ; le lien vers l’Activité n’existe que si la mesure est connue.
export function activite(s) {
  const lien = (valeur) => valeur !== null ? 'activite' : undefined;
  return [
    { nom: 'Processeur', valeur: pct(s.cpu), cible: lien(s.cpu), aide: s.charge !== null ? 'Charge ' + CHARGE.format(s.charge) : 'Occupation' },
    { nom: 'Mémoire', valeur: pct(s.ram), cible: lien(s.ram), aide: 'RAM utilisée' },
    { nom: 'Réception', valeur: debit(s.reception), cible: lien(s.reception), aide: 'Octets reçus' },
    { nom: 'Émission', valeur: debit(s.emission), cible: lien(s.emission), aide: 'Octets émis' },
  ];
}
