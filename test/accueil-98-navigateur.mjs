// Génère une recette Safari autonome dans ce dossier, sans serveur réseau.
import { readFile, writeFile } from 'node:fs/promises';
import { posix } from 'node:path';
import { pathToFileURL } from 'node:url';

const racine = new URL('../', import.meta.url);
const lire = (chemin) => readFile(new URL(chemin, racine), 'utf8');
const imports = {};

async function inclure(chemin) {
  const cle = 'nexus:' + chemin;
  if (Object.hasOwn(imports, cle)) return;
  imports[cle] = '';
  const source = await lire(chemin.replace(/^\/app\/modules\/([a-z0-9-]+)\//, 'modules/$1/portail/')
    .replace(/^\/admin\/app\//, 'web/admin/').replace(/^\/app\//, 'web/public/'));
  const dependances = new Set();
  const code = source.replace(/(\bfrom\s+|\bimport\s*\(\s*)(['"])([./][^'"]+\.js)\2/g, (_, debut, guillemet, nom) => {
    const module = nom.startsWith('/') ? nom : posix.join(posix.dirname(chemin), nom);
    dependances.add(module);
    return debut + guillemet + 'nexus:' + module + guillemet;
  });
  imports[cle] = 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
  await Promise.all([...dependances].map(inclure));
}

const modules = ['/app/affichage.js', '/app/menu-contextuel.js', '/admin/app/editeur.js'];
await Promise.all(modules.map(inclure));
const [page, donnees, ...feuilles] = await Promise.all(
  ['web/public/index.html', 'data/disposition.defaut.json', 'web/public/jetons.css', 'web/public/accueil-grille.css',
    'web/public/style.css', 'web/admin/editeur.css'].map(lire));
const css = feuilles.join('\n');
const d = JSON.parse(donnees);
const place = (type, id, col, w = 1, h = 1, lig = 0) => ({ type, id, col, lig, w, h });
d.widgets = {
  a: { type: 'horloge', label: 'Horloge A', config: { style: 'analogique' } },
  b: { type: 'horloge', label: 'Horloge B', config: { style: 'numerique' } },
  c: { type: 'horloge', label: 'Horloge C', config: { style: 'numerique' } },
};
d.apps = Object.fromEntries(Object.entries(d.apps).filter(([id]) => ['plex', 'kavita', 'seerr', 'qbittorrent'].includes(id)));
for (const app of Object.values(d.apps)) app.icone = new URL(app.icone.slice(1), racine).href;
d.dossiers = { lecture: { label: 'À lire', enfants: ['seerr', 'qbittorrent'] } };
d.piles = {};
d.pages = [{ id: 'essai', elements: [
  place('app', 'plex', 0), place('app', 'kavita', 1), place('dossier', 'lecture', 2),
  place('widget', 'a', 0, 2, 2, 2), place('widget', 'b', 3, 2, 2, 2), place('widget', 'c', 6, 4, 2, 2),
] }];
d.dock = ['reglages'];

const script = `
import { rendre } from 'nexus:/app/affichage.js';
import { el } from 'nexus:/app/dom.js';
import { actionsContextuelles, installerMenuContextuel } from 'nexus:/app/menu-contextuel.js';
import { lancerEditeur, taillesContextuelles } from 'nexus:/admin/app/editeur.js';
const depart = ${JSON.stringify(d)};
let modele = depart, commander;
const $ = (s) => document.querySelector(s);
const test = new URLSearchParams(location.search);
document.body.classList.add('pret', 'session-ouverte');
document.body.classList.toggle('sombre', test.get('theme') === 'sombre');
window.fetch = async (_url, options) => Response.json(options?.method === 'PUT'
  ? JSON.parse(options.body) : { elements: [], icones: [], fonds: [] });
rendre(depart);
if (!$('#dock > .sep-dock-biblio + .bibliotheque-bouton')) throw new Error('Séparateur absent entre Réglages et la bibliothèque.');
const sansBibliotheque = structuredClone(depart);
sansBibliotheque.reglages.dock = { ...sansBibliotheque.reglages.dock, bibliotheque: false };
rendre(sansBibliotheque);
if ($('#dock > .sep-dock')) throw new Error('Séparateur isolé alors que seul Réglages est visible.');
rendre(depart);
installerMenuContextuel({
  autorise: () => !document.querySelector('dialog[open]'),
  options(n) {
    const page = n.closest('.page');
    const cible = { type: n.dataset.type, id: n.dataset.id, p: Number(page?.dataset.p), pageId: page?.dataset.pageId,
      widgetActif: n.querySelector('.pile-element.actif')?.dataset.pileWidget };
    return actionsContextuelles({ session: true, type: cible.type, tailles: taillesContextuelles(modele, cible),
      widgetActif: modele.widgets[cible.widgetActif], changer: (...args) => commander?.(cible, ...args) });
  },
});
const editer = el('button', { id: 'recette-editer', type: 'button', texte: 'Éditer', onclick() {
  editer.hidden = true;
  lancerEditeur({ disposition: modele, demarrerEnEdition: true, verrouiller() {},
    surFin(d) { modele = d; rendre(d); editer.hidden = false; }, surVue(d) { modele = d; }, surMenu(f) { commander = f; } });
} });
const theme = el('button', { type: 'button', texte: 'Clair / sombre', onclick() { document.body.classList.toggle('sombre'); } });
document.body.append(el('div', { id: 'recette-commandes' }, editer, theme));
`;
const assets = new URL('assets/', racine).href;
export const html = page.replace('<title>Iportail</title>', '<title>Recette Accueil 98</title>')
  .replace(/<link[^>]+href="\/app\/[^"]+\.css"[^>]*>/g, '')
  .replace(/<script[^>]+src="\/app\/main\.js"[^>]*><\/script>/, '')
  .replace(/<\/head>/, () => `<style>${css.replaceAll('/assets/', assets)}
    #recette-commandes { position: fixed; z-index: 21; top: 8px; left: 50%; translate: -50% 0; display: flex; gap: 8px; }
    #recette-commandes button { padding: 4px 12px; }
    #fond { background: linear-gradient(132deg, #454d8c, #907b9d 60%, #677f97); }</style>
    <script type="importmap">${JSON.stringify({ imports })}</script></head>`)
  .replace('</body>', () => `<script type="module">${script}</script></body>`);
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const sortie = new URL('.recette-98.html', racine);
  await writeFile(sortie, html);
  console.log(sortie.href);
  console.log('Page générée pour une vérification manuelle dans Safari : rien n’a été vérifié automatiquement.');
}
