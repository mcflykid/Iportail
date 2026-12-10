// Compte et sécurité (retour du propriétaire sur la 0.2.34, variante iPadOS du 8/12/2026) : carte lisible, page sans
// défilement, Contrôle de sécurité, « mot de passe ». Coffre, Accès et échéances et AirVPN sont dans la liste latérale.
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
    for (const mot of ['compte', 'sécurité', 'mot de passe', 'codes de secours']) {
      await evaluer(`(() => { const c = document.querySelector('#reglages input.ios-recherche'); c.value = ${JSON.stringify(mot)}; c.dispatchEvent(new Event('input')); })()`);
      await attendre(`!!document.querySelector('#ios-groupes [data-destination]')`);
      const resultats = await evaluer(`[...document.querySelectorAll('#ios-groupes [data-destination]')].map((n) => n.dataset.destination)`);
      assert.ok(resultats.includes('securite'), `« ${mot} » propose Compte et sécurité (${resultats.join(', ')})`);
    }
    // Le coffre et les échéances se trouvent sans savoir qu’ils étaient rangés sous le compte.
    for (const [mot, id] of [['coffre', 'coffre'], ['sauvegarde', 'coffre'], ['certificat', 'echeances']]) {
      await evaluer(`(() => { const c = document.querySelector('#reglages input.ios-recherche'); c.value = ${JSON.stringify(mot)}; c.dispatchEvent(new Event('input')); })()`);
      await attendre(`[...document.querySelectorAll('#ios-groupes [data-destination]')].some((n) => n.dataset.destination === ${JSON.stringify(id)})`);
    }
    await evaluer(`(() => { const c = document.querySelector('#reglages input.ios-recherche'); c.value = ''; c.dispatchEvent(new Event('input')); })()`);
    const liste = await evaluer(`[...document.querySelectorAll('#ios-groupes [data-destination]')].map((n) => n.dataset.destination)`);
    for (const id of ['coffre', 'echeances']) assert.ok(liste.includes(id), `${id} visible dans la liste latérale (${liste.join(', ')})`);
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
    await attendre(`!!document.querySelector('#reglages .ios-detail-contenu .ios-titre-groupe')?.textContent.includes('Contrôle de sécurité')`);
    const vers = await evaluer(`[...document.querySelectorAll('#reglages .ios-detail-contenu [data-destination]')].map((n) => n.dataset.destination)`);
    for (const id of ['motdepasse', 'sessions', 'coffre']) assert.ok(vers.includes(id), `lien vers ${id}`);
    const controle = await evaluer(TEXTES);
    for (const nom of ['Mot de passe', 'Double authentification', 'Sauvegarde du coffre']) {
      assert.ok(controle.includes(nom), `Contrôle de sécurité : « ${nom} » (${controle.join(', ')})`);
    }
    // Groupe Session (#593, #594) : Sessions actives d’abord, puis Durée de la session et Se déconnecter.
    const session = await evaluer(`(() => { const g = [...document.querySelectorAll('#reglages .ios-detail-contenu .ios-groupe')]
      .find((n) => n.querySelector('.ios-titre-groupe')?.textContent === 'Session');
      return g ? [...g.querySelectorAll('.ios-liste > *')].map((n) => n.querySelector('.ios-titre')?.textContent ?? n.textContent.trim()) : null; })()`);
    assert.deepEqual(session, ['Sessions actives', 'Durée de la session', 'Se déconnecter']);
    assert.equal(await evaluer('document.querySelectorAll("#reglages .ios-detail-contenu [data-destination=sessions]").length'), 1, 'un seul accès aux sessions');
    assert.ok(await evaluer('!!document.querySelector("#reglages .ios-detail-contenu .compte-deconnexion")'), 'Se déconnecter reste sur la page');

    await evaluer(`document.querySelector('#reglages [data-destination="motdepasse"]').click()`);
    await attendre(`${TITRE} === 'Mot de passe'`);
    assert.ok((await evaluer(TEXTES)).includes('Changer le mot de passe'));
    assert.equal(await evaluer(`document.querySelector('#reglages .ios-retour').getAttribute('aria-label')`), 'Retour à Compte et sécurité');

    // Sessions actives → Retour : le focus revient sur le lien de Compte et sécurité.
    await ouvrir('securite', 1180, 820);
    await evaluer(`document.querySelector('#reglages .ios-detail-contenu [data-destination="sessions"]').click()`);
    await attendre(`${TITRE} === 'Sessions actives'`);
    await evaluer(`document.querySelector('#reglages .ios-retour').click()`);
    await attendre(`${TITRE} === 'Compte et sécurité'`);
    assert.equal(await evaluer('document.activeElement?.dataset.destination'), 'sessions', 'focus rendu au lien Sessions actives');

    await ouvrir('coffre', 1180, 820);
    assert.equal(await evaluer(TITRE), 'Coffre et transfert');
    const coffre = await evaluer(`(() => { document.querySelectorAll('#reglages [hidden]').forEach((n) => { n.hidden = false; }); return ${TEXTES}; })()`);
    for (const nom of ['Mot de passe actuel', 'Phrase de passe du fichier', 'Créer une sauvegarde', 'Fichier de sauvegarde', 'Vérifier le fichier', 'Restaurer le coffre']) {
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
