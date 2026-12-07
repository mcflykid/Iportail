// Général (refonte, étape 3b) : Informations, Langue et région et Réinitialiser sur un seul panneau.
import assert from 'node:assert/strict';
import test from 'node:test';
import paquet from '../package.json' with { type: 'json' };
import { chromium, temoinReglages } from './temoin-reglages.mjs';

const TITRE = 'document.querySelector("#reglages .ios-titre-barre")?.textContent';
const DEBORDE = `(() => { const c = document.querySelector('#reglages .ios-detail-contenu'); return c.scrollHeight - c.clientHeight; })()`;
const LIGNES = `[...document.querySelectorAll('#reglages .ios-detail-contenu .ios-titre, #reglages .ios-detail-contenu label > span:first-child')].map((n) => n.textContent)`;
const VERS = `[...document.querySelectorAll('#reglages .ios-detail-contenu [data-destination]')].map((n) => n.dataset.destination)`;

test('Général réunit le portail, la langue et la région et la réinitialisation', { skip: !chromium }, async () => {
  const temoin = await temoinReglages();
  const { evaluer, ouvrir, attendre } = temoin;
  try {
    await ouvrir('general', 1180, 820);
    await attendre(`${LIGNES}.includes('Version')`);   // les informations du portail arrivent après coup
    const lignes = await evaluer(LIGNES);
    for (const nom of ['Version', 'Inventaire', 'Utilisé par le dossier', 'Langue des formats', 'Fuseau horaire', 'Format 24 h',
      'Premier jour de la semaine', 'Température', 'Réinitialiser la disposition publique', 'Mentions légales', 'Crédits']) {
      assert.ok(lignes.includes(nom), `Général contient « ${nom} » (${lignes.join(', ')})`);
    }
    assert.deepEqual((await evaluer(VERS)).filter((d) => ['informations', 'langue', 'reinitialisation'].includes(d)), [],
      'plus de sous-page Informations, Langue et région ni Réinitialiser');
    assert.match(await evaluer(`[...document.querySelectorAll('#reglages .ios-pied')].map((p) => p.textContent).find((t) => t.startsWith('Exemple')) ?? ''`),
      /^Exemple : /, 'l’exemple de format tient en une phrase');

    // Les informations du portail arrivent après coup (parcours disque) : leur arrivée ne doit pas détruire les réglages voisins.
    await evaluer(`(() => {
      const fetchInitial = window.fetch;
      window.fetch = async (url, ...reste) => {
        if (String(url).includes('/prive/informations')) await new Promise((r) => setTimeout(r, 900));
        return fetchInitial(url, ...reste);
      };
      document.querySelector('#ios-groupes [data-destination="general"]').click();   // recharge les informations
    })()`);
    await attendre(`!!document.querySelector('#reglages button[aria-label^="Fuseau horaire : "]')`);
    await evaluer(`window.fuseauAvant = document.querySelector('#reglages button[aria-label^="Fuseau horaire : "]'); window.fuseauAvant.focus()`);
    await attendre(`${LIGNES}.includes('Version')`);
    assert.equal(await evaluer(`document.activeElement === window.fuseauAvant && window.fuseauAvant.isConnected`), true,
      'le menu Fuseau horaire garde le focus quand les informations arrivent');

    // Le même composant que Langue des formats conserve les fuseaux et permet de les rechercher.
    assert.equal(await evaluer(`window.fuseauAvant.className === document.querySelector('#reglages button[aria-label^="Langue des formats : "]').className`), true);
    await evaluer('window.fuseauAvant.click()');
    await attendre(`!!document.querySelector('dialog[aria-label="Fuseau horaire"][open] input[aria-label="Rechercher un fuseau horaire"]')`);
    await evaluer(`(() => { const filtre = document.querySelector('dialog[aria-label="Fuseau horaire"] input');
      filtre.value = 'New York'; filtre.dispatchEvent(new Event('input', { bubbles: true }));
      [...filtre.closest('dialog').querySelectorAll('button')].find((bouton) => bouton.textContent.includes('America/New York')).click(); })()`);
    await attendre(`!!document.querySelector('#reglages button[aria-label="Fuseau horaire : America/New York"]')`);

    // Mentions légales reste une sous-page de Général ; Retour y ramène avec le focus sur le lien.
    await evaluer(`document.querySelector('#reglages [data-destination="mentions"]').click()`);
    await attendre(`document.querySelector('#reglages .informations-titre-barre')?.textContent === 'Mentions légales'`);
    assert.equal(await evaluer(`document.querySelector('#reglages .informations-retour').getAttribute('aria-label')`), 'Retour à Général');
    await evaluer(`document.querySelector('#reglages .informations-retour').click()`);
    await attendre(`${TITRE} === 'Général'`);
    assert.equal(await evaluer('document.activeElement?.dataset.destination'), 'mentions', 'focus rendu au lien Mentions légales');

    // Les anciens liens directs ouvrent Général.
    for (const ancien of ['informations', 'langue', 'reinitialisation']) {
      await ouvrir(ancien, 1180, 820);
      assert.equal(await evaluer(TITRE), 'Général', `ouvrir('${ancien}')`);
    }

    // Sur téléphone, un ancien lien direct (« langue ») ouvre bien le panneau Général, pas la liste des rubriques.
    for (const ancien of ['langue', 'informations', 'reinitialisation']) {
      await ouvrir(ancien, 420, 900);
      assert.ok(await evaluer(`(document.querySelector('#reglages button[aria-label^="Fuseau horaire : "]')?.getBoundingClientRect().width ?? 0) > 0`),
        `ouvrir('${ancien}') sur téléphone montre Général`);
    }

    // Sans défilement aux trois formats, en clair et en sombre.
    for (const [largeur, hauteur] of [[1180, 820], [820, 1180], [1440, 900]]) {
      for (const sombre of [false, true]) {
        await ouvrir('general', largeur, hauteur, sombre);
        await attendre(`${LIGNES}.includes('Version')`);
        assert.ok(await evaluer(DEBORDE) <= 1, `Général à ${largeur} × ${hauteur}${sombre ? ' sombre' : ''} : ${await evaluer(DEBORDE)} px de trop`);
      }
    }
    assert.deepEqual([...temoin.erreurs], [], 'aucune erreur navigateur');
  } finally {
    await temoin.fermer();
  }
});

// Le libellé le plus long (construction locale, #680) doit tenir aussi sur téléphone.
for (const [cas, env, attendu] of [
  ['image de développement', { IPORTAIL_VERSION_DEVELOPPEMENT: paquet.version + '-dev.9' }, paquet.version + '-dev.9 · Développement'],
  ['construction locale', { IPORTAIL_CANAL: 'developpement', IPORTAIL_REVISION: '0123456789abcdef0123456789abcdef01234567' },
    paquet.version + ' · Développement · révision 0123456789ab'],
]) test(`Général affiche la version exacte et son canal (${cas}) en téléphone, tablette et bureau`, { skip: !chromium }, async () => {
  const temoin = await temoinReglages({ env });
  try {
    for (const [largeur, hauteur] of [[390, 844], [820, 1180], [1280, 900]]) {
      for (const sombre of [false, true]) {
        await temoin.ouvrir('general', largeur, hauteur, sombre);
        if (largeur < 600) await temoin.evaluer(`document.querySelector('#ios-groupes [data-destination="general"]')?.click()`);
        await temoin.attendre(`document.querySelector('#reglages .ios-detail-contenu')?.innerText.includes(${JSON.stringify(attendu)})`);
        const rendu = await temoin.evaluer(`(() => {
          const racine = document.querySelector('#reglages .ios-detail-contenu');
          const titre = [...racine.querySelectorAll('.ios-titre')].find(n => n.textContent === 'Version' && n.getClientRects().length);
          const ligne = titre?.closest('.ios-ligne');
          return { texte: ligne?.innerText, visible: Boolean(ligne?.getClientRects().length), debordement: document.documentElement.scrollWidth > innerWidth };
        })()`);
        assert.ok(rendu.texte.includes(attendu), rendu.texte);
        assert.equal(rendu.visible, true);
        assert.equal(rendu.debordement, false, `pas de débordement à ${largeur}px${sombre ? ' sombre' : ' clair'}`);
      }
    }
    assert.deepEqual([...temoin.erreurs], [], 'aucune erreur navigateur');
  } finally {
    await temoin.fermer();
  }
});
