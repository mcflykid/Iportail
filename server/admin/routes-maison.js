// Routes privées de la maison et des appareils (#811). Appelée avant la famille Services (cas service/appletv).
import { entetesReleve } from '../releve.js';
import { createHash } from 'node:crypto';
import { repondreJson, repondreErreur, lireJson } from '../securite.js';
import { NON_TRAITEE } from '../routes-commun.js';

export function creerRoutesMaison(app) {

  async function apresBarriere({ req, res, chemin, parametres, ipComplete, ip, sessionReelle, s, routeHomekit, lireAppleTv, telecommande }) {
    const { modules, appleTv, freeboxPlayer, auth, texteAppleTvValide, toucheAppleTvValide, presenterAppleTvCompanion, journal,
      privees, activite, lireWidgetJournalise, signalerPreparationWidget, limiteurConnexion, cameras, spectateursCamera,
      sessionDeverrouillee, reglagesAiDot, limiteurBoutique, homekit, surCalcul, stockage, identifiantMaison,
      etatLumiereActuel, causeLumiere, LIBELLES_CAUSES } = app;
    if (telecommande) {
      const cache = { 'Cache-Control': 'no-store' };
      if (parametres.size) return repondreErreur(res, 400);
      if (req.method === 'GET') {
        // Module Apple TV retiré : ni tuile ni commande, même si son jumelage reste dans le coffre.
        const [apple, freebox] = await Promise.all([modules.has('appletv') ? appleTv.etat() : null, freeboxPlayer.etat()]);
        if (!auth.session(req, { passif: true })) return repondreErreur(res, 401);
        return repondreJson(res, 200, { ...freebox, appareils: [apple, ...freebox.appareils].filter(Boolean) }, cache);
      }
      if (req.method !== 'POST') { res.setHeader('Allow', 'GET, POST'); return repondreErreur(res, 405); }
      try {
        const corps = await lireJson(req, 1024);
        if (!corps || Array.isArray(corps)) return repondreErreur(res, 400);
        const { appareil, touche, texte } = corps;
        const saisie = appareil === 'appletv' && touche === 'texte';
        const champs = saisie ? ['appareil', 'touche', 'texte'] : ['appareil', 'touche'];
        if (Object.keys(corps).length !== champs.length || !champs.every((champ) => Object.hasOwn(corps, champ)) ||
            typeof touche !== 'string' || (saisie && !texteAppleTvValide(texte))) return repondreErreur(res, 400);
        if (!auth.session(req, { passif: true })) return repondreErreur(res, 401);
        let statut = 400;
        if (appareil === 'appletv' && modules.has('appletv') && toucheAppleTvValide(touche)) statut = await appleTv.commander(touche, { telecommande: true, texte });
        if (appareil === 'freebox-player') statut = await freeboxPlayer.commander(touche);
        if (statut === 429) res.setHeader('Retry-After', '1');
        return statut === 200 ? repondreJson(res, 200, { ok: true }, cache) : repondreErreur(res, statut);
      } catch (e) { return repondreErreur(res, [400, 413].includes(e?.statut) ? e.statut : 503); }
    }

    if (lireAppleTv && req.method === 'GET') {
      try {
        const lecture = appleTv.lireAvecMetadonnees();
        if (lecture) {
          const etat = await lecture;
          if (!auth.session(req, { passif: true })) return repondreErreur(res, 401);
          return repondreJson(res, 200, presenterAppleTvCompanion(etat), { 'Cache-Control': 'no-store' });
        }
        // Compatibilité : la source privée existante reste disponible si Companion n’est pas configuré.
      } catch (e) {
        // Cause gardée dans le journal du serveur seulement (le widget restait « indisponible » sans aucune trace, 26/11/2026).
        journal('[appletv] lecture impossible : ' + String(e?.message || 'échec').replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, '…').slice(0, 160));
        return repondreErreur(res, 503);
      }
    }
    // Avatar d'un profil de jeu (PlayStation, Xbox) : identifiant opaque de 24 caractères hexadécimaux, octets et type seulement.
    const routeAvatar = /^\/admin\/api\/prive\/avatar\/([a-f0-9]{24})$/.exec(chemin);
    if (routeAvatar && (req.method === 'GET' || req.method === 'HEAD')) {
      try {
        const img = await privees.imageAvatar(routeAvatar[1]);
        if (!img) return repondreErreur(res, 404);
        res.writeHead(200, { 'Content-Type': img.type, 'Content-Length': img.octets.length, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
        return res.end(req.method === 'HEAD' ? undefined : img.octets);
      } catch { return repondreErreur(res, 404); }
    }
    // Vue privée : mêmes données que Homepage, uniquement avec une session ouverte, lecture seule.
    const routeActivite = /^\/admin\/api\/prive\/activite(?:\/([a-f0-9]{24}))?$/.exec(chemin);
    if (routeActivite && req.method === 'GET') {
      if (!activite) return repondreErreur(res, 503);
      const periode = parametres.get('periode') ?? 'jour';
      if (!['jour', 'semaine'].includes(periode)) return repondreErreur(res, 400);
      try {
        const donnees = routeActivite[1] ? activite.lireAppareil(routeActivite[1], periode) : activite.lire(periode);
        return repondreJson(res, 200, donnees, { 'Cache-Control': 'no-store' });
      } catch (e) { return repondreErreur(res, e.statut === 404 ? 404 : 503); }
    }
    if (chemin === '/admin/api/prive/freebox/wifi' || chemin === '/admin/api/prive/freebox/wifi/occupation') {
      if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return repondreErreur(res, 405); }
      if (parametres.size) return repondreErreur(res, 400);
      try {
        const wifi = await privees.lireFreeboxNative?.(chemin.endsWith('/occupation') ? 'wifi-occupation' : 'wifi-app');
        return repondreJson(res, 200, wifi ?? { cartes: [] }, { 'Cache-Control': 'no-store' });
      } catch { return repondreErreur(res, 503); }
    }
    if (chemin === '/admin/api/prive/freebox/details' || chemin === '/admin/api/prive/freebox/droits') {
      if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return repondreErreur(res, 405); }
      if (parametres.size) return repondreErreur(res, 400);
      try {
        const details = await privees.lireFreeboxNative?.('details');
        if (!auth.session(req, { passif: true })) return repondreErreur(res, 401);
        const donnees = chemin.endsWith('/droits') ? { droits: details?.droits ?? [] } : details ?? {};
        return repondreJson(res, 200, donnees, { 'Cache-Control': 'no-store' });
      } catch { return repondreErreur(res, 503); }
    }
    if (chemin === '/admin/api/prive/freebox/switch') {
      if (!sessionReelle) return repondreErreur(res, 401);
      if (req.method !== 'GET') { res.setHeader('Allow', 'GET'); return repondreErreur(res, 405); }
      const periode = parametres.get('periode') ?? 'heure';
      const port = parametres.get('port');
      if (!['heure', 'jour', 'semaine', 'mois'].includes(periode) || port !== null && !/^[1-9]\d{0,3}$/.test(port)
          || parametres.size !== Number(parametres.has('periode')) + Number(port !== null)) return repondreErreur(res, 400);
      try {
        const d = await privees.lireFreeboxNative?.('switch-app', { periode, port: port === null ? null : Number(port) });
        return repondreJson(res, 200, d ?? { ports: [] }, { 'Cache-Control': 'no-store' });
      } catch { return repondreErreur(res, 503); }
    }
    const carteServeur = /^\/admin\/api\/prive\/serveur\/(nexus|synology(?:\/baies)?|freebox)$/.exec(chemin)?.[1];
    const carteEnedis = chemin === '/admin/api/prive/enedis';
    if ((carteServeur || carteEnedis) && req.method === 'GET') {
      try {
        const [donnees, complements, inhabituel] = await Promise.all([
          lireWidgetJournalise(carteServeur ?? 'enedis', () => privees.lire(carteServeur ? 'serveur' : 'enedis', carteServeur)),
          carteServeur === 'freebox' ? privees.lireFreeboxNative?.('resume') : null,
          carteServeur === 'nexus' && sessionReelle && parametres.get('inhabituel') === '1'
            ? app.supervision.lire('anomalies').catch(() => null) : null,
        ]);
        return repondreJson(res, 200, inhabituel ? { ...donnees, inhabituel } : complements ? { ...donnees, complements } : donnees, { 'Cache-Control': 'no-store' });
      } catch (e) {
        if (signalerPreparationWidget(res, e)) return;
        // Électricité : la raison (clés refusées ou consentement Enedis) sert au bouton « Tester la connexion » (26/11/2026).
        if (carteEnedis && ['connexion', 'consentement'].includes(e?.raison)) return repondreJson(res, 503, { erreur: e.raison });
        return repondreErreur(res, 503);
      }
    }
    const appareil = /^\/admin\/api\/prive\/appareil\/(freebox|netgear|hp)$/.exec(chemin);
    if (appareil && req.method === 'GET') {
      try { return repondreJson(res, 200, await privees.lire('appareil', appareil[1]), { 'Cache-Control': 'no-store' }); }
      catch { return repondreErreur(res, 503); }
    }
    const autorisationAppareil = /^\/admin\/api\/prive\/(freebox|xbox)\/autoriser$/.exec(chemin)?.[1];
    if (autorisationAppareil && req.method === 'POST') {
      if (!limiteurConnexion.verifier('k:' + ip).ok) return repondreErreur(res, 429);
      try {
        const resultat = await privees.lire('autoriser-' + autorisationAppareil);
        if (resultat.etat === 'refuse') limiteurConnexion.echec('k:' + ip);
        return repondreJson(res, 200, resultat, { 'Cache-Control': 'no-store' });
      } catch (e) {
        // Adresse absente : erreur de configuration, pas un échec à compter contre le visiteur.
        if (e?.statut === 400) return repondreJson(res, 400, { erreur: 'Adresse non configurée.' }, { 'Cache-Control': 'no-store' });
        limiteurConnexion.echec('k:' + ip);
        return repondreJson(res, 502, { erreur: 'Le service ne répond pas.' }, { 'Cache-Control': 'no-store' });
      }
    }
    if (chemin === '/admin/api/prive/hue/appairer' && req.method === 'POST') {
      if (!limiteurConnexion.verifier('k:' + ip).ok) return repondreErreur(res, 429);
      try { return repondreJson(res, 200, await privees.lire('appairer-hue'), { 'Cache-Control': 'no-store' }); }
      catch (e) {
        if (e?.statut === 400) return repondreJson(res, 400, { erreur: 'Adresse du pont non configurée.' }, { 'Cache-Control': 'no-store' });
        limiteurConnexion.echec('k:' + ip);
        return repondreJson(res, 502, { erreur: 'Le pont Hue ne répond pas.' }, { 'Cache-Control': 'no-store' });
      }
    }
    const rtspCamera = /^\/admin\/api\/prive\/camera\/([a-z][a-z0-9_]{0,23})\/rtsp$/.exec(chemin);
    if (rtspCamera && req.method === 'POST') {
      const corps = await lireJson(req, 4096);
      try {
        const statut = await cameras.enregistrer(rtspCamera[1], corps?.rtsp);
        if (statut !== 200) return repondreErreur(res, statut);
        return repondreJson(res, 200, { ok: true }, { 'Cache-Control': 'no-store' });
      } catch { return repondreErreur(res, 503); }
    }
    const routeHls = /^\/admin\/api\/prive\/camera(?:\/([a-z][a-z0-9_]{0,23}))?\/hls\/(stream\.m3u8|hls\/(?:playlist\.m3u8|init\.mp4|segment\.m4s))$/.exec(chemin);
    if (routeHls && req.method === 'GET') {
      const spectateur = createHash('sha256').update(s.jeton).digest('hex');
      spectateursCamera.set(res, () => sessionDeverrouillee(req) ? spectateur : null);
      return cameras.hls(routeHls[1] ?? 'chambre', routeHls[2], parametres, res, repondreErreur);
    }
    const routeCamera = /^\/admin\/api\/prive\/camera(?:\/([a-z][a-z0-9_]{0,23}))?(\/flux)?$/.exec(chemin);
    if (routeCamera && req.method === 'GET') {
      const [, nom, flux] = routeCamera;
      if (nom === 'liste' && !flux) return repondreJson(res, 200, { cameras: cameras.noms() }, { 'Cache-Control': 'no-store' });
      const camera = nom === 'flux' || !nom ? 'chambre' : nom;
      if (!cameras.noms().includes(camera)) return repondreErreur(res, 404);
      if (flux || nom === 'flux') return cameras.mp4(camera, res, repondreErreur, () => sessionDeverrouillee(req));
      try {
        const image = await cameras.lire(camera);
        if (!auth.session(req, { passif: true })) return repondreErreur(res, 401);
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': image.length, 'Cache-Control': 'no-store, private', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', ...entetesReleve() });
        return res.end(image);
      } catch (e) { return repondreErreur(res, e.statut === 404 ? 404 : 503); }
    }
    if (chemin === '/admin/api/prive/lumieres/aidot' && reglagesAiDot && ['GET', 'POST'].includes(req.method)) {
      const cle = 'aidot:' + ip;
      if (!limiteurBoutique.verifier(cle).ok) return repondreErreur(res, 429);
      limiteurBoutique.echec(cle);
      try {
        const entree = req.method === 'POST' ? await lireJson(req, 4096) : null;
        const appareils = await privees.lire('aidot-inventaire');
        if (req.method === 'POST') await reglagesAiDot.enregistrer(entree, appareils);
        return repondreJson(res, 200, await reglagesAiDot.lister(appareils), { 'Cache-Control': 'no-store' });
      } catch (e) { return repondreErreur(res, [400, 409, 413].includes(e?.statut) ? e.statut : 503); }
    }
    // Compte AiDot : état lisible (cause, prochaine reprise) et bouton « Réessayer la connexion AiDot » (POST, jeton anti-CSRF exigé).
    if (chemin === '/admin/api/prive/lumieres/aidot/etat' && req.method === 'GET') {
      try { return repondreJson(res, 200, { etat: await privees.lire('aidot-etat') }, { 'Cache-Control': 'no-store' }); }
      catch { return repondreErreur(res, 503); }
    }
    if (chemin === '/admin/api/prive/lumieres/aidot/reessayer' && req.method === 'POST') {
      if (!limiteurConnexion.verifier('aidot-reessai:' + ip).ok) return repondreErreur(res, 429);
      limiteurConnexion.echec('aidot-reessai:' + ip);
      try { return repondreJson(res, 200, { etat: await privees.lire('aidot-reessayer') }, { 'Cache-Control': 'no-store' }); }
      catch (e) { return repondreErreur(res, [404, 409, 429].includes(e?.statut) ? e.statut : 503); }
    }
    if (chemin === '/admin/api/prive/maison/activite' && req.method === 'GET') {
      if (!activite) return repondreErreur(res, 503);
      const appareil = parametres.get('appareil');
      if (parametres.size && (parametres.size !== 1 || appareil === null)) return repondreErreur(res, 400);
      try {
        const evenements = activite.lireMaison(appareil);
        if (!evenements) return repondreErreur(res, 400);
        return repondreJson(res, 200, { evenements }, { 'Cache-Control': 'no-store' });
      } catch { return repondreErreur(res, 503); }
    }
    const directMaison = /^\/admin\/api\/prive\/camera\/([a-z][a-z0-9_]{0,23})\/direct$/.exec(chemin);
    if (directMaison && req.method === 'POST') {
      const nom = directMaison[1];
      if (!cameras?.noms().includes(nom)) return repondreErreur(res, 404);
      try {
        activite?.noterDirectMaison(nom[0].toUpperCase() + nom.slice(1).replaceAll('_', ' '));
        return repondreJson(res, 200, { ok: true }, { 'Cache-Control': 'no-store' });
      } catch { return repondreErreur(res, 503); }
    }
    // Apple Maison : lecture et interrupteur par caméra ; le code d'appairage et la révocation exigent le mot de passe.
    if (routeHomekit) {
      if (!modules.has('maison')) return repondreErreur(res, 404);
      if (!sessionReelle) return repondreErreur(res, 401);
      const entetes = { 'Cache-Control': 'no-store' };
      const [, nom, action] = routeHomekit;
      if (!nom && req.method === 'GET') {
        if (!homekit) return repondreJson(res, 200, { disponible: false, cameras: [] }, entetes);
        try { return repondreJson(res, 200, { disponible: true, ...(await homekit.etat()) }, entetes); }
        catch { return repondreErreur(res, 503); }
      }
      if (!nom || req.method !== 'POST') return repondreErreur(res, 405);
      if (!homekit) return repondreErreur(res, 404);
      const corps = await lireJson(req, 4096);
      try {
        if (!action) {
          await homekit.activer(nom, corps?.actif);
          return repondreJson(res, 200, { disponible: true, ...(await homekit.etat()) }, entetes);
        }
        const cleLimite = 'r:' + ip;
        if (!limiteurConnexion.verifier(cleLimite).ok) return repondreErreur(res, 429);
        const ok = await auth.confirmer(sessionReelle.jeton, corps?.motDePasse, { fenetre: action === 'revoquer', calculer: (f) => surCalcul(res, f) }); // code : à chaque fois
        if (ok === undefined || res.writableEnded) return;
        if (!ok) {
          limiteurConnexion.echec(cleLimite);
          return repondreJson(res, 400, { erreur: 'Mot de passe incorrect.', motDePasseRequis: true }, entetes);
        }
        if (action === 'revoquer') {
          await homekit.revoquer(nom);
          journal('[homekit] « ' + nom + ' » retirée de tous les appareils Apple depuis ' + ipComplete);
          return repondreJson(res, 200, { disponible: true, ...(await homekit.etat()) }, entetes);
        }
        const appairage = await homekit.ouvrirAppairage(nom);
        journal('[homekit] Code d’ajout de « ' + nom + ' » affiché depuis ' + ipComplete);
        return repondreJson(res, 200, appairage, entetes);
      } catch (e) { return repondreErreur(res, [400, 404, 409].includes(e?.statut) ? e.statut : 503); }
    }
    if (chemin === '/admin/api/prive/maison/energie' && req.method === 'GET') {
      const source = privees.energieMaison;
      const tarifKwh = stockage.lire().reglages.maison?.tarifKwh ?? null;
      const donnees = source?.lire() ?? { lampes: [], maison: null };
      return repondreJson(res, 200, { ...donnees, tarifKwh }, { 'Cache-Control': 'no-store' });
    }
    if (chemin === '/admin/api/prive/lumieres/historique' && req.method === 'GET') {
      try {
        const d = await privees.lire('historique-lumieres');
        const lampes = d.lampes.map((l) => ({ id: identifiantMaison(l.id), periodes: l.periodes }));
        const { debut, fin } = d;
        return repondreJson(res, 200, { debut, fin, lampes }, { 'Cache-Control': 'no-store' }); }
      catch { return repondreErreur(res, 503); }
    }
    if (chemin === '/admin/api/prive/lumieres' && req.method === 'GET') {
      try {
        const d = await privees.lire('lumieres');
        const elements = d.elements.map((lampe) => {
          const { id, nom, piece, luminosite, capacites, kelvin, teinte, rgb, groupeHA, observeLe, expireLe } = lampe;
          const etat = etatLumiereActuel(lampe);
          const validiteMs = etat !== 'indisponible' && Number.isFinite(expireLe) ? Math.max(0, expireLe - Date.now()) : undefined;
          return { id: id ? identifiantMaison(id) : null, nom, piece, etat, cause: causeLumiere(lampe),
            luminosite: etat === 'indisponible' ? null : luminosite, capacites, kelvin, teinte, rgb, observeLe, validiteMs,
            groupe: groupeHA === true || /^(?:groupe:|aidot:groupe:)/.test(id ?? '') };
        });
        const problemes = (d.problemes ?? []).map((c) => LIBELLES_CAUSES[c]).filter(Boolean);
        return repondreJson(res, 200, { demo: d.demo, elements, problemes }, { 'Cache-Control': 'no-store' }); }
      catch { return repondreErreur(res, 503); }
    }
    if (chemin === '/admin/api/prive/lumieres/commande' && req.method === 'POST') {
      if (!limiteurConnexion.verifier('lumiere:' + ip).ok) return repondreErreur(res, 429);
      const c = await lireJson(req, 2048);
      try { await privees.lire('commande-lumiere', { id: c?.id, action: c?.action, valeur: c?.valeur }); return repondreJson(res, 200, { ok: true, termineLe: Date.now() }, { 'Cache-Control': 'no-store' }); }
      catch (e) { limiteurConnexion.echec('lumiere:' + ip); return repondreJson(res, [400, 404, 501, 502, 503].includes(e.statut) ? e.statut : 400, { erreur: e.statut === 501 ? 'jeton-absent' : 'refus' }); }
    }
    // Scènes enregistrées sur le pont Hue et scènes locales de Maison (MAISON_SCENES) : liste, puis activation (POST : session + jeton anti-CSRF exigés plus haut).
    if (chemin === '/admin/api/prive/scenes' && req.method === 'GET') {
      try { return repondreJson(res, 200, await privees.lire('scenes'), { 'Cache-Control': 'no-store' }); }
      catch { return repondreErreur(res, 503); }
    }
    if (chemin === '/admin/api/prive/scenes/activer' && req.method === 'POST') {
      if (!limiteurConnexion.verifier('scene:' + ip).ok) return repondreErreur(res, 429);
      const c = await lireJson(req, 1024);
      try { await privees.lire('scenes-activer', c?.id); return repondreJson(res, 200, { ok: true }, { 'Cache-Control': 'no-store' }); }
      catch (e) { limiteurConnexion.echec('scene:' + ip); return repondreJson(res, [404, 409, 503].includes(e?.statut) ? e.statut : 400, { erreur: 'refus' }, { 'Cache-Control': 'no-store' }); }
    }
    return NON_TRAITEE;
  }
  return { apresBarriere };
}
