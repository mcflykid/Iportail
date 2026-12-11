import assert from 'node:assert/strict';
import { join } from 'node:path';
import { maintenant, ancien, recent, cadres, id, base } from './exemples-reglages.mjs';

export async function verifierReglages({ page, origine, versionWeb, theme, csrf, width, captures, simulation }) {
  await page.goto(origine + '/recette');
  await page.evaluate(async ({ csrf, versionWeb }) => {
    const { setCsrf } = await import('/app/connexion.js' + versionWeb);
    const { ouvrirApp } = await import('/app/modules/atelier3d/atelier3d.js' + versionWeb);
    setCsrf(csrf);
    const source = document.querySelector('#ouvrir');
    source.addEventListener('click', () => ouvrirApp({ source, autorise: () => true }));
  }, { csrf, versionWeb });
  const activer = cible => width < 1000 ? cible.tap() : cible.click();
  await activer(page.locator('#ouvrir'));
  const suivi = page.locator('#atelier3d-suivi');
  await suivi.getByRole('heading', { name: 'ACE 2 Pro · Boîtier 1', exact: true }).waitFor();
  for (const [carte, libelles] of [[/^Kobra S1/, /^(Buse|Plateau)$/], ['ACE et filaments', /^(Température|Humidité)$/]]) {
    const dates = suivi.getByRole('region', { name: carte, exact: true }).locator('dt').filter({ hasText: libelles })
      .locator('..').locator('time');
    assert.deepEqual(await dates.allTextContents(), ['13:04:00', '29/11/2026 13:04:00']);
    assert.deepEqual(await dates.evaluateAll(noeuds => noeuds.map(n => n.getAttribute('datetime'))), [recent, ancien]);
  }
  const declencher = cible => width < 1000 ? cible.tap() : cible.press('Enter');
  const recuperer = page.getByRole('button', { name: 'Récupérer les certificats', exact: true });
  await recuperer.waitFor();
  await page.getByRole('status').filter({ hasText: 'Droits du dossier trop ouverts. Matériel MQTT historique non repris.' }).waitFor();
  assert.equal(await recuperer.evaluate(n => n.getBoundingClientRect().height >= 44), true);
  await declencher(recuperer);
  await page.getByRole('status').filter({ hasText: 'Récupération des certificats en cours' }).waitFor();
  const reessayerSuivi = page.getByRole('button', { name: 'Réessayer', exact: true });
  await reessayerSuivi.waitFor();
  if (width >= 1000) assert.equal(await reessayerSuivi.evaluate(n => n === document.activeElement), true);
  if (theme === 'dark') {
    await declencher(reessayerSuivi);
    await reessayerSuivi.waitFor({ state: 'hidden' });
    const statutSuivi = page.locator('.atelier3d-statut').filter({ hasText: 'Connexion MQTT en cours.' });
    await statutSuivi.waitFor({ state: 'attached' }); // message technique masqué dans Maintenant, lu dans Réglages › Avancé
    if (width >= 1000) assert.equal(await page.getByRole('button', { name: 'Maintenant', exact: true }).evaluate(n => n === document.activeElement), true);
  }
  const bouton = page.getByRole('button', { name: 'Réglages', exact: true });
  await activer(bouton);
  const reglages = page.getByRole('region', { name: 'Réglages', exact: true });
  await reglages.getByText(/^Connexion : (?!vérification)/).waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'atelier3d-titre-reglages');
  // En surface : l’imprimante, la ligne de connexion et le compte ; la technique est repliée dans « Avancé ».
  const hauts = await cadres(reglages.locator('.atelier3d-reglages-grille').first().locator(':scope > *'));
  assert.equal(hauts.length, 3);
  if (width >= 1000) assert.equal(hauts[0].y, hauts[1].y);
  const avance = reglages.locator('details.atelier3d-avance');
  assert.equal(await avance.evaluate(n => n.open), false);
  await activer(reglages.getByRole('button', { name: 'Voir le détail', exact: true }));
  assert.deepEqual(await avance.evaluate(n => [n.open, n.querySelector('summary') === document.activeElement]), [true, true]);
  await reglages.getByText('Iportail 0.2.23').waitFor();
  const blocConnexion = reglages.getByRole('heading', { name: 'Connexion et suivi' }).locator('..');
  await blocConnexion.getByText('Broker MQTT', { exact: true }).waitFor();
  await blocConnexion.getByText('État inconnu', { exact: true }).waitFor();
  assert.equal(await reglages.getByText('Dernière actualisation', { exact: true }).locator('..').locator('time').first().getAttribute('datetime'), recent);
  const rects = await cadres(avance.locator('.atelier3d-reglages-grille > *'));
  assert.equal(rects.length, 6);
  assert.equal(new Set(rects.map(r => r.x)).size, width < 1000 ? 1 : 2);
  if (width >= 1000) assert.deepEqual([rects[0].y, rects[2].y], [rects[1].y, rects[3].y]);
  assert.ok(rects.every(r => r.x >= 0 && r.right <= width));
  const carteMqtt = reglages.getByRole('heading', { name: 'Certificats MQTT', exact: true }).locator('..');
  const reessayer = carteMqtt.getByRole('button', { name: 'Réessayer', exact: true });
  if (theme === 'light') await declencher(reessayer);
  const remplacer = carteMqtt.getByRole('button', { name: 'Remplacer', exact: true });
  await remplacer.waitFor();
  if (width >= 1000 && theme === 'light') {
    assert.equal(await remplacer.evaluate(n => n === document.activeElement), true);
    assert.equal(await remplacer.evaluate(n => getComputedStyle(n).outlineWidth), '3px');
  }
  assert.equal(await carteMqtt.getByRole('status').locator('time').getAttribute('datetime'), maintenant);
  await declencher(remplacer);
  await carteMqtt.getByRole('status').filter({ hasText: 'Récupération des certificats en cours' }).waitFor();
  await remplacer.waitFor();
  const choix = reglages.getByLabel('Imprimante suivie');
  await choix.selectOption(id);
  await reglages.getByText('Imprimante sélectionnée.').waitFor();
  await choix.locator('option:checked').filter({ hasText: 'Kobra S1 · 1' }).waitFor({ state: 'attached' });
  await activer(reglages.locator('summary').filter({ hasText: /^Compte Anycubic$/ }));
  await reglages.getByLabel('Adresse e-mail').fill('scene@example.invalid');
  await reglages.getByLabel('Mot de passe Anycubic').fill('mot-de-passe-fictif');
  await activer(reglages.getByRole('button', { name: 'Associer le compte' }));
  await reglages.getByRole('button', { name: 'Reconnecter le compte' }).waitFor();
  assert.equal(await reglages.getByLabel('Mot de passe Anycubic').inputValue(), '');
  await activer(reglages.getByRole('button', { name: 'Reconnecter le compte' }));
  await reglages.getByText('Compte reconnecté.').waitFor();
  assert.deepEqual(simulation.ecritures.map(([action]) => action), ['certificats', 'certificats', 'certificats', 'imprimante', 'compte', 'reconnexion']);
  assert.deepEqual(simulation.ecritures[3][1], { id });
  assert.deepEqual(simulation.ecritures[5][1], {});
  const boutonDissocier = reglages.getByRole('button', { name: 'Dissocier le compte' });
  const confirmationCompte = page.getByRole('dialog', { name: 'Dissocier le compte Anycubic' });
  await activer(boutonDissocier);
  await confirmationCompte.waitFor();
  const annulerCompte = confirmationCompte.getByRole('button', { name: 'Annuler' });
  assert.equal(await annulerCompte.evaluate(n => n === document.activeElement), true);
  assert.equal(await confirmationCompte.evaluate(n => n.scrollWidth <= n.clientWidth), true);
  const confirmerCompte = confirmationCompte.getByRole('button', { name: 'Dissocier', exact: true });
  assert.equal(await confirmerCompte.isDisabled(), true);
  await page.keyboard.press('Escape');
  await confirmationCompte.waitFor({ state: 'hidden' });
  if (width >= 1000) assert.equal(await boutonDissocier.evaluate(n => n === document.activeElement), true);
  assert.equal(simulation.ecritures.length, 6);
  await activer(boutonDissocier);
  await confirmationCompte.getByLabel('Saisissez DISSOCIER').fill('DISSOCIER');
  assert.equal(await confirmerCompte.isEnabled(), true);
  await activer(confirmerCompte);
  await reglages.getByText('Compte dissocié.', { exact: true }).waitFor();
  await boutonDissocier.waitFor({ state: 'hidden' });
  assert.deepEqual(simulation.ecritures.at(-1), ['dissociation', { saisie: 'DISSOCIER' }]);
  await reglages.getByLabel('Adresse e-mail').fill('scene@example.invalid');
  await reglages.getByLabel('Mot de passe Anycubic').fill('mot-de-passe-fictif');
  await activer(reglages.getByRole('button', { name: 'Associer le compte' }));
  await reglages.getByRole('button', { name: 'Reconnecter le compte' }).waitFor();
  await choix.selectOption(id);
  await choix.locator('option:checked').filter({ hasText: 'Kobra S1 · 1' }).waitFor({ state: 'attached' });

  await activer(reglages.getByRole('button', { name: 'Ouvrir le diagnostic' }));
  const diagnostic = page.getByRole('dialog', { name: 'Diagnostic', exact: true });
  await diagnostic.getByText('Le flux MQTT est silencieux alors qu’une impression est en cours.').waitFor();
  await diagnostic.getByRole('button', { name: /Capturer la forme des rapports/ }).waitFor();
  await activer(diagnostic.getByRole('button', { name: 'Terminé' }));
  await diagnostic.waitFor({ state: 'hidden' });

  await activer(reglages.getByRole('button', { name: 'Notes du micrologiciel' }));
  const micrologiciel = page.getByRole('dialog', { name: 'Notes du micrologiciel', exact: true });
  await micrologiciel.getByText('Kobra · Installée 1.2.0.0 · Disponible 1.2.3.4 · Téléchargement · 35 %', { exact: true }).waitFor();
  await micrologiciel.getByText('Optimisation fictive de la reprise.', { exact: true }).waitFor();
  await micrologiciel.getByText('Source : wiki public Anycubic', { exact: true }).waitFor();
  await micrologiciel.getByText(/^<img src=x onerror=/).waitFor();
  assert.equal(await micrologiciel.locator('img').count(), 0);
  assert.equal(await page.evaluate(() => window.__xss), undefined);
  assert.equal(await micrologiciel.evaluate(n => n.scrollWidth <= n.clientWidth), true);
  assert.equal(await micrologiciel.getByRole('button', { name: 'Terminé' }).evaluate(n => n === document.activeElement), true);
  await page.keyboard.press('Escape');
  await micrologiciel.waitFor({ state: 'hidden' });
  const ouvrirCarnet = page.getByRole('button', { name: 'Entretien', exact: true });
  await activer(ouvrirCarnet);
  const entretien = page.getByRole('region', { name: 'Entretien', exact: true });
  await entretien.getByText('1 intervention à faire', { exact: true }).waitFor();
  await entretien.getByText('125,25 h', { exact: true }).waitFor();
  const rappel = entretien.getByText('Entretenir la vis de l’axe Z', { exact: true });
  await activer(rappel);
  await activer(entretien.getByRole('button', { name: 'Noter une intervention' }));
  await entretien.getByLabel('Note (facultative)', { exact: true }).fill('Graissage consigné pour la recette.');
  await activer(entretien.getByRole('button', { name: 'Enregistrer', exact: true }));
  await entretien.getByText('Intervention enregistrée.', { exact: true }).waitFor();
  await activer(rappel);
  await activer(entretien.getByText('Historique des interventions', { exact: true }));
  await entretien.getByText('Graissage consigné pour la recette.', { exact: true }).waitFor();
  await activer(entretien.getByRole('button', { name: 'Modifier', exact: true }));
  assert.equal(await entretien.getByLabel('Intervalle', { exact: true }).inputValue(), '90');
  await entretien.getByLabel('Intervalle', { exact: true }).fill('75');
  await activer(entretien.getByRole('button', { name: 'Enregistrer', exact: true }));
  await entretien.getByText('Tous les 75 j', { exact: true }).waitFor();
  await activer(entretien.getByRole('button', { name: 'Ajouter un rappel' }));
  await entretien.getByLabel('Nom du rappel').fill('Inspection fictive');
  await entretien.getByLabel('Intervalle', { exact: true }).fill('15');
  await activer(entretien.getByRole('button', { name: 'Enregistrer', exact: true }));
  const inspection = entretien.getByText('Inspection fictive', { exact: true });
  await inspection.waitFor();
  await activer(inspection);
  await activer(entretien.getByRole('button', { name: 'Retirer', exact: true }));
  const garderRappel = entretien.getByRole('button', { name: 'Annuler', exact: true });
  assert.equal(await garderRappel.evaluate(n => n === document.activeElement), true);
  await activer(garderRappel);
  await inspection.waitFor();
  await activer(entretien.getByRole('button', { name: 'Retirer', exact: true }));
  await activer(entretien.getByRole('button', { name: 'Retirer le rappel', exact: true }));
  await entretien.getByText('Rappel retiré.', { exact: true }).waitFor();
  await inspection.waitFor({ state: 'hidden' });
  if (captures) await page.screenshot({path: join(captures, `entretien-${process.env.MOTEUR}-${width}-${theme}.png`) });
  await activer(entretien.getByRole('button', { name: 'Pièces', exact: true }));
  await activer(entretien.getByRole('button', { name: 'Renseigner la buse' }));
  await entretien.getByRole('heading', { name: 'Buse montée', exact: true }).waitFor();
  await entretien.getByLabel('Matériau', { exact: true }).selectOption('acier_trempe');
  await activer(entretien.getByLabel('Pièce d’origine', { exact: true }));
  await activer(entretien.getByRole('button', { name: 'Enregistrer', exact: true }));
  await entretien.getByText('Acier trempé · 0,4 mm', { exact: true }).waitFor();
  await activer(entretien.getByRole('button', { name: 'Renseigner le plateau' }));
  await entretien.getByLabel('Surface', { exact: true }).selectOption('pei_lisse');
  const posePlateau = entretien.getByLabel('Date de pose', { exact: true });
  assert.equal(await posePlateau.getAttribute('max'), '2026-12-01');
  await posePlateau.fill('2026-12-01');
  await activer(entretien.getByRole('button', { name: 'Enregistrer', exact: true }));
  await entretien.getByText('PEI lisse', { exact: true }).waitFor();
  simulation.carnet.cumuls.heures = null;
  simulation.carnet.rappels.push({ id: 'buse-nettoyage', nom: 'Nettoyer la buse', unite: 'heures',
    intervalle: 50, actif: true, etat: 'inconnu', ecoule: null, historique: [] });
  await activer(page.getByRole('button', { name: 'Maintenant', exact: true })); // revenir relit le carnet
  await activer(ouvrirCarnet);
  const rappelBuse = entretien.getByText('Nettoyer la buse', { exact: true });
  await activer(rappelBuse);
  await activer(entretien.getByRole('button', { name: 'Noter une intervention' }));
  await entretien.getByLabel('Compteur à l’intervention, en heures (facultatif)', { exact: true }).fill('123');
  await entretien.getByLabel('Note (facultative)', { exact: true }).fill('Notée sans cumul Cloud.');
  await activer(entretien.getByRole('button', { name: 'Enregistrer', exact: true }));
  await entretien.getByText('Intervention enregistrée.', { exact: true }).waitFor();
  await activer(entretien.getByRole('button', { name: 'Guide', exact: true }));
  await activer(entretien.getByText('Tiges de l’axe X', { exact: true }));
  await entretien.getByText(/Gardez cet axe sans graisse/).waitFor();
  assert.match(await entretien.getByRole('link', { name: 'Documentation Anycubic Kobra S1' }).getAttribute('href'),
    /^https:\/\/wiki\.anycubic\.com\//);
  assert.equal(await entretien.evaluate(n => n.scrollWidth <= n.clientWidth), true);
  if (captures) await page.screenshot({
    path: join(captures, `atelier-${width}-${theme}.png`),
  });
  await page.keyboard.press('Escape');   // #807 : Échap ferme l’app comme les autres, le focus revient à #ouvrir ; rouverte, elle montre « Maintenant ».
  await page.locator('dialog.atelier3d-fenetre[open]').waitFor({ state: 'detached' });
  assert.equal(await page.locator('#ouvrir').evaluate(n => n === document.activeElement), true); await activer(page.locator('#ouvrir'));
  const mesures = page.locator('#atelier3d-historique-mesures'), stats = mesures.getByRole('region', { name: 'Statistiques de la Kobra' });
  assert.equal(await suivi.getByRole('progressbar', { name: 'Progression de l’impression' }).getAttribute('value'), '42');
  for (const [libelle, valeur] of [
    ['Temps restant estimé', '0 min'], ['Couche actuelle', '42'], ['Nombre de couches', '100'],
  ]) {
    const ligne = suivi.getByText(libelle, { exact: true }).locator('..');
    await ligne.getByText(valeur, { exact: true }).waitFor();
    assert.equal(await ligne.locator('time').getAttribute('datetime'), recent);
    assert.equal(await ligne.evaluate(n => n.scrollWidth <= n.clientWidth), true);
  }
  await suivi.getByText('Couche actuelle', { exact: true }).locator('..')
    .getByText(/MQTT/).waitFor();
  if (captures) await page.screenshot({ path: join(captures, `suivi-${width}-${theme}.png`) });
  assert.equal(await suivi.locator('meter[aria-label="Filament restant, emplacement 1"]').getAttribute('value'), '0');
  const boitier = numero => suivi.getByRole('heading', { name: 'ACE 2 Pro · Boîtier ' + numero }).locator('..');
  await boitier(1).getByText('#0C2D62', { exact: true }).waitFor();
  await boitier(1).getByText('Vide', { exact: true }).waitFor();
  assert.match(await boitier(1).getByText('PLA', { exact: true }).locator('..').innerText(), /Ancien relevé/);
  assert.match(await boitier(1).getByRole('listitem').getByText('0 %', { exact: true }).locator('..').innerText(), /MQTT/);
  assert.equal(await boitier(1).locator('.atelier3d-nuancier > span').evaluate(n => getComputedStyle(n).backgroundColor), 'rgb(12, 45, 98)');
  await boitier(3).getByText('En cours', { exact: true }).waitFor();
  await boitier(3).getByText('Non qualifié', { exact: true }).waitFor();
  assert.ok(await suivi.locator('.atelier3d-emplacements > li')
    .evaluateAll(lignes => lignes.every(n => n.scrollWidth <= n.clientWidth)));
  // Statistiques, chronologie et courbes : Historique › Mesures ; « Maintenant » garde l’impression en cours.
  await activer(page.getByRole('button', { name: 'Historique', exact: true })); await activer(page.getByRole('button', { name: 'Mesures', exact: true }));
  for (const texte of ['0', '2 h 5 min', '850 g']) await stats.getByText(texte, { exact: true }).waitFor();
  const cartesThermiques = mesures.getByRole('region', { name: 'Courbes de température' });
  await cartesThermiques.getByRole('img', { name: /^Buse, dernier relevé/ }).waitFor();
  const traceBuse = cartesThermiques.locator('figure').first().locator('[data-serie="mesure"]');
  assert.equal((await traceBuse.getAttribute('d')).match(/M/g).length, 2);
  assert.equal(await cartesThermiques.evaluate(n => n.scrollWidth <= n.clientWidth), true);
  await activer(page.getByRole('button', { name: 'Impressions', exact: true })); await activer(page.getByRole('button', { name: 'Maintenant', exact: true }));
  const alerte = page.getByRole('region', { name: 'Erreur machine' });
  await alerte.getByText('Problème de filament signalé. Code 10107').waitFor();
  await alerte.getByText('Signalée pendant l’impression suivie.').waitFor();
  assert.equal(await alerte.getByRole('link').getAttribute('href'),
    'https://wiki.anycubic.com/en/error-codes/10107-code/s1');
  const masquer = alerte.getByRole('button', { name: 'Masquer cet épisode' });
  if (width < 1000) await masquer.tap();
  else await masquer.press('Enter');
  await alerte.waitFor({ state: 'hidden' });
  const actualiserSuivi = page.getByRole('button', { name: 'Actualiser', exact: true });
  assert.equal(await actualiserSuivi.evaluate(n => n === document.activeElement), true);
  await Promise.all([
    page.waitForResponse(reponse => reponse.url().endsWith(base + 'etat')), activer(actualiserSuivi),
  ]);
  await alerte.waitFor({ state: 'hidden' });
  simulation.dateAlerte = maintenant;
  await Promise.all([
    page.waitForResponse(reponse => reponse.url().endsWith(base + 'etat')), activer(actualiserSuivi),
  ]);
  await alerte.waitFor();
  assert.equal(await alerte.locator('time').getAttribute('datetime'), maintenant);
  await suivi.getByText('Consigne du plateau', { exact: true }).locator('..')
    .getByText('0 °C', { exact: true }).waitFor();
  await activer(suivi.getByRole('button', { name: /^Commandes/ })); const feuilleCommandes = page.getByRole('dialog', { name: 'Commandes de l’imprimante' });
  const ventilation = feuilleCommandes.getByRole('region', { name: 'Ventilation, éclairage et vitesse', exact: true });
  for (const [libelle, valeur, source] of [
    ['Ventilateur de pièce', '0 %', /MQTT/],
    ['Ventilateur de caisson', '3 %', /MQTT/],
    ['Vitesse d’impression', '100 %', /Réglage du fichier/],
    ['Mode de vitesse', 'Silencieux', /MQTT/],
  ]) {
    const ligne = ventilation.getByText(libelle, { exact: true }).locator('..');
    await ligne.getByText(valeur, { exact: true }).waitFor();
    await ligne.getByText(source).waitFor();
    assert.equal(await ligne.evaluate(n => n.scrollWidth <= n.clientWidth), true);
  }
  await activer(feuilleCommandes.getByRole('button', { name: 'Terminé', exact: true }));
  for (const [etat, texte] of [['repos', /Imprimante au repos/], ['muet', /Flux MQTT muet/], ['actif', /Relevés MQTT reçus/]]) {
    simulation.fluxMqtt = etat;
    await activer(page.getByRole('button', { name: 'Actualiser', exact: true }));
    await suivi.locator('.atelier3d-statut').filter({ hasText: texte }).waitFor({ state: 'attached' });
  }
  const etatImpression = suivi.getByRole('region', { name: 'Impression suivie' })
    .getByText('État', { exact: true }).locator('..');
  await etatImpression.getByText('Nivellement', { exact: true }).waitFor();
  await etatImpression.getByText(/MQTT/).waitFor();
  assert.equal(await etatImpression.locator('time').getAttribute('datetime'), recent);
  assert.equal(await etatImpression.evaluate(n => n.scrollWidth <= n.clientWidth), true);
  return { activer, suivi, declencher, mesures, boitier };
}
