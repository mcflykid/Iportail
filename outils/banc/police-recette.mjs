// Police commune des rendus de test (#885). Le Mac et Linux n'ont pas les mêmes polices système : une mesure
// qui tient sur le Mac pouvait déborder en CI (13 px pour le résumé de l'Atelier, #879). Chaque page ouverte par
// une recette ou un test de rendu reçoit donc Inter (licence OFL, test/polices/Inter-OFL.txt), embarquée dans les
// tests et jamais dans l'image : la police du produit ne change pas.
// RECETTE_POLICE_SYSTEME=1 garde la police du système, pour une capture destinée à un regard humain.
import { readFileSync } from 'node:fs';
import { suivreContexte } from './diagnostic-navigateur.mjs';

export const NOM_POLICE_RECETTE = 'Iportail Recette';
// Inter 4.1, variable, docs/font-files/InterVariable.woff2 du dépôt rsms/inter (étiquette v4.1).
export const FICHIER_POLICE_RECETTE = new URL('../../test/polices/InterVariable.woff2', import.meta.url);
export const EMPREINTE_POLICE_RECETTE = '693b77d4f32ee9b8bfc995589b5fad5e99adf2832738661f5402f9978429a8e3';
// Sous Linux, Chromium sans fenêtre arrondit les chasses au pixel quand le lissage est actif ; sans effet sur le Mac.
export const ARGUMENTS_POLICE_CHROMIUM = ['--font-render-hinting=none'];

export const policeRecetteActive = () => process.env.RECETTE_POLICE_SYSTEME !== '1';

let script;
// Script d'amorce, posé avant les scripts de la page. La police est construite depuis ses octets et la feuille de
// style est construite en mémoire : aucune requête et aucun style en ligne, la CSP stricte du portail reste intacte.
// La couche nommée l'emporte sur toute déclaration !important des feuilles du portail, qui n'emploient pas de couche.
// Le crénage est imposé : WebKit sous Linux (GTK) ne l'applique pas en « auto », contrairement à Safari et à Chromium,
// et mesurait le texte 2,5 px plus large sur 40 caractères (377,11 px au lieu de 374,64, soit Inter sans crénage).
export function scriptPoliceRecette() {
  script ??= `(() => {
  const octets = Uint8Array.from(atob(${JSON.stringify(readFileSync(FICHIER_POLICE_RECETTE).toString('base64'))}), (c) => c.charCodeAt(0));
  const nom = ${JSON.stringify(NOM_POLICE_RECETTE)};
  document.fonts.add(new FontFace(nom, octets, { weight: '100 900' }));
  const feuille = new CSSStyleSheet();
  feuille.replaceSync('@layer police-recette { *, *::before, *::after { font-family: "' + nom + '" !important; font-kerning: normal !important; } }');
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, feuille];
})();`;
  return script;
}

const equiperContexte = async (contexte, avecPolice) => {
  suivreContexte(contexte);
  if (avecPolice) await contexte.addInitScript({ content: scriptPoliceRecette() });
  return contexte;
};

// Playwright : chaque contexte (donc chaque page, browser.newPage passant par newContext) reçoit la police.
export function equiperPlaywright(playwright, executableChromium) {
  if (!playwright) return playwright;
  const avecPolice = policeRecetteActive();
  for (const moteur of ['chromium', 'webkit', 'firefox']) {
    const type = playwright[moteur];
    if (typeof type?.launch !== 'function' || type.policeRecette) continue;
    const options = (o = {}) => moteur === 'chromium' ? { ...o, executablePath: o.executablePath ?? executableChromium,
      ...(avecPolice && { args: [...(o.args ?? []), ...ARGUMENTS_POLICE_CHROMIUM] }) } : o;
    const lancer = type.launch.bind(type);
    type.launch = async (o) => {
      const navigateur = await lancer(options(o));
      const nouveau = navigateur?.newContext?.bind(navigateur);
      if (nouveau) navigateur.newContext = async (oc) => equiperContexte(await nouveau(oc), avecPolice);
      return navigateur;
    };
    const persistant = type.launchPersistentContext?.bind(type);
    if (persistant) type.launchPersistentContext = async (dossier, o) => {
      const contexte = await persistant(dossier, options(o));
      return equiperContexte(contexte, avecPolice);
    };
    type.policeRecette = true;
  }
  return playwright;
}
