// Liens de partage publics de l’app Fichiers et leurs limiteurs (#811).
import { repondreJson, repondreErreur, creerLimiteur, ipClient, cleAdresse } from '../securite.js';

export function creerServirPartage(app) {
  const { partages, fichiers, proxyFiable, autorises, noterVisite, modules, journal, cookieSecurise } = app;
  const limiteurPartageLien = creerLimiteur({ max: 8, fenetreMs: 15 * 60 * 1000 });     // essais de mot de passe par adresse ET par lien
  const limiteurPartageIp = creerLimiteur({ max: 40, fenetreMs: 15 * 60 * 1000 });
  // Plafond par lien, tous visiteurs confondus : sans lui, changer d'adresse à chaque essai suffirait à tester un mot de passe court.
  // Revers assumé : une rafale bloque aussi les vrais destinataires pendant 15 min (ceux qui ont déjà le cookie ne sont pas touchés).
  const limiteurPartageTotal = creerLimiteur({ max: 30, fenetreMs: 15 * 60 * 1000 });
  // Mots de passe des liens de partage : plafond SÉPARÉ (un calcul à la fois). Une rafale venue d'Internet sur un lien
  // ne prend donc ni les places de la connexion du propriétaire, ni tous les fils de calcul qui servent aussi les fichiers.
  let calculsPartage = 0;
  const surCalculPartage = async (res, travail) => {
    if (calculsPartage >= 1) return repondreJson(res, 429, { erreur: 'Trop de demandes. Réessayez dans un instant.' }, { 'Cache-Control': 'no-store', 'Retry-After': '5' });
    calculsPartage += 1;
    try { return await travail(); } finally { calculsPartage -= 1; }
  };
  // Liens de partage : lecture seule (GET / HEAD), identifiant de 128 bits, mot de passe en en-tête, accès ensuite par cookie signé HttpOnly.
  async function servirPartage(req, res, id, action) {
    if (!partages || !fichiers) return repondreErreur(res, 404);
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.setHeader('Allow', 'GET, HEAD'); return repondreErreur(res, 405); }
    const parametres = new URL(req.url, 'http://x').searchParams;
    const p = await partages.trouver(id);
    if (!p) return repondreErreur(res, 404);                          // inconnu, expiré ou épuisé : même réponse
    const ip = cleAdresse(ipClient(req, { proxyFiable, autorises }));     // IPv6 regroupée par /64 (clé des compteurs)
    const nomCookie = 'partage_' + id;
    const cookie = Object.fromEntries(String(req.headers.cookie ?? '').split(';').map((x) => x.trim().split(/=(.*)/s).slice(0, 2)).filter(([k]) => k));
    const acces = await partages.jetonValide(id, p, cookie[nomCookie]);
    const sansCache = { 'Cache-Control': 'no-store' };
    // « limite » (oui/non seulement) : la page n'affiche pas l'aperçu d'image d'un lien limité, qui consommerait un téléchargement.
    if (action === 'info') { noterVisite(req, 'Lien de partage ' + modules.get('fichiers').codePartage(id), false); return repondreJson(res, 200, { protege: Boolean(p.hash), acces, expire: p.expire, ...(acces ? { nom: p.nom, type: p.type, limite: p.limite != null } : {}) }, sansCache); }
    if (action === 'acces') {
      if (!p.hash) return repondreJson(res, 200, { ok: true }, sansCache);
      const cleLien = ip + '|' + id;
      if (!limiteurPartageLien.verifier(cleLien).ok || !limiteurPartageIp.verifier(ip).ok || !limiteurPartageTotal.verifier(id).ok) return repondreErreur(res, 429);
      // L'essai est réservé AVANT le calcul, sans attente entre les deux (comme pour la connexion) : auparavant le compteur
      // n'augmentait qu'après scrypt, et 300 essais simultanés passaient tous la limite de 8. Une réussite rend l'essai du lien.
      limiteurPartageLien.echec(cleLien); limiteurPartageIp.echec(ip); limiteurPartageTotal.echec(id);
      let mdp = '';
      try { mdp = decodeURIComponent(String(req.headers['x-partage-mot-de-passe'] ?? '')); } catch { /* mot de passe mal encodé : refusé plus bas */ }
      const bon = await surCalculPartage(res, () => partages.verifierMotDePasse(p, mdp));
      if (bon === undefined || res.writableEnded) return;                // plafond de calculs atteint : déjà refusé (429)
      if (!bon) {
        journal('[partages] mot de passe refusé');
        await new Promise((r) => setTimeout(r, 400));
        return repondreErreur(res, 401);
      }
      limiteurPartageLien.reussite(cleLien);
      const jeton = await partages.emettreJeton(id, p);
      return repondreJson(res, 200, { ok: true }, { ...sansCache, 'Set-Cookie': `${nomCookie}=${jeton}; Path=/api/partage/${id}/; HttpOnly; SameSite=Strict; Max-Age=3600${cookieSecurise ? '; Secure' : ''}` });
    }
    if (!acces) return repondreErreur(res, 401);
    const rel = parametres.get('chemin') ?? '';
    const finir = (flux) => { res.on('close', () => flux.destroy()); flux.on('error', () => res.destroy()); flux.pipe(res); };
    try {
      if (action === 'liste') {
        if (p.type !== 'dossier') return repondreErreur(res, 400);
        const l = await fichiers.listerSous(p.chemin, rel);
        return repondreJson(res, 200, { chemin: l.chemin, elements: l.elements, tronque: l.tronque }, sansCache);
      }
      if (action === 'fichier') {
        const telecharger = parametres.get('telecharger') === '1';
        // Un téléchargement est réservé AVANT l'ouverture (atomique, donc la limite tient même avec des requêtes simultanées).
        // Tout GET compte, avec ou sans « telecharger=1 » et quelle que soit la plage : sans ce paramètre, ou avec
        // « Range: bytes=1- », le fichier partait en entier sans être compté. Seul HEAD (aucun contenu) reste gratuit.
        // Revers : l'aperçu d'image de la page de partage et la reprise d'un transfert coupé comptent aussi (voir docs/DECISIONS.md).
        const comptable = req.method === 'GET';
        if (comptable && !(await partages.reserver(id))) return repondreErreur(res, 404);
        let f;
        try { f = p.type === 'fichier' ? await fichiers.lire(p.chemin, { telecharger, plage: req.headers.range }) : await fichiers.lireSous(p.chemin, rel, { telecharger, plage: req.headers.range }); }
        catch (e) { if (comptable) await partages.rendre(id); throw e; }
        const entetes = { ...f.entetes, ...sansCache, 'Content-Length': f.fin - f.debut + 1 || 0 };
        if (f.partiel) entetes['Content-Range'] = `bytes ${f.debut}-${f.fin}/${f.taille}`;
        res.writeHead(f.partiel ? 206 : 200, entetes);
        if (!f.flux || req.method === 'HEAD') { f.flux?.destroy(); return res.end(); }      // HEAD : on referme tout de suite le fichier ouvert
        return finir(f.flux);
      }
      if (action === 'zip') {
        if (p.type !== 'dossier') return repondreErreur(res, 400);
        const compte = req.method === 'GET';
        if (compte && !(await partages.reserver(id))) return repondreErreur(res, 404);
        let a;
        try { a = await fichiers.archiveSous(p.chemin, rel); } catch (e) { if (compte) await partages.rendre(id); throw e; }
        const nom = a.nom.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
        res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${nom}.zip"; filename*=UTF-8''${encodeURIComponent(a.nom)}.zip`, ...sansCache });
        if (req.method === 'HEAD') { a.flux.destroy(); return res.end(); }
        return finir(a.flux);
      }
    } catch (e) {
      if (res.headersSent) return res.destroy();
      const statut = [400, 404, 413, 416].includes(e?.statut) ? e.statut : 503;
      return repondreErreur(res, statut, statut === 503 ? 'Service indisponible.' : e.message);
    }
    return repondreErreur(res, 404);
  }
  return { servirPartage };
}
