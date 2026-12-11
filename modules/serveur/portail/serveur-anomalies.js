// Rubrique « Inhabituel » : mise en forme des écarts repérés par le serveur, puis leur vue.
import { actionsModule, api, el } from '/app/socle.js';

const NOMBRE = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const QUAND = new Intl.DateTimeFormat('fr-FR', { weekday: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
const SEMAINE = 7 * 86_400_000;

function valeur(v, unite) {
  if (!Number.isFinite(v)) return null;
  if (unite !== 'o/s') return NOMBRE.format(v) + (unite ? ' ' + unite : '');
  const [diviseur, nom] = v >= 1e6 ? [1e6, 'Mo/s'] : [1e3, 'ko/s'];
  return NOMBRE.format(v / diviseur) + ' ' + nom;
}

function decrire(e) {
  if (e.type === 'conteneur') return 'Redémarre en boucle';
  const pic = valeur(e.pic, e.unite);
  const bas = valeur(e.habituel?.bas, e.unite), haut = valeur(e.habituel?.haut, e.unite);
  return [pic, bas && haut ? 'd’habitude ' + bas + ' à ' + haut : null].filter(Boolean).join(' · ');
}

// Renvoie null si la réponse n’a pas la forme attendue : la rubrique n’est alors pas proposée.
export function lireAnomalies(d) {
  if (!Array.isArray(d?.episodes)) return null;
  const episodes = d.episodes.slice(0, 200).filter((e) => typeof e?.libelle === 'string' && Number.isFinite(e.debut))
    .map((e) => ({ id: e.id, libelle: e.libelle.slice(0, 120), debut: e.debut, fin: Number.isFinite(e.fin) ? e.fin : null,
      enCours: e.enCours === true, detail: decrire(e),
      episode: { type: e.type, libelle: e.type === 'mesure' ? e.libelle : undefined, pic: e.pic, unite: e.unite, habituel: e.habituel, debut: e.debut, enCours: e.enCours } }))
    .sort((a, b) => b.debut - a.debut);
  // « En même temps » : seulement un recouvrement des horaires, aucune cause n’est affirmée.
  const recouvre = (a, b) => a !== b && a.debut <= (b.fin ?? Infinity) && b.debut <= (a.fin ?? Infinity);
  for (const e of episodes) e.avec = [...new Set(episodes.filter((x) => recouvre(e, x)).map((x) => x.libelle))].slice(0, 3);
  return { appris: d.appris === true, episodes };
}

async function ficheEpisode(e) {
  const episode = e.episode;
  if (episode.type !== 'conteneur') return { episode };
  const r = await api('prive/conteneur/' + encodeURIComponent(e.libelle));
  if (!r.ok || r.donnees?.demo) return { episode };
  const { etat, sante, codeSortie, redemarrages } = r.donnees;
  return { episode, conteneur: { etat, sante, codeSortie, redemarrages } };
}

export function pageAnomalies({ appris, episodes }, maintenant = Date.now()) {
  const liste = (titre, id, entrees) => entrees.length ? el('section', { classe: 'vm-carte verre-reflet', 'aria-labelledby': 'srv-' + id },
    el('h2', { id: 'srv-' + id, texte: titre }),
    el('ul', { classe: 'srv-liste', 'data-cle': 'inventaire-' + id }, entrees.map((e) => el('li', { classe: 'srv-ecart', 'data-ton': e.enCours ? 'attention' : 'info' },
      el('div', {}, el('strong', { texte: e.libelle }), el('time', { datetime: new Date(e.debut).toISOString(), texte: QUAND.format(e.debut) })),
      el('span', { texte: e.detail }),
      e.avec.length ? el('small', { texte: 'En même temps : ' + e.avec.join(', ') }) : null,
      actionsModule('mesure-serveur', () => ficheEpisode(e)))))) : null;
  const recents = episodes.filter((e) => !e.enCours && (e.fin ?? e.debut) >= maintenant - SEMAINE).slice(0, 30);
  const enCours = episodes.filter((e) => e.enCours);
  return [
    !appris && el('p', { classe: 'vm-vide', texte: 'Le serveur apprend encore ses habitudes : les premiers écarts apparaîtront après quelques jours.' }),
    liste('En ce moment', 'ecarts-actuels', enCours),
    appris && !enCours.length && el('p', { classe: 'vm-vide', texte: 'Rien d’inhabituel en ce moment.' }),
    liste('7 derniers jours', 'ecarts-passes', recents),
    el('p', { classe: 'vm-note', texte: 'Repères calculés sur votre serveur, heure par heure.' }),
  ];
}
