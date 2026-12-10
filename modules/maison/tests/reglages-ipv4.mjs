// Scénario partagé entre la recette Safari et le test Node sur DOM minimal.
export async function verifierReglageIpv4(feuille, ecritures, attendre, verifier) {
  const adresse = feuille.querySelector('input[aria-label="IPv4 locale de Chevet"]');
  verifier(adresse?.form, 'Formulaire IPv4 de Chevet absent');
  const champ = adresse.getBoundingClientRect(), formulaire = adresse.form.getBoundingClientRect();
  verifier(champ.left >= formulaire.left && champ.right <= formulaire.right, 'Le champ IPv4 déborde de son formulaire');
  const bouton = feuille.querySelector('footer .maison-enregistrer');
  verifier(bouton?.textContent === 'Enregistrer', 'Bouton global Enregistrer absent');
  const saisirEtEnregistrer = (valeur) => {
    adresse.value = valeur;
    adresse.dispatchEvent(new Event('input', { bubbles: true }));
    verifier(!bouton.disabled, 'Le bouton Enregistrer reste désactivé après la saisie IPv4');
    bouton.click();
  };
  const avant = ecritures.length;
  saisirEtEnregistrer('192.0.2.1');
  await attendre();
  verifier(ecritures.length === avant && adresse.getAttribute('aria-invalid') === 'true', 'IPv4 publique acceptée');
  saisirEtEnregistrer('10.0.0.4');
  await attendre();
  verifier(ecritures.length === avant + 1, 'Une seule IPv4 doit être enregistrée');
  verifier(adresse.value === '' && adresse.form.textContent.includes('Configurée'), 'État de la lampe non actualisé');
}
