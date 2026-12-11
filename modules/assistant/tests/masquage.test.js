import test from 'node:test';
import assert from 'node:assert/strict';
import { masquer } from '../serveur/masquage.js';

// Toutes les valeurs sont fictives (plages de documentation).
test('masquage : adresses, hôtes, e-mails, chemins et jetons disparaissent', () => {
  const cas = {
    'joindre 192.0.2.10:8443 puis 198.51.100.7': /192\.0|198\.51/,
    'écoute sur 2001:db8::1 et fe80::1%eth0': /2001|fe80/,
    'interface 02:00:5e:10:00:01': /02:00:5e/,
    'voir https://nas.exemple.test/admin?token=abc123': /exemple|abc123/,
    'écrire à personne@exemple.test': /personne|exemple/,
    'fichier /volume1/docker/appdata/demo.env absent': /volume1|demo\.env/,
    'fichier C:\\Users\\demo\\cle.txt': /Users|cle\.txt/,
    'machine boite.lan ou portail.exemple.fr': /boite|exemple/,
    'Authorization: Bearer abcDEF123456789xyz': /abcDEF/,
    'PASSWORD=motfictif DB_TOKEN: "valeur fictive"': /motfictif|valeur fictive/,
    'empreinte 0123456789abcdef0123456789abcdef': /0123456789abcdef/,
    '-----BEGIN PRIVATE KEY-----\nAAAAfictif\n-----END PRIVATE KEY-----': /AAAAfictif/,
  };
  for (const [entree, interdit] of Object.entries(cas)) assert.doesNotMatch(masquer(entree), interdit, entree);
});

test('masquage : les mesures, les heures et les noms de conteneurs restent lisibles', () => {
  const texte = 'jellyfin arrêté à 21:05 (code 137), processeur 92 %, 38,5 °C, 5 Mo/s, version 1.2.3';
  assert.equal(masquer(texte), texte);
});

test('masquage : noms de l’installation, même piégés, et caractères invisibles', () => {
  assert.equal(masquer('La Tour (salon) répond', { noms: ['Tour (salon)', 'ab', null] }), 'La [nom] répond');
  assert.equal(masquer('abc\u202edef\u0000'), 'abcdef');
});

test('masquage : la sortie est bornée', () => {
  assert.equal(masquer('x '.repeat(10_000)).length, 4000);
  assert.equal(masquer(undefined), '');
});

test('les hôtes de test, chemins courts et secrets JSON sont masqués', () => {
  const contenu = 'hote.exemple.test /prive ~/secret {"api_key":"valeur-fictive"} sk-fictif_exemple_sans_valeur_0000';
  assert.doesNotMatch(masquer(contenu), /exemple|prive|~|valeur-fictive|sk-fictif/);
});

test('les adresses postales, chemins relatifs et noms courts déclarés sont masqués', () => {
  const contenu = 'adresse : 17 rue des exemples, puis atelier/donnees/fichier.json ; auteur : xy. Un taux de 2 Mo/s.';
  const texte = masquer(contenu, { noms: ['xy'] });
  assert.doesNotMatch(texte, /17 rue|des exemples|atelier|donnees|fichier|\bxy\b/u);
  assert.match(texte, /2 Mo\/s/);
});
