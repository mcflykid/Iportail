// Demandes tapées dans la recherche (⌘K) : reconnues ici, sans modèle. L’intention vient uniquement du texte saisi ;
// les noms de lampes et de scènes servent seulement à désigner une cible exacte.

const propre = (v) => String(v ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[’']/g, ' ').replace(/\s+/g, ' ').trim();
const sansArticle = (v) => v.replace(/^(?:(?:la|le|les|l|du|de la|de l|de|lampe|lumiere|scene) )+/, '');

function designer(liste, nom) {
  const cible = sansArticle(nom);
  if (!cible) return null;
  const trouves = liste.filter((x) => typeof x?.nom === 'string' && sansArticle(propre(x.nom)) === cible);
  return trouves.length === 1 ? trouves[0] : trouves.length ? 'ambigu' : null;
}

// Renvoie null (pas une demande), { message } (rien à faire) ou { type, libelle, ... }.
export function comprendre(texte, { lampes = [], scenes = [] } = {}) {
  const demande = propre(texte);
  if (/^(?:eteins|eteindre) tout(?:es les lumieres)?$|^tout eteindre$/.test(demande)) {
    const allumees = lampes.filter((l) => l.etat === 'on');
    return allumees.length ? { type: 'tout', libelle: 'Tout éteindre (' + allumees.length + ')', confirmer: true, lampes: allumees }
      : { message: 'Aucune lumière n’est allumée.' };
  }
  const ordre = /^(allume|allumer|eteins|eteindre) (.+)$/.exec(demande);
  if (ordre) {
    const lampe = designer(lampes, ordre[2]);
    if (lampe === 'ambigu') return { message: 'Plusieurs lampes portent ce nom : rien n’a été fait.' };
    if (!lampe) return null;
    if (!['on', 'off'].includes(lampe.etat)) return { message: lampe.nom + ' est indisponible : rien n’a été fait.' };
    const action = ordre[1].startsWith('allum') ? 'allumer' : 'eteindre';
    return { type: 'lampe', action, lampe, libelle: (action === 'allumer' ? 'Allumer ' : 'Éteindre ') + lampe.nom };
  }
  const lance = /^(?:active|activer|lance|lancer|scene) (.+)$/.exec(demande);
  if (lance) {
    const scene = designer(scenes, lance[1]);
    return scene && scene !== 'ambigu' ? { type: 'scene', scene, libelle: 'Activer la scène ' + scene.nom, lampes } : null;
  }
  if (/\b(?:lumieres?|lampes?)\b.*\ballumees?\b/.test(demande)) {
    const noms = lampes.filter((l) => l.etat === 'on').map((l) => l.nom);
    return { message: noms.length ? 'Allumées : ' + noms.join(', ') + '.' : 'Aucune lumière n’est allumée.' };
  }
  return null;
}

// Exécute par les routes habituelles et renvoie de quoi annuler (allumé/éteint seulement).
export async function executer(demande, api) {
  const commander = (lampe, action) => api('prive/lumieres/commande', { method: 'POST', corps: { id: lampe.id, action } });
  const annulation = avant => avant.length ? { annuler: async () => {
    let echecs = 0;
    for (const l of avant) if (!(await commander(l, l.etat === 'on' ? 'allumer' : 'eteindre')).ok) echecs++;
    return echecs ? 'Annulation incomplète : certaines lampes n’ont pas répondu.' : 'Annulé.';
  } } : {};
  if (demande.type === 'lampe') {
    const r = await commander(demande.lampe, demande.action);
    if (!r.ok) return { message: 'La lampe n’a pas répondu.' };
    return { message: 'C’est fait.', ...annulation(demande.lampe.etat !== (demande.action === 'allumer' ? 'on' : 'off') ? [demande.lampe] : []) };
  }
  if (demande.type === 'tout') {
    const avant = [];
    for (const l of demande.lampes) if ((await commander(l, 'eteindre')).ok) avant.push(l);
    return { message: avant.length === demande.lampes.length ? 'Tout est éteint.' : 'Certaines lampes n’ont pas répondu.', ...annulation(avant) };
  }
  if (demande.type === 'scene') {
    const r = await api('prive/scenes/activer', { method: 'POST', corps: { id: demande.scene.id } });
    if (!r.ok) return { message: 'La scène n’a pas pu être activée.' };
    const apres = await api('prive/lumieres');
    const etats = new Map((apres.ok ? apres.donnees.elements : []).map(l => [l.id, l.etat]));
    const changees = demande.lampes.filter(l => ['on', 'off'].includes(l.etat) && ['on', 'off'].includes(etats.get(l.id)) && l.etat !== etats.get(l.id));
    return { message: 'Scène activée.', ...annulation(changees) };
  }
  return { message: 'Demande non reconnue.' };
}
