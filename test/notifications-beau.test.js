// Habillage de Réglages > Notifications (25 novembre 2026) : contrôles de source, sans navigateur.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ouvrirHistoriqueDepuisReglages } from '../web/admin/navigation-notifications.js';

const js = readFileSync(new URL('../web/admin/notifications-reglages.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../web/admin/fenetre-reglages.css', import.meta.url), 'utf8');
const ajout = css.slice(css.indexOf('/* Notifications : en-tête, pastilles'));

test('le rendu des notifications reste sûr : textContent, pas de HTML ni de style en ligne', () => {
  assert.doesNotMatch(js, /innerHTML|outerHTML|insertAdjacentHTML|\.style\b|setAttribute\('style'/);
  assert.doesNotMatch(js, /classe: [^'\n]/);
});

test('les ajouts de style n’emploient ni !important ni image externe', () => {
  assert.ok(ajout.length > 500, 'bloc d’ajouts introuvable');
  assert.doesNotMatch(ajout, /!important|url\(|@import/);
});

test('chaque classe de pastille et d’en-tête utilisée par le script est stylée', () => {
  for (const classe of ['ios-notif-hero', 'ios-notif-etat', 'ios-notif-point', 'ios-notif-puce', 'ios-notif-groupe',
    'ios-notif-pastille', 'ios-notif-apercu']) {
    assert.match(js, new RegExp(classe), classe + ' absente du script');
    assert.match(ajout, new RegExp('\\.' + classe), classe + ' absente du style');
  }
});

test('les groupes Discord conservés gardent leur couleur et chaque thème a un pictogramme', () => {
  assert.match(js, /nexus: \['Serveur', 'ardoise'/);
  assert.match(js, /synology: \['NAS', 'orange'/);
  assert.doesNotMatch(js, /modules\/atelier3d\/notifications|notif-atelier3d|atelierDisponible/);
  for (const theme of ['serveur', 'stockage', 'disques', 'sauvegardes', 'services', 'securite', 'misesajour', 'maison', 'reseau', 'bilans', 'meteo']) {
    assert.match(js, new RegExp('\\b' + theme + ': \\['), 'thème sans pictogramme : ' + theme);
  }
});

test('les fonctions existantes sont conservées', () => {
  for (const texte of ['Envoyer un test', 'Envoyer un bilan maintenant', 'Retirer le salon', 'Ajouter une adresse', 'Activité dans #logs',
    'Programmer une pause', 'Respecter « Ne pas déranger »', 'type: \'password\'', 'CHEMIN_BILAN + moment', 'ios-notif-salon']) {
    assert.ok(js.includes(texte), texte + ' a disparu');
  }
  assert.doesNotMatch(js, /webhook.{0,20}(texte|titre): /i);
});

test('les transitions sont coupées quand on réduit les animations', () => {
  assert.match(ajout, /@media \(prefers-reduced-motion: no-preference\)[\s\S]*body:not\(\.reduire-animations\)[\s\S]*transition/);
  assert.doesNotMatch(ajout.replace(/@media \(prefers-reduced-motion: no-preference\)[\s\S]*?\n\}\n/, ''), /transition/);
});

test('Réglages > Notifications ferme sa fenêtre avant d’ouvrir le Centre historique', async () => {
  const integrateur = readFileSync(new URL('../web/admin/fenetre-reglages.js', import.meta.url), 'utf8');
  const panneau = readFileSync(new URL('../web/admin/notifications-reglages.js', import.meta.url), 'utf8');
  const editeur = readFileSync(new URL('../web/admin/editeur.js', import.meta.url), 'utf8');
  const portail = readFileSync(new URL('../web/public/main.js', import.meta.url), 'utf8');
  assert.match(panneau, /titre: 'Historique détaillé'[\s\S]*destination: 'notif-historique'[\s\S]*onclick: ouvrirHistorique/);
  assert.match(integrateur, /ouvrirHistorique: \(\) => ouvrirHistoriqueDepuisReglages\(\(\) => fermer\(false\), \(\) => ctx\.ouvrirCentreNotifications\?\.\(\)\)/);
  assert.match(editeur, /ouvrirCentreNotifications,/);
  assert.match(portail, /ouvrirCentreNotifications: async \(\) => \{\s*await actualiserCentre\(\);\s*if \(sessionPourCentres\(\)\) centreNotifications\?\.ouvrir\(\);/);

  const ordre = [];
  await ouvrirHistoriqueDepuisReglages(async () => { ordre.push('réglages fermé'); }, () => ordre.push('centre ouvert'));
  assert.deepEqual(ordre, ['réglages fermé', 'centre ouvert']);
});

test('les pastilles et le groupe Discord ne dimensionnent pas la colonne du pictogramme', () => {
  for (const classe of ['ios-notif-puces', 'ios-notif-groupe']) {
    const regle = ajout.split('.ios-notif-hero > .' + classe + ' {')[1]?.split('}')[0];
    assert.match(regle ?? '', /grid-column: 1 \/ -1;/, classe);
  }
});

test('le retrait d’un salon attend la feuille commune et ignore une carte devenue obsolète', () => {
  const retrait = js.slice(js.indexOf("texte: 'Retirer le salon'"), js.indexOf("const carte = el('div', { classe: 'ios-notif-salon'"));
  assert.doesNotMatch(retrait, /window\.confirm/);
  assert.match(retrait, /confirmerAction\(\{/);
  assert.match(retrait, /salon\.nom/);
  assert.doesNotMatch(retrait, /nom\.value|adresse\.value|salon\.suffixe/);
  assert.match(retrait, /action\(\)\s*\{\s*if \(carte\.isConnected\) void action\('', \{ supprimer: true \}/);
});
