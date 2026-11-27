import { texteAppareil } from './appareils-riches.js';

const ID = /^(?:hue:[0-9a-f-]{36}|aidot:[a-zA-Z0-9_-]{1,80})$/;
const ACTIONS = ['allumer', 'eteindre', 'luminosite', 'blanc', 'teinte'];
const rend = (statut) => Object.assign(new Error('Scène indisponible.'), { statut });

function actionValide(ordre) {
  const { id, action, valeur } = ordre ?? {};
  if (typeof id !== 'string' || !ID.test(id) || !ACTIONS.includes(action)) return false;
  if (action === 'luminosite') return Number.isFinite(valeur) && valeur >= 1 && valeur <= 100;
  if (action === 'blanc') return Number.isFinite(valeur) && valeur >= 1000 && valeur <= 10000;
  if (action === 'teinte') return Number.isFinite(valeur?.h) && Number.isFinite(valeur?.s) &&
    valeur.h >= 0 && valeur.h <= 360 && valeur.s >= 0 && valeur.s <= 100;
  return valeur === undefined;
}

export function creerScenes(configuration, lirePilotes) {
  let liste;
  try { if (typeof configuration === 'string' && configuration.length <= 8192) liste = JSON.parse(configuration); }
  catch { /* Pas de scène active si la configuration est illisible. */ }
  const scenes = new Map();
  if (Array.isArray(liste)) for (const scene of liste.slice(0, 20)) {
    const nom = texteAppareil(scene?.nom);
    if (nom && typeof scene.id === 'string' && /^[a-z][a-z0-9-]{0,39}$/.test(scene.id) && !scenes.has(scene.id) &&
      Array.isArray(scene.ordres) && scene.ordres.length && scene.ordres.length <= 16 && scene.ordres.every(actionValide)) {
      scenes.set(scene.id, { nom, ordres: scene.ordres });
    }
  }
  let active = false;
  return {
    async lister() {
      const locales = [...scenes].map(([id, { nom }]) => ({ id, nom }));
      const hue = lirePilotes().hue;
      const duPont = hue?.scenes ? await hue.scenes().catch(() => []) : [];
      return [...locales, ...duPont];
    },
    async lancer(id) {
      const scene = scenes.get(id);
      const duPont = typeof id === 'string' && /^hue:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id);
      if (!scene && !duPont) throw rend(404);
      if (active) throw rend(409);
      active = true;
      try {
        const { hue, aidot } = lirePilotes();
        if (duPont) {
          if (!hue) throw rend(503);
          await hue.rappelerScene(id);
          return { ok: true };
        }
        const pilotes = { hue, aidot };
        const requis = new Set(scene.ordres.map(({ id: lampe }) => lampe.split(':')[0]));
        const lampes = new Map((await Promise.all([...requis].map((type) => pilotes[type]?.lampes() ?? []))).flat().map((l) => [l.id, l]));
        const capacites = { luminosite: 'luminosite', blanc: 'blanc', teinte: 'couleur' };
        if (scene.ordres.some(({ id, action }) => {
          const l = lampes.get(id);
          return !l || l.etat === 'indisponible' || (capacites[action] && !l.capacites?.[capacites[action]]);
        })) throw rend(503);
        for (const ordre of scene.ordres) {
          await pilotes[ordre.id.split(':')[0]].commander(ordre.id, ordre.action, ordre.valeur);
        }
        return { ok: true };
      } catch (e) { throw rend(duPont && e?.statut === 404 ? 404 : 503); }
      finally { active = false; }
    },
  };
}
