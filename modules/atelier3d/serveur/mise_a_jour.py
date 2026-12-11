"""État de mise à jour observé dans le détail Cloud. L’absence de signal reste inconnue."""
from notes_micrologiciel import version_propre
from releves import chiffre, objet


def progression(brut):
    fw = objet(brut)
    def actif(champ):
        return fw.get(champ) in (True, "1")
    if actif("is_downloading") or chiffre(fw.get("download_progress")) in range(1, 100):
        phase, champ = "telechargement", "download_progress"
    elif actif("is_updating") or chiffre(fw.get("update_progress")) in range(1, 100):
        phase, champ = "installation", "update_progress"
    else:
        phase, champ = "inconnue", ""
    pourcentage = chiffre(fw.get(champ))
    actuelle = version_propre(fw.get("firmware_version"))
    disponible = version_propre(fw.get("available_version"))
    return {"actuelle": actuelle, "disponible": disponible if disponible != actuelle else None,
            "phase": phase, "pourcentage": pourcentage if pourcentage in range(101) else None}


def appareils(detail):
    resultat = [{"appareil": "Kobra", **progression(detail.get("fw_version"))}]
    boites = detail.get("multi_color_box_version")
    for boite in (boites[:4] if isinstance(boites, list) else [boites]):
        index = chiffre(objet(boite).get("box_id"))
        if index in range(4):
            resultat.append({"appareil": f"ACE {index + 1}", **progression(boite)})
    return resultat


class SuiviVersions:
    def __init__(self):
        self.catalogue = []
        self.instant = None
        self.rapports = {}
        self.installations = {}

    def actualiser(self, detail, instant):
        self.catalogue = appareils(detail)
        for a in self.catalogue:
            nom = a["appareil"]
            if a["phase"] in ("installation", "telechargement"):
                self.installations.setdefault(nom, a["actuelle"])
            elif a["actuelle"] and self.installations.get(nom) and a["actuelle"] != self.installations[nom]:
                del self.installations[nom]
        self.instant = instant
        presents = {a["appareil"] for a in self.catalogue}
        self.rapports = {a: r for a, r in self.rapports.items() if a in presents}

    def observer(self, sujet, rapport, instant):
        if rapport.get("type") != "ota" or rapport.get("action") != "update":
            return
        segments = sujet.split("/")
        if segments == ["ota", "report"]:
            nom = "Kobra"
        elif (len(segments) == 4 and segments[:2] == ["ota", "multiColorBox"] and segments[3] == "report"
              and segments[2] in ("0", "1", "2", "3")):
            nom = f"ACE {int(segments[2]) + 1}"
        else:
            return
        if not any(a["appareil"] == nom for a in self.catalogue):
            return
        phase = {"start": "demarrage", "downloading": "telechargement", "updating": "installation",
                 "update-success": "terminee", "updateSuccessProcessed": "terminee"}.get(rapport.get("state"))
        if phase is None:
            return
        if phase == "terminee":
            self.installations.pop(nom, None)
        else:
            actuelle = next(a["actuelle"] for a in self.catalogue if a["appareil"] == nom)
            self.installations.setdefault(nom, actuelle)
        champ = {"telechargement": "progress", "installation": "current_progress"}.get(phase)
        pct = chiffre(objet(rapport.get("data")).get(champ))
        self.rapports[nom] = (instant, {"phase": phase, "pourcentage": pct if pct in range(101) else None})

    def mise_a_jour_en_cours(self):
        return bool(self.installations)

    def lire(self, instant):
        lignes = []
        for appareil in self.catalogue:
            phase = {"phase": "inconnue", "pourcentage": None}
            if self.instant is not None and 0 <= instant - self.instant < 150:
                phase = {}
            rapport = self.rapports.get(appareil["appareil"])
            if rapport and 0 <= instant - rapport[0] < 90:
                phase = rapport[1]
            lignes.append({**appareil, **phase})
        return lignes
