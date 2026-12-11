import { capteursHwmonValides } from './hwmon.js';
import { baieSynologyValide, MAX_BAIES_SYNOLOGY } from '../sources/disques.js';
import { incidentsFreebox } from './freebox.js';
import { entreeAuCentre, graviteNotification, sortDiscord, texteNotification } from './centre-notifications.js';
import { ouvrirStockage, PAS } from './stockage.js';
import { creerReceptionNotificationsModules } from './contributions-modules.js';
import { projectionContributionsModulesNormalisee, projectionContributionsVide } from '../prive/contributions-modules.js';
import { completerBilan, imageBilanEquipement } from './bilan.js';
import { GROUPES_JOURNAL } from './journal.js';
import { issuesDepuisMesures, changementsMaintenance, comparerInventairesMaintenance, normaliserInventaireMaintenance, changementMisesAJour } from './familles.js';
import { NOM_DISQUE_PHYSIQUE, MAX_DISQUES_SUPERVISION } from '../sources/disques.js';

export { creerCollecteur } from './collecte.js';
export { creerWebhooks } from './webhooks.js';

const PARIS = new Intl.DateTimeFormat('fr-CA', {
  timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const ALIAS = /^[a-z][a-z0-9-]{0,31}$/;
const MAX_ENVOIS = 4;
const REGLES = {
  vpn: {
    champ: 'vpn', seuil: 1, retour: 1,
    incident: 'VPN Gluetun non sécurisé ou état indéterminé.', retabli: 'VPN Gluetun de nouveau sécurisé.',
  },
};

const BORNES = {
  vpn: [0, 1],
  cpu: [0, 100], memoire: [0, 100], reception: [0, Number.MAX_SAFE_INTEGER], emission: [0, Number.MAX_SAFE_INTEGER],
  disqueLecture: [0, Number.MAX_SAFE_INTEGER], disqueEcriture: [0, Number.MAX_SAFE_INTEGER],
  temperature: [-40, 150], volume: [0, 100], raidDegrades: [0, 128], raidReconstruction: [0, 100], raidAnomalie: [0, 1], raidConversion: [0, 1],
  dockerActifs: [0, 200], dockerEnDefaut: [0, 200], systemdEchecs: [0, 1000], misesAJour: [0, 100000],
  fbx_descendant: [0, Number.MAX_SAFE_INTEGER], fbx_montant: [0, Number.MAX_SAFE_INTEGER],
  t_nexus: [-40, 150], t_synology: [-40, 150], t_freebox: [-40, 150],
  nas_cpu: [0, 100], nas_ram: [0, 100], nas_reception: [0, Number.MAX_SAFE_INTEGER], nas_emission: [0, Number.MAX_SAFE_INTEGER],
  nas_date: [0, Number.MAX_SAFE_INTEGER],
  nas_count: [0, MAX_BAIES_SYNOLOGY], nas_indisponible: [0, 1], nas_raid: [0, 1], nas_scrub: [0, 1], nas_maj: [0, 1], nas_volume: [0, 100], nas_smb: [0, 1],
  volume_systeme: [0, 100], volume_data: [0, 100], volume_home: [0, 100],
};

const FAMILLES = new Set(['vpn', 'raid', 'temperature', 'espace', 'memoire', 'conteneurs', 'systemd', 'synology', 'montages', 'maintenance', 'misesajour', 'freebox', 'imprimante', 'camera']);
const MARQUEURS = new Set(['apt', 'kernel', 'docker', 'conteneurs']);

export function mesuresValides(mesures) {
  const propres = Object.fromEntries(Object.entries(BORNES).map(([nom, [min, max]]) => {
    const valeur = mesures?.[nom];
    const valide = Number.isFinite(valeur) && valeur >= min && valeur <= max;
    return [nom, valide && (nom !== 'raidDegrades' || Number.isInteger(valeur)) ? valeur : null];
  }));
  const disques = new Set();
  for (const [cle, valeur] of Object.entries(mesures ?? {})) {
    const marqueur = /^maint_(apt|kernel|docker|conteneurs)$/.exec(cle);
    if (marqueur) {
      propres[cle] = Number.isSafeInteger(valeur) && valeur >= 0 ? valeur : null;
      continue;
    }
    const [, devSeuil, , devMesure] = /^(?:seuil_(.+)|(dl|de|t)_(.+))$/.exec(cle) ?? [];
    if (devSeuil || devMesure) {
      const nomDev = devSeuil ?? devMesure;
      if (!NOM_DISQUE_PHYSIQUE.test(nomDev) || (!disques.has(nomDev) && disques.size >= MAX_DISQUES_SUPERVISION)) continue;
      disques.add(nomDev);
      const seuil = Boolean(devSeuil);
      propres[cle] = seuil
        ? Number.isFinite(valeur) && valeur >= 40 && valeur <= 100 ? valeur : null
        : Number.isFinite(valeur) && valeur >= (cle.startsWith('t_') ? -40 : 0)
          && valeur <= (cle.startsWith('t_') ? 150 : Number.MAX_SAFE_INTEGER) ? valeur : null;
      continue;
    }
    const nas = baieSynologyValide(Number(/^nas_(?:t|disk)_(\d{1,2})$/.exec(cle)?.[1]));
    const cifs = /^cifs_[1-8]$/.test(cle);
    if (nas || cifs) {
      const [min, max] = cle.startsWith('nas_t_') ? [-40, 150] : [0, 1];
      propres[cle] = Number.isFinite(valeur) && valeur >= min && valeur <= max ? valeur : null;
    }
  }
  const hwmon = capteursHwmonValides(mesures?.hwmon);
  // Les capteurs restent facultatifs à l’intérieur de la limite SQLite du relevé.
  if (Object.keys(hwmon).length && JSON.stringify({ ...propres, hwmon }).length <= 4096) propres.hwmon = hwmon;
  return propres;
}

function traiterSignal(stockage, nom, date, mesures) {
  const { champ, seuil, retour, incident, retabli } = REGLES[nom];
  const precedent = stockage.signal(nom);
  const actif = Boolean(precedent?.actif);
  const valeur = mesures[champ];
  const change = valeur !== null && (valeur >= (actif ? retour : seuil)) !== actif;
  const avant = precedent?.date === date - PAS ? precedent.consecutifs : 0;
  const nombre = change ? avant + 1 : 0;
  if (nombre >= 2) {
    stockage.enregistrerSignal(nom, !actif, 0, date);
    return { message: actif ? retabli : incident, variante: actif ? 'retabli' : 'incident' };
  }
  stockage.enregistrerSignal(nom, actif, nombre, date);
  return null;
}

function traiterIssue(stockage, issue, date) {
  const precedent = stockage.signal(issue.nom);
  const actif = Boolean(precedent?.actif);
  const change = issue.presente !== actif;
  const avant = precedent?.date === date - PAS ? precedent.consecutifs : 0;
  const nombre = change ? avant + 1 : 0;
  if (nombre >= 2) {
    stockage.enregistrerSignal(issue.nom, issue.presente, 0, date);
    return issue.presente ? issue.incident : issue.retabli;
  } else {
    stockage.enregistrerSignal(issue.nom, actif, nombre, date);
    return null;
  }
}

const BILANS_DEFAUT = Object.freeze({ matin: { actif: true, heure: '08:00' }, soir: { actif: true, heure: '21:00' } });
const FENETRE_BILAN = 60;   // minutes : un bilan manqué de peu (portail redémarré) est encore envoyé pendant l’heure qui suit

// Renvoie { moment, creneau } si un bilan actif est dû à cet instant (heure de Paris), sinon null.
function bilanDu(date, bilans) {
  const p = Object.fromEntries(PARIS.formatToParts(date).map(({ type, value }) => [type, value]));
  const maintenant = Number(p.hour) * 60 + Number(p.minute);
  for (const moment of ['matin', 'soir']) {
    const { actif, heure } = bilans[moment] ?? BILANS_DEFAUT[moment];
    if (!actif || typeof heure !== 'string' || !/^\d{2}:\d{2}$/.test(heure)) continue;
    const ecart = (maintenant - Number(heure.slice(0, 2)) * 60 - Number(heure.slice(3)) + 1440) % 1440;
    if (ecart >= FENETRE_BILAN) continue;
    const jour = Object.fromEntries(PARIS.formatToParts(date - ecart * 60_000).map(({ type, value }) => [type, value]));
    return { moment, creneau: `${jour.year}-${jour.month}-${jour.day} ${heure}` };
  }
  return null;
}

function texteBilan(creneau, date, historique) {
  const parDate = new Map(historique.map((mesure) => [mesure.date, mesure]));
  const points = Array.from({ length: 12 }, (_, i) => parDate.get(date - (11 - i) * PAS));
  const barres = '▁▂▃▄▅▆▇█';
  const ligne = (nom, champ) => {
    const valeur = points.at(-1)?.[champ];
    const tendance = points.map((mesure) => mesure?.[champ] == null
      ? '·' : barres[Math.min(7, Math.floor(mesure[champ] * 8 / 100))]).join('');
    return `${nom} · ${valeur == null ? 'indisponible' : valeur + ' %'} · ${tendance}`;
  };
  return [`Bilan Iportail · ${creneau} Europe/Paris`, ligne('CPU', 'cpu'), ligne('Mémoire', 'memoire')].join('\n');
}

// Aucun minuteur autonome : l'intégrateur déclenche relever() puis attend sa fin avant de fermer.
export function creerSupervision({
  fichier, collecter, envoyer, horloge = Date.now, alertes = {}, bilan, preparerBilan, complementBilan,
  acheminement, disquesAttendus, silence = () => false,
  bilans = () => BILANS_DEFAUT, respecterSilenceBilans = () => false, journalActif = () => true, contributionsModules,
}) {
  const routes = new Map(Object.entries(alertes).filter(([nom, alias]) =>
    (FAMILLES.has(nom) || nom === 'volume') && typeof alias === 'string' && ALIAS.test(alias))
    .map(([nom, alias]) => [nom === 'volume' ? 'espace' : nom, alias]));
  const routeBilan = typeof bilan === 'string' && ALIAS.test(bilan) ? bilan : null;
  const stockage = ouvrirStockage(fichier);
  let enCours;
  const heuresBilans = () => { try { return bilans() ?? BILANS_DEFAUT; } catch { return BILANS_DEFAUT; } };
  const optionsBilan = (extra = {}) => ({ ignorerSilence: !respecterSilenceBilans(), ...extra });
  const lireContributions = () => {
    try {
      const valeur = typeof contributionsModules === 'function' ? contributionsModules() : contributionsModules;
      return projectionContributionsModulesNormalisee(valeur) ? valeur : projectionContributionsVide();
    } catch { return projectionContributionsVide(); }
  };
  const notifierCentre = (type, variante, critique = false, detail = null, date = horloge()) => {
    const gravite = graviteNotification(type, variante, critique);
    const choix = acheminement?.(type, gravite, date);
    if (choix) stockage.centre.ajouter({ type, variante, gravite, date, banniere: choix.banniere, detail,
      masquee: !entreeAuCentre(choix), discord: sortDiscord(choix) });
    return { discord: !acheminement || Boolean(choix?.alias), gravite };
  };
  const recevoirModule = (id, declarations) => creerReceptionNotificationsModules({ id, declarations, notifier: (notification) => {
    const date = horloge();
    if (stockage.centre.dejaRecente({ type: notification.type, variante: 'incident', detail: notification.detail, date })) return false;
    let resultat;
    stockage.transaction(() => { resultat = notifierCentre(notification.type, 'incident', false, notification.detail, date); });
    if (!resultat || !stockage.centre.dejaRecente({ type: notification.type, variante: 'incident', detail: notification.detail, date, fenetre: 0 })) return false;
    if (resultat.discord && routes.has(notification.type)) {
      stockage.ajouterEnvoi('module/' + id + '/' + notification.type + '/' + date, routes.get(notification.type),
        texteNotification(notification.type, 'incident', resultat.gravite, notification.detail), date, null, null, resultat.gravite);
    }
    return true;
  } });

  // Dernières 24 h, en nombres seuls : ces lignes partent hors du portail.
  function avecComptes(texte, maintenant) {
    try {
      const depuis = maintenant - 24 * 60 * 60_000;
      const demarrages = stockage.journal.compter('conteneur-demarre', depuis), ecarts = stockage.compterEcarts(depuis);
      const complet = [texte, demarrages > 0 && 'Conteneurs redémarrés ou démarrés (24 h) · ' + demarrages,
        ecarts > 0 && 'Écarts inhabituels (24 h) · ' + ecarts].filter(Boolean).join('\n');
      return complet.length <= 1800 ? complet : texte;
    } catch { return texte; }
  }

  // Crée dans la file les bilans du serveur puis du NAS.
  // Appelée dans la transaction. `manuel` : bilan demandé à la main, identifiants uniques et aucune mémoire du jour.
  function fabriquerBilans({ creneau, moment, typeBilan, date, maintenant, mesures, contexte, complement, nexus, idBilan, manuel = false }) {
    if (!creneau) return;
    const historiqueBilan = () => {
      const debut = date - 287 * PAS;
      const mesuresParDate = new Map(stockage.historique(debut, date).map((releve) => [releve.date, releve]));
      return Array.from({ length: 288 }, (_, i) => mesuresParDate.get(debut + i * PAS));
    };
    const entete = 'Bilan Iportail · ' + creneau + ' Europe/Paris';
    const suffixe = manuel ? '/manuel/' + moment + '/' + maintenant : '';
    const aliasNexus = routeBilan ?? 'bilan';
    if (acheminement) {
      const id = 'bilan/synology/' + creneau + suffixe;
      if (acheminement(typeBilan, 'info', maintenant, optionsBilan({ groupeBilan: 'synology' })).alias && !stockage.trouverEnvoi(id)) {
        const raid = mesures.nas_raid === 0 ? 'sain' : mesures.nas_raid === 1 ? 'dégradé' : null;
        const lignes = [
          mesures.nas_volume != null && 'Volume · ' + mesures.nas_volume + ' %',
          mesures.t_synology != null && 'Température · ' + mesures.t_synology + ' °C',
          raid && 'Stockage · ' + raid,
          mesures.nas_count != null && 'Disques · ' + mesures.nas_count + ' détecté(s)',
          mesures.nas_smb != null && 'Partages SMB · ' + (mesures.nas_smb === 0 ? 'en ligne' : 'le NAS ne répond pas'),
          mesures.nas_maj != null && 'DSM · ' + (mesures.nas_maj === 1 ? 'mise à jour disponible' : 'à jour'),
        ].filter(Boolean);
        // Pas de bilan vide : sans mesure ni indicateur NAS, rien n’est envoyé.
        if (lignes.length) {
          let image = null;
          if (preparerBilan) {
            try {
              image = imageBilanEquipement('synology', { texte: entete, moment, historique: historiqueBilan() });
              if (image.length > 262144) image = null;
            } catch { image = null; }
          }
          stockage.ajouterEnvoi(id, 'bilan-synology-' + moment, ['Bilan Synology · ' + creneau, ...lignes].join('\n').slice(0, 1800), date, null, image);
        }
      }
    }
    if (!nexus) return;
    const historique = historiqueBilan();
    const texte = texteBilan(creneau, date, historique.slice(-12).filter(Boolean));
    const resultat = preparerBilan ? completerBilan(texte, historique, {
      ...contexte, moment, alertes: stockage.compterSignauxActifs(date - 2 * PAS, date),
    }) : { texte };
    const image = resultat.image && resultat.image.length <= 262144 ? resultat.image : null;
    const chiffres = avecComptes(resultat.texte, maintenant);
    const avecComplement = complement ? chiffres + '\n' + complement : chiffres;
    stockage.ajouterEnvoi(manuel ? idBilan + suffixe : idBilan, acheminement ? aliasNexus + '-' + moment : aliasNexus,
      avecComplement.length <= 1800 ? avecComplement : chiffres, date, manuel ? null : creneau, image);
    if (!manuel) stockage.enregistrerEtat('bilan_' + moment, creneau);
  }

  // Suit les changements d’activité (impressions, lectures, conteneurs) et les inscrit au journal.
  function suivreActivite(source, maintenant) {
    const noter = (type, detail) => stockage.journal.noter(type, maintenant, detail);
    if (source && typeof source === 'object') {
      if (Number.isSafeInteger(source.lectures) && source.lectures >= 0 && source.lectures <= 50) {
        const avant = stockage.lireEtat('journal_lectures');
        if (avant !== null) {
          for (let i = 0; i < Math.min(5, Math.max(0, source.lectures - Number(avant))); i++) noter('lecture-demarree');
          for (let i = 0; i < Math.min(5, Math.max(0, Number(avant) - source.lectures)); i++) noter('lecture-terminee');
        }
        stockage.enregistrerEtat('journal_lectures', source.lectures);
      }
      for (const { type, nom } of stockage.journal.conteneurs(source.conteneurs)) noter(type, { nom });
    }
    stockage.journal.purger(maintenant);
  }

  // Envoie les messages en attente (au plus MAX_ENVOIS à la fois), dans l’ordre de la file.
  async function distribuer() {
    for (let i = 0; i < MAX_ENVOIS; i++) {
      const envoi = stockage.prochainEnvoi(horloge(), silence(horloge()), !respecterSilenceBilans());
      if (!envoi) break;
      let resultat;
      try { resultat = await envoyer(envoi.alias, envoi.contenu, envoi.image, envoi.gravite); } catch { /* Conserver l'envoi dans la file. */ }
      if (resultat?.livre === true) {
        stockage.marquerLivre(envoi, horloge());
      } else {
        const attente = Number.isSafeInteger(resultat?.attendre) ? resultat.attendre : 0;
        stockage.reporter(envoi.alias, horloge() + Math.max(PAS, attente));
      }
    }
  }

  // Bilan demandé à la main : fabriqué avec les derniers relevés connus, ajouté à la file puis envoyé tout de suite.
  async function bilanManuel(moment) {
    if (moment !== 'matin' && moment !== 'soir') throw new Error('Bilan inconnu');
    const maintenant = horloge();
    const date = Math.floor(maintenant / PAS) * PAS;
    const p = Object.fromEntries(PARIS.formatToParts(maintenant).map(({ type, value }) => [type, value]));
    const creneau = `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
    const typeBilan = moment === 'matin' ? 'bilan08' : 'bilan21';
    const dernierReleve = stockage.historique(0).at(-1);
    const mesures = dernierReleve ? { ...dernierReleve } : {};
    let contexte;
    if (preparerBilan) {
      try { contexte = await preparerBilan(date); } catch { /* Les relevés locaux alimentent encore le bilan. */ }
    }
    const destination = Boolean(acheminement?.(typeBilan, 'info', maintenant, { ignorerSilence: true }).alias);
    stockage.transaction(() => {
      if (acheminement) {
        const choix = acheminement(typeBilan, 'info', maintenant);
        stockage.centre.ajouter({ type: typeBilan, variante: 'information', gravite: 'info', date: maintenant, banniere: choix.banniere, masquee: !entreeAuCentre(choix), discord: sortDiscord(choix) });
      }
      fabriquerBilans({ creneau, moment, typeBilan, date, maintenant, mesures, contexte,
        nexus: true, idBilan: 'bilan/nexus/' + creneau, manuel: true });
    });
    await distribuer();
    return { discord: destination };
  }

  async function bilanMaintenant(moment) {
    while (enCours) await enCours.catch(() => {});
    const travail = bilanManuel(moment).finally(() => { if (enCours === travail) enCours = null; });
    enCours = travail;
    return travail;
  }

  async function executer() {
    const maintenant = horloge();
    if (!Number.isSafeInteger(maintenant) || maintenant < 0) throw new Error('Date de relevé invalide');
    const date = Math.floor(maintenant / PAS) * PAS;
    const dernier = stockage.dernier();
    if (dernier !== null && dernier >= date) return;

    const collecte = await collecter(maintenant);
    const mesures = mesuresValides(collecte);
    const du = routeBilan ? bilanDu(date, heuresBilans()) : null;
    const { creneau, moment } = du ?? {};
    const idBilan = 'bilan/nexus/' + creneau;
    const typeBilan = moment && (moment === 'matin' ? 'bilan08' : 'bilan21');
    const choixBilan = creneau && acheminement?.(typeBilan, 'info', maintenant, optionsBilan());
    // Un seul bilan automatique par moment et par jour, même si l’heure réglée change dans la journée.
    const dejaFait = Boolean(creneau) && stockage.lireEtat('bilan_' + moment)?.slice(0, 10) === creneau.slice(0, 10);
    const aCreer = Boolean(creneau) && (!acheminement || choixBilan.alias) && !dejaFait && !stockage.trouverEnvoi(idBilan);
    const equipementsDus = Boolean(creneau && acheminement
      && acheminement(typeBilan, 'info', maintenant, optionsBilan({ groupeBilan: 'synology' })).alias
      && !stockage.trouverEnvoi('bilan/synology/' + creneau));
    let contexte;
    if ((aCreer || equipementsDus) && preparerBilan) {
      try { contexte = await preparerBilan(date); } catch { /* Les relevés locaux alimentent encore le bilan. */ }
    }
    // Lecture locale d’un complément déjà approuvé ; son absence ne bloque jamais le bilan.
    let complement;
    if (aCreer && complementBilan) {
      try { complement = await complementBilan(); } catch { /* Le bilan chiffré reste disponible. */ }
    }
    stockage.transaction(() => {
      stockage.purger(date);
      stockage.ajouter(date, mesures);
      // Repères « inhabituel » : facultatifs, ils ne doivent jamais empêcher le relevé ni les alertes.
      try { stockage.observerAnomalies(date, mesures, collecte?.dockerEtats); } catch { /* repère manqué pour ce relevé */ }
      // Processeur par conteneur : table à part (le JSON des mesures est plafonné), 24 h conservées.
      if (Array.isArray(collecte?.cpuConteneurs)) stockage.ajouterCpuConteneurs(date, collecte.cpuConteneurs);
      // `detail` : valeur validée (conteneur, baie, nombre…) que le centre revalide avant de l’enregistrer.
      const notifier = (type, variante, critique = false, detail = null) => notifierCentre(type, variante, critique, detail, maintenant);
      const signalVpn = routes.has('vpn') && traiterSignal(stockage, 'vpn', date, mesures);
      if (signalVpn) {
        const { discord, gravite } = notifier('vpn', signalVpn.variante);
        if (discord) stockage.ajouterEnvoi('alerte/vpn/' + date, routes.get('vpn'), signalVpn.message, date, null, null, gravite);
      }
      const issues = issuesDepuisMesures(mesures, (nom) => Boolean(stockage.signal(nom)?.actif), collecte?.dockerNomsEnDefaut, disquesAttendus);
      for (const [famille, presente] of Object.entries(collecte?.appareilsNotifications ?? {})) {
        if (!['freebox', 'imprimante', 'camera'].includes(famille) || typeof presente !== 'boolean') continue;
        if (famille === 'freebox' && collecte.freebox) continue;
        const nom = { freebox: 'La Freebox', imprimante: 'L’imprimante', camera: 'Une caméra' }[famille];
        issues.push({ nom: famille, famille, presente, incident: nom + ' ne répond pas ou signale une erreur.',
          retabli: nom + ' répond de nouveau.' });
      }
      issues.push(...incidentsFreebox(collecte?.freebox));
      const changementsParFamille = new Map(), choixParEvenement = new Map();
      for (const issue of issues) {
        if (!routes.has(issue.famille)) continue;
        const message = traiterIssue(stockage, issue, date);
        if (!message) continue;
        const variante = issue.variante ?? (issue.nom === 'synology:maj' ? (issue.presente ? 'dsm-disponible' : 'dsm-a-jour')
          : !issue.presente ? 'retabli' : issue.nom === 'synology:scrub' ? 'information'
            : issue.nom === 'synology:raid' ? 'stockage-degrade'
              : /^synology:baie:\d{1,2}:disque$/.test(issue.nom) ? 'disque-defaut' : 'incident');
        const critique = issue.presente && (issue.nom === 'synology:raid' || /^synology:baie:\d{1,2}:disque$/.test(issue.nom));
        // Une entrée du centre par lieu : deux baies chaudes donnent deux notifications distinctes.
        const cle = [issue.famille, variante, critique, issue.detail ?? ''].join('/');
        if (!choixParEvenement.has(cle)) choixParEvenement.set(cle, notifier(issue.famille, variante, critique, issue.detail));
        const { discord, gravite } = choixParEvenement.get(cle);
        if (!discord) continue;
        const categorie = acheminement && gravite === 'info' ? 'info' : 'alerte';
        const cleEnvoi = issue.famille + '/' + categorie;
        const changement = changementsParFamille.get(cleEnvoi) ?? { famille: issue.famille, messages: new Set(), gravite };
        changement.messages.add(message);
        if (gravite === 'critique') changement.gravite = gravite;
        changementsParFamille.set(cleEnvoi, changement);
      }
      for (const [cle, { famille, messages, gravite }] of changementsParFamille) {
        stockage.ajouterEnvoi('alerte/' + cle + '/' + date, routes.get(famille), [...messages].join('\n'), date, null, null, gravite);
      }
      if (routes.has('raid') && (mesures.raidConversion === 0 || mesures.raidConversion === 1)) {
        const precedent = stockage.lireEtat('raid_conversion');
        if (mesures.raidConversion === 1) stockage.enregistrerEtat('raid_conversion', 1);
        else if (precedent === '1') {
          if (notifier('raid', 'information').discord) {
            stockage.ajouterEnvoi('alerte/raid-conversion/' + date, routes.get('raid'), 'Conversion RAID du serveur terminée.', date);
          }
          stockage.enregistrerEtat('raid_conversion', 0);
        }
      }
      if (routes.has('misesajour') && Number.isSafeInteger(mesures.misesAJour)) {
        const avant = Number(stockage.lireEtat('dockhand_misesajour'));
        const message = changementMisesAJour(Number.isSafeInteger(avant) ? avant : null, mesures.misesAJour);
        const varianteMaj = mesures.misesAJour > 0 ? 'en-attente' : 'terminees';
        if (message && notifier('misesajour', varianteMaj, false, String(mesures.misesAJour)).discord) stockage.ajouterEnvoi('changement/dockhand/' + mesures.misesAJour + '/' + date,
          routes.get('misesajour'), message, date);
        stockage.enregistrerEtat('dockhand_misesajour', mesures.misesAJour);
      }
      if (routes.has('maintenance')) {
        const courant = Object.fromEntries([...MARQUEURS].flatMap((cle) => {
          const valeur = mesures['maint_' + cle];
          return Number.isSafeInteger(valeur) ? [[cle, valeur]] : [];
        }));
        const avant = JSON.parse(stockage.lireEtat('maintenance') || 'null');
        const changements = changementsMaintenance(avant, courant);
        const messages = [];
        for (const [cle, message] of changements.filter(([nom]) => !['docker', 'conteneurs'].includes(nom))) {
          if (notifier('maintenance', cle).discord) messages.push(message);
        }
        const dockerChange = changements.some(([nom]) => ['docker', 'conteneurs'].includes(nom));
        const ancienInventaire = stockage.lireInventaireMaintenance();
        const inventaire = normaliserInventaireMaintenance(collecte?.maintenanceInventaire);
        if (dockerChange) {
          let details = ancienInventaire && inventaire
            ? comparerInventairesMaintenance(ancienInventaire, inventaire) : [{ variante: 'docker-historique', detail: null }];
          if (ancienInventaire && inventaire && !details.length) {
            details = changements.some(([nom]) => nom === 'docker') ? [{ variante: 'docker-autre', detail: null }]
              : [{ variante: 'conteneurs-historique', detail: null }];
          }
          for (const { variante, detail } of details) {
            if (notifier('maintenance', variante, false, detail).discord)
              messages.push(texteNotification('maintenance', variante, 'info', detail));
          }
        }
        if (messages.length) stockage.ajouterEnvoi(`maintenance/${date}/${Object.values(courant).join('-')}`,
          routes.get('maintenance'), messages.join('\n').slice(0, 1750), date);
        if (Object.keys(courant).length) stockage.enregistrerEtat('maintenance', JSON.stringify({ ...avant, ...courant }));
        if (inventaire) stockage.enregistrerInventaireMaintenance(inventaire);
      }
      if (choixBilan?.active && stockage.lireEtat('centre_bilan') !== creneau) {
        notifier(typeBilan, 'information');
        stockage.enregistrerEtat('centre_bilan', creneau);
      }
      fabriquerBilans({ creneau, moment, typeBilan, date, maintenant, mesures, contexte, complement, nexus: aCreer, idBilan });
      suivreActivite(collecte?.journalSources, maintenant);
      if (journalActif()) {
        for (const groupe of GROUPES_JOURNAL) {
          const dernierEnvoi = Number(stockage.lireEtat('journal_envoi_' + groupe));
          const lot = stockage.journal.lot(groupe, maintenant, Number.isFinite(dernierEnvoi) && dernierEnvoi > 0 ? dernierEnvoi : null);
          if (!lot) continue;
          stockage.ajouterEnvoi('journal/' + groupe + '/' + date, 'journal-' + groupe, lot.contenu, date);
          stockage.journal.marquer(lot.ids, maintenant);
          stockage.enregistrerEtat('journal_envoi_' + groupe, maintenant);
        }
      }
    });

    await distribuer();
  }

  return {
    relever() {
      enCours ??= executer().catch(() => {
        throw new Error('Relevé de supervision indisponible');
      }).finally(() => { enCours = null; });
      return enCours;
    },
    bilanMaintenant,
    historique: stockage.historique,
    notifierModule(id, type, detail) {
      const notifications = lireContributions().notifications;
      if (!Object.hasOwn(notifications, id)) return false;
      const declarations = notifications[id];
      try { return recevoirModule(id, declarations)(type, detail); } catch { return false; }
    },
    lireNotificationsCentre: () => stockage.centre.lire(horloge()),
    dernierBilan: stockage.dernierBilan,
    fermer() {
      if (enCours) throw new Error('Un relevé de supervision est encore en cours');
      stockage.fermer();
    },
  };
}
