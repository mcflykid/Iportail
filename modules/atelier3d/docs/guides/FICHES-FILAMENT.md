# Créer une fiche filament

## Sources des fiches

La boutique officielle d’Anycubic est la source de référence pour les couleurs, les rendus, les fiches et les caractéristiques des filaments Anycubic. En cas de désaccord avec une autre source, comme un forum, Reddit ou un site tiers, retenez l’information de la boutique officielle. Si vous utilisez une valeur tirée d’une autre source, indiquez sa provenance à côté de la valeur.

Les exemples ci-dessous indiquent la provenance des données déjà intégrées au catalogue.

Pour le PLA Basic, la [boutique Anycubic](https://store.anycubic.com/products/pla-filament) fournit 30 SKU distincts. Le catalogue regroupe les doublons régionaux et donne la couleur et la masse nominale de chaque référence. Les plages d’impression, le séchage et les propriétés mécaniques s’appliquent à la gamme.
Les boutiques régionales confirment aussi les bobines 1 kg `AHPLCL-105` (transparent), `AHPLGY-105` (gris texturé), `AHPLBW-105` et `AHPLBW-106` (blanc) et `HPL18-106` (turquoise tropical). Elles publient la couleur du rouge texturé `AHPLTE-107` (#EF3340) et du vert olive `AHPLOG-107` (#658946), absente de la boutique principale. Le catalogue les distingue des recharges. Les codes trouvés dans une liste mais absents des variantes vérifiées sont laissés de côté. [Boutique européenne](https://eu.anycubic3d.com/products/pla-filament) · [Boutique britannique](https://uk.anycubic.com/products/pla-filament)


Dans **ACE et filaments**, cliquez sur le nom d’un emplacement, par exemple **Emplacement 3 · PLA Marble**. Vous pouvez aussi utiliser le bouton dédié dans la fenêtre ouverte par **Voir** ou **Modifier**. Si une fiche est associée à la bobine, ses caractéristiques s’affichent avec le restant et l’identification RFID rapportés par l’ACE. Si la référence est inconnue, l’atelier ouvre **Créer sa fiche filament**.

## Reconnaissance automatique

Pour une bobine chargée et reconnue par RFID, le serveur compare le SKU de l’emplacement courant aux références commerciales vérifiées pour les produits Anycubic. La correspondance doit être exacte et pointer vers une seule fiche embarquée. Le navigateur reçoit le nom de la fiche. Un SKU absent ou inconnu mène à la création d’une fiche personnelle, sauf si une fiche personnelle a déjà été associée dans ce navigateur.

Le [catalogue des SKU](../../serveur/imprimante/filament-profile-skus.json) reprend les variantes publiques des [fiches produit référencées](../../interface/js/filament-profiles-data.mjs). Les caractéristiques sont livrées avec Anycubic Cloud Page et consultables sans requête vers une base tierce. Lorsqu’un PDF constructeur a été vérifié, la fenêtre propose aussi **Fiche technique du fabricant (PDF)**. Pour le PLA Glow, la page produit et la fiche technique v3.0 présentent des plages distinctes pour le plateau et la vitesse. Les valeurs affichées suivent la page produit indiquée dans la fenêtre. La fiche Glow indique aussi la référence consultée sur [3D Filament Profiles](https://3dfilamentprofiles.com/filament/details/25687).

Dans **ACE et filaments → Catalogue Anycubic**, les fiches fabricant sont consultables même sans bobine chargée. Les profils communautaires sont liés à leur variante vérifiée, par exemple [PLA Basic noir](https://3dfilamentprofiles.com/filament/details/560), [PLA Basic brun](https://3dfilamentprofiles.com/filament/details/2830) et [PLA Marble White](https://3dfilamentprofiles.com/filament/details/15191).

Pour le PLA Basic, les plages du plateau (55–65 °C) et les propriétés thermiques et mécaniques suivent la fiche technique PLA v3.0. Les pages produit affichent encore un tableau de gamme plus ancien (plateau 50–80 °C, buse 200–210 °C), qui n’est pas repris. La masse de la bobine vide, 125 g, provient de l’Open Filament Database ; retirée d’une pesée, elle donne le filament restant (#450).

Les PDF du PLA Basic, du PLA Marble, de l’ABS, de l’ASA, du TPU 95A et du PETG ont été repérés dans l’[Open Filament Database](https://github.com/OpenFilamentCollective/open-filament-database/tree/5479c08da87dbe58684141bda464e90b3cf965c0/data/anycubic). Les valeurs des nouvelles fiches ont été vérifiées dans les PDF Anycubic. Les SKU ajoutés proviennent des variantes de bobines 1 kg des pages produit Anycubic. Le PDF du PETG translucide est commun au PETG.

## Préparer la fiche

1. Ouvrez la fiche technique de la bobine et relevez les valeurs applicables à sa référence exacte. Utilisez une adresse HTTPS publique sans paramètres d’accès.
2. Copiez l’exemple ci-dessous dans un fichier texte UTF-8 nommé `mon-filament.json`. Remplacez le nom, le lien et les valeurs par ceux de votre bobine. Supprimez les champs inconnus. Les nombres utilisent un point comme séparateur décimal.
3. Cliquez sur l’emplacement de la bobine. Dans **Créer sa fiche filament**, choisissez le fichier dans **Importer une fiche JSON**.
4. Vérifiez le nom et les valeurs affichées. Le prochain clic sur cet emplacement ouvre la fiche enregistrée dans ce navigateur. Gardez le fichier JSON pour le réimporter sur un autre appareil.

L’association tient compte de l’imprimante, du module ACE, de l’emplacement et des données d’identification visibles. Si vous remplacez une bobine par une autre qui a la même matière, la même couleur et le même état RFID, ces données seules ne permettent pas de distinguer les deux bobines.

```json
{
  "name": "Mon PLA Basic Refill Anycubic",
  "url": "https://store.anycubic.com/products/pla-basic-refill",
  "type": "Basic Refill",
  "density": 1.24,
  "nozzle": [190, 230],
  "bed": [55, 56],
  "drying": [45, 50],
  "hours": [6, 8],
  "speed": [50, 200],
  "flow": 12,
  "minNozzle": 0.2
}
```

| Champ | Valeur |
| --- | --- |
| `name`, `url` | Nom et lien source, obligatoires |
| `type` | Type de filament, facultatif |
| `density` | Densité en g/cm³ |
| `nozzle`, `bed`, `drying` | Températures minimale et maximale en °C |
| `hours` | Durée de séchage minimale et maximale en heures |
| `speed` | Vitesse d’impression minimale et maximale en mm/s |
| `flow` | Débit volumique maximal en mm³/s |
| `minNozzle` | Diamètre minimal de la buse en mm |

Pour une valeur unique dans un intervalle, saisissez deux fois le même nombre, par exemple `[50, 50]`. Les fiches sont consultatives. L’atelier conserve ses contrôles habituels pour les commandes d’impression et de séchage. Le [catalogue communautaire](https://3dfilamentprofiles.com/filaments/anycubic) permet de repérer une référence. Les fiches incluses dans l’atelier citent leur source fabricant.
