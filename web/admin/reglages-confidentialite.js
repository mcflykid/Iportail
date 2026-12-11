const ACCES = [['internet', 'Internet'], ['reseau-local', 'Réseau local'], ['coffre', 'Coffre']];

export function groupesConfidentialite(apps) {
  const actives = apps.filter(app => app.statut === 'active' && !app.redemarrageRequis)
    .sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
  return ACCES.map(([id, titre]) => [titre, actives.filter(app => app.acces?.includes(id))]);
}
