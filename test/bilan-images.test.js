// Images des bilans Discord : contenu (modèle) vérifié sur un jeu fictif, un test par défaut corrigé (#851 à #858).
import assert from 'node:assert/strict';
import test from 'node:test';
import { completerBilan, imageBilanEquipement } from '../server/supervision/bilan.js';
import { modeleBilan, SEUIL_PROCESSEUR } from '../server/supervision/rapport-modele.js';
import { rapportPngDonnees } from '../server/supervision/rapport-png.js';
import { DISQUES_FICTIFS, FIN_SOIR, historiqueFictif, PLEX_FICTIF } from './exemples/bilan-fictif.mjs';

const TEXTE = 'Bilan Iportail · 2026-12-08 21:00 Europe/Paris';
const serveur = (options = {}) => modeleBilan({ date: FIN_SOIR, heure: '21:00', moment: 'soir', historique: historiqueFictif(options),
  disques: DISQUES_FICTIFS, plex: PLEX_FICTIF, docker: { actifs: 22, enDefaut: 0 }, ...options.data });
const synology = (historique = historiqueFictif(), data = {}) => modeleBilan({ date: FIN_SOIR, moment: 'soir', historique,
  nasDisques: Array.from({ length: 8 }, (_, i) => ({ nom: 'Baie ' + (i + 1), cle: 'nas_t_' + (i + 1) })), nasRaid: 0, smb: true, ...data }, 'synology');
const textes = (m) => JSON.stringify(m);

test('#851 le bilan Serveur ne montre rien du Synology, ni dans l’image ni dans le texte', () => {
  const m = serveur();
  assert.doesNotMatch(textes(m), /Synology|Baie/);
  const { texte } = completerBilan(TEXTE, historiqueFictif(), { disques: DISQUES_FICTIFS, plex: PLEX_FICTIF, moment: 'soir' });
  assert.doesNotMatch(texte, /Synology|Baie/);
});

test('#852 un processeur au-dessus du seuil apparaît en tête, en alerte, avec la même couleur que sa case', () => {
  const m = serveur();
  const item = m.surveiller.find((i) => i.texte.startsWith('Processeur'));
  assert.deepEqual(item, { niveau: 'alerte', texte: `Processeur · 95 °C, au-dessus du seuil de ${SEUIL_PROCESSEUR} °C` });
  assert.equal(m.tuiles.find((t) => t.titre === 'Température processeur').couleur, 'rouge');
  assert.equal(m.niveau, 'alerte');
});

test('#853 un pic au-dessus du seuil est signalé avec son heure, et la valeur actuelle est unique', () => {
  const m = serveur();
  assert.ok(m.surveiller.some((i) => i.niveau === 'attention' && i.texte === 'sda · pic à 58 °C à 09 h 10, au-dessus du seuil de 55 °C'));
  const sda = m.disques.lignes.find((l) => l.nom === 'sda');
  assert.equal(sda.actuelle, historiqueFictif().at(-1).t_sda, 'le relevé d’historique prime sur la lecture directe');
  assert.equal(sda.couleur, 'ambre');
});

test('#854 aucune case sans donnée : pas de RAID absent, ni charge, ni réseau, ni « — »', () => {
  const m = serveur();
  assert.deepEqual(m.tuiles.map((t) => t.titre), ['Température processeur', 'Stockage', 'Conteneurs', 'Plex · 24 h']);
  assert.doesNotMatch(textes(m.tuiles), /—|indisponible/);
  const vide = modeleBilan({ date: FIN_SOIR, historique: [] });
  assert.deepEqual([vide.tuiles, vide.courbes, vide.surveiller, vide.disques.lignes], [[], [], [], []]);
  assert.equal(vide.pastille, 'Tout est normal');
  // Un RAID présent garde sa case.
  const avecRaid = historiqueFictif().map((r) => r && { ...r, raidDegrades: 0 });
  assert.equal(modeleBilan({ date: FIN_SOIR, historique: avecRaid }).tuiles.find((t) => t.titre === 'RAID').valeur, 'Sain');
});

test('#855 l’axe suit les relevés disponibles et le titre le dit ; une journée complète reste sur 24 h', () => {
  const partiel = serveur();
  assert.equal(partiel.courbes[0].titre, 'Températures des disques · depuis 07 h 05');
  assert.equal(partiel.disques.titre, 'Disques · plage depuis 07 h 05');
  const t = partiel.courbes[0].positions.filter((p) => p !== null);
  assert.equal(t[0], 0);
  assert.equal(t.at(-1), 1);
  const complet = serveur({ debut: 0 });
  assert.equal(complet.courbes[1].titre, 'Processeur et mémoire · 24 h');
  assert.deepEqual(complet.courbes[1].ticks.map((x) => x.label), ['21 h', '03 h', '09 h', '15 h', '21 h']);
});

test('#856 accords : 1 spectateur, 1 lecture, 1 alerte active', () => {
  const m = serveur({ data: { plex: { lectures: 1, minutes: 30, spectateurs: 1 }, alertes: 1 } });
  const plex = m.tuiles.find((t) => t.titre.startsWith('Plex'));
  assert.deepEqual([plex.valeur, plex.sous], ['1 lecture', '1 spectateur · 0 h 30']);
  assert.ok(m.surveiller.some((i) => i.texte === '1 alerte active dans le portail'));
  const { texte } = completerBilan(TEXTE, historiqueFictif(), { plex: PLEX_FICTIF });
  assert.match(texte, /2 lectures, 85 min, 1 spectateur sur 24 h · 3 films, 5 épisodes/);
});

test('#857 volume NAS : un seul critère pour la couleur et « À surveiller »', () => {
  const m = synology();
  assert.deepEqual(m.surveiller[0], { niveau: 'alerte', texte: 'Volume · 92,4 % occupé' });
  assert.equal(m.tuiles.find((t) => t.titre === 'Volume').couleur, 'rouge');
  const sain = synology(historiqueFictif().map((r) => r && { ...r, nas_volume: 50 }));
  assert.equal(sain.tuiles.find((t) => t.titre === 'Volume').couleur, 'vert');
  assert.equal(sain.niveau, 'ok');
  assert.doesNotMatch(textes(m), /Stockage|—/);
});

test('#858 SMB : 0 = le NAS répond, 1 = muet, dans l’image comme dans le texte', async () => {
  const avec = (smb) => historiqueFictif().map((r) => r && { ...r, nas_smb: smb });
  const repond = imageBilanEquipement('synology', { texte: TEXTE, moment: 'soir', historique: avec(0) });
  const muet = imageBilanEquipement('synology', { texte: TEXTE, moment: 'soir', historique: avec(1) });
  const attendu = (smb) => rapportPngDonnees({ date: FIN_SOIR, heure: '21:00', heureBilan: 21, moment: 'soir', historique: avec(smb ? 0 : 1),
    nasDisques: Array.from({ length: 8 }, (_, i) => ({ nom: 'Baie ' + (i + 1), cle: 'nas_t_' + (i + 1), seuil: 55 })), nasRaid: 0, smb, dsmDisponible: false }, 'synology');
  assert.deepEqual(repond, attendu(true));
  assert.deepEqual(muet, attendu(false));
  assert.equal(synology(avec(0), { smb: true }).tuiles.find((t) => t.titre === 'Partages SMB').valeur, 'En ligne');
  assert.ok(synology(avec(1), { smb: false }).surveiller.some((i) => i.texte === 'Partages SMB · le NAS ne répond pas'));
});

test('le titre suit le moment : du matin à 8 h, du soir à 21 h', () => {
  assert.match(serveur().sousTitre, /^Bilan du soir · 08\/12\/2026 · 21:00$/);
  assert.match(modeleBilan({ date: FIN_SOIR, moment: 'matin', historique: [] }, 'synology').sousTitre, /^Bilan du matin/);
});
