#!/usr/bin/env python3
"""Régénère les verrous des roues Python des modules (CPython 3.14, Alpine 3.24).

uv résout les versions pour chaque architecture musl, en gardant les versions
déjà verrouillées sauf pour les paquets passés à --maj. L'outil choisit ensuite
la roue musllinux de chaque paquet dans l'API JSON de PyPI, la télécharge,
contrôle l'empreinte annoncée et écrit une seule empreinte par paquet.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
from urllib.parse import quote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

RACINE = Path(__file__).resolve().parent.parent
ARCHITECTURES = ('aarch64', 'x86_64')
PYTHON = (3, 14)
MUSL = 2  # Alpine 3.24 fournit musl 1.2 : musllinux_1_2, 1_1 et 1_0.
MODULES = {
    'appletv': 'modules/appletv/requirements.txt',
    'atelier3d': 'modules/atelier3d/serveur/requirements.txt',
    'playstation': 'modules/playstation/requirements.txt',
}
HOTES = {'pypi.org', 'files.pythonhosted.org'}
TAILLE_MAX = 64 * 1024 * 1024
NOM = re.compile(r'[a-z0-9][a-z0-9._-]*')


class RedirectionRefusee(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ValueError(f'Redirection refusée : {req.full_url}')


OUVREUR = build_opener(RedirectionRefusee)
TELECHARGES = {}


def lire(url):
    adresse = urlsplit(url)
    if adresse.scheme != 'https' or adresse.hostname not in HOTES or adresse.port:
        raise ValueError(f'Adresse PyPI refusée : {url}')
    requete = Request(url, headers={'User-Agent': 'regenerer-verrous-python'})
    with OUVREUR.open(requete, timeout=60) as reponse:
        if reponse.geturl() != url:
            raise ValueError(f'Redirection refusée : {url}')
        contenu = reponse.read(TAILLE_MAX + 1)
    if len(contenu) > TAILLE_MAX:
        raise ValueError(f'Fichier trop volumineux : {url}')
    return contenu


def etiquettes(architecture):
    """Étiquettes acceptées par pip, de la plus précise à la plus générale."""
    majeur, mineur = PYTHON
    cp = f'cp{majeur}{mineur}'
    plateformes = [f'musllinux_1_{m}_{architecture}' for m in range(MUSL, -1, -1)]
    ordre = [(cp, abi, p) for abi in (cp, 'abi3', 'none') for p in plateformes]
    ordre += [(f'cp{majeur}{v}', 'abi3', p) for v in range(mineur - 1, 1, -1) for p in plateformes]
    versions = [f'py{majeur}{mineur}', f'py{majeur}'] + [f'py{majeur}{v}' for v in range(mineur - 1, -1, -1)]
    ordre += [(py, 'none', p) for py in versions for p in plateformes]
    ordre += [(cp, 'none', 'any')] + [(py, 'none', 'any') for py in versions]
    return {etiquette: rang for rang, etiquette in enumerate(ordre)}


def rang_roue(nom_fichier, rangs):
    morceaux = nom_fichier[:-len('.whl')].split('-')
    if not nom_fichier.endswith('.whl') or len(morceaux) not in (5, 6):
        return None
    pys, abis, plateformes = (morceau.split('.') for morceau in morceaux[-3:])
    trouves = [rangs[(py, abi, p)] for py in pys for abi in abis for p in plateformes if (py, abi, p) in rangs]
    return min(trouves, default=None)


def choisir_roue(nom, version, architecture):
    if not NOM.fullmatch(nom) or not NOM.fullmatch(version):
        raise ValueError(f'Nom ou version invalide : {nom}=={version}')
    fiche = json.loads(lire(f'https://pypi.org/pypi/{quote(nom)}/{quote(version)}/json'))
    if fiche.get('vulnerabilities'):
        avis = ', '.join(v.get('id', '?') for v in fiche['vulnerabilities'])
        raise ValueError(f'{nom}=={version} a des avis de sécurité connus : {avis}')
    rangs = etiquettes(architecture)
    candidats = []
    for fichier in fiche['urls']:
        rang = rang_roue(fichier['filename'], rangs)
        if fichier['packagetype'] == 'bdist_wheel' and not fichier.get('yanked') and rang is not None:
            candidats.append((rang, fichier['filename'], fichier))
    if not candidats:
        raise ValueError(f'Aucune roue musllinux pour {nom}=={version} ({architecture})')
    return min(candidats)[2]


def empreinte_verifiee(fichier):
    url, attendue = fichier['url'], fichier['digests']['sha256']
    if url not in TELECHARGES:
        contenu = lire(url)
        if len(contenu) != fichier['size']:
            raise ValueError(f'Taille inattendue pour {fichier["filename"]}')
        TELECHARGES[url] = hashlib.sha256(contenu).hexdigest()
    if TELECHARGES[url] != attendue:
        raise ValueError(f'Empreinte différente de celle annoncée pour {fichier["filename"]}')
    return attendue


def resoudre(module, architecture, mises_a_jour):
    verrou = RACINE / 'modules' / module / f'requirements-{architecture}.lock'
    with tempfile.TemporaryDirectory() as dossier:
        sortie = Path(dossier) / 'resolution.txt'
        if verrou.exists():  # uv garde les versions déjà verrouillées quand c'est possible.
            shutil.copyfile(verrou, sortie)
        commande = [
            'uv', 'pip', 'compile', str(RACINE / MODULES[module]), '--no-config', '--quiet',
            '--python-version', '.'.join(map(str, PYTHON)),
            '--python-platform', f'{architecture}-unknown-linux-musl',
            '--only-binary', ':all:', '--default-index', 'https://pypi.org/simple',
            '--no-header', '--no-annotate', '--output-file', str(sortie),
        ]
        for paquet in mises_a_jour:
            commande += ['--upgrade-package', paquet]
        environnement = {cle: valeur for cle, valeur in os.environ.items() if not cle.startswith(('UV_', 'PIP_'))}
        subprocess.run([shutil.which('uv'), *commande[1:]], check=True, env=environnement)
        lignes = sortie.read_text(encoding='utf8').splitlines()
    epingles = [ligne.strip() for ligne in lignes if ligne.strip() and not ligne.lstrip().startswith(('#', '--'))]
    if not all(re.fullmatch(r'[a-z0-9._-]+==[A-Za-z0-9.+!_-]+', e) for e in epingles):
        raise ValueError(f'Sortie de uv inattendue pour {module} ({architecture})')
    return [e.split('==') for e in epingles]


def verrouiller(module, architecture, mises_a_jour):
    lignes = [f'# Roues PyPI pour CPython 3.14 sur Alpine 3.24 ({architecture}).']
    for nom, version in sorted(resoudre(module, architecture, mises_a_jour), key=lambda e: '=='.join(e)):
        empreinte = empreinte_verifiee(choisir_roue(nom, version, architecture))
        lignes += [f'{nom}=={version} \\', f'    --hash=sha256:{empreinte}']
    return '\n'.join(lignes) + '\n'


def main():
    options = argparse.ArgumentParser(description=__doc__)
    options.add_argument('modules', nargs='*', metavar='MODULE', help=f'parmi {", ".join(MODULES)} ; par défaut, tous')
    options.add_argument('--maj', action='append', default=[], metavar='PAQUET',
                         help='paquet à monter à sa dernière version compatible (répétable)')
    arguments = options.parse_args()
    inconnus = set(arguments.modules) - set(MODULES)
    if inconnus:
        options.error(f'module inconnu : {", ".join(sorted(inconnus))}')
    if not shutil.which('uv'):
        raise SystemExit('uv est nécessaire : https://docs.astral.sh/uv/')
    for module in arguments.modules or MODULES:
        # Tout est calculé avant d'écrire : une erreur laisse les verrous intacts.
        verrous = {arch: verrouiller(module, arch, arguments.maj) for arch in ARCHITECTURES}
        for architecture, texte in verrous.items():
            fichier = RACINE / 'modules' / module / f'requirements-{architecture}.lock'
            temporaire = fichier.with_suffix('.tmp')
            temporaire.write_text(texte, encoding='utf8')
            temporaire.replace(fichier)
            print(f'{module} ({architecture}) : {texte.count("--hash=")} roues verrouillées')


if __name__ == '__main__':
    main()
