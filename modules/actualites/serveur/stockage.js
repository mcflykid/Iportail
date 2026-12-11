import { createHash, randomUUID } from 'node:crypto';
import { abonnement, MAX_ARTICLES, MAX_FLUX } from './formats.js';
import { LONGUEUR_RESUME, motifRecherche, normaliserRecherche, termeRecherche } from './recherche.js';
import { creerCoffreActualites } from './coffre.js';

const RETENTION = 90 * 86400_000;
const MAX_COMPLETS = 60;
const FENETRE_EXTRACTION = 7 * 86400_000;
const ARCHIVAGE = 30 * 86400_000;
const FILTRES = { tous: '1', 'non-lus': 'a.lu = 0', favoris: 'a.favori = 1' };
const MAX_VUES = 20;
const SCHEMA = `
CREATE TABLE IF NOT EXISTS vues (
  id TEXT PRIMARY KEY, nom TEXT NOT NULL, filtre TEXT NOT NULL, source INTEGER,
  categorie TEXT, recherche TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS flux (
  id INTEGER PRIMARY KEY, url TEXT UNIQUE NOT NULL, titre TEXT NOT NULL, categorie TEXT NOT NULL,
  visible INTEGER NOT NULL DEFAULT 1, etag TEXT, modifie TEXT, destination TEXT,
  succes INTEGER, echec INTEGER, suspendu INTEGER NOT NULL DEFAULT 0, supprime INTEGER
);
CREATE TABLE IF NOT EXISTS categories (nom TEXT PRIMARY KEY, masquee INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS articles (
  id TEXT PRIMARY KEY, flux INTEGER NOT NULL REFERENCES flux(id), identifiant TEXT NOT NULL,
  titre TEXT NOT NULL, texte TEXT NOT NULL, lien TEXT, date INTEGER NOT NULL, image TEXT,
  lu INTEGER NOT NULL DEFAULT 0, favori INTEGER NOT NULL DEFAULT 0,
  UNIQUE (flux, identifiant), UNIQUE (flux, lien)
);
CREATE INDEX IF NOT EXISTS articles_flux_date ON articles (flux, date DESC, id DESC);
CREATE INDEX IF NOT EXISTS articles_date ON articles (date DESC, id DESC);
`;

const INDEX_RECHERCHE = `
DROP INDEX articles_date;
CREATE INDEX articles_date ON articles (date DESC, id DESC, flux, lu, favori);
CREATE INDEX IF NOT EXISTS articles_non_lus ON articles (flux, date, favori) WHERE lu = 0;
CREATE VIRTUAL TABLE IF NOT EXISTS articles_recherche USING fts5(titre, resume, tokenize='trigram');
INSERT OR REPLACE INTO articles_recherche(rowid, titre, resume)
  SELECT rowid, sans_accents(titre), sans_accents(substr(texte, 1, ${LONGUEUR_RESUME})) FROM articles;
CREATE TRIGGER IF NOT EXISTS articles_recherche_ajout AFTER INSERT ON articles BEGIN
  INSERT INTO articles_recherche(rowid, titre, resume)
    VALUES (new.rowid, sans_accents(new.titre), sans_accents(substr(new.texte, 1, ${LONGUEUR_RESUME})));
END;
CREATE TRIGGER IF NOT EXISTS articles_recherche_retrait AFTER DELETE ON articles BEGIN
  DELETE FROM articles_recherche WHERE rowid = old.rowid;
END;
CREATE TRIGGER IF NOT EXISTS articles_recherche_modification AFTER UPDATE OF titre, texte ON articles
  WHEN old.titre IS NOT new.titre OR old.texte IS NOT new.texte BEGIN
  UPDATE articles_recherche SET titre = sans_accents(new.titre), resume = sans_accents(substr(new.texte, 1, ${LONGUEUR_RESUME}))
    WHERE rowid = new.rowid;
END;
`;

function validerFiltres(options) {
  const { filtre = 'tous', source, categorie, recherche } = options;
  if (!Object.hasOwn(FILTRES, filtre) || (source !== undefined && (!Number.isSafeInteger(source) || source < 1)) ||
      (categorie !== undefined && (typeof categorie !== 'string' || categorie.length > 100))) throw erreur(400);
  return { filtre, source, categorie, terme: termeRecherche(recherche) };
}

function filtre(options, maintenant, fixe = '', index = '') {
  const { filtre, source, categorie, terme } = validerFiltres(options);
  const conditions = [FILTRES[filtre], 'f.visible = 1', 'COALESCE(c.masquee, 0) = 0', '((f.supprime IS NULL AND a.date >= ?) OR f.supprime > ? OR a.favori = 1)'];
  const params = [maintenant - RETENTION, maintenant - ARCHIVAGE];
  if (source !== undefined) { conditions.push('a.flux = ?'); params.push(source); }
  if (categorie !== undefined) { conditions.push('f.categorie = ?'); params.push(categorie); }
  if ([...terme].length >= 3) {
    conditions.push('a.rowid IN (SELECT rowid FROM articles_recherche WHERE articles_recherche MATCH ?)');
    params.push('"' + terme.replaceAll('"', '""') + '"');
  } else if (terme) {
    const motif = motifRecherche(terme);
    // FTS5 ne produit aucun trigramme pour un ou deux caractères.
    conditions.push(`a.rowid IN (SELECT rowid FROM articles_recherche
      WHERE titre LIKE ? ESCAPE '\\' OR resume LIKE ? ESCAPE '\\')`);
    params.push(motif, motif);
  }
  if (fixe) conditions.push(fixe);
  return { jointure: `FROM articles a${index ? ' INDEXED BY ' + index : ''} JOIN flux f ON f.id = a.flux LEFT JOIN categories c ON c.nom = f.categorie`,
    ou: conditions.join(' AND '), params };
}

const champsArticle = `a.id, a.titre, a.lien, a.date, a.image, a.lu, a.favori, f.id AS sourceId, f.titre AS source, f.categorie, f.supprime IS NOT NULL AS archive`;
const presenter = (r) => ({ ...r, lu: Boolean(r.lu), favori: Boolean(r.favori), archive: Boolean(r.archive) });
// Garde les MAX_ARTICLES articles non favoris les plus récents de chaque chaîne, ou d’une seule.
// La suppression passe par le déclencheur qui retire aussi l’article de l’index de recherche.
function limiterArticles(db, flux) {
  db.prepare(`DELETE FROM articles WHERE rowid IN (SELECT rowid FROM (SELECT rowid, row_number() OVER
    (PARTITION BY flux ORDER BY date DESC, id DESC) AS rang FROM articles WHERE favori = 0${flux ? ' AND flux = ?' : ''}) WHERE rang > ?)`)
    .run(...(flux ? [flux] : []), MAX_ARTICLES);
}

export const erreur = (statut, message = 'Actualités indisponibles.') => Object.assign(new Error(message), { statut });

function champsValides(valeur, autorises) {
  return valeur && typeof valeur === 'object' && !Array.isArray(valeur)
    && Object.keys(valeur).every((cle) => autorises.includes(cle));
}

function nomVue(nom) {
  if (typeof nom !== 'string' || nom.length > 60 || /\p{Cc}/u.test(nom) || !nom.trim())
    throw erreur(400, 'Indiquez un nom de 1 à 60 caractères.');
  return nom.trim();
}

export function ouvrirStockage(persistance, horloge) {
  const protege = persistance.coffre && creerCoffreActualites(persistance.coffre, horloge);
  let initialise = false;
  function verifierMode(db) {
    if (!protege && db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'configuration_coffre'").get() &&
        db.prepare('SELECT 1 FROM configuration_coffre WHERE id = 1').get()) {
      throw erreur(503, 'Le coffre est requis pour cette base Actualités.');
    }
  }
  // Connexions courtes : le portail et l'outil OPML partagent les mêmes transactions.
  function ouvrirBase(action) {
    return persistance.avecBase(db => {
      db.indexer(normaliserRecherche);
      verifierMode(db);
      if (protege && !persistance.lectureSeule?.()) {
        db.exec('PRAGMA secure_delete = ON');
        if (initialise) protege.synchroniser(db);
      }
      return action(db);
    });
  }
  function avecBase(action) {
    if (!initialise && !persistance.lectureSeule?.()) initialiser();
    return ouvrirBase(action);
  }
  function dansTransaction(action) {
    return ouvrirBase((db) => {
      db.exec('BEGIN IMMEDIATE');
      try { verifierMode(db); const resultat = action(db); db.exec('COMMIT'); return resultat; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    });
  }
  function transaction(action) {
    persistance.verifierEcriture?.();
    if (!initialise) initialiser();
    return dansTransaction(action);
  }
  function migrerSchema(db) {
    db.exec(SCHEMA);
    if (protege) db.exec(`CREATE TABLE IF NOT EXISTS configuration_coffre (
      id INTEGER PRIMARY KEY, empreinte TEXT NOT NULL, assainie INTEGER NOT NULL)`);
    const colonnesArticles = db.prepare('PRAGMA table_info(articles)').all();
    if (!colonnesArticles.some(({ name }) => name === 'image')) db.exec('ALTER TABLE articles ADD COLUMN image TEXT');
    // Texte extrait de la page (blocs JSON) et état de l’extraction : NULL à faire, 1 réussie, -1 à retenter, 0 abandonnée.
    if (!colonnesArticles.some(({ name }) => name === 'complet')) db.exec('ALTER TABLE articles ADD COLUMN complet TEXT');
    if (!colonnesArticles.some(({ name }) => name === 'extraction')) db.exec('ALTER TABLE articles ADD COLUMN extraction INTEGER');
    const colonnes = new Set(db.prepare('PRAGMA table_info(flux)').all().map((c) => c.name));
    if (!colonnes.has('suspendu')) db.exec('ALTER TABLE flux ADD COLUMN suspendu INTEGER NOT NULL DEFAULT 0');
    if (!colonnes.has('supprime')) db.exec('ALTER TABLE flux ADD COLUMN supprime INTEGER');
    if (!colonnes.has('position')) db.exec('ALTER TABLE flux ADD COLUMN position INTEGER');
    if (!colonnes.has('logo')) db.exec('ALTER TABLE flux ADD COLUMN logo TEXT');   // logo annoncé par le flux
    if (!colonnes.has('pause')) db.exec('ALTER TABLE flux ADD COLUMN pause INTEGER');   // pas de collecte avant cette date (Retry-After, 410)
    if (!colonnes.has('disparu')) db.exec('ALTER TABLE flux ADD COLUMN disparu INTEGER NOT NULL DEFAULT 0');   // le serveur répond 410
    if (!colonnes.has('site')) db.exec('ALTER TABLE flux ADD COLUMN site TEXT');   // origine du site (repli : icône standard)
    // Article complet (#872) : choix de l’utilisateur (activé par défaut), résultat du contrôle du flux
    // (NULL : pas encore contrôlé, 0 : résumé, 1 : déjà complet) et date de ce contrôle.
    if (!colonnes.has('article_complet')) db.exec('ALTER TABLE flux ADD COLUMN article_complet INTEGER NOT NULL DEFAULT 1');
    if (!colonnes.has('flux_complet')) db.exec('ALTER TABLE flux ADD COLUMN flux_complet INTEGER');
    // Une seule fois, à la mise à jour : sans ETag ni Last-Modified, la collecte suivante relit chaque flux en entier
    // (pas de 304) et peut donc contrôler toutes les sources existantes.
    if (!colonnes.has('verifie')) db.exec('ALTER TABLE flux ADD COLUMN verifie INTEGER; UPDATE flux SET etag = NULL, modifie = NULL');
    const version = db.prepare('PRAGMA user_version').get().user_version;
    if (version < 1) {
      // La version 1 extrait aussi les <img> du contenu. Les anciens ETag/Last-Modified peuvent sinon provoquer
      // un 304 permanent avant que les articles déjà enregistrés soient reparsés avec leur URL d’image.
      db.exec('UPDATE flux SET etag = NULL, modifie = NULL');
      db.exec('PRAGMA user_version = 1');
    }
    if (version < 2) {
      db.exec(INDEX_RECHERCHE);
      db.exec('PRAGMA user_version = 2');
    }
    if (version < 3) {
      // La version 3 ramène chaque chaîne à MAX_ARTICLES articles, favoris en plus.
      limiterArticles(db);
      db.exec('PRAGMA user_version = 3');
    }
  }
  function initialiser() {
    ouvrirBase(db => db.exec('PRAGMA journal_mode = WAL'));
    dansTransaction(migrerSchema);
    if (protege) ouvrirBase(protege.synchroniser);
    initialise = true;
  }
  if (!persistance.lectureSeule?.()) initialiser();
  function dechiffrerAdresses(ligne, nouvelles) {
    return protege ? { ...ligne, url: protege.adresse(ligne.url, nouvelles),
      ...('destination' in ligne ? { destination: protege.destinationBrute(ligne.destination, ligne.id) } : {}) } : ligne;
  }
  function colonnesArticleComplet(db) {
    // Une ancienne base au plafond ne peut pas encore appliquer la migration.
    const colonnes = initialise ? null : new Set(db.prepare('PRAGMA table_info(flux)').all().map(({ name }) => name));
    return {
      article: !colonnes || colonnes.has('article_complet') ? 'f.article_complet' : '1',
      flux: !colonnes || colonnes.has('flux_complet') ? 'f.flux_complet' : 'NULL',
      verifie: !colonnes || colonnes.has('verifie') ? 'f.verifie' : 'NULL',
    };
  }
  function abonnements(db, nouvelles) {
    const { article, flux, verifie } = colonnesArticleComplet(db);
    return db.prepare(`SELECT f.id, f.url, f.titre, f.categorie, f.visible, f.succes, f.echec, f.suspendu, f.disparu, f.logo, f.site,
      ${article} AS article_complet, ${flux} AS flux_complet, ${verifie} AS verifie, COALESCE(c.masquee, 0) AS masquee FROM flux f LEFT JOIN categories c ON c.nom = f.categorie
      WHERE f.supprime IS NULL
      ORDER BY f.position IS NULL, f.position, f.categorie COLLATE NOCASE, f.titre COLLATE NOCASE, f.id`).all().map(row => dechiffrerAdresses(row, nouvelles));
  }
  // Redirection permanente : l'abonnement prend la nouvelle adresse, déjà contrôlée par le transport (adresse publique,
  // DNS épinglé) et lue avec succès. Jamais de passage de https à http, ni vers une adresse déjà abonnée.
  function deplacerAdresse(db, source, deplace) {
    if (!deplace) return;
    let nouvelle;
    try { nouvelle = abonnement({ url: deplace, titre: 'x', categorie: '' }).url; } catch { return; }
    if (nouvelle === source.url || (source.url.startsWith('https:') && !nouvelle.startsWith('https:'))) return;
    const reference = protege ? protege.reference(nouvelle) : nouvelle;
    if (db.prepare('SELECT 1 FROM flux WHERE url = ?').get(reference)) return;
    db.prepare('UPDATE flux SET url = ? WHERE id = ?').run(reference, source.id);
    protege?.sauvegarder(db, undefined, new Map([[reference, nouvelle]]));
  }
  function reglages() {
    return avecBase((db) => {
      const sources = abonnements(db).map(presenterSource);
      return { sources, categories: [...new Map(sources.filter((s) => s.categorie).map((s) =>
        [s.categorie, { nom: s.categorie, visible: !s.categorieMasquee }])).values()] };
    });
  }
  function presenterSource({ visible, masquee, suspendu, disparu, logo, site, article_complet, flux_complet, ...r }) {   // logo et site restent internes
    return { ...r, disparu: Boolean(disparu), visible: Boolean(visible), suspendu: Boolean(suspendu), categorieMasquee: Boolean(masquee),
      articleComplet: Boolean(article_complet), fluxComplet: flux_complet === null ? null : Boolean(flux_complet) };
  }
  function lister(options, limite, page) {
    const ordre = !options.recherche ? '' : options.source === undefined ? 'articles_date' : 'articles_flux_date';
    const { jointure, ou, params } = filtre(options, horloge(), '', ordre);
    // Dans une recherche, l’index de date suffit à parcourir la page avant de charger ses textes.
    const lecture = ordre ? `FROM articles a JOIN flux f ON f.id = a.flux
      WHERE a.rowid IN (SELECT a.rowid ${jointure} WHERE ${ou} ORDER BY a.date DESC, a.id DESC LIMIT ? OFFSET ?)`
      : `${jointure} WHERE ${ou} ORDER BY a.date DESC, a.id DESC LIMIT ? OFFSET ?`;
    return avecBase((db) => db.prepare(`SELECT ${champsArticle}, substr(a.texte, 1, ${LONGUEUR_RESUME}) AS extrait
      ${lecture} ${ordre ? 'ORDER BY a.date DESC, a.id DESC' : ''}`).all(...params, limite, page * (limite - 1)).map(presenter));
  }
  function purger(db) {
    const maintenant = horloge();
    // Un favori n’est jamais purgé : sa chaîne retirée reste archivée tant qu’elle en contient.
    db.prepare(`DELETE FROM articles WHERE favori = 0 AND (flux IN (SELECT id FROM flux WHERE supprime <= ?)
      OR (date < ? AND flux IN (SELECT id FROM flux WHERE supprime IS NULL)))`).run(maintenant - ARCHIVAGE, maintenant - RETENTION);
    db.prepare('DELETE FROM flux WHERE supprime <= ? AND id NOT IN (SELECT flux FROM articles)').run(maintenant - ARCHIVAGE);
    db.exec('DELETE FROM categories WHERE nom NOT IN (SELECT categorie FROM flux)');
  }

  function vues(db, lignes) {
    return (lignes ?? (protege ? protege.configuration().vues : db.prepare('SELECT * FROM vues ORDER BY rowid LIMIT ?').all(MAX_VUES)))
      .map(({ id, nom, filtre, source, categorie, recherche }) => ({
        id, nom, filtres: { filtre, recherche, ...(source !== null && { source }), ...(categorie !== null && { categorie }) },
      }));
  }

  return {
    vues: () => avecBase(db => vues(db)),
    ajouterVue(valeur) {
      if (!champsValides(valeur, ['nom', 'filtres']) || !champsValides(valeur.filtres, ['filtre', 'source', 'categorie', 'recherche']))
        throw erreur(400);
      const nom = nomVue(valeur.nom);
      const { filtre, source, categorie } = validerFiltres(valeur.filtres);
      const recherche = valeur.filtres.recherche?.trim() ?? '';
      return transaction((db) => {
        if (protege) {
          const anciennes = protege.configuration().vues;
          if (anciennes.length >= MAX_VUES) throw erreur(409, 'Vous avez déjà 20 vues enregistrées.');
          const suivantes = [...anciennes, { id: randomUUID().replaceAll('-', ''), nom, filtre, source: source ?? null, categorie: categorie ?? null, recherche }];
          protege.sauvegarder(db, suivantes);
          return vues(db, suivantes);
        }
        const resultat = db.prepare(`INSERT INTO vues (id, nom, filtre, source, categorie, recherche)
          SELECT ?, ?, ?, ?, ?, ? WHERE (SELECT count(*) FROM vues) < ?`)
          .run(randomUUID().replaceAll('-', ''), nom, filtre, source ?? null, categorie ?? null, recherche, MAX_VUES);
        if (!resultat.changes) throw erreur(409, 'Vous avez déjà 20 vues enregistrées.');
        return vues(db);
      });
    },
    renommerVue(id, valeur) {
      if (!champsValides(valeur, ['nom'])) throw erreur(400);
      const nom = nomVue(valeur.nom);
      return transaction((db) => {
        if (protege) {
          const anciennes = protege.configuration().vues;
          if (!anciennes.some(vue => vue.id === id)) throw erreur(404);
          const suivantes = anciennes.map(vue => vue.id === id ? { ...vue, nom } : vue);
          protege.sauvegarder(db, suivantes);
          return vues(db, suivantes);
        }
        if (!db.prepare('UPDATE vues SET nom = ? WHERE id = ?').run(nom, id).changes) throw erreur(404);
        return vues(db);
      });
    },
    supprimerVue(id) {
      return transaction((db) => {
        if (protege) {
          const anciennes = protege.configuration().vues;
          const suivantes = anciennes.filter(vue => vue.id !== id);
          if (suivantes.length === anciennes.length) throw erreur(404);
          protege.sauvegarder(db, suivantes);
          return vues(db, suivantes);
        }
        if (!db.prepare('DELETE FROM vues WHERE id = ?').run(id).changes) throw erreur(404);
        return vues(db);
      });
    },
    abonner(bruts, { bilan = false, visible = true } = {}) {
      if (!Array.isArray(bruts) || bruts.length > MAX_FLUX) throw erreur(400);
      let sources;
      try { sources = bruts.map(abonnement); } catch { throw erreur(400); }
      const nouvelles = protege && new Map(sources.map(({ url }) => [protege.reference(url), url]));
      return transaction((db) => {
        purger(db);
        const ajouter = db.prepare(`INSERT INTO flux (url, titre, categorie, visible) VALUES (?, ?, ?, ?)
          ON CONFLICT (url) DO UPDATE SET titre = excluded.titre, categorie = excluded.categorie,
          supprime = NULL, suspendu = 0, visible = excluded.visible, etag = NULL, modifie = NULL, destination = NULL,
          article_complet = 1, flux_complet = NULL, verifie = NULL
          WHERE flux.supprime IS NOT NULL`);
        let ajoutes = 0;
        for (const { url, titre, categorie } of sources) ajoutes += ajouter.run(protege ? protege.reference(url) : url, titre, categorie, Number(visible)).changes;
        if (db.prepare('SELECT count(*) AS n FROM flux WHERE supprime IS NULL').get().n > MAX_FLUX)
          throw erreur(409, 'La limite de 100 abonnements est atteinte.');
        protege?.sauvegarder(db, undefined, nouvelles);
        return bilan ? { ajoutes } : abonnements(db, nouvelles).map(presenterSource);
      });
    },
    configurer(id, { visible, titre, categorie, suspendu, articleComplet } = {}) {
      if (!Number.isSafeInteger(id) || id < 1 || typeof visible !== 'boolean' || (suspendu !== undefined && typeof suspendu !== 'boolean') ||
          (articleComplet !== undefined && typeof articleComplet !== 'boolean') ||
          (titre !== undefined && (typeof titre !== 'string' || titre.length > 100)) ||
          (categorie !== undefined && (typeof categorie !== 'string' || categorie.length > 100))) throw erreur(400);
      transaction((db) => {
        const source = db.prepare('SELECT url, titre, categorie, suspendu, article_complet FROM flux WHERE id = ? AND supprime IS NULL').get(id);
        if (!source) throw erreur(404);
        const valeur = abonnement({ url: protege ? protege.adresse(source.url) : source.url, titre: titre ?? source.titre, categorie: categorie ?? source.categorie });
        db.prepare('UPDATE flux SET visible = ?, titre = ?, categorie = ?, suspendu = ?, article_complet = ? WHERE id = ?')
          .run(Number(visible), valeur.titre, valeur.categorie, suspendu === undefined ? source.suspendu : Number(suspendu),
            articleComplet === undefined ? source.article_complet : Number(articleComplet), id);
        db.exec('DELETE FROM categories WHERE nom NOT IN (SELECT categorie FROM flux)');
        protege?.sauvegarder(db);
      });
    },
    supprimer(id) {
      transaction((db) => {
        const r = db.prepare('UPDATE flux SET supprime = ? WHERE id = ? AND supprime IS NULL').run(horloge(), id);
        if (!r.changes) throw erreur(404);
        db.prepare('DELETE FROM articles WHERE flux = ? AND lu = 0 AND favori = 0').run(id);
        protege?.sauvegarder(db);
      });
    },
    configurerCategorie(nom, visible) {
      if (typeof nom !== 'string' || !nom || nom.length > 100 || typeof visible !== 'boolean') throw erreur(400);
      transaction((db) => {
        if (!db.prepare('SELECT 1 FROM flux WHERE categorie = ?').get(nom)) throw erreur(404);
        db.prepare(`INSERT INTO categories VALUES (?, ?) ON CONFLICT(nom) DO UPDATE SET masquee = excluded.masquee`).run(nom, Number(!visible));
        protege?.sauvegarder(db);
      });
    },
    deplacer(id, direction) {
      if (!Number.isSafeInteger(id) || id < 1 || ![-1, 1].includes(direction)) throw erreur(400);
      transaction((db) => {
        const ordre = abonnements(db);
        const index = ordre.findIndex((source) => source.id === id);
        if (index < 0) throw erreur(404);
        const cible = index + direction;
        if (!ordre[cible]) return;
        [ordre[index], ordre[cible]] = [ordre[cible], ordre[index]];
        const positionner = db.prepare('UPDATE flux SET position = ? WHERE id = ?');
        ordre.forEach((source, i) => positionner.run(i, source.id));
        protege?.sauvegarder(db);
      });
    },
    reglages, lister,
    // Adresses possibles du logo de chaque chaîne visible (jamais envoyées au navigateur).
    logos() {
      return avecBase((db) => abonnements(db).filter((s) => s.visible && !s.masquee).map(({ id, logo, site }) => ({ id, logo, site })));
    },
    candidatsPublics(avecResume = false) {
      return avecBase((db) => {
        const adresses = db.prepare(`SELECT id, url, destination FROM flux WHERE supprime IS NULL`).all().map(row => dechiffrerAdresses(row));
        const sources = abonnements(db).filter((s) => s.visible && !s.masquee);
        const articles = db.prepare(`SELECT a.id, a.titre, a.lien, a.date, a.image, f.titre AS source, f.id AS sourceId${avecResume ? ', a.texte' : ''}
          FROM articles a JOIN flux f ON f.id = a.flux LEFT JOIN categories c ON c.nom = f.categorie
          WHERE f.supprime IS NULL AND f.visible = 1 AND COALESCE(c.masquee, 0) = 0
          AND a.date >= ?
          ORDER BY a.date DESC, a.id DESC LIMIT 240`).all(horloge() - RETENTION);
        return { abonnements: adresses, articles, sources };
      });
    },
    compter(options = {}) {
      const { jointure, ou, params } = filtre(options, horloge(), 'a.lu = 0', options.recherche ? 'articles_non_lus' : '');
      return avecBase((db) => db.prepare(`SELECT count(*) AS n ${jointure} WHERE ${ou}`).get(...params).n);
    },
    lire(id) {
      const { jointure, ou, params } = filtre({}, horloge(), 'a.id = ?');
      const a = avecBase((db) => {
        const { article, flux } = colonnesArticleComplet(db);
        return db.prepare(`SELECT ${champsArticle}, a.texte, a.complet, a.extraction,
          ${article} AS articleComplet, ${flux} AS fluxComplet ${jointure} WHERE ${ou}`).get(...params, id);
      });
      if (!a) throw erreur(404);
      return presenter(a);
    },
    marquer(id, valeurs) {
      const { lu, favori } = valeurs ?? {};
      if ((lu === undefined && favori === undefined) || [lu, favori].some((v) => v !== undefined && typeof v !== 'boolean')) throw erreur(400);
      const { jointure, ou, params } = filtre({}, horloge(), lu === false ? 'a.id = ? AND f.supprime IS NULL' : 'a.id = ?');
      const n = avecBase((db) => db.prepare(`UPDATE articles SET lu = COALESCE(?, lu), favori = COALESCE(?, favori)
        WHERE id IN (SELECT a.id ${jointure} WHERE ${ou})`).run(lu == null ? null : Number(lu), favori == null ? null : Number(favori), ...params, id));
      if (!n.changes) throw erreur(404);
    },
    marquerTout(options) {
      const { jointure, ou, params } = filtre(options, horloge(), 'a.lu = 0');
      avecBase((db) => db.prepare(`UPDATE articles SET lu = 1 WHERE id IN (SELECT a.id ${jointure} WHERE ${ou})`).run(...params));
    },
    marquerSelection(ids, lu) {
      const { jointure, ou, params } = filtre({}, horloge(), 'f.supprime IS NULL AND a.id IN (SELECT value FROM json_each(?))');
      transaction((db) => {
        const { changes } = db.prepare(`UPDATE articles SET lu = ? WHERE id IN (SELECT a.id ${jointure} WHERE ${ou})`)
          .run(Number(lu), ...params, JSON.stringify(ids));
        // Une chaîne retirée ou un article purgé entre-temps invalide tout le lot.
        if (changes !== ids.length) throw erreur(404);
      });
    },
    aCollecter() {
      return transaction((db) => {
        purger(db);
        return db.prepare(`SELECT id, url, destination, etag, modifie, verifie IS NULL AS aControler FROM flux
          WHERE supprime IS NULL AND suspendu = 0 AND (pause IS NULL OR pause <= ?) ORDER BY id`).all(horloge()).map(row => dechiffrerAdresses(row));
      });
    },
    enregistrer(source, resultat, articles, { logo, site } = {}) {
      const date = horloge();
      transaction((db) => {
        if (!db.prepare('SELECT 1 FROM flux WHERE id = ? AND supprime IS NULL AND suspendu = 0').get(source.id)) return;
        if (resultat) {
          const trouver = db.prepare('SELECT id, date FROM articles WHERE flux = ? AND (identifiant = ? OR lien = ?) ORDER BY identifiant = ? DESC LIMIT 1');
          const ajouter = db.prepare('INSERT INTO articles (id, flux, identifiant, titre, texte, lien, date, image) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
          const modifier = db.prepare('UPDATE OR IGNORE articles SET titre = ?, texte = ?, lien = ?, date = ?, image = ? WHERE id = ?');
          for (const a of articles) {
            if (a.date !== null && a.date < date - RETENTION) continue;
            const existant = trouver.get(source.id, a.identifiant, a.lien, a.identifiant);
            if (existant) modifier.run(a.titre, a.texte, a.lien, a.date ?? existant.date, a.image ?? null, existant.id);
            else {
              const id = createHash('sha256').update(source.id + ':' + a.identifiant).digest('hex').slice(0, 32);
              ajouter.run(id, source.id, a.identifiant, a.titre, a.texte, a.lien, a.date ?? date, a.image ?? null);
            }
          }
          db.prepare('UPDATE flux SET etag = ?, modifie = ?, destination = ? WHERE id = ?')
            .run(resultat.etag ?? null, resultat.modifie ?? null, protege ? protege.destinationChiffree(resultat.url, source.id) : resultat.url, source.id);
          limiterArticles(db, source.id);
          deplacerAdresse(db, source, resultat.deplace);
        }
        db.prepare('UPDATE flux SET succes = ?, echec = NULL, pause = NULL, disparu = 0 WHERE id = ?').run(date, source.id);
        if (resultat && (logo || site)) db.prepare('UPDATE flux SET logo = COALESCE(?, logo), site = COALESCE(?, site) WHERE id = ?').run(logo ?? null, site ?? null, source.id);
      });
    },
    // Adresse d’un abonnement pour un contrôle à la demande (« Vérifier de nouveau »).
    adresseSource(id) {
      const ligne = avecBase((db) => db.prepare('SELECT id, url, destination FROM flux WHERE id = ? AND supprime IS NULL').get(id));
      if (!ligne) throw erreur(404);
      return avecBase(() => dechiffrerAdresses(ligne));
    },
    // Résultat du contrôle « le flux envoie-t-il déjà l’article complet ? ». null : rien à conclure, on retentera.
    noterVerification(id, complet) {
      if (typeof complet !== 'boolean') return;
      avecBase((db) => db.prepare('UPDATE flux SET flux_complet = ?, verifie = ? WHERE id = ? AND supprime IS NULL')
        .run(Number(complet), horloge(), id));
    },
    // Articles récents à compléter : option active, flux contrôlé et résumé, pas encore lus sur le site.
    extractionsEnAttente(limite) {
      return transaction((db) => {
        // Stockage borné : seuls les MAX_COMPLETS articles les plus récents de chaque chaîne gardent leur texte extrait.
        db.prepare(`UPDATE articles SET complet = NULL WHERE rowid IN (SELECT rowid FROM (SELECT rowid, row_number() OVER
          (PARTITION BY flux ORDER BY date DESC, id DESC) AS rang FROM articles WHERE complet IS NOT NULL AND favori = 0) WHERE rang > ?)`)
          .run(MAX_COMPLETS);
        return db.prepare(`SELECT a.id, a.lien FROM articles a JOIN flux f ON f.id = a.flux
          WHERE f.supprime IS NULL AND f.suspendu = 0 AND f.article_complet = 1 AND f.flux_complet = 0
          AND (a.extraction IS NULL OR a.extraction = -1) AND a.lien IS NOT NULL AND a.date >= ?
          ORDER BY a.date DESC, a.id DESC LIMIT ?`).all(horloge() - FENETRE_EXTRACTION, limite);
      });
    },
    // Une page lue garde ses blocs ; un échec définitif (page sans contenu, adresse refusée) ou un second échec
    // passager arrête les essais : le lecteur affiche alors le résumé du flux avec une mention.
    noterExtraction(id, blocs, { definitif = true } = {}) {
      avecBase((db) => {
        if (blocs) db.prepare('UPDATE articles SET complet = ?, extraction = 1 WHERE id = ?').run(JSON.stringify(blocs), id);
        else db.prepare('UPDATE articles SET extraction = CASE WHEN ? OR extraction = -1 THEN 0 ELSE -1 END WHERE id = ?').run(Number(definitif), id);
      });
    },
    // Flux à ne pas relire avant `jusqua` (attente demandée par le serveur) ; `disparu` : le serveur répond 410.
    reporter(id, jusqua, disparu = false) {
      avecBase((db) => db.prepare('UPDATE flux SET echec = ?, pause = ?, disparu = ? WHERE id = ? AND supprime IS NULL AND suspendu = 0')
        .run(horloge(), jusqua, Number(disparu), id));
    },
    echec(id) {
      avecBase((db) => db.prepare('UPDATE flux SET echec = ? WHERE id = ? AND supprime IS NULL AND suspendu = 0').run(horloge(), id));
    },
  };
}
