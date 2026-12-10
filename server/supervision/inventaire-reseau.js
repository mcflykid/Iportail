import { closeSync, openSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { compterReseau, construireReseau, idReseauValide, nomReseau } from '../prive/sources/reseau-topologie.js';
import { choixNotification, creerCentreNotifications, entreeAuCentre } from './centre-notifications.js';

const TYPE = 'nouvel-appareil';
const DUREE_CACHE = 30_000;
const MAX_MEMORISES = 512;
const erreur = (statut) => Object.assign(new Error('Inventaire réseau indisponible'), { statut });
const cleNom = (id) => 'RESEAU_NOM_' + id.toUpperCase() + '_KEY';

function avecBase(fichier, action) {
  closeSync(openSync(fichier, 'a', 0o600));
  const db = new DatabaseSync(fichier);
  try {
    db.exec(`PRAGMA busy_timeout=500;
      CREATE TABLE IF NOT EXISTS inventaire_reseau (
        id TEXT PRIMARY KEY, premiere INTEGER, derniere INTEGER, releve INTEGER NOT NULL,
        connu INTEGER NOT NULL DEFAULT 0, ignore INTEGER NOT NULL DEFAULT 0, appareil TEXT
      ) STRICT;
      CREATE TABLE IF NOT EXISTS inventaire_reseau_reference (date INTEGER NOT NULL) STRICT`);
    return action(db);
  } finally { db.close(); }
}

export function creerInventaireReseau({ fichier, lireSources, coffre, reglages, noterDiscord, horloge = Date.now, journal = () => {} }) {
  let cache, enCours, echecJusqua = 0, minuteur, actif = false;
  let dernierDiagnosticAmontNetgear = null;
  function notifier(db, centre, appareil, date, variante = 'incident') {
    const choix = choixNotification(reglages(), TYPE, {}, { date, test: variante === 'test' });
    if (!choix.active) return null;
    const evenement = { type: TYPE, variante, gravite: 'info', date, banniere: choix.banniere };
    if (variante !== 'test') noterDiscord?.(db, evenement);
    return entreeAuCentre(choix) || variante === 'test'
      ? centre().ajouter({ ...evenement, nomAppareil: nomReseau(appareil?.nom) }) : null;
  }

  function rapprocher(topologie, maintenant) {
    return avecBase(fichier, (db) => {
      db.exec('BEGIN IMMEDIATE');
      try {
        const lire = db.prepare('SELECT * FROM inventaire_reseau WHERE id=?');
        const sauver = db.prepare(`INSERT INTO inventaire_reseau(id,premiere,derniere,releve,appareil) VALUES(?,?,?,?,?)
          ON CONFLICT(id) DO UPDATE SET premiere=coalesce(premiere,excluded.premiere),
          derniere=max(coalesce(derniere,0),excluded.derniere), releve=excluded.releve, appareil=excluded.appareil`);
        // La première observation sert de référence : rien n’y est « nouveau ». Les inventaires antérieurs à ce repère
        // l’appliquent une fois, ce qui efface les « Nouveau » posés en bloc.
        const reference = !db.prepare('SELECT 1 FROM inventaire_reseau_reference').get();
        const connaitre = db.prepare('UPDATE inventaire_reseau SET connu=1 WHERE id=?');
        if (reference) db.exec('UPDATE inventaire_reseau SET connu=1 WHERE premiere IS NOT NULL');
        let releves = false;
        const ids = new Set(topologie.appareils.map((a) => a.id));
        const donnees = new Map();
        let centre;
        const ouvrirCentre = () => centre ??= creerCentreNotifications(db);
        for (const appareil of topologie.appareils) {
          const avant = lire.get(appareil.id);
          const observe = appareil.observe !== false;
          if (observe) {
            const derniere = appareil.etat === 'en-ligne' ? maintenant : Math.min(appareil.derniereVue ?? maintenant, maintenant);
            sauver.run(appareil.id, Math.min(appareil.premiereVue ?? derniere, derniere), derniere, maintenant, JSON.stringify(appareil));
            if (reference) {
              connaitre.run(appareil.id);
              releves ||= !appareil.infrastructure;
            } else if (!appareil.infrastructure && !avant?.premiere && !avant?.connu && !avant?.ignore) notifier(db, ouvrirCentre, appareil, maintenant);
          }
          donnees.set(appareil.id, enrichir(appareil, observe ? lire.get(appareil.id) : avant));
        }
        if (releves) db.prepare('INSERT INTO inventaire_reseau_reference(date) VALUES(?)').run(maintenant);
        db.exec(`DELETE FROM inventaire_reseau WHERE id IN (
          SELECT id FROM inventaire_reseau ORDER BY releve DESC, id LIMIT -1 OFFSET ${MAX_MEMORISES}
        )`);
        const adressesCourantes = new Set(topologie.appareils.filter((a) => a.observe !== false && a.ip).map((a) => a.ip));
        const adressesConfigurees = new Map(topologie.appareils.filter((a) => a.observe === false && a.ip).map((a) => [a.ip, a]));
        const absents = [];
        const historique = db.prepare('SELECT * FROM inventaire_reseau WHERE appareil IS NOT NULL ORDER BY releve DESC, id').all();
        for (const h of historique) {
          if (ids.has(h.id) || topologie.idsAgreges.has(h.id)) continue;
          const ancien = JSON.parse(h.appareil);
          if (ancien.infrastructure) continue;
          // Si l’adresse d’un profil a déjà été vue, garder la fiche connue et ses préférences.
          const configure = adressesConfigurees.get(ancien.ip);
          if (ancien.ip && adressesCourantes.has(ancien.ip)) continue;
          const absent = enrichir({ ...ancien, etat: 'hors-ligne', signal: null, vitesse: null, descendant: null, montant: null }, h);
          if (configure && configure.type === ancien.type) {
            const modele = configure.modele ?? absent.modele;
            donnees.set(configure.id, { ...absent, url: configure.url, ...(modele ? { modele } : {}) });
            adressesCourantes.add(ancien.ip);
          } else absents.push(absent);
        }
        db.exec('COMMIT');
        return { donnees, absents };
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    });
  }

  function enrichir(appareil, historique) {
    const { observe, ...champs } = appareil;
    return { ...champs, nom: coffre?.lire(cleNom(appareil.id)) || appareil.nom,
      premiereVue: historique?.premiere ?? appareil.premiereVue ?? null,
      derniereVue: historique?.derniere || appareil.derniereVue || null,
      nouveau: Boolean(!appareil.infrastructure && historique?.premiere && !historique.connu && !historique.ignore), ignore: Boolean(historique?.ignore) };
  }

  function presenter(topologie, date) {
    const { donnees, absents } = rapprocher(topologie, date);
    const appareils = [...donnees.values(), ...absents];
    function projeter(n) {
      if (!n.enfants) {
        const appareil = donnees.get(n.id);
        return appareil.ignore ? null : appareil;
      }
      const appareil = donnees.get(n.appareil);
      return { ...n, nom: appareil?.nom ?? n.nom, ...(appareil ? { appareil: appareil.id } : {}), enfants: n.enfants.map(projeter).filter(Boolean) };
    }
    const widget = (a) => ({ nom: a.nom, adresse: a.ip, enLigne: a.etat === 'en-ligne',
      derniereActivite: a.derniereActivite ? new Date(a.derniereActivite).toISOString() : null });
    const groupes = [['ethernet', 'Ethernet Freebox'], ['netgear', 'Ethernet · Commutateur'], ['wifi', 'Wi-Fi Freebox']]
      .map(([id, titre]) => ({ id, titre, appareils: appareils.filter((a) => !a.infrastructure && !a.ignore && a.etat === 'en-ligne'
        && (a.lien === id || id === 'ethernet' && a.lien === 'inconnu')).map(widget) }));
    const compteurs = compterReseau(appareils.filter((a) => !a.ignore));
    return { arbre: projeter(topologie.arbre), appareils, compteurs, date,
      adresseBox: topologie.arbre.enfants[0].ip, connectes: compteurs.enLigne, groupes,
      autres: appareils.filter((a) => !a.ignore && a.etat !== 'en-ligne').map((a) => ({ ...a, ...widget(a) })) };
  }

  async function lire() {
    if (cache && horloge() < cache.fin) return cache.valeur;
    if (horloge() < echecJusqua) throw erreur(503);
    enCours ??= Promise.resolve().then(async () => {
      try {
        const brut = await lireSources();
        if (!brut) {
          cache = { valeur: { configure: false, groupes: [], autres: [], connectes: 0 }, fin: horloge() + DUREE_CACHE };
        } else {
          const date = horloge();
          const topologie = construireReseau(brut);
          if (topologie.diagnosticAmontNetgear !== dernierDiagnosticAmontNetgear) {
            dernierDiagnosticAmontNetgear = topologie.diagnosticAmontNetgear;
            if (dernierDiagnosticAmontNetgear) journal('[reseau] ' + dernierDiagnosticAmontNetgear);
          }
          const routeur = topologie.arbre.enfants[0];
          for (const bande of new Set(brut.bandesWifi ?? [])) {
            if (!['2,4', '5', '6'].includes(bande)) continue;
            const id = 'wifi-' + bande;
            if (!routeur.enfants.some((n) => n.id === id)) {
              routeur.enfants.push({ id, nom: 'Wi-Fi ' + bande + ' GHz', type: 'wifi', enfants: [] });
            }
          }
          cache = { valeur: { configure: true, ...presenter(topologie, date) }, topologie, date, fin: date + DUREE_CACHE };
        }
      } catch (e) {
        echecJusqua = horloge() + 5000;
        // Cause en une ligne pour le journal du serveur (messages génériques des lecteurs : jamais d'adresse, de jeton ni de clé).
        journal('[reseau] Lecture impossible : ' + (typeof e?.message === 'string' ? e.message.slice(0, 80) : 'erreur')
          + (Number.isInteger(e?.statut) ? ' (' + e.statut + ')' : '')
          + (e?.droitRefuse ? ' [droit Freebox refusé]' : '') + (e?.sessionRefusee ? ' [session Freebox refusée]' : '')
          + (e?.expire ? ' [session expirée]' : ''));
        throw erreur(503);
      } finally { enCours = null; }
    });
    await enCours;
    return cache.valeur;
  }

  return {
    lire,
    async modifier(corps) {
      if (!corps || !idReseauValide(corps.id) || !['renommer', 'connaitre', 'ignorer', 'reactiver'].includes(corps.action)
        || Object.keys(corps).some((k) => !['id', 'action', ...(corps.action === 'renommer' ? ['nom'] : [])].includes(k))) throw erreur(400);
      const nom = corps.action === 'renommer' ? nomReseau(corps.nom) : null;
      if (corps.action === 'renommer' && (typeof corps.nom !== 'string' || corps.nom.length > 80 || corps.nom.trim() && !nom)) throw erreur(400);
      const resultat = await lire();
      const appareil = resultat.appareils?.find((a) => a.id === corps.id);
      if (!appareil) throw erreur(404);
      if (appareil.infrastructure && corps.action !== 'renommer') throw erreur(400);
      if (corps.action === 'renommer') {
        coffre.ecrire(cleNom(corps.id), nom ?? '');
      } else {
        avecBase(fichier, (db) => db.prepare(`INSERT INTO inventaire_reseau(id,releve,connu,ignore) VALUES(?,?,?,?)
          ON CONFLICT(id) DO UPDATE SET connu=max(connu,excluded.connu),ignore=excluded.ignore`)
          .run(corps.id, horloge(), Number(corps.action === 'connaitre'), Number(corps.action === 'ignorer')));
      }
      cache.valeur = { configure: true, ...presenter(cache.topologie, cache.date) };
      return cache.valeur;
    },
    demarrer(configure) {
      if (actif) return;
      actif = true;
      const relever = async () => {
        try { if (configure()) await lire(); } catch { /* Aucune adresse, nom ou cause réseau dans les journaux. */ }
        if (actif) minuteur = setTimeout(relever, DUREE_CACHE).unref();
      };
      void relever();
    },
    arreter() { actif = false; clearTimeout(minuteur); },
  };
}
export { TYPE as TYPE_NOTIFICATION_RESEAU };
