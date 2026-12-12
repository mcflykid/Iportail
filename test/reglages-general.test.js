// Général (refonte, étape 3b, puis variante iPadOS du 8/12/2026) : Informations en sous-page, Langue et région et Réinitialiser sur le panneau.
import './porte-socle-node.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import paquet from '../package.json' with { type: 'json' };
import { chromium, temoinReglages } from './temoin-reglages.mjs';

const TITRE = 'document.querySelector("#reglages .ios-titre-barre")?.textContent';
const DEBORDE = `(() => { const c = document.querySelector('#reglages .ios-detail-contenu'); return c.scrollHeight - c.clientHeight; })()`;
const LIGNES = `[...document.querySelectorAll('#reglages .ios-detail-contenu .ios-titre, #reglages .ios-detail-contenu label > span:first-child')].map((n) => n.textContent)`;
const VERS = `[...document.querySelectorAll('#reglages .ios-detail-contenu [data-destination]')].map((n) => n.dataset.destination)`;

test('Général attend la confirmation explicite avant de réinitialiser la disposition publique', async (t) => {
  const { creerReglagesGeneraux } = await import('../web/admin/reglages-general.js');
  const original = globalThis.document;
  globalThis.document = { createElement: () => ({ setAttribute() {}, append() {} }) };
  t.after(() => { if (original) globalThis.document = original; else delete globalThis.document; });
  let ligne, demande, appels = 0;
  const general = creerReglagesGeneraux({
    ctx: { reinitialiser() { appels++; } },
    ligne(options) { ligne = options; return options; },
    confirmerAction(options) { demande = options; },
  });
  general.groupeReinitialiser();
  ligne.onclick({ currentTarget: ligne });
  assert.equal(appels, 0);
  assert.equal(demande.source, ligne);
  assert.equal(demande.rouge, true);
  assert.equal(demande.libelle, 'Réinitialiser');
  assert.match(demande.description, /pages privées/);
  demande.action();
  assert.equal(appels, 1);
});

test('Général : Informations en sous-page, langue et région, à propos et réinitialisation', { skip: !chromium }, async () => {
  const temoin = await temoinReglages();
  const { evaluer, ouvrir, attendre } = temoin;
  try {
    await ouvrir('general', 1180, 820);
    const lignes = await evaluer(LIGNES);
    for (const nom of ['Informations', 'Langue des formats', 'Fuseau horaire', 'Format 24 h',
      'Premier jour de la semaine', 'Température', 'Réinitialiser la disposition publique', 'Mentions légales', 'Crédits']) {
      assert.ok(lignes.includes(nom), `Général contient « ${nom} » (${lignes.join(', ')})`);
    }
    // Décision du 8/12/2026 : les informations techniques quittent la première page (comme Général › Informations sur iPad).
    for (const nom of ['Version', 'Contenu', 'Utilisée par Iportail']) assert.ok(!lignes.includes(nom), `« ${nom} » n’est plus sur Général`);
    const vers = await evaluer(VERS);
    assert.ok(vers.includes('informations'), 'lien vers Informations');
    assert.deepEqual(vers.filter((d) => ['langue', 'reinitialisation'].includes(d)), [], 'plus de sous-page Langue et région ni Réinitialiser');
    assert.match(await evaluer(`[...document.querySelectorAll('#reglages .ios-pied')].map((p) => p.textContent).find((t) => t.startsWith('Exemple')) ?? ''`),
      /^Exemple : /, 'l’exemple de format tient en une phrase');

    const remise = `[...document.querySelectorAll('#reglages .ios-detail-contenu button')].find(b => b.textContent.includes('Réinitialiser la disposition publique'))`;
    const feuille = `document.querySelector('#reglages dialog.ios-feuille-actions[open]')`;
    await evaluer(`${remise}.click()`);
    await attendre(`!!${feuille}`);
    assert.equal(await evaluer(`${feuille}.querySelector('button.rouge').textContent`), 'Réinitialiser');
    assert.equal(await evaluer('document.activeElement.textContent'), 'Annuler');
    const mesures = await evaluer(`(() => {
      const dialogue = ${feuille};
      const boutons = [...dialogue.querySelectorAll('button')].map(b => b.getBoundingClientRect());
      return {
        espace: boutons[0].top - dialogue.querySelector('p').getBoundingClientRect().bottom,
        hauteur: Math.min(...boutons.map(b => b.height)),
        debordement: dialogue.scrollWidth - dialogue.clientWidth,
      };
    })()`);
    assert.ok(mesures.espace >= 8, 'le texte est séparé du premier bouton');
    assert.ok(mesures.hauteur >= 44, 'les deux actions restent faciles à toucher');
    assert.equal(mesures.debordement, 0);
    await evaluer('document.activeElement.click()');
    await attendre(`!${feuille} && document.activeElement === ${remise}`);

    // Informations : valeurs en lecture seule arrivées après coup, détails techniques repliés ; Retour rend le focus au lien.
    await evaluer(`document.querySelector('#reglages .ios-detail-contenu [data-destination="informations"]').click()`);
    await attendre(`${TITRE} === 'Informations'`);
    await attendre(`${LIGNES}.includes('Version')`);
    const infos = await evaluer(LIGNES);
    for (const nom of ['Nom', 'Version', 'Dernier enregistrement', 'Contenu', 'Conteneurs', 'Utilisée par Iportail', 'Libre sur le disque']) {
      assert.ok(infos.includes(nom), `Informations contient « ${nom} » (${infos.join(', ')})`);
    }
    assert.equal(await evaluer(`document.querySelector('#reglages .ios-detail-contenu details.cat-technique')?.open`), false, 'détails techniques repliés');
    assert.equal(await evaluer(`document.querySelector('#reglages .ios-retour').getAttribute('aria-label')`), 'Retour à Général');
    await evaluer(`document.querySelector('#reglages .ios-retour').click()`);
    await attendre(`${TITRE} === 'Général'`);
    assert.equal(await evaluer('document.activeElement?.dataset.destination'), 'informations', 'focus rendu au lien Informations');

    // Le même composant que Langue des formats conserve les fuseaux et permet de les rechercher.
    await evaluer(`window.fuseauAvant = document.querySelector('#reglages button[aria-label^="Fuseau horaire : "]')`);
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

    // Les anciens liens directs ouvrent Général ; « informations » ouvre de nouveau sa sous-page.
    for (const ancien of ['langue', 'reinitialisation']) {
      await ouvrir(ancien, 1180, 820);
      assert.equal(await evaluer(TITRE), 'Général', `ouvrir('${ancien}')`);
    }
    await ouvrir('informations', 1180, 820);
    assert.equal(await evaluer(TITRE), 'Informations');

    // Sur téléphone, un ancien lien direct (« langue ») ouvre bien le panneau Général, pas la liste des rubriques.
    for (const ancien of ['langue', 'reinitialisation']) {
      await ouvrir(ancien, 420, 900);
      assert.ok(await evaluer(`(document.querySelector('#reglages button[aria-label^="Fuseau horaire : "]')?.getBoundingClientRect().width ?? 0) > 0`),
        `ouvrir('${ancien}') sur téléphone montre Général`);
    }

    // Sans défilement aux trois formats, en clair et en sombre.
    for (const [largeur, hauteur] of [[1180, 820], [820, 1180], [1440, 900]]) {
      for (const sombre of [false, true]) {
        await ouvrir('general', largeur, hauteur, sombre);
        assert.ok(await evaluer(DEBORDE) <= 1, `Général à ${largeur} × ${hauteur}${sombre ? ' sombre' : ''} : ${await evaluer(DEBORDE)} px de trop`);
        await ouvrir('informations', largeur, hauteur, sombre);
        await attendre(`${LIGNES}.includes('Version')`);
        assert.ok(await evaluer(DEBORDE) <= 1, `Informations à ${largeur} × ${hauteur}${sombre ? ' sombre' : ''} : ${await evaluer(DEBORDE)} px de trop`);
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
]) test(`Général › Informations affiche la version exacte et son canal (${cas}) en téléphone, tablette et bureau`, { skip: !chromium }, async () => {
  const temoin = await temoinReglages({ env });
  try {
    for (const [largeur, hauteur] of [[390, 844], [820, 1180], [1280, 900]]) {
      for (const sombre of [false, true]) {
        await temoin.ouvrir('informations', largeur, hauteur, sombre);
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
