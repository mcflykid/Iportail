// Origine, refus d’une session verrouillée, suivi et coupure des réponses privées par session (#811).
import { repondreJson, surFermetureReponse } from '../securite.js';

export function creerReponsesPrivees(app) {
  const { cookieSecurise, auth } = app;
  // ---------- Administration ----------
  const memeOrigine = (req) => {
    const o = req.headers.origin;
    if (!o) return true;                                   // requête non navigateur ou même origine sans en-tête
    try { const u = new URL(o); return u.host === req.headers.host && u.protocol === (cookieSecurise ? 'https:' : u.protocol); } catch { return false; }
  };
  const origineAdmin = (req) => (cookieSecurise || req.socket.encrypted ? 'https://' : 'http://') + req.headers.host;
  const refuserSessionVerrouillee = (res) => repondreJson(res, 423, { erreur: 'Session verrouillée' }, { 'Cache-Control': 'no-store' });
  const sessionDeverrouillee = (req) => {
    const session = auth.session(req, { passif: true });
    return Boolean(session && !session.verrouillee);
  };
  // Les réponses encore ouvertes appartiennent à leur session (par identifiant public). Un verrou ou une révocation
  // les ferme même si le relais amont est silencieux, sans affecter les autres sessions.
  const reponsesPrivees = new Map();
  const suivreReponsePrivee = (req, res, { id }) => {
    // Une réponse en attente peut ne pas avoir encore reçu sa socket.
    const transport = req.socket;
    if (typeof transport?.once !== 'function' || typeof res.once !== 'function') return;
    const reponses = reponsesPrivees.get(id) ?? new Map();
    reponsesPrivees.set(id, reponses);
    reponses.set(res, transport);
    surFermetureReponse(res, () => {
      if (reponses.delete(res) && !reponses.size) reponsesPrivees.delete(id);
    });
  };
  const transportsSession = (id) => new Set(reponsesPrivees.get(id)?.values());
  // Coupe les réponses privées d'une session révoquée. Un transport partagé avec la requête en cours
  // n'est fermé qu'une fois sa réponse envoyée.
  const couperSession = (id, req, res) => {
    for (const transport of transportsSession(id)) {
      if (transport === req.socket) res.once('finish', () => transport.destroy());
      else transport.destroy();
    }
  };
  return { memeOrigine, origineAdmin, refuserSessionVerrouillee, sessionDeverrouillee, suivreReponsePrivee, transportsSession, couperSession };
}
