import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { CLE_ABONNEMENTS, lireAbonnements } from '../../../server/prive/actualites-coffre.js';
import { cheminsDonnees } from '../../../server/chemins-donnees.js';
import { synchroniserDossier } from '../../../server/stockage/reprise-coffre.js';

const CLE_INDEX = 'ACTUALITES_INDEX_KEY';
const PREFIXE = 'iportail-abonnement-v1:';
const CONFIGURATION = 'SELECT empreinte, assainie FROM configuration_coffre WHERE id = 1';
const configurationIndisponible = () => new Error('Configuration Actualités indisponible.');
const encoder = etat => Buffer.from(JSON.stringify(etat)).toString('base64');

export function creerCoffreActualites(coffre, dossier, horloge) {
  const fichierCoffre = cheminsDonnees(dossier).coffre;
  let valeurVue, etatVu, urlsVues, valeurSynchronisee = Symbol();

  function cle() {
    let valeur = coffre.lire(CLE_INDEX);
    if (valeur === undefined) {
      valeur = randomBytes(32).toString('hex');
      coffre.ecrire(CLE_INDEX, valeur);
      synchroniserDossier(fichierCoffre);
    }
    if (!/^[a-f0-9]{64}$/.test(valeur)) throw configurationIndisponible();
    return Buffer.from(valeur, 'hex');
  }
  function signer(usage, valeur) {
    return createHmac('sha256', cle()).update(usage + '\0').update(valeur).digest('hex');
  }
  const reference = url => PREFIXE + signer('flux', url);
  const empreinte = valeur => valeur ? signer('configuration', valeur) : '';
  function configuration() {
    const valeur = coffre.lire(CLE_ABONNEMENTS);
    if (!etatVu || valeur !== valeurVue) {
      etatVu = valeur === undefined ? { v: 1, flux: [], categories: [], vues: [] } : lireAbonnements(valeur);
      if (!etatVu) throw configurationIndisponible();
      valeurVue = valeur;
      urlsVues = new Map(etatVu.flux.map(f => [reference(f.url), f.url]));
    }
    return etatVu;
  }
  function adresse(valeur, nouvelles) {
    if (!valeur.startsWith(PREFIXE)) return valeur;
    configuration();
    const url = nouvelles?.get(valeur) ?? urlsVues.get(valeur);
    if (!url) throw configurationIndisponible();
    return url;
  }
  function destinationChiffree(dest, id) {
    if (!dest) return null;
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', cle(), iv);
    c.setAAD(Buffer.from('destination:' + id));
    const donnees = Buffer.concat([c.update(dest, 'utf8'), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), donnees]).toString('base64');
  }
  function destinationBrute(valeur, id) {
    if (valeur === null) return null;
    try {
      if (valeur.length > 9000) throw new Error();
      const octets = Buffer.from(valeur, 'base64');
      const d = createDecipheriv('aes-256-gcm', cle(), octets.subarray(0, 12));
      d.setAAD(Buffer.from('destination:' + id));
      d.setAuthTag(octets.subarray(12, 28));
      return Buffer.concat([d.update(octets.subarray(28)), d.final()]).toString('utf8');
    } catch { throw configurationIndisponible(); }
  }
  function relever(db, vues, nouvelles) {
    const flux = db.prepare('SELECT id, url, titre, categorie, visible, suspendu, position FROM flux WHERE supprime IS NULL ORDER BY id')
      .all().map(f => ({ ...f, url: adresse(f.url, nouvelles) }));
    const categories = db.prepare('SELECT nom, masquee FROM categories WHERE nom IN (SELECT categorie FROM flux WHERE supprime IS NULL) ORDER BY nom').all();
    return { v: 1, flux, categories, vues };
  }
  function ecrire(etat, verifier = false) {
    const valeur = encoder(etat);
    if (coffre.lire(CLE_ABONNEMENTS) !== valeur) coffre.ecrire(CLE_ABONNEMENTS, valeur);
    if (verifier && coffre.relireValeur(CLE_ABONNEMENTS) !== valeur) throw configurationIndisponible();
    synchroniserDossier(fichierCoffre);
    return valeur;
  }
  function publier(db, etat) {
    const ids = new Set(etat.flux.map(f => f.id));
    const effacer = db.prepare('UPDATE flux SET supprime = ? WHERE id = ?');
    const effacerNonLus = db.prepare('DELETE FROM articles WHERE flux = ? AND lu = 0');
    for (const { id } of db.prepare('SELECT id FROM flux WHERE supprime IS NULL').all()) {
      if (!ids.has(id)) { effacer.run(horloge(), id); effacerNonLus.run(id); }
    }
    const lier = db.prepare(`INSERT INTO flux (id, url, titre, categorie, visible, suspendu, position)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET
      titre = excluded.titre, categorie = excluded.categorie, visible = excluded.visible,
      suspendu = excluded.suspendu, position = excluded.position, supprime = NULL WHERE flux.url = excluded.url`);
    for (const f of etat.flux) {
      if (!lier.run(f.id, reference(f.url), f.titre, f.categorie, f.visible, f.suspendu, f.position).changes) {
        throw configurationIndisponible();
      }
    }
    db.exec('DELETE FROM categories');
    const categorie = db.prepare('INSERT INTO categories VALUES (?, ?)');
    for (const c of etat.categories) categorie.run(c.nom, c.masquee);
  }
  function assainir(db) {
    if (db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get().busy) throw configurationIndisponible();
    db.exec('VACUUM');
    if (db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get().busy) throw configurationIndisponible();
    db.exec('UPDATE configuration_coffre SET assainie = 1 WHERE id = 1');
  }
  function synchroniser(db) {
    const valeur = coffre.lire(CLE_ABONNEMENTS);
    if (valeur === valeurSynchronisee) return;
    let meta = db.prepare(CONFIGURATION).get();
    if (!meta || meta.empreinte !== empreinte(valeur)) {
      db.exec('BEGIN IMMEDIATE');
      try {
        meta = db.prepare(CONFIGURATION).get();
        if (!meta) {
          const ancien = relever(db, db.prepare('SELECT * FROM vues ORDER BY rowid').all());
          const utilise = ancien.flux.length || ancien.vues.length || ancien.categories.length;
          if (utilise && valeur !== undefined && encoder(ancien) !== valeur) throw configurationIndisponible();
          const remplace = utilise ? ecrire(ancien, true) : valeur;
          const lignes = db.prepare('SELECT id, url, destination FROM flux').all();
          const convertir = db.prepare('UPDATE flux SET url = ?, destination = ? WHERE id = ?');
          for (const ligne of lignes) convertir.run(reference(ligne.url), destinationChiffree(ligne.destination, ligne.id), ligne.id);
          db.exec('DELETE FROM vues');
          if (!utilise && remplace) publier(db, configuration());
          db.prepare('INSERT INTO configuration_coffre VALUES (1, ?, ?)').run(empreinte(remplace), Number(!lignes.length && !ancien.vues.length));
        } else {
          if (!valeur && meta.empreinte) throw configurationIndisponible();
          publier(db, configuration());
          db.prepare('UPDATE configuration_coffre SET empreinte = ? WHERE id = 1').run(empreinte(valeur));
        }
        db.exec('COMMIT');
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    }
    if (!db.prepare(CONFIGURATION).get().assainie) assainir(db);
    configuration();
    valeurSynchronisee = coffre.lire(CLE_ABONNEMENTS);
  }
  function sauvegarder(db, vues = configuration().vues, nouvelles) {
    const valeur = ecrire(relever(db, vues, nouvelles));
    db.prepare('UPDATE configuration_coffre SET empreinte = ? WHERE id = 1').run(empreinte(valeur));
  }
  return { synchroniser, configuration, adresse, reference, destinationChiffree, destinationBrute, sauvegarder };
}
