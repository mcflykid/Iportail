// Seuils d'alerte SMART (#753).
//
// Inspirés de Scrutiny (https://github.com/AnalogJ/scrutiny, licence MIT, © 2020 Jason Kulatunga ; texte complet dans
// server/smart/LICENSE-scrutiny.txt) et des statistiques de pannes publiées par Backblaze (Drive Stats).
// Scrutiny classe un attribut critique en échec dès que le taux de panne annuel observé par Backblaze pour la valeur brute
// dépasse 10 % (thresholds/ata_attribute_metadata.go). Les bornes ci-dessous en sont la transcription condensée :
// « attention » à partir de la première valeur jugée inquiétante, « critique » à partir du taux de 10 %.
// Seul l'identifiant ATA est repris ; le libellé affiché est choisi par l'interface.

export const NIVEAUX = Object.freeze(['ok', 'attention', 'critique']);
export const rangNiveau = (niveau) => Math.max(0, NIVEAUX.indexOf(niveau));
export const pireNiveau = (a, b) => (rangNiveau(b) > rangNiveau(a) ? b : a);

// cle : code de la raison remontée ; brut(v) : lecture de la valeur brute quand le constructeur la regroupe.
export const ATTRIBUTS_CRITIQUES = Object.freeze({
  // Secteurs réalloués : toute réallocation compte pour Backblaze ; 16 et plus dépassent 10 % de pannes annuelles.
  5: { cle: 'reallocations', attention: 1, critique: 16 },
  // Relances de rotation : dès la première, plus de 50 % de pannes annuelles observées.
  10: { cle: 'relances-rotation', attention: 1, critique: 1 },
  // Erreurs de bout en bout : signalées, sans seuil de taux exploitable.
  184: { cle: 'bout-en-bout', attention: 1 },
  // Erreurs incorrigibles signalées : dès la première, plus de 10 %.
  187: { cle: 'incorrigibles', attention: 1, critique: 1 },
  // Délais de commande : plusieurs constructeurs regroupent trois compteurs de 16 bits ; seul le dernier est lu.
  188: { cle: 'delais', attention: 1, brut: (v) => v % 65536 },
  // Événements de réallocation : au-delà de 10 % à partir de 11, puis franchement à partir de 27.
  196: { cle: 'evenements-reallocation', attention: 11, critique: 27 },
  // Secteurs en attente et incorrigibles hors ligne : dès le premier, plus de 30 % de pannes annuelles.
  197: { cle: 'en-attente', attention: 1, critique: 1 },
  198: { cle: 'hors-ligne', attention: 1, critique: 1 },
});

// Températures (°C). Les disques durs souffrent plus tôt que les SSD NVMe, qui annoncent souvent 70 °C comme seuil d'alerte.
export const TEMPERATURES = Object.freeze({
  disque: { attention: 55, critique: 65 },
  nvme: { attention: 70, critique: 80 },
});

// NVMe (critères de Scrutiny, thresholds/nvme_attribute_metadata.go) : alerte critique du contrôleur, réserve sous son seuil,
// erreurs de support. L'usure (percentage_used) passe à « attention » à 90 % et à « critique » à 100 %.
export const USURE_NVME = Object.freeze({ attention: 90, critique: 100 });

export function niveauSeuil(valeur, { attention, critique } = {}) {
  if (critique !== undefined && valeur >= critique) return 'critique';
  if (attention !== undefined && valeur >= attention) return 'attention';
  return 'ok';
}
