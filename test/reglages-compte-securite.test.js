// Compte et sécurité (retour du propriétaire sur la 0.2.34) : carte lisible, page sans défilement, « mot de passe ».
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { chromium, temoinReglages } from './temoin-reglages.mjs';

const TITRE = 'document.querySelector("#reglages .ios-titre-barre")?.textContent';
// Comme chez le propriétaire : on réaffiche ce que le mode de test sans mot de passe masque (coffre…) avant de mesurer.
const DEBORDE = `(() => { document.querySelectorAll('#reglages .ios-detail-contenu [hidden]').forEach((n) => { n.hidden = false; });
  const c = document.querySelector('#reglages .ios-detail-contenu'); return c.scrollHeight - c.clientHeight; })()`;
const TEXTES = `[...document.querySelectorAll('#reglages .ios-detail-contenu :is(.ios-titre, label > span:first-child)')].map((n) => n.textContent)`;

test('la carte de compte annonce « Compte et sécurité » et la recherche y mène', { skip: !chromium }, async () => {
  const temoin = await temoinReglages();
  const { evaluer, ouvrir, attendre } = temoin;
  try {
    await ouvrir('general', 1180, 820);
    const carte = await evaluer(`(() => { const c = document.querySelector('.ios-liste-col button.compte-portail');
      return { texte: c.textContent, nom: c.getAttribute('aria-label') }; })()`);
    assert.match(carte.texte, /Compte et sécurité/, 'la carte dit où elle mène');
    assert.match(carte.nom, /^Compte et sécurité, Administrateur/, 'nom accessible explicite');
    for (const mot of ['compte', 'sécurité', 'mot de passe', 'coffre', 'AirVPN']) {
      await evaluer(`(() => { const c = document.querySelector('#reglages input.ios-recherche'); c.value = ${JSON.stringify(mot)}; c.dispatchEvent(new Event('input')); })()`);
      await attendre(`!!document.querySelector('#ios-groupes [data-destination]')`);
      const resultats = await evaluer(`[...document.querySelectorAll('#ios-groupes [data-destination]')].map((n) => n.dataset.destination)`);
      assert.ok(resultats.includes('securite'), `« ${mot} » propose Compte et sécurité (${resultats.join(', ')})`);
    }
    assert.deepEqual([...temoin.erreurs], [], 'aucune erreur navigateur');
  } finally {
    await temoin.fermer();
  }
});

test('Compte et sécurité tient sur un écran ; mot de passe et coffre ont leur sous-page', { skip: !chromium }, async () => {
  const temoin = await temoinReglages();
  const { evaluer, ouvrir, attendre } = temoin;
  try {
    for (const [largeur, hauteur] of [[1180, 820], [820, 1180], [1440, 900]]) {
      for (const sombre of [false, true]) {
        for (const section of ['securite', 'motdepasse', 'coffre']) {
          await ouvrir(section, largeur, hauteur, sombre);
          assert.ok(await evaluer(DEBORDE) <= 1, `${section} à ${largeur} × ${hauteur}${sombre ? ' sombre' : ''} : ${await evaluer(DEBORDE)} px de trop`);
        }
      }
    }
    await ouvrir('securite', 1180, 820);
    assert.equal(await evaluer('document.querySelectorAll("#reglages .ios-detail-contenu input[type=password]").length'), 0,
      'plus de champ de mot de passe sur la page principale');
    const vers = await evaluer(`[...document.querySelectorAll('#reglages .ios-detail-contenu [data-destination]')].map((n) => n.dataset.destination)`);
    for (const id of ['motdepasse', 'coffre', 'echeances']) assert.ok(vers.includes(id), `lien vers ${id}`);
    assert.ok(await evaluer('!!document.querySelector("#reglages .ios-detail-contenu .compte-deconnexion")'), 'Se déconnecter reste sur la page');

    await evaluer(`document.querySelector('#reglages [data-destination="motdepasse"]').click()`);
    await attendre(`${TITRE} === 'Mot de passe'`);
    assert.ok((await evaluer(TEXTES)).includes('Changer le mot de passe'));
    assert.equal(await evaluer(`document.querySelector('#reglages .ios-retour').getAttribute('aria-label')`), 'Retour à Compte et sécurité');

    // Coffre → Retour : le focus revient sur le lien « Coffre et transfert » (il ne doit pas être masqué pendant le chargement).
    await ouvrir('securite', 1180, 820);
    await evaluer(`document.querySelector('#reglages [data-destination="coffre"]').click()`);
    await attendre(`${TITRE} === 'Coffre et transfert'`);
    await evaluer(`document.querySelector('#reglages .ios-retour').click()`);
    await attendre(`${TITRE} === 'Compte et sécurité'`);
    assert.equal(await evaluer('document.activeElement?.dataset.destination'), 'coffre', 'focus rendu au lien Coffre et transfert');

    await ouvrir('coffre', 1180, 820);
    assert.equal(await evaluer(TITRE), 'Coffre et transfert');
    const coffre = await evaluer(`(() => { document.querySelectorAll('#reglages [hidden]').forEach((n) => { n.hidden = false; }); return ${TEXTES}; })()`);
    for (const nom of ['Mot de passe actuel', 'Phrase de passe de l’archive', 'Exporter le coffre', 'Vérifier le fichier', 'Restaurer le coffre']) {
      assert.ok(coffre.includes(nom), `Coffre contient « ${nom} » (${coffre.join(', ')})`);
    }
    assert.deepEqual([...temoin.erreurs], [], 'aucune erreur navigateur');
  } finally {
    await temoin.fermer();
  }
});

test('le mot de passe s’appelle « mot de passe », pas « code d’accès »', () => {
  const reglages = readFileSync(new URL('../web/admin/fenetre-reglages.js', import.meta.url), 'utf8');
  assert.doesNotMatch(reglages, /code d[’']accès/i);
});
