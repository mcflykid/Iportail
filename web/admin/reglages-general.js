import { definirRegion, exemple as exempleRegion, LOCALES_FORMAT } from '/app/region.js';
import { el } from '/app/dom.js';
import { groupe, interrupteur, menuChoix } from './composants-ios.js';

export function creerReglagesGeneraux({ ctx, confirmerAction, ligne, champLigne, lireInformations, afficher, modifier }) {
  // Général › Informations, en lecture seule (comme sur iPad). Les valeurs arrivent après coup : lireInformations redessine la page.
  function groupesPortail() {
    const rep = lireInformations(), d = rep.donnees;
    const champ = (titre, valeur) => ligne({ titre, valeur: valeur ?? 'Indisponible' });
    const date = d?.dernierEnregistrement ? new Intl.DateTimeFormat('fr-FR', {
      dateStyle: 'short', timeStyle: 'short', timeZone: 'Europe/Paris',
    }).format(new Date(d.dernierEnregistrement)) : '—';
    const octets = (n) => {
      if (n == null) return null;
      const [unite, diviseur] = n >= 1e9 ? ['gigabyte', 1e9] : n >= 1e6 ? ['megabyte', 1e6]
        : n >= 1000 ? ['kilobyte', 1000] : ['byte', 1];
      return new Intl.NumberFormat('fr-FR', { style: 'unit', unit: unite, maximumFractionDigits: 2 }).format(n / diviseur);
    };
    if (!d) return [groupe('Portail', [ligne({ titre: rep.erreur ? 'Informations indisponibles' : 'Chargement…' })])];
    const rangement = {
      v1: 'Par app (v1)',
      historique: 'Historique',
      'espace-insuffisant': 'Espace insuffisant pour le rangement par app. Le rangement historique reste actif.',
      repli: 'Rangement par app interrompu. Le rangement historique reste actif.',
    }[d.rangementVolume];
    const nombre = (n) => n ?? '?';
    const conteneurs = d.etatConteneurs === 'non_configure' ? 'Docker non relié'
      : d.etatConteneurs === 'indisponible' ? 'Liste indisponible'
        : `${d.conteneurs} détecté${d.conteneurs > 1 ? 's' : ''}`;
    const contenu = `${nombre(d.pages)} pages (dont ${ctx.modele().pages.filter((p) => p.prive).length} privées), ${nombre(d.apps)} apps, ${nombre(d.widgets)} widgets`;
    // Le vocabulaire technique (révision de la disposition) reste replié, comme dans les fiches d’apps.
    const technique = el('details', { classe: 'cat-technique' }, el('summary', { texte: 'Informations techniques' }),
      groupe(null, [champ('Révision de la disposition', String(ctx.modele().rev ?? '?'))]));
    return [
      // La version garde son canal (#680) : une image de développement ne se confond pas avec une version publiée.
      groupe('Votre portail', [champ('Nom', d.nom), champ('Version', `${d.version ?? 'Indisponible'} · ${d.canalVersion ?? 'Canal inconnu'}`), champ('Dernier enregistrement', date), ligne({ titre: 'Contenu', sousTitre: contenu }),
        champ('Conteneurs', conteneurs)]),
      groupe('Place', [champ('Utilisée par Iportail', octets(d.stockage?.utilise)), champ('Libre sur le disque', octets(d.stockage?.disponible)),
        rangement && ligne({ titre: 'Rangement des données', sousTitre: rangement })].filter(Boolean)),
      technique,
    ];
  }
  // Comme « Langue et région » d’iPadOS : format de l’heure, premier jour de la semaine, unités, et un exemple qui suit les choix.
  function groupeLangue() {
    const r = ctx.modele().reglages;
    const g = r.region ??= { heures: '24', semaine: 'lundi', unites: 'metrique' };
    const change = (cle, valeur) => { g[cle] = valeur; definirRegion(r); modifier(); afficher(); };
    const ex = exempleRegion(g);
    const semaine = menuChoix('Premier jour de la semaine', [['lundi', 'Lundi'], ['samedi', 'Samedi'], ['dimanche', 'Dimanche']]
      .map(([id, nom]) => ({ id, nom })), g.semaine, (v) => change('semaine', v));
    const unites = menuChoix('Température', [{ id: 'metrique', nom: 'Celsius (°C)' }, { id: 'imperial', nom: 'Fahrenheit (°F)' }],
      g.unites, (v) => change('unites', v));
    const langue = menuChoix('Langue des formats', Object.entries({ auto: 'Automatique', ...LOCALES_FORMAT }).map(([id, nom]) => ({ id, nom })),
      g.locale ?? 'fr-FR', (v) => change('locale', v));
    const fuseaux = [...new Set(['UTC', 'Europe/Paris', ...Intl.supportedValuesOf('timeZone')])];
    const fuseau = menuChoix('Fuseau horaire', [{ id: 'auto', nom: 'Automatique (appareil)' },
      ...fuseaux.map((id) => ({ id, nom: id.replaceAll('_', ' ') }))],
      g.fuseau ?? 'Europe/Paris', (v) => change('fuseau', v), { recherche: 'Rechercher un fuseau horaire' });
    return groupe('Langue et région', [ligne({ titre: 'Langue des formats', controle: langue.bouton }), ligne({ titre: 'Fuseau horaire', controle: fuseau.bouton }),
      champLigne('Format 24 h', interrupteur(g.heures !== '12', (v) => change('heures', v ? '24' : '12'))),
      ligne({ titre: 'Premier jour de la semaine', controle: semaine.bouton }), ligne({ titre: 'Température', controle: unites.bouton })],
    `Exemple : ${ex.heure}, ${ex.date}, ${ex.nombre}, ${ex.temperature}. Le calendrier et la météo suivent ces choix.`);
  }
  function groupeReinitialiser() {
    const alerte = el('p', { role: 'status', classe: 'ios-pied' });
    const reinitialiser = (e) => confirmerAction({
      titre: 'Réinitialiser les pages publiques ?',
      description: 'Les dossiers et les piles seront retirés de ces pages. Les pages privées et les réglages de sécurité seront conservés.',
      libelle: 'Réinitialiser', rouge: true, source: e.currentTarget,
      action() {
        alerte.textContent = ctx.reinitialiser() || 'Pages publiques réorganisées. Enregistrez pour confirmer les changements.';
      },
    });
    return groupe('Réinitialiser', [ligne({ titre: 'Réinitialiser la disposition publique', rouge: true, onclick: reinitialiser })], alerte);
  }

  return { groupesPortail, groupeLangue, groupeReinitialiser };
}
