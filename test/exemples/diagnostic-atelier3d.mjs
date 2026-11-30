// Réponses entièrement fictives. Seule l’enveloppe HTTP Cloud sert de référence.
// Le modèle, les identifiants et les mesures ont déjà été normalisés par un adaptateur fictif.
export const instant = Date.parse('2030-01-01T12:00:00.000Z');
const frais = '2030-01-01T11:59:50.000Z';
const ancien = '2030-01-01T11:55:00.000Z';
const reponse = (code, data) => ({ http: 200, corps: { code, data } });

const session = reponse(1, { sessionValide: true });
const refusee = reponse(10001, null);
const ace = { id: 0, model_id: 40002 };
const kobra = { id: 1, modele: 'Kobra S1', ace: [ace] };
const kobraMax = { id: 2, modele: 'Kobra S1 Max', nom: 'Kobra S1', ace: [ace] };
const catalogue = reponse(1, [kobraMax, kobra]);
const etat = { type: 'kobra', imprimante: 1, horodatage: frais, statut: 'au_repos', buse_c: 21, plateau_c: 20 };
const rapportAce = { type: 'ace', imprimante: 1, boitier: 0, horodatage: frais, temperature_c: 22, humidite_pct: 0 };
const rapportAncien = { ...rapportAce, horodatage: ancien, humidite_pct: 45 };
const releveComplet = { session, catalogue, rapports: [etat, rapportAce] };
const scenario = (...tentatives) => ({ profil: 'disponible', mqtt: 'disponible', tentatives });

export const cas = {
  'session-valide': scenario({ session, catalogue }),
  'session-refusee': scenario({ session, catalogue: refusee }, { session: refusee }, releveComplet),
  'echange-limite': scenario({ session: { http: 200, corps: { code: 0, data: null, msg: '请求过于频繁' } } }, releveComplet),
  'catalogue-refuse': {
    ...scenario({ session, catalogue: reponse('51000', []) }),
    precedent: { kobra, rapports: [etat, rapportAncien] },
  },
  'catalogue-refuse-null': scenario({ session, catalogue: reponse(51000, null) }),
  'catalogue-vide': scenario({ session, catalogue: reponse(1, []) }),
  'catalogue-invalide': scenario({ session, catalogue: reponse(1, null) }),
  'kobra-sans-ace': scenario({ session, catalogue: reponse(1, [{ ...kobra, ace: [] }]), rapports: [etat] }),
  'selection-modele': scenario({ session, catalogue: reponse(1, [kobraMax]), rapports: [etat, rapportAce] }),
  'telemetrie-fraiche': scenario(releveComplet),
  'ace-partiel': scenario({ session, catalogue, rapports: [etat, rapportAncien, { ...rapportAce, temperature_c: null }] }),
  'ace-ancien': scenario({ session, catalogue, rapports: [etat, rapportAncien] }),
  'ace-apres-reception': scenario({ session, catalogue, rapports: [etat, rapportAce, rapportAncien] }),
  'ace-autre-machine': scenario({ session, catalogue, rapports: [etat, { ...rapportAce, imprimante: 2 }] }),
  'reconnexion': scenario({ session, catalogue: refusee }, releveComplet),
  'donnees-manquantes': scenario({
    session, catalogue,
    rapports: [etat, { ...rapportAce, temperature_c: undefined, humidite_pct: undefined, external_shelves: { id: null } }],
  }),
  'horodatage-manquant': scenario({ session, catalogue, rapports: [etat, { ...rapportAce, horodatage: null }] }),
  'profil-absent': { ...scenario(releveComplet), profil: 'absent', mqtt: 'absent' },
  'profil-invalide': { ...scenario(releveComplet), profil: 'invalide' },
  'mqtt-absent': { ...scenario({ session, catalogue, rapports: [etat] }), mqtt: 'absent' },
};
