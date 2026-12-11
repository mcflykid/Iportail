// La fiche envoyée au modèle : liste fermée de champs, noms de l’installation remplacés, puis masquage.
import { masquer } from './masquage.js';

const nombre = (v) => Number.isFinite(v) ? String(Math.round(v * 10) / 10) : null;
const ETATS = ['created', 'running', 'paused', 'restarting', 'exited', 'dead', 'arrêté', 'en cours'];
const SANTES = ['sain', 'defaillant', 'en-demarrage', 'aucune', 'inconnu'];
const MESURE = /^(?:Processeur|Mémoire|Réception(?: réseau)?|Émission(?: réseau)?|Lecture disque|Écriture disque|Température(?: du processeur)?|Disque \d{1,2} · (?:température|lecture|écriture))$/u;
const HEURE = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });

export function composerFiche(episode, conteneur) {
  const estConteneur = episode?.type === 'conteneur';
  // Un libellé hors de la liste connue peut porter un nom choisi par la personne : il ne sort pas.
  const sujet = estConteneur ? 'Conteneur A' : MESURE.test(episode?.libelle) ? episode.libelle : 'Une mesure du serveur';
  const lignes = ['Sujet : ' + sujet];
  if (Number.isSafeInteger(episode?.debut) && Math.abs(episode.debut) < 8e15) lignes.push('Début : ' + HEURE.format(episode.debut));
  lignes.push('En cours : ' + (episode?.enCours === true ? 'oui' : 'non'));
  const unite = ['%', '°C', 'o/s'].includes(episode?.unite) ? ' ' + episode.unite : '';
  if (estConteneur) {
    lignes.push('Constat : redémarre en boucle');
    if (ETATS.includes(conteneur?.etat)) lignes.push('État : ' + conteneur.etat);
    if (Number.isInteger(conteneur?.codeSortie) && conteneur.codeSortie >= 0 && conteneur.codeSortie <= 255) lignes.push('Code de sortie : ' + conteneur.codeSortie);
    if (Number.isSafeInteger(conteneur?.redemarrages) && conteneur.redemarrages >= 0) lignes.push('Redémarrages : ' + conteneur.redemarrages);
    if (SANTES.includes(conteneur?.sante)) lignes.push('Santé : ' + conteneur.sante);
  } else {
    if (nombre(episode?.pic) !== null) lignes.push('Valeur observée : ' + nombre(episode.pic) + unite);
    const bas = nombre(episode?.habituel?.bas), haut = nombre(episode?.habituel?.haut);
    if (bas !== null && haut !== null) lignes.push('Plage habituelle : ' + bas + ' à ' + haut + unite);
  }
  return masquer(lignes.join('\n'));
}

// Actualités : le titre et le texte fourni par le flux. Jamais l’adresse, le nom du flux ni la liste des abonnements.
const sansBalises = v => (typeof v === 'string' ? v : '')
  .replace(/<(script|style)\b[^<>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ').replace(/<[^<>]*>/g, ' ').replace(/[ \t]+/g, ' ').trim();

function texteArticle(texte, article, cle, limite) {
  // Les champs libres peuvent citer l’auteur, le nom du flux ou d’autres noms propres.
  return masquer(sansBalises(texte), { noms: [article.source, article.auteur, cle] })
    .replace(/(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{M}'’-]*/gu, '[nom]').slice(0, limite);
}
function composerArticle(article, cle) {
  const titre = texteArticle(article.titre, article, cle, 300);
  const texte = texteArticle(article.texte, article, cle, 4000);
  return ('Titre : ' + titre + (texte ? '\nTexte : ' + texte : '')).slice(0, 4000);
}
const chapeauSeulement = article => sansBalises(article.texte).length < 400;
const composerTitres = (articles, cle) => articles.slice(0, 20).map(a => '- ' + texteArticle(a.titre, a, cle, 198)).join('\n').slice(0, 4000);

// Électricité : des totaux par jour seulement. Jamais d’adresse, de compteur, de contrat ni de nom d’appareil.
const JOUR = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', timeZone: 'UTC' });
export function composerEnergie(jours) {
  const releves = jours.filter((j) => /^\d{4}-\d{2}-\d{2}$/.test(j?.date) && Number.isFinite(Date.parse(j.date)) && Number.isFinite(j.wh) && j.wh >= 0).slice(-7);
  return releves.map((j) => JOUR.format(new Date(j.date + 'T12:00:00Z')) + ' : ' + nombre(j.wh / 1000) + ' kWh').join('\n');
}

// Chaque contexte a sa projection. Aucun rôle, outil ou message système n’est accepté du client.
export function preparer(corps, cle) {
  switch (corps?.genre) {
    case 'article':
      if (typeof corps.article?.titre !== 'string' || !corps.article.titre.trim()) return null;
      return { texte: composerArticle(corps.article, cle), ...(chapeauSeulement(corps.article) && { note: 'Seul le chapeau est disponible.' }) };
    case 'titres':
      if (!Array.isArray(corps.articles) || !corps.articles.length || !corps.articles.every(a => typeof a?.titre === 'string')) return null;
      return { texte: composerTitres(corps.articles, cle) };
    case 'energie':
      return Array.isArray(corps.jours) ? { texte: composerEnergie(corps.jours) } : null;
    case 'pourquoi':
      return ['conteneur', 'mesure'].includes(corps.episode?.type) ? { texte: composerFiche(corps.episode, corps.conteneur) } : null;
    case 'bilan': {
      const lignes = [['Processeur', corps.cpu], ['Mémoire', corps.ram]].filter(([, n]) => Number.isFinite(n) && n >= 0 && n <= 100);
      return { texte: lignes.map(([nom, n]) => nom + ' : ' + nombre(n) + ' %').join('\n') };
    }
    default: return null;
  }
}
