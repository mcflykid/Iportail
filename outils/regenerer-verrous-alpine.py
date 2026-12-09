#!/usr/bin/env python3
"""Régénère les verrous APK des modules Python depuis les deux index Alpine."""
import argparse
import hashlib
import io
from pathlib import Path
import re
import tarfile
from urllib.request import urlopen

MIROIR = 'https://dl-cdn.alpinelinux.org/alpine/v3.24'
ARCHITECTURES = ('aarch64', 'x86_64')
MODULES = {
    'playstation': ('python3', 'py3-pip'),
    'appletv': ('python3', 'py3-pip', 'libffi'),
    'atelier3d': ('python3', 'py3-pip', 'libffi', 'libstdc++', 'openssl'),
    'camera': ('ffmpeg', 'openssl'),
    'smart': ('smartmontools',),
}


def lire_officiel(url):
    with urlopen(url, timeout=60) as reponse:
        if reponse.geturl() != url:
            raise ValueError('Redirection du miroir Alpine refusée')
        maximum = 64 * 1024 * 1024
        contenu = reponse.read(maximum + 1)
    if len(contenu) > maximum:
        raise ValueError('Fichier Alpine trop volumineux')
    return contenu


def lire_index(architecture):
    paquets, virtuels = {}, {}
    for canal in ('main', 'community'):
        index = lire_officiel(f'{MIROIR}/{canal}/{architecture}/APKINDEX.tar.gz')
        with tarfile.open(fileobj=io.BytesIO(index), mode='r:gz') as archive:
            entree = archive.getmember('APKINDEX')
            if not entree.isfile() or entree.size > 64 * 1024 * 1024:
                raise ValueError('Index Alpine inattendu')
            with archive.extractfile(entree) as flux:
                texte = flux.read().decode('utf8')
        for bloc in texte.split('\n\n'):
            fiche = dict(ligne.split(':', 1) for ligne in bloc.splitlines() if ':' in ligne)
            if 'P' not in fiche:
                continue
            fiche['canal'] = canal
            paquets.setdefault(fiche['P'], fiche)
            for fourni in fiche.get('p', '').split():
                virtuels.setdefault(fourni.split('=', 1)[0], []).append(fiche)
    return paquets, virtuels


def lister_paquets(architecture):
    paquets, virtuels = lire_index(architecture)
    utilises = {}
    for module, initial in MODULES.items():
        deja = set()

        def ajouter(dependance):
            nom = re.split(r'[<>=~]', dependance, maxsplit=1)[0]
            if nom == '/bin/sh':  # Déjà fourni par BusyBox dans node:24-alpine3.24.
                return
            if nom.startswith('!'):
                return
            candidats = [paquets[nom]] if nom in paquets else virtuels.get(nom, [])
            if len(candidats) != 1:
                raise ValueError(f'Fournisseur APK manquant ou ambigu pour {nom} ({architecture})')
            paquet, = candidats
            nom_paquet, version = paquet['P'], paquet['V']
            if dependance.startswith(nom + '=') and nom == nom_paquet and dependance != f'{nom}={version}':
                raise ValueError(f'Version exacte APK indisponible pour {nom} ({architecture})')
            if nom_paquet in deja:
                return
            deja.add(nom_paquet)
            _, usages = utilises.setdefault(nom_paquet, (paquet, []))
            usages.append(module)
            for enfant in paquet.get('D', '').split():
                ajouter(enfant)

        for paquet in initial:
            ajouter(paquet)
    return utilises


def verrouiller(architecture):
    lignes = []
    for nom, (paquet, modules) in sorted(lister_paquets(architecture).items()):
        canal = paquet['canal']
        fichier = f'{nom}-{paquet["V"]}.apk'
        if not re.fullmatch(r'[A-Za-z0-9._+-]+\.apk', fichier):
            raise ValueError('Nom APK invalide dans l’index Alpine')
        contenu = lire_officiel(f'{MIROIR}/{canal}/{architecture}/{fichier}')
        lignes.append(f'{hashlib.sha256(contenu).hexdigest()} {canal} {fichier} {",".join(modules)}')
    return '\n'.join(lignes) + '\n'


def main():
    options = argparse.ArgumentParser(description=__doc__)
    options.add_argument('--sortie', type=Path, default=Path(__file__).with_name('verrous'))
    sortie = options.parse_args().sortie
    verrous = {arch: verrouiller(arch) for arch in ARCHITECTURES}
    sortie.mkdir(parents=True, exist_ok=True)
    for architecture, texte in verrous.items():
        fichier = sortie / f'alpine-{architecture}.lock'
        temporaire = fichier.with_suffix('.tmp')
        temporaire.write_text(texte, encoding='utf8')
        temporaire.replace(fichier)
        print(f'{architecture} : {len(texte.splitlines())} APK verrouillés')


if __name__ == '__main__':
    main()
