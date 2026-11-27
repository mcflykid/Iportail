import { api } from '/app/connexion.js';

const requetesLampes = new Map();

// Les widgets et l'app peuvent contenir la même lampe au même instant.
export function envoyerCommandeLampe(id, action, valeur) {
  const effectuer = async () => {
    const reponse = await api('prive/lumieres/commande', { method: 'POST', corps: { id, action, valeur } });
    return reponse.ok && reponse.donnees;
  };
  const precedente = requetesLampes.get(id);
  const requete = precedente ? precedente.then(effectuer, effectuer) : effectuer();
  requetesLampes.set(id, requete);
  const liberer = () => { if (requetesLampes.get(id) === requete) requetesLampes.delete(id); };
  void requete.then(liberer, liberer);
  return requete;
}

// Une file par lampe : la dernière intention de chaque réglage remplace celle encore en attente.
export function creerCommandesLampe(initial, envoyer, notifier = () => {}) {
  let confirme = initial, vol = null, minuteur, expiration, derniereReussite = null;
  let apres = -Infinity, doute = false;
  const echeance = (lampe) => Number.isFinite(lampe.validiteMs) ? Date.now() + lampe.validiteMs : Infinity;
  let etatExpire = echeance(initial);
  const aConfirmer = new Map();
  const attente = new Map();
  const enCours = () => Boolean(vol || attente.size);

  function appliquer(lampe, { action, valeur }) {
    if (action === 'allumer' || action === 'eteindre') return { ...lampe, etat: action === 'allumer' ? 'on' : 'off' };
    if (action === 'blanc') return { ...lampe, etat: 'on', teinte: null, kelvin: { ...lampe.kelvin, actuel: valeur } };
    if (action === 'couleur' || action === 'teinte') return { ...lampe, etat: 'on', teinte: valeur };
    return { ...lampe, etat: 'on', [action]: valeur };
  }

  const visible = (ordre) => ordre.expire > Date.now();
  function intentions() {
    return [...aConfirmer.values(), ...(vol ? [vol] : []), ...attente.values()].filter(visible);
  }
  function minuter() {
    clearTimeout(expiration);
    const prochain = Math.min(etatExpire > Date.now() ? etatExpire : Infinity, ...intentions().map((ordre) => ordre.expire));
    if (!Number.isFinite(prochain)) return;
    expiration = setTimeout(() => {
      for (const [cle, ordre] of aConfirmer) if (!visible(ordre)) aConfirmer.delete(cle);
      minuter();
      notifier();
    }, Math.max(0, prochain - Date.now()));
    expiration.unref?.();
  }

  async function vider() {
    clearTimeout(minuteur);
    if (vol || !attente.size) return;
    const [cle, ordre] = attente.entries().next().value;
    const delai = ordre.apres - performance.now();
    if (delai > 0) { minuteur = setTimeout(vider, delai); return; }
    attente.delete(cle);
    vol = ordre;
    let ok = false;
    try {
      const reponse = ['allumer', 'eteindre'].includes(ordre.action) && ordre.action === derniereReussite?.action
        ? derniereReussite.reponse : await envoyer(ordre.action, ordre.valeur);
      ok = Boolean(reponse);
      if (ok) {
        apres = Math.max(apres, reponse.termineLe ?? confirme.observeLe ?? -Infinity);
        if (visible(ordre)) {
          aConfirmer.delete(cle);
          aConfirmer.set(cle, ordre);
        }
      }
      derniereReussite = attente.size && ok ? { action: ordre.action, reponse } : null;
    } catch { /* Une réponse perdue déclenche aussi la restauration visuelle. */ }
    if (!ok) derniereReussite = null;
    vol = null;
    minuter();
    notifier();
    ordre.resoudre(ok);
    void vider();
  }

  minuter();
  return {
    enCours,
    enAttenteConfirmation: () => [...aConfirmer.values()].some(visible),
    enAttenteAffichee: () => intentions().length > 0,
    etat: () => intentions().reduce(appliquer,
      doute || Date.now() >= etatExpire ? { ...confirme, etat: 'indisponible', luminosite: null } : confirme),
    indisponible() { doute = true; },
    synchroniser(lampe) {
      if (enCours()) return false;
      if (lampe.etat === 'indisponible') {
        doute = true;
        if (aConfirmer.size) return false;
      } else {
        const date = lampe.observeLe;
        if (Number.isFinite(date) ? date <= apres || date < confirme.observeLe : aConfirmer.size > 0) return false;
      }
      confirme = lampe;
      etatExpire = echeance(lampe);
      doute = false;
      aConfirmer.clear();
      minuter();
      return true;
    },
    ajouter(action, valeur, pause = 0) {
      const cle = ['allumer', 'eteindre'].includes(action) ? 'etat' : ['blanc', 'teinte', 'couleur'].includes(action) ? 'couleur' : action;
      const resultat = new Promise((resoudre) => {
        attente.get(cle)?.resoudre(null);
        attente.delete(cle);
        attente.set(cle, { action, valeur, apres: performance.now() + pause, expire: Date.now() + 8000, resoudre });
      });
      minuter();
      notifier();
      void vider();
      return resultat;
    },
  };
}
