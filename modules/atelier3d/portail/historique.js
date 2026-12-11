export const TAILLE_PAGE = 20;
export const PLAGES_HISTORIQUE = [20, 100, 200];
export const PLAGE_PAR_DEFAUT = 100;

// Une fiche sans nom se distingue par sa date, ajoutée au titre plutôt qu’au seul nom accessible.
export const titreImpression = (nom, contexte) => nom === 'Impression sans nom' ? [nom + contexte, ''] : [nom, contexte];

const normaliser = valeur => valeur.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('fr').trim();

export async function rechercherHistorique({ texte, etat, plage }, lirePage, signal) {
  const borne = PLAGES_HISTORIQUE.includes(plage) ? plage : PLAGE_PAR_DEFAUT;
  const terme = normaliser(texte);
  const impressions = [];
  let suite = true, couverturePartielle = false;
  for (let page = 1; page <= borne / TAILLE_PAGE && suite; page++) {
    signal?.throwIfAborted();
    const resultat = await lirePage(page);
    signal?.throwIfAborted();
    if (resultat?.etat !== 'disponible') return { etat: resultat?.etat ?? 'historique_indisponible' };
    if (!Array.isArray(resultat.impressions) || resultat.impressions.length > TAILLE_PAGE ||
        typeof resultat.suite !== 'boolean') return { etat: 'historique_indisponible' };
    suite = resultat.suite;
    couverturePartielle ||= resultat.couverture_partielle === true;
    for (const impression of resultat.impressions) {
      if (typeof impression?.nom === 'string' && (!etat || etat === (impression.etat ?? 'inconnu')) &&
          normaliser(impression.nom).includes(terme)) impressions.push(impression);
    }
  }
  return { etat: 'disponible', impressions, limiteAtteinte: suite, couverturePartielle };
}
