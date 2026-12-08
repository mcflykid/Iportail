# Issue #80 · Désactiver l’injection RUM de Cloudflare

## Décision du 8 décembre 2026 : garder JavaScript Detections

**Symptôme.** Derrière le tunnel Cloudflare, la console affiche à chaque page des erreurs « Executing inline script violates the following Content Security Policy directive 'script-src 'self'' ». L’empreinte `sha256-…` proposée change à chaque chargement. Le DOM ne contient alors que `/app/main.js` et un script en ligne sans attribut qui crée une iframe et charge `/cdn-cgi/challenge-platform/…` : c’est l’injection de **JavaScript Detections**, activée d’office avec Bot Fight Mode. Le portail ne livre aucun script en ligne (`test/csp-sans-script-en-ligne.test.js`).

**Décision.** Le propriétaire garde la protection de Cloudflare. Le portail laisse donc fonctionner ce script sans affaiblir sa CSP, par le nonce décrit plus bas. On ne coupe ni JavaScript Detections ni Bot Fight Mode, et on n’autorise pas d’empreinte : elle change à chaque page.

**Ce que dit Cloudflare** ([JavaScript Detections et CSP](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/javascript-detections/#if-you-have-a-content-security-policy-csp)) : Cloudflare lit le nonce dans l’**en-tête** CSP de la réponse et l’ajoute aux scripts qu’il injecte (pas de nonce par balise `<meta>`). Tout ce qui se trouve sous `/cdn-cgi/challenge-platform/` doit être autorisé : `script-src 'self'` et `connect-src 'self'` le couvrent déjà, car le chemin est sur la même origine. `unsafe-inline` est déconseillé. Un en-tête `Cache-Control: no-transform` empêcherait l’injection.

**Ce que fait déjà le portail** (testé par `test/csp-cloudflare.test.js`) quand `CLOUDFLARE_JSD_HOST` vaut le nom d’hôte reçu de Cloudflare :

- un nonce de 16 octets aléatoires, différent à chaque réponse, ajouté à `script-src 'self' 'nonce-…'` ;
- uniquement sur les pages HTML servies pour cet hôte, jamais sur les scripts, les feuilles de style ni l’API ;
- ces pages sortent en `private, no-store`, sans ETag ni réponse 304, pour qu’aucun nonce ne soit resservi depuis un cache ;
- la CSP garde `default-src 'none'`, sans `unsafe-inline`, sans `strict-dynamic` et sans hôte extérieur.

**Activation sur une instance** (décision de déploiement, hors du dépôt) : ajouter dans `iportail.env` la ligne `CLOUDFLARE_JSD_HOST=portail.example.test`, en remplaçant l’exemple par le nom exact de l’adresse publique, sans `https://` ni port, puis recréer le conteneur. Contrôles : la console ne montre plus de blocage CSP, le script en ligne porte l’attribut `nonce`, deux chargements donnent deux nonces différents, et les requêtes vers `/cdn-cgi/challenge-platform/` répondent sans erreur. Si une erreur `frame-src` apparaissait pour l’iframe du script, la signaler avant tout réglage : l’iframe vide de Cloudflare n’en a pas besoin d’après les essais ci-dessous.

## Choix retenu (avant la décision du 8 décembre 2026)

Sur l’hôte Iportail, désactiver l’injection automatique de **Web Analytics (RUM)** avec une seule règle Cloudflare. Dans **Rules → Configuration Rules**, choisir **Hostname equals** et activer le réglage **Disable Real User Monitoring (RUM)**. Exemple avec un hôte fictif, à remplacer uniquement dans la configuration locale. Cette règle prend le dessus sur les règles Web Analytics. Dans **Manage site → Advanced options**, les règles Web Analytics proposent aussi un ciblage par hôte et chemin pour les sites proxifiés. La Configuration Rule suffit et protège la portée de l’exclusion même si une règle Analytics autorise une zone entière. [Paramètres Configuration Rules](https://developers.cloudflare.com/rules/configuration-rules/settings/#disable-real-user-monitoring-rum) · [Règles Web Analytics](https://developers.cloudflare.com/web-analytics/configuration-options/rules/)

```json
{
  "description": "Désactiver Web Analytics sur Iportail",
  "expression": "(http.host eq \"iportail.example.test\")",
  "action": "set_config",
  "action_parameters": { "disable_rum": true }
}
```

Conserver les protections en place, dont WAF, protections DDoS et anti-bot. **Seulement si JavaScript Detections est déjà utilisé pour cet hôte et que le script bloqué est bien le sien**, le patch facultatif fournit `script-src 'self' 'nonce-…'` sur les documents HTML statiques d’Iportail. Cloudflare documente la reprise du nonce depuis l’en-tête HTTP CSP et la nécessité de pouvoir charger `/cdn-cgi/challenge-platform/` depuis la même origine. Le nonce provient de 16 octets cryptographiques frais à chaque réponse. `connect-src 'self'` reste en place, ainsi que l’interdiction de `unsafe-inline`. Le patch ne déclare ni collecteur CSP ni source Analytics. [JavaScript Detections et CSP](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/javascript-detections/#if-you-have-a-content-security-policy-csp) · [W3C CSP, nonces](https://www.w3.org/TR/CSP/#nonce-reuse)

Le patch laisse la CSP actuelle effective tant que `CLOUDFLARE_JSD_HOST` est vide ou absent du processus Node. Pour un essai autorisé, injecter à l’exécution `CLOUDFLARE_JSD_HOST=iportail.example.test` avec le nom exact reçu par l’origine dans `Host`, sans schéma ni port pour l’hôte HTTPS standard. Le tunnel doit préserver ce nom. Seuls les documents servis par les routeurs statiques du portail et de l’administration peuvent recevoir le nonce, après les contrôles de routage et de session existants. La page d’erreur 410 d’un ancien lien sort par une voie séparée. Le code de l’application ne modifie aucun `<script>`.

L’activation peut rétablir l’envoi des signaux de sécurité JSD et la délivrance de `cf_clearance` si le blocage empêchait déjà le script de tourner. Faire valider cet effet avant activation. Si JavaScript Detections est absent ou si cet effet contrevient à l’exigence de collecte, garder l’option vide et limiter le changement à l’exclusion RUM. La règle RUM agit sur l’injection automatique. Vérifier également l’absence de balise ajoutée à la main ou par une intégration. Le beacon automatique utilise `/cdn-cgi/rum` sur l’origine, tandis que le beacon manuel transmet à `cloudflareinsights.com`. `connect-src 'self'` permet les requêtes locales, y compris vers le chemin RUM automatique si un script autorisé l’appelait. [JavaScript Detections et cookie](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/javascript-detections/#process) · [FAQ Web Analytics](https://developers.cloudflare.com/web-analytics/faq/)

## Vérification après décision

1. Confirmer l’origine du blocage sur une navigation HTML. Distinguer `/cdn-cgi/challenge-platform/` de `static.cloudflareinsights.com/beacon.min.js` et d’une page de challenge interstitielle. Vérifier une page Iportail et un hôte témoin existant. Appliquer la seule désactivation RUM ciblée si elle est autorisée, puis contrôler l’absence de la balise et de requêtes vers `/cdn-cgi/rum` et `cloudflareinsights.com` sur Iportail. Comparer l’hôte témoin à son état de départ.
2. Si le test du nonce est autorisé, contrôler sur deux navigations fraîches que le `<script>` JSD porte le nonce de sa propre réponse CSP et que les deux valeurs diffèrent. Vérifier que le challenge s’exécute, que ses requêtes restent sur l’origine et que les scripts du portail chargent. Contrôler les CSP supplémentaires émises par le proxy ou Cloudflare Client-side security. Deux politiques appliquées ensemble peuvent encore bloquer le script. Un nonce correspondant peut autoriser un élément `<script>` même externe, donc vérifier que Cloudflare l’appose uniquement sur les éléments attendus. [Cloudflare Client-side security](https://developers.cloudflare.com/client-side-security/faq/) · [W3C CSP, traitement des scripts](https://www.w3.org/TR/CSP/#script-src)
3. Vérifier que le HTML à nonce n’est pas mis en cache et qu’il n’y a jamais de `304` avec un nouveau nonce. L’origine envoie `private, no-store` et retire l’ETag pour ces réponses. Le cache Cloudflare par défaut suffit si aucune règle n’impose un TTL HTML. Si une règle le force, limiter son exception à l’hôte Iportail et aux routes HTML concernées, en contrôlant la priorité et les Workers éventuels. Chercher `DYNAMIC` ou `BYPASS` plutôt qu’un `HIT` HTML. `no-transform` empêcherait aussi l’injection JSD et ferait perdre ce signal. [Cache Cloudflare par défaut](https://developers.cloudflare.com/cache/concepts/default-cache-behavior/) · [Priorité des Cache Rules](https://developers.cloudflare.com/cache/how-to/cache-rules/order/) · [JavaScript Detections et cache](https://developers.cloudflare.com/cloudflare-challenges/challenge-types/javascript-detections/#if-your-origin-sends-a-no-transform-header)
4. En cas d’écart, retirer la variable du processus et redémarrer selon la procédure autorisée pour revenir à la CSP de référence. L’exclusion RUM est indépendante du nonce.

## Preuve locale à relire

- `server/index.js` transmet l’hôte exact configuré aux deux services de documents. `server/statique.js` ajoute le nonce à la politique effective et écarte ETag et `304` sur le HTML à nonce. La directive caméra `media-src 'self' blob:` est préservée.
- `node --test test/csp-cloudflare.test.js` vérifie le défaut, le ciblage exact malgré `X-Forwarded-Host`, la fraîcheur sur GET et HEAD, le cache conditionnel, le corps HTML identique, l’API, les ressources statiques et le rôle unique. `npm test` a donné **1 094 réussis, 2 ignorés, 0 échec**.
- `uv run --offline --no-project --with playwright python test/csp-cloudflare-rendu.py` nécessite Playwright ainsi que ses binaires Chromium et WebKit déjà installés. La recette lit les vrais en-têtes Node sur loopback et simule les balises, la requête de sécurité et l’exclusion RUM. Les cinq variantes passent sous Chromium 159.0.8154.6 et WebKit 27.2.

| Variante simulée | Script JSD | Balise RUM / réseau RUM |
| --- | --- | --- |
| CSP actuelle avec les deux injections | Bloqué | Présente / bloqué |
| Nonce incorrect | Bloqué | Absente / aucun |
| Nonce courant avec injection RUM | Exécuté | Présente / bloqué |
| Nonce courant avec exclusion RUM | Exécuté | Absente / aucun |
| Nonce courant et seconde CSP restrictive | Bloqué | Absente / aucun |

Les scripts fictifs de même origine s’exécutent dans chaque variante et le script inline sans nonce reste bloqué. Ces résultats couvrent l’application de la CSP par les navigateurs et la réponse Node. La reprise du nonce par le vrai proxy, les politiques et caches effectifs, le type d’injection et l’état initial de JSD restent à vérifier après accord. Aucun compte Cloudflare ni environnement de production n’a été consulté pour cette preuve.
