import { randomUUID } from 'node:crypto';
import { lireJson, repondreErreur, repondreJson } from '../../server/socle.js';
import { preparer } from './serveur/fiche.js';
import { creerMoteur } from './serveur/moteur.js';

const RACINE = '/admin/api/prive/assistant/';
const METHODES = { etat: 'GET', cle: 'PUT', historique: 'DELETE', apercu: 'POST', envoyer: 'POST', bilan: 'POST' };
const STATUTS = { 'non-configure': 409, occupe: 429, plafond: 429, 'cle-refusee': 502, indisponible: 502 };
const ENTETES = { 'Cache-Control': 'private, no-store' };

export function creerModule(outils) {
  const moteur = creerMoteur(outils);
  const apercus = new Map();
  const horloge = outils.horloge ?? Date.now;
  let cycle = new AbortController();
  const suspendre = () => { cycle.abort(); apercus.clear(); };
  function retenir(demande, sessionId) {
    const jeton = randomUUID();
    apercus.set(jeton, { ...demande, sessionId, expire: horloge() + 600_000 });
    if (apercus.size > 20) apercus.delete(apercus.keys().next().value);
    return jeton;
  }
  return {
    complementBilan: moteur.complementBilan,
    accepte: chemin => chemin.startsWith(RACINE),
    suspendre, arreter: suspendre,
    demarrer() { if (cycle.signal.aborted) cycle = new AbortController(); },
    async servir(req, res, url, { sessionId } = {}) {
      const { signal } = cycle;
      const action = url.pathname.slice(RACINE.length);
      if (signal.aborted) return repondreErreur(res, 404);
      if (!sessionId) return repondreErreur(res, 401);
      if (!Object.hasOwn(METHODES, action)) return repondreErreur(res, 404);
      if (req.method !== METHODES[action]) return repondreErreur(res, 405);
      const ok = corps => repondreJson(res, 200, corps, ENTETES);
      try {
        if (action === 'etat') return ok(await moteur.etat());
        if (action === 'historique') {
          await moteur.effacer();
          apercus.clear();
          return ok({ ok: true });
        }
        const corps = await lireJson(req, action === 'apercu' ? 32 * 1024 : 1024);
        if (signal.aborted) return repondreErreur(res, 404);
        if (!corps || typeof corps !== 'object' || Array.isArray(corps)) return repondreErreur(res, 400);
        if (action === 'cle') {
          if (typeof corps.cle !== 'string' || !/^(?:[A-Za-z0-9_-]{16,200})?$/.test(corps.cle)) return repondreErreur(res, 400);
          await moteur.enregistrerCle(corps.cle);
          apercus.clear();
          return ok({ ok: true });
        }
        if (action === 'apercu') {
          const demande = preparer(corps, moteur.lireCle());
          if (!demande?.texte) return repondreErreur(res, 400);
          const jeton = retenir({ action: 'envoyer', genre: corps.genre, texte: demande.texte }, sessionId);
          return ok({ ...demande, jeton });
        }
        const a = apercus.get(corps.jeton);
        if (!a || a.action !== action || a.sessionId !== sessionId || a.expire <= horloge()) {
          return repondreErreur(res, 404, 'Confirmation introuvable ou expirée.');
        }
        apercus.delete(corps.jeton);
        if (action === 'bilan') {
          await moteur.joindreAuBilan(a.texte, a.date);
          return ok({ ok: true });
        }
        const reponse = await moteur.demander(a.genre, a.texte, signal);
        if (signal.aborted) return repondreErreur(res, 404);
        return ok({ reponse, ...(a.genre === 'bilan' && { jetonBilan: retenir({ action: 'bilan', texte: reponse, date: horloge() }, sessionId) }) });
      } catch (e) {
        if (Object.hasOwn(STATUTS, e?.code)) return repondreJson(res, STATUTS[e.code], { code: e.code }, ENTETES);
        return repondreErreur(res, [400, 413].includes(e?.statut) ? e.statut : 503);
      }
    },
  };
}
