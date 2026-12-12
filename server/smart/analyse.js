// Lecture d'une sortie `smartctl --json` (#753). Exécutée dans le portail, sans privilège : la sortie vient d'un disque et
// d'un outil externe, elle est donc traitée en donnée non fiable. Seules quelques clés connues sont lues, chacune avec son
// type et ses bornes ; tout le reste est ignoré. Le numéro de série n'est jamais repris.
import { ATTRIBUTS_CRITIQUES, TEMPERATURES, USURE_NVME, niveauSeuil, pireNiveau, rangNiveau } from './seuils.js';

export const NOM_DISQUE = /^(?:sd[a-z]{1,2}|nvme\d{1,2}(?:n\d{1,2})?)$/;
export const TAILLE_MAX_SORTIE = 1 << 20;
const MAX_ATTRIBUTS = 32;
const MAX_RAISONS = 16;

const objet = (v) => (v !== null && typeof v === 'object' && !Array.isArray(v) ? v : null);
const liste = (v) => (Array.isArray(v) ? v : []);
const entier = (v, max = Number.MAX_SAFE_INTEGER) => (Number.isSafeInteger(v) && v >= 0 && v <= max ? v : null);
const temperature = (v) => (Number.isFinite(v) && v > -40 && v < 150 ? v : null);
// Texte affichable : sans caractère de contrôle ni d'inversion bidirectionnelle, borné.
const texte = (v, max) => {
  if (typeof v !== 'string') return null;
  const propre = v.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, '').trim().slice(0, max).trim();
  return propre || null;
};

function lireJson(sortie) {
  if (typeof sortie !== 'string' || !sortie.trim() || sortie.length > TAILLE_MAX_SORTIE) return null;
  try { return objet(JSON.parse(sortie)); } catch { return null; }
}

const vide = (nom, etat, motif) => ({ nom, type: null, modele: null, capacite: null, temperature: null, heures: null,
  etat, motif, raisons: [], attributs: [], nvme: null, autoTest: null });

function typeDisque(j) {
  const protocole = objet(j.device)?.protocol;
  if (protocole === 'NVMe' || objet(j.nvme_smart_health_information_log)) return 'nvme';
  if (protocole === 'ATA' || objet(j.ata_smart_attributes)) return 'ata';
  if (protocole === 'SCSI') return 'scsi';
  return null;
}

// Le disque était en veille : smartctl (--nocheck=standby) ne l'a pas réveillé.
const enVeille = (j) => liste(objet(j.smartctl)?.messages).some((m) => /\b(?:STANDBY|SLEEP)\b/.test(objet(m)?.string ?? ''));

function attributsAta(j, raisons) {
  const table = liste(objet(j.ata_smart_attributes)?.table);
  const vus = new Set(), attributs = [];
  let mesureAta = false;
  for (const brut of table.slice(0, 256)) {
    const a = objet(brut);
    const id = entier(a?.id, 255);
    if (id === null || vus.has(id)) continue;
    vus.add(id);
    const valeur = entier(a.value, 255), pire = entier(a.worst, 255), seuil = entier(a.thresh, 255);
    const rawLu = entier(objet(a.raw)?.value);
    const regle = ATTRIBUTS_CRITIQUES[id];
    const lu = rawLu === null ? null : regle?.brut ? regle.brut(rawLu) : rawLu;
    let niveau = 'ok';
    // Seuil du constructeur franchi maintenant (« now ») ou par le passé (« past ») : critères de smartctl lui-même.
    if (a.when_failed === 'now') { niveau = 'critique'; raisons.push({ code: 'attribut-echec', niveau, id }); }
    else if (a.when_failed === 'past') { niveau = 'attention'; raisons.push({ code: 'attribut-echec-passe', niveau, id }); }
    if (regle && lu !== null) {
      mesureAta = true;
      const n = niveauSeuil(lu, regle);
      if (n !== 'ok') raisons.push({ code: regle.cle, niveau: n, valeur: lu });
      niveau = pireNiveau(niveau, n);
    }
    if (attributs.length < MAX_ATTRIBUTS) attributs.push({ id, nom: texte(a.name, 40) ?? 'Attribut ' + id, valeur, pire, seuil, brut: lu, niveau });
  }
  return { attributs, mesureAta };
}

function journalNvme(j, raisons) {
  const n = objet(j.nvme_smart_health_information_log);
  if (!n) return null;
  const sante = { alerteCritique: entier(n.critical_warning, 255), reserve: entier(n.available_spare, 255),
    seuilReserve: entier(n.available_spare_threshold, 255), usure: entier(n.percentage_used, 255),
    erreursMedia: entier(n.media_errors), arretsBrutaux: entier(n.unsafe_shutdowns) };
  if (sante.alerteCritique > 0) raisons.push({ code: 'nvme-alerte', niveau: 'critique', valeur: sante.alerteCritique });
  if (sante.reserve !== null && sante.seuilReserve !== null && sante.reserve < sante.seuilReserve) {
    raisons.push({ code: 'nvme-reserve', niveau: 'critique', valeur: sante.reserve });
  }
  if (sante.usure !== null && niveauSeuil(sante.usure, USURE_NVME) !== 'ok') {
    raisons.push({ code: 'nvme-usure', niveau: niveauSeuil(sante.usure, USURE_NVME), valeur: sante.usure });
  }
  if (sante.erreursMedia > 0) raisons.push({ code: 'nvme-erreurs-media', niveau: 'critique', valeur: sante.erreursMedia });
  return sante;
}

function dernierAutoTest(j) {
  const premier = objet(liste(objet(objet(j.ata_smart_self_test_log)?.standard)?.table)[0]);
  const statut = objet(premier?.status);
  if (typeof statut?.passed !== 'boolean') return null;
  return { reussi: statut.passed, libelle: texte(statut.string, 60) };
}

export function analyserSortie(sortie, nom) {
  if (typeof nom !== 'string' || !NOM_DISQUE.test(nom)) throw new TypeError('Nom de disque refusé');
  const j = lireJson(sortie);
  if (!j) return vide(nom, 'inconnu', 'illisible');
  const type = typeDisque(j);
  if (enVeille(j)) return { ...vide(nom, 'veille', 'veille'), type };
  const statut = objet(j.smart_status);
  const raisons = [];
  if (statut?.passed === false) raisons.push({ code: 'smart-echec', niveau: 'critique' });
  const { attributs, mesureAta } = attributsAta(j, raisons);
  const nvme = journalNvme(j, raisons);
  const autoTest = dernierAutoTest(j);
  if (autoTest?.reussi === false) raisons.push({ code: 'auto-test-echec', niveau: 'attention' });
  const degres = temperature(objet(j.temperature)?.current);
  if (degres !== null) {
    const n = niveauSeuil(degres, TEMPERATURES[type === 'nvme' ? 'nvme' : 'disque']);
    if (n !== 'ok') raisons.push({ code: 'temperature', niveau: n, valeur: degres });
  }
  // Un identifiant ou un seuil seul ne donne aucun avis de santé. Un compteur à zéro est une mesure.
  const mesureNvme = nvme && (nvme.alerteCritique !== null || nvme.usure !== null || nvme.erreursMedia !== null
    || (nvme.reserve !== null && nvme.seuilReserve !== null));
  const lisible = typeof statut?.passed === 'boolean' || mesureAta || mesureNvme;
  raisons.sort((a, b) => rangNiveau(b.niveau) - rangNiveau(a.niveau));
  const etat = raisons.reduce((pire, r) => pireNiveau(pire, r.niveau), 'ok');
  return {
    nom, type,
    modele: texte(j.model_name, 64) ?? texte(j.scsi_model_name, 64),
    capacite: entier(objet(j.user_capacity)?.bytes),
    temperature: degres,
    heures: entier(objet(j.power_on_time)?.hours, 10_000_000),
    etat: lisible || raisons.length ? etat : 'inconnu',
    motif: lisible || raisons.length ? null : 'sans-smart',
    raisons: raisons.slice(0, MAX_RAISONS), attributs, nvme, autoTest,
  };
}

const ETATS = ['ok', 'attention', 'critique', 'inconnu', 'veille'];
export function resumerDisques(disques) {
  const resume = { total: disques.length, ok: 0, attention: 0, critique: 0, inconnu: 0, veille: 0 };
  for (const d of disques) if (ETATS.includes(d.etat)) resume[d.etat]++;
  resume.pire = resume.critique ? 'critique' : resume.attention ? 'attention' : resume.ok ? 'ok' : 'inconnu';
  return resume;
}
