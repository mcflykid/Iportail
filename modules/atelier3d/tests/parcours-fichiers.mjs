import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { id, dossierExemple, autreCloud, fichierDepose, contenuCloud } from './exemples-reglages.mjs';

export async function verifierFichiers({ page, theme, width, captures, transfert, simulation, activer, suivi,
  declencher, boutonCloud, vueCloud, actualiserAtelier }) {
  await activer(boutonCloud);
  await vueCloud.getByText('<Plateau>.gcode', { exact: true }).waitFor();
  await vueCloud.getByText('0 o utilisés sur 10 Mo', { exact: true }).waitFor();
  assert.equal(await vueCloud.getByRole('heading').evaluate(n => n === document.activeElement), true);
  // « Envoyer un fichier » s’ouvre dans une feuille (#438) ; le reste de l’écran est inerte tant qu’elle est ouverte.
  const ouvrirEnvoi = vueCloud.getByRole('button', { name: 'Envoyer un fichier', exact: true });
  const feuilleEnvoi = page.getByRole('dialog', { name: 'Envoyer un fichier' });
  const fermerEnvoi = async () => {
    await activer(feuilleEnvoi.getByRole('button', { name: 'Fermer', exact: true }));
    await feuilleEnvoi.waitFor({ state: 'hidden' });
    assert.equal(await ouvrirEnvoi.evaluate(n => n === document.activeElement), true);
  };
  await activer(ouvrirEnvoi);
  const formulaireEnvoi = feuilleEnvoi.getByRole('form', { name: 'Envoyer un fichier Cloud' });
  const champEnvoi = formulaireEnvoi.getByLabel('Fichier G-code', { exact: true });
  // Choix du fichier en français : le champ natif garde son nom et le clavier, le bouton visible montre le focus.
  await formulaireEnvoi.getByText('Choisir un fichier…', { exact: true }).waitFor();
  await formulaireEnvoi.getByText('Aucun fichier', { exact: true }).waitFor();
  assert.equal(await champEnvoi.getAttribute('accept'), '.gcode');
  await champEnvoi.focus();
  // Safari (WebKit) ne parcourt les boutons et champs fichier qu’avec Alt+Tab, comme réglé par défaut sur Mac.
  const tab = process.env.MOTEUR === 'webkit' ? 'Alt+Tab' : 'Tab';
  await page.keyboard.press(tab);
  await page.keyboard.press('Shift+' + tab);
  assert.equal(await champEnvoi.evaluate(n => n === document.activeElement), true);
  assert.notEqual(await formulaireEnvoi.locator('.atelier3d-choisir-fichier').evaluate(n => getComputedStyle(n).outlineStyle), 'none');
  await champEnvoi.setInputFiles({ name: 'Bobine fictive.gcode', mimeType: 'application/octet-stream', buffer: contenuCloud });
  const nomChoisi = formulaireEnvoi.locator('.atelier3d-nom-fichier');
  await nomChoisi.getByText('Bobine fictive.gcode', { exact: true }).waitFor();
  // Le nom choisi est annoncé comme description du champ : jamais masqué aux lecteurs d’écran.
  assert.equal(await champEnvoi.evaluate(n => {
    const d = document.getElementById(n.getAttribute('aria-describedby'));
    return d && !d.closest('[aria-hidden="true"]') ? d.textContent : null;
  }), 'Bobine fictive.gcode');
  if (process.env.MOTEUR !== 'webkit') {
    // Description calculée par le moteur d’accessibilité de Chromium, telle que la lit un lecteur d’écran.
    const cdp = await page.context().newCDPSession(page);
    const { result } = await cdp.send('Runtime.evaluate', { expression: "document.querySelector('.atelier3d-feuille-envoi input[type=file]')" });
    const { nodes } = await cdp.send('Accessibility.getPartialAXTree', { objectId: result.objectId, fetchRelatives: false });
    assert.equal(nodes[0].description?.value, 'Bobine fictive.gcode');
    assert.equal(nodes[0].name?.value, 'Fichier G-code');
    await cdp.detach();
  }
  assert.equal(await formulaireEnvoi.evaluate(n => n.scrollWidth <= n.clientWidth), true);
  if (captures) await page.screenshot({ path: join(captures, `envoi-cloud-${process.env.MOTEUR}-${width}-${theme}.png`) });
  const ordresAvantEnvoi = simulation.ecritures.length;
  // Un envoi en cours continue feuille fermée et reste affiché quand on la rouvre (#438).
  const depotEnCours = Promise.withResolvers();
  transfert.attenteDepot = depotEnCours.promise;
  try {
    await activer(formulaireEnvoi.getByRole('button', { name: 'Envoyer au Cloud' }));
    await feuilleEnvoi.getByText('Envoi et indexation de Bobine fictive.gcode…', { exact: true }).waitFor();
    await fermerEnvoi();
    await activer(ouvrirEnvoi);
    await feuilleEnvoi.getByText('Envoi et indexation de Bobine fictive.gcode…', { exact: true }).waitFor();
    assert.equal(await feuilleEnvoi.getByRole('progressbar', { name: 'Envoi vers le Cloud' }).isVisible(), true);
  } finally { depotEnCours.resolve(); transfert.attenteDepot = null; }
  await feuilleEnvoi.getByText('Fichier ajouté au Cloud.', { exact: true }).waitFor();
  await vueCloud.getByText('Bobine fictive.gcode', { exact: true }).first().waitFor();
  assert.equal(await nomChoisi.textContent(), 'Aucun fichier');
  assert.equal(simulation.ecritures.length, ordresAvantEnvoi);
  await fermerEnvoi();
  const apercuCloud = vueCloud.getByRole('button', { name: 'Aperçu de <Plateau>.gcode' });
  const ecrituresAvantConsultation = simulation.ecritures.length;
  await activer(apercuCloud);
  const feuilleApercu = page.getByRole('dialog', { name: 'Aperçu du fichier Cloud' });
  const pngFichier = feuilleApercu.getByRole('img', { name: 'Aperçu de <Plateau>.gcode' });
  await pngFichier.waitFor();
  assert.equal(await pngFichier.evaluate(n => n.naturalWidth), 1);
  assert.equal(await feuilleApercu.evaluate(n => n.scrollWidth <= n.clientWidth), true);
  if (captures) await page.screenshot({ path: join(captures, `apercu-fichier-cloud-${process.env.MOTEUR}-${width}-${theme}.png`) });
  await page.keyboard.press('Escape');
  await feuilleApercu.waitFor({ state: 'hidden' });
  assert.equal(await apercuCloud.evaluate(n => n === document.activeElement), true);
  const lienTelechargerCloud = vueCloud.getByRole('link', { name: 'Télécharger <Plateau>.gcode' });
  const [copieLocale] = await Promise.all([page.waitForEvent('download'), activer(lienTelechargerCloud)]);
  assert.equal(copieLocale.suggestedFilename(), 'Plateau.gcode');
  assert.deepEqual(await readFile(await copieLocale.path()), contenuCloud);
  assert.equal(simulation.ecritures.length, ecrituresAvantConsultation);
  const preparer = vueCloud.getByRole('button', { name: 'Préparer l’impression de <Plateau>.gcode' });
  const confirmationsAvant = simulation.ecritures.filter(([a]) => a === 'commandes/confirmer').length;
  await activer(preparer);
  const lancement = page.getByRole('dialog', { name: 'Lancer l’impression ?' });
  await lancement.getByText('Kobra S1 · 1', { exact: true }).waitFor();
  await lancement.getByText('<Plateau>.gcode', { exact: true }).waitFor();
  await lancement.getByText('ACE 1 · emplacement 1 · PLA', { exact: true }).waitFor();
  const lancer = lancement.getByRole('button', { name: 'Lancer l’impression', exact: true });
  assert.equal(await lancer.isDisabled(), true);
  await activer(lancement.getByRole('button', { name: 'Annuler' }));
  assert.equal(simulation.ecritures.filter(([a]) => a === 'commandes/confirmer').length, confirmationsAvant);

  await activer(ouvrirEnvoi);
  const preparerApresEnvoi = formulaireEnvoi.getByRole('button', { name: 'Envoyer et préparer l’impression' });
  assert.equal(await preparerApresEnvoi.isVisible(), true);
  const annulerPreparation = feuilleEnvoi.getByRole('button', { name: 'Annuler la préparation', exact: true });
  const preparerDepose = simulation.ecritures.filter(([a]) => a === 'commandes/lancer/preparer').length;
  const choisirGcode = () => champEnvoi.setInputFiles({
    name: 'Bobine fictive.gcode', mimeType: 'application/octet-stream', buffer: contenuCloud,
  });
  // #202 : annuler la préparation n’est pas un arrêt machine. Aucun ordre ne part vers l’imprimante,
  // le dépôt déjà commencé se termine dans Racine et sa réponse tardive n’ouvre pas le lancement.
  const ecrituresAvantAnnulation = simulation.ecritures.length;
  await choisirGcode();
  const depot = Promise.withResolvers();
  transfert.attenteDepot = depot.promise;
  const reponseDepotAnnule = page.waitForResponse(r => r.url().endsWith('/fichiers-cloud/envoi'));
  try {
    await activer(preparerApresEnvoi);
    await activer(annulerPreparation);
  } finally { depot.resolve(); transfert.attenteDepot = null; }
  await reponseDepotAnnule;
  await vueCloud.getByText('Fichier ajouté au Cloud. Préparation annulée.', { exact: true }).waitFor();
  assert.equal(await nomChoisi.textContent(), 'Aucun fichier');
  assert.equal(simulation.ecritures.filter(([a]) => a === 'commandes/lancer/preparer').length, preparerDepose);
  assert.deepEqual(simulation.ecritures.slice(ecrituresAvantAnnulation), []);
  assert.equal(await lancement.isVisible(), false);

  await choisirGcode();
  const prevol = Promise.withResolvers();
  simulation.attentePrevol = prevol.promise;
  const requetePrevol = page.waitForRequest(r => r.url().endsWith('/commandes/lancer/preparer'));
  const reponsePrevol = page.waitForResponse(r => r.url().endsWith('/commandes/lancer/preparer'));
  try {
    await activer(preparerApresEnvoi);
    const requete = await requetePrevol;
    assert.deepEqual(requete.postDataJSON(), { reference: fichierDepose });
    await activer(annulerPreparation);
  } finally { prevol.resolve(); simulation.attentePrevol = null; }
  await reponsePrevol;
  await vueCloud.getByText('Fichier ajouté au Cloud. Préparation annulée.', { exact: true }).waitFor();
  assert.equal(await nomChoisi.textContent(), 'Aucun fichier');
  assert.equal(await lancement.isVisible(), false);
  // Seul le contrôle préalable, en lecture, a été demandé : ni confirmation, ni pause, ni arrêt.
  assert.deepEqual(simulation.ecritures.slice(ecrituresAvantAnnulation).map(([a]) => a), ['commandes/lancer/preparer']);

  await choisirGcode();
  await activer(preparerApresEnvoi);
  await lancement.getByText('Bobine fictive.gcode', { exact: true }).waitFor();
  // L'avis de manque de filament est consultatif : visible, sans bloquer la confirmation.
  await lancement.getByText(/Reste estimé insuffisant : ACE 1, emplacement 1/).waitFor();
  await activer(lancement.getByText('Le plateau est dégagé et les bobines indiquées sont prêtes.'));
  assert.equal(await lancer.isDisabled(), true);
  assert.equal(simulation.ecritures.filter(([a]) => a === 'commandes/confirmer').length, confirmationsAvant);
  const confirmerSaisie = lancement.getByRole('textbox', { name: /Saisissez PLATEAU DÉGAGÉ/ });
  await confirmerSaisie.fill('PLATEAU DÉGAGÉ');
  if (captures) await page.screenshot({ path: join(captures, `transfert-lancement-${process.env.MOTEUR}-${width}-${theme}.png`) });
  await confirmerSaisie.press('Enter');
  await vueCloud.getByText('Demande de lancement reçue par Anycubic.', { exact: true }).waitFor();
  assert.equal(simulation.ecritures.filter(([a]) => a === 'commandes/confirmer').length, confirmationsAvant + 1);
  await fermerEnvoi();
  const selectionnerCloud = vueCloud.getByRole('button', { name: 'Sélectionner', exact: true });
  await activer(selectionnerCloud);
  const caseBobine = vueCloud.getByRole('checkbox', { name: 'Bobine fictive.gcode', exact: true });
  const casePlateau = vueCloud.getByRole('checkbox', { name: '<Plateau>.gcode', exact: true });
  const gererSelection = vueCloud.getByRole('button', { name: 'Gérer la sélection', exact: true });
  assert.equal(await gererSelection.isDisabled(), true);
  assert.ok(await caseBobine.locator('..').evaluate(n => n.getBoundingClientRect().height >= 44));
  assert.ok((await caseBobine.boundingBox()).width < 32);
  await caseBobine.press('Space');
  await casePlateau.check();
  await vueCloud.getByText('2 sur 4 sélectionnés', { exact: true }).waitFor();
  await activer(gererSelection);
  const lotCloud = page.getByRole('dialog', { name: /les fichiers/i });
  await lotCloud.getByText('2 fichiers sélectionnés', { exact: true }).waitFor();
  await lotCloud.getByText('<Plateau>.gcode', { exact: true }).waitFor();
  assert.equal(await lotCloud.locator('option[value="renommer"]').count(), 0);
  await lotCloud.getByLabel('Action', { exact: true }).selectOption('supprimer');
  await activer(lotCloud.getByRole('button', { name: 'Continuer', exact: true }));
  // #895 : bouton rouge explicite, sans mot à taper ; le focus reste sur Annuler.
  const supprimerLot = lotCloud.getByRole('button', { name: 'Supprimer les fichiers', exact: true });
  await supprimerLot.waitFor();
  await lotCloud.getByText('Les fichiers seront retirés du Cloud.', { exact: true }).waitFor();
  const annulerLot = lotCloud.getByRole('button', { name: 'Annuler', exact: true });
  assert.equal(await annulerLot.evaluate(n => n === document.activeElement), true);
  assert.equal(await supprimerLot.isEnabled(), true);
  assert.equal(await lotCloud.getByRole('textbox').count(), 0, 'aucun champ de saisie');
  assert.notEqual(await supprimerLot.evaluate(n => getComputedStyle(n).color),
    await annulerLot.evaluate(n => getComputedStyle(n).color), 'bouton de suppression rouge');
  const avantLot = simulation.ecritures.filter(([a]) => a === 'fichiers-cloud/gestion/confirmer').length;
  await page.keyboard.press('Escape');
  assert.equal(await gererSelection.evaluate(n => n === document.activeElement), true);
  assert.equal(simulation.ecritures.filter(([a]) => a === 'fichiers-cloud/gestion/confirmer').length, avantLot);
  await activer(gererSelection);
  await lotCloud.getByLabel('Action', { exact: true }).selectOption('supprimer');
  await activer(lotCloud.getByRole('button', { name: 'Continuer', exact: true }));
  assert.equal(await lotCloud.evaluate(n => n.scrollWidth <= n.clientWidth), true);
  if (captures) await page.screenshot({ path: join(captures, `gestion-groupee-${process.env.MOTEUR}-${width}-${theme}.png`) });
  await activer(supprimerLot);
  await vueCloud.getByText('Bobine fictive.gcode · Demande reçue', { exact: true }).waitFor();
  await vueCloud.getByText('<Plateau>.gcode · Résultat incertain', { exact: true }).waitFor();
  assert.equal(simulation.ecritures.filter(([a]) => a === 'fichiers-cloud/gestion/confirmer').length, avantLot + 1);
  assert.equal(await caseBobine.isVisible(), false);
  assert.equal(await vueCloud.getByRole('heading', { name: 'Fichiers Cloud' }).evaluate(n => n === document.activeElement), true);
  await activer(vueCloud.getByRole('button', { name: 'Gérer Bobine fictive.gcode', exact: true }));
  const boiteGestion = page.getByRole('dialog', { name: /le fichier/i });
  await boiteGestion.getByLabel('Action', { exact: true }).selectOption('renommer');
  await boiteGestion.getByLabel('Nouveau nom', { exact: true }).fill('Bobine renommée');
  await activer(boiteGestion.getByRole('button', { name: 'Continuer', exact: true }));
  await boiteGestion.getByText('Bobine renommée.gcode', { exact: true }).waitFor();
  await activer(boiteGestion.getByRole('button', { name: 'Renommer le fichier', exact: true }));
  await vueCloud.getByText('Bobine renommée.gcode', { exact: true }).waitFor();

  const gererDepose = vueCloud.getByRole('button', { name: 'Gérer Bobine renommée.gcode', exact: true });
  await activer(gererDepose);
  await boiteGestion.getByLabel('Action', { exact: true }).selectOption('deplacer');
  await boiteGestion.getByLabel('Dossier de destination', { exact: true }).selectOption(dossierExemple);
  await activer(boiteGestion.getByRole('button', { name: 'Continuer', exact: true }));
  await boiteGestion.getByText('Racine › Projets', { exact: true }).waitFor();
  await activer(boiteGestion.getByRole('button', { name: 'Déplacer le fichier', exact: true }));
  await vueCloud.getByText('<Plateau>.gcode', { exact: true }).waitFor();
  await gererDepose.waitFor({ state: 'hidden' });
  await vueCloud.getByLabel('Dossier', { exact: true }).selectOption(dossierExemple);
  await activer(vueCloud.getByRole('button', { name: 'Ouvrir le dossier', exact: true }));
  await activer(gererDepose);
  await boiteGestion.getByLabel('Action', { exact: true }).selectOption('supprimer');
  await activer(boiteGestion.getByRole('button', { name: 'Continuer', exact: true }));
  const supprimer = boiteGestion.getByRole('button', { name: 'Supprimer le fichier', exact: true });
  await supprimer.waitFor();
  assert.equal(await supprimer.isEnabled(), true);
  const annulerGestion = boiteGestion.getByRole('button', { name: 'Annuler', exact: true });
  assert.equal(await annulerGestion.evaluate(n => n === document.activeElement), true);
  const modificationsAvant = simulation.ecritures.filter(([a]) => a === 'fichiers-cloud/gestion/confirmer').length;
  await activer(annulerGestion);
  assert.equal(simulation.ecritures.filter(([a]) => a === 'fichiers-cloud/gestion/confirmer').length, modificationsAvant);
  await gererDepose.waitFor();
  await activer(gererDepose);
  await boiteGestion.getByLabel('Action', { exact: true }).selectOption('supprimer');
  await activer(boiteGestion.getByRole('button', { name: 'Continuer', exact: true }));
  await boiteGestion.getByText('Le fichier sera retiré du Cloud.', { exact: true }).waitFor();
  assert.ok((await supprimer.boundingBox()).height >= 44);
  assert.equal(await boiteGestion.evaluate(n => n.scrollWidth <= n.clientWidth), true);
  if (captures) await page.screenshot({ path: join(captures, `gestion-fichier-${process.env.MOTEUR}-${width}-${theme}.png`) });
  await activer(supprimer);
  await vueCloud.getByText('Ce dossier ne contient aucun fichier sur cette page.', { exact: true }).waitFor();
  await vueCloud.getByLabel('Dossier', { exact: true }).selectOption('racine');
  await activer(vueCloud.getByRole('button', { name: 'Ouvrir le dossier', exact: true }));
  await vueCloud.getByText('<Plateau>.gcode', { exact: true }).waitFor();
  const suiteCloud = vueCloud.getByRole('button', { name: 'Suivante', exact: true });
  await activer(suiteCloud);
  await vueCloud.getByText('Deuxième page.gcode', { exact: true }).waitFor();
  await activer(vueCloud.getByRole('button', { name: 'Aperçu de Deuxième page.gcode' }));
  await feuilleApercu.getByText('Aperçu indisponible pour ce fichier.').waitFor();
  await activer(feuilleApercu.getByRole('button', { name: 'Fermer' }));
  assert.equal(await vueCloud.getByRole('link', { name: 'Télécharger Deuxième page.gcode' }).count(), 0);
  await vueCloud.getByLabel('Dossier', { exact: true }).selectOption(dossierExemple);
  await activer(vueCloud.getByRole('button', { name: 'Ouvrir le dossier', exact: true }));
  await vueCloud.getByText('Ce dossier ne contient aucun fichier sur cette page.', { exact: true }).waitFor();
  const vueStockage = page.locator('#atelier3d-fichiers');
  const source = vueStockage.getByLabel('Source des fichiers', { exact: true });
  await source.selectOption('interne');
  await vueStockage.getByRole('heading', { name: 'Fichiers internes', exact: true }).waitFor();
  await vueStockage.getByText('Ce dossier ne contient aucun fichier.', { exact: true }).waitFor();
  await source.selectOption('usb');
  const ouvrirDossierUsb = vueStockage.getByRole('button', { name: 'Ouvrir le dossier Projets USB', exact: true });
  await activer(ouvrirDossierUsb);
  const filDossiers = vueStockage.getByRole('navigation', { name: 'Dossiers de l’imprimante' });
  await filDossiers.getByText('Projets USB', { exact: true }).waitFor();
  assert.equal(await filDossiers.getByText('Projets USB', { exact: true }).getAttribute('aria-current'), 'location');
  await activer(vueStockage.getByRole('button', { name: 'Aperçu de Cube USB.gcode', exact: true }));
  const apercuUsb = page.getByRole('dialog', { name: 'Aperçu du fichier', exact: true });
  await apercuUsb.getByRole('img', { name: 'Aperçu de Cube USB.gcode' }).waitFor();
  await activer(apercuUsb.getByRole('button', { name: 'Fermer' }));
  const supprimerUsb = vueStockage.getByRole('button', { name: 'Supprimer Cube USB.gcode', exact: true });
  assert.equal(await supprimerUsb.isVisible(), false);
  await activer(page.getByRole('button', { name: 'Maintenant', exact: true }));   // Échap fermerait l’app (#807)
  simulation.phaseCommande = 'au_repos';
  await activer(actualiserAtelier);
  await suivi.getByText('Au repos', { exact: true }).waitFor();
  await activer(boutonCloud);
  await activer(ouvrirDossierUsb);
  const preparerUsb = vueStockage.getByRole('button', { name: 'Préparer l’impression de Cube USB.gcode', exact: true });
  await activer(preparerUsb);
  await lancement.getByRole('listitem').getByText('Clé USB', { exact: true }).waitFor();
  await activer(lancement.getByText('Le plateau est dégagé et les bobines indiquées sont prêtes.'));
  assert.equal(await lancer.isDisabled(), true);
  await activer(lancement.getByRole('button', { name: 'Annuler' }));
  assert.equal(await preparerUsb.evaluate(n => n === document.activeElement), true);
  await activer(supprimerUsb);
  await activer(boiteGestion.getByRole('button', { name: 'Continuer', exact: true }));
  await boiteGestion.getByText('Le fichier sera retiré du stockage sélectionné.', { exact: true }).waitFor();
  assert.equal(await supprimer.isEnabled(), true);
  if (captures) await page.screenshot({ path: join(captures, `stockage-usb-${process.env.MOTEUR}-${width}-${theme}.png`) });
  await activer(supprimer);
  await vueStockage.getByText('Suppression confirmée par l’imprimante.', { exact: true }).waitFor();
  await vueStockage.getByText('Ce dossier ne contient aucun fichier.', { exact: true }).waitFor();
  await activer(filDossiers.getByRole('button', { name: 'Clé USB', exact: true }));
  await ouvrirDossierUsb.waitFor();
  await source.selectOption('cloud');
  const panneauFile = vueStockage.locator('details.atelier3d-file-attente');
  const resumeFile = panneauFile.locator('summary');
  const ajouterPlateau = vueStockage.getByRole('button', { name: 'Ajouter <Plateau>.gcode à la file d’attente' });
  await ajouterPlateau.waitFor();
  const lectureFile = Promise.withResolvers();
  simulation.attenteFile = lectureFile.promise;
  try {
    await activer(resumeFile);
    await panneauFile.getByText('Lecture de la file…').waitFor();
    assert.equal(await ajouterPlateau.isDisabled(), true);
  } finally { lectureFile.resolve(); simulation.attenteFile = null; }
  await panneauFile.getByText('La file d’attente est vide.').waitFor();
  assert.equal(await ajouterPlateau.isEnabled(), true);
  const avantFile = simulation.ecritures.filter(([a]) => a === 'commandes/confirmer').length;
  const modifierPendant = async (bouton, pendant, fermerAvant = false) => {
    const modification = Promise.withResolvers(), reponse = Promise.withResolvers();
    simulation.attenteModificationFile = () => { modification.resolve(); return reponse.promise; };
    try {
      if (fermerAvant) {
        const resume = await resumeFile.elementHandle();
        try {
          await bouton.evaluate((cible, resume) => { resume.click(); cible.click(); }, resume);
        } finally { await resume.dispose(); }
      } else await declencher(bouton);
      await modification.promise;
      await pendant();
    } finally { reponse.resolve(); simulation.attenteModificationFile = null; }
  };
  await modifierPendant(ajouterPlateau, async () => {
    assert.equal(await ajouterPlateau.isDisabled(), true);
  }, true);
  await panneauFile.getByText('<Plateau>.gcode', { exact: true }).waitFor();
  await activer(vueStockage.getByRole('button', { name: 'Suivante', exact: true }));
  const ajouterPageDeux = vueStockage.getByRole('button', { name: 'Ajouter Deuxième page.gcode à la file d’attente' });
  const ajoutPageDisponible = ajouterPageDeux.and(vueStockage.locator('button[aria-disabled="false"]'));
  await modifierPendant(ajouterPageDeux, async () => { await activer(resumeFile); });
  await ajoutPageDisponible.waitFor();
  assert.equal(await panneauFile.getAttribute('open'), null);
  await activer(resumeFile);
  const monter = panneauFile.getByRole('button', { name: 'Monter Deuxième page.gcode', exact: true });
  await monter.waitFor();
  await declencher(monter);
  const premierFichier = panneauFile.getByRole('listitem').first().locator('strong');
  await premierFichier.filter({ hasText: 'Deuxième page.gcode' }).waitFor();
  const descendre = panneauFile.getByRole('button', { name: 'Descendre Deuxième page.gcode' });
  if (width >= 1000) assert.equal(await descendre.evaluate(n => n === document.activeElement), true);
  await modifierPendant(descendre, async () => {
    await activer(resumeFile);
    simulation.fileAttente.reverse();
  });
  await ajoutPageDisponible.waitFor();
  await activer(resumeFile);
  await premierFichier.filter({ hasText: 'Deuxième page.gcode' }).waitFor({ timeout: 5000 });
  assert.equal(simulation.ecritures.filter(([a]) => a === 'commandes/confirmer').length, avantFile);
  await activer(panneauFile.getByRole('button', { name: 'Préparer la prochaine impression', exact: true }));
  await lancement.getByText('File d’attente Cloud', { exact: true }).waitFor();
  await activer(lancement.getByText('Le plateau est dégagé et les bobines indiquées sont prêtes.'));
  assert.equal(await lancer.isDisabled(), true);
  await confirmerSaisie.fill('PLATEAU DÉGAGÉ');
  if (captures) await page.screenshot({ path: join(captures, `file-attente-${process.env.MOTEUR}-${width}-${theme}.png`) });
  await confirmerSaisie.press('Enter');
  await premierFichier.filter({ hasText: '<Plateau>.gcode' }).waitFor();
  assert.equal(simulation.ecritures.filter(([a]) => a === 'commandes/confirmer').length, avantFile + 1);
  await activer(panneauFile.getByRole('button', { name: 'Retirer <Plateau>.gcode', exact: true }));
  await panneauFile.getByText('La file d’attente est vide.').waitFor();
  assert.equal(await panneauFile.evaluate(n => n.scrollWidth <= n.clientWidth), true);
  for (const rouvrirPendantLecture of [false, true]) {
    await activer(resumeFile);
    simulation.fileAttente.splice(0, simulation.fileAttente.length, simulation.entreeFile.get(id));
    const lecturePerimee = Promise.withResolvers();
    simulation.attenteFile = lecturePerimee.promise;
    try {
      await activer(resumeFile);
      await panneauFile.getByText('Lecture de la file…').waitFor();
      await activer(resumeFile);
      simulation.fileAttente.splice(0, simulation.fileAttente.length, simulation.entreeFile.get(autreCloud));
      if (rouvrirPendantLecture) await activer(resumeFile);
    } finally { lecturePerimee.resolve(); simulation.attenteFile = null; }
    if (!rouvrirPendantLecture) {
      await ajoutPageDisponible.waitFor();
      await activer(resumeFile);
    }
    await premierFichier.filter({ hasText: 'Deuxième page.gcode' }).waitFor({ timeout: 5000 });
  }
  simulation.retraitFileEnPanne = true;
  const prochaine = panneauFile.getByRole('button', { name: 'Préparer la prochaine impression', exact: true });
  await activer(prochaine);
  await lancement.getByText('File d’attente Cloud', { exact: true }).waitFor();
  await activer(lancement.getByText('Le plateau est dégagé et les bobines indiquées sont prêtes.'));
  await confirmerSaisie.fill('PLATEAU DÉGAGÉ');
  await confirmerSaisie.press('Enter');
  await vueStockage.getByText('Demande reçue par Anycubic. Le retrait de la file a échoué.', { exact: true }).waitFor();
  await panneauFile.getByText('Envoi à vérifier', { exact: true }).waitFor();
  assert.equal(await prochaine.isDisabled(), true);
  assert.equal(simulation.ecritures.filter(([a]) => a === 'commandes/confirmer').length, avantFile + 2);
}
