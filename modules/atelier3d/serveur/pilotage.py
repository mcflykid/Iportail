"""Transport fermé des ordres et vérification HTTPS avant transmission."""

import json

import aiohttp

from anycubic.http_transport import AnycubicHTTPUnauthorized, AnycubicRateLimited, ResolveurPublic
from anycubic_cloud_api.const.api_endpoints import API_ENDPOINT
from anycubic_cloud_api.models.http import AnycubicAPIEndpoint, HTTP_METHODS
from boite_notifications import CHEMINS as CHEMINS_MESSAGES
from consignes import enveloppe_eclairage, enveloppe_impression, enveloppe_repos, famille
from emplacement_ace import profil_admis
from filament_ace import ORDRES_FILAMENT, emplacement_admis
from relais_ace import ETATS_AVANT_RELAIS
from renommage import nom_imprimante
from sechage_ace import DUREE_MAX, DUREE_MIN, DUREE_MIN_AUTORISEE, ETATS_AVANT_SECHAGE, TEMPERATURE_C

HOTE = "cloud-universe.anycubic.com"
RACINE = f"https://{HOTE}/p/p/workbench/api"
TAILLE_MAX = 128 * 1024
ORDRES = {"pause": 2, "reprise": 3, "arreter": 4}
PHASES_PILOTABLES = {
    "pause": {"en_cours"},
    "reprise": {"en_pause"},
    "arreter": {"en_cours", "en_pause", "prechauffage", "nivellement"},
}

HISTORIQUE_DETAIL_CLOUD = AnycubicAPIEndpoint(HTTP_METHODS.GET, "/v5/project/printHistory/detail")
DOSSIERS_CLOUD = AnycubicAPIEndpoint(HTTP_METHODS.GET, "/v5/cloud-file/folder/list")
FICHIERS_DOSSIER_CLOUD = AnycubicAPIEndpoint(HTTP_METHODS.POST, "/work/index/userFiles")
TELECHARGEMENTS_CLOUD = AnycubicAPIEndpoint(HTTP_METHODS.POST, "/work/index/getDownloadUrls")
LECTURES_FICHIERS = {DOSSIERS_CLOUD: "GET", FICHIERS_DOSSIER_CLOUD: "POST", API_ENDPOINT.user_store: "POST",
                     API_ENDPOINT.project_gcode_info_fdm: "GET", API_ENDPOINT.printer_get_printers: "GET",
                     TELECHARGEMENTS_CLOUD: "POST"}

RENOMMER_FICHIER_CLOUD = AnycubicAPIEndpoint(HTTP_METHODS.POST, "/work/index/renameFile")
DEPLACER_FICHIER_CLOUD = AnycubicAPIEndpoint(HTTP_METHODS.POST, "/v5/cloud-file/item/move")
ECRITURES_STOCKAGE = {
    API_ENDPOINT.lock_storage_space, API_ENDPOINT.new_file_upload, API_ENDPOINT.unlock_storage_space,
    RENOMMER_FICHIER_CLOUD, DEPLACER_FICHIER_CLOUD, API_ENDPOINT.delete_cloud_file,
}

# Boîte de notifications du compte (#227) : la liste fermée des chemins vit dans boite_notifications.
MESSAGES_COMPTE = {chemin: AnycubicAPIEndpoint(HTTP_METHODS.POST, chemin) for chemin in CHEMINS_MESSAGES}


async def _requete_cloud(methode, endpoint, en_tetes, *, query=None, corps=None):
    autorises = {API_ENDPOINT.printer_info: "GET", API_ENDPOINT.send_order: "POST",
                 API_ENDPOINT.printer_update_name: "POST",
                 HISTORIQUE_DETAIL_CLOUD: "GET", **LECTURES_FICHIERS,
                 **dict.fromkeys(ECRITURES_STOCKAGE, "POST"), **dict.fromkeys(MESSAGES_COMPTE.values(), "POST")}
    if autorises.get(endpoint) != methode:
        raise ValueError("Requête de pilotage hors contrat")
    resolveur = ResolveurPublic(aiohttp.ThreadedResolver(), HOTE)
    try:
        connecteur = aiohttp.TCPConnector(resolver=resolveur, use_dns_cache=False)
        async with aiohttp.ClientSession(connector=connecteur, trust_env=False,
                                         timeout=aiohttp.ClientTimeout(total=10)) as client:
            async with client.request(methode, RACINE + endpoint.endpoint, params=query,
                                      json=corps, headers=en_tetes, allow_redirects=False) as rep:
                if rep.status == 401 and endpoint == HISTORIQUE_DETAIL_CLOUD:
                    raise AnycubicHTTPUnauthorized()
                if rep.status == 429:
                    raise AnycubicRateLimited.from_header(rep.headers.get("Retry-After"))
                if rep.status != 200:
                    raise ValueError("Réponse Cloud refusée")
                brut = bytearray()
                async for bloc in rep.content.iter_chunked(16 * 1024):
                    brut.extend(bloc)
                    if len(brut) > TAILLE_MAX:
                        raise ValueError("Réponse Cloud trop grande")
                return json.loads(brut)
    finally:
        await resolveur.close()


def identifiant(valeur):
    return type(valeur) is int and 1 <= valeur < 2**53


async def lire_details(en_tetes, imprimante):
    if not identifiant(imprimante):
        raise ValueError("Imprimante invalide")
    return await _requete_cloud("GET", API_ENDPOINT.printer_info, en_tetes, query={"id": str(imprimante)})


async def lire_fiche_cloud(en_tetes, tache):
    if not identifiant(tache):
        raise ValueError("Tâche invalide")
    return await _requete_cloud("GET", HISTORIQUE_DETAIL_CLOUD, en_tetes, query={"task_id": tache})


async def lire_stockage(en_tetes, endpoint, *, query=None, corps=None):
    methode = LECTURES_FICHIERS.get(endpoint)
    if not methode:
        raise ValueError("Lecture de stockage hors contrat")
    return await _requete_cloud(methode, endpoint, en_tetes, query=query, corps=corps)


async def modifier_stockage(en_tetes, endpoint, corps):
    if endpoint not in ECRITURES_STOCKAGE:
        raise ValueError("Écriture de stockage hors contrat")
    return await _requete_cloud("POST", endpoint, en_tetes, corps=corps)


async def transmettre_message(en_tetes, chemin, corps):
    endpoint = MESSAGES_COMPTE.get(chemin)
    if endpoint is None or not isinstance(corps, dict):
        raise ValueError("Message de compte hors contrat")
    return await _requete_cloud("POST", endpoint, en_tetes, corps=corps)


async def transmettre_commande(en_tetes, action, imprimante, tache):
    async def transport(corps):
        return await _requete_cloud("POST", API_ENDPOINT.send_order, en_tetes, corps=corps)

    return await envoyer_une_fois(transport, action, imprimante, tache)


async def envoyer_une_fois(transmettre, action, imprimante, tache):
    if not isinstance(action, str) or action not in ORDRES or not identifiant(imprimante) or not identifiant(tache):
        raise ValueError("Ordre ou cible invalide")
    corps = {"order_id": ORDRES[action], "printer_id": imprimante, "project_id": tache,
             "data": None, "ams_info": None, "settings": None}
    return await envoyer_valider(transmettre, corps)


async def transmettre_lancement(en_tetes, imprimante, fichier, correspondances):
    async def transport(corps):
        return await _requete_cloud("POST", API_ENDPOINT.send_order, en_tetes, corps=corps)
    return await envoyer_lancement(transport, imprimante, fichier, correspondances)


async def envoyer_lancement(transmettre, imprimante, fichier, correspondances):
    if not identifiant(imprimante) or not identifiant(fichier):
        raise ValueError("Cible d’impression invalide")
    corps = {
        "order_id": 1, "printer_id": imprimante, "project_id": 0, "settings": None,
        "data": {"filetype": 0, "file_key": "", "file_name": "",
                 "task_settings": {"ai_detect": 0, "camera_timelapse": 0},
                 "file_id": fichier, "hollow_param": None, "is_delete_file": 0, "matrix": "",
                 "project_type": 1, "punching_param": None, "slice_param": None, "slice_size": None,
                 "template_id": 0},
        "ams_info": {"ams_box_mapping": correspondances, "use_ams": True} if correspondances else None,
    }
    return await envoyer_valider(transmettre, corps)


async def transmettre_lancement_stockage(en_tetes, imprimante, source, fichier, correspondances):
    async def transport(corps):
        return await _requete_cloud("POST", API_ENDPOINT.send_order, en_tetes, corps=corps)
    return await envoyer_lancement_stockage(transport, imprimante, source, fichier, correspondances)


async def envoyer_lancement_stockage(transmettre, imprimante, source, fichier, correspondances):
    # Le catalogue du stockage utilise les mêmes fonctions de validation que le transport.
    from fichiers_imprimante import FichierImprimante, PROFONDEUR, format_lancement_stockage, segment_admis
    if (not identifiant(imprimante) or not isinstance(fichier, FichierImprimante)
            or not format_lancement_stockage(source, fichier.nom)
            or len(fichier.dossier) > PROFONDEUR or not all(segment_admis(segment) for segment in fichier.dossier)):
        raise ValueError("Fichier d’impression invalide")
    return await envoyer_valider(transmettre, {
        "order_id": 1, "printer_id": imprimante, "project_id": 0, "settings": None,
        "data": {"filetype": 1 if source == "interne" else 2, "file_key": "", "file_name": "",
                 "task_settings": {"ai_detect": 0, "camera_timelapse": 0},
                 "filename": fichier.nom, "filepath": "/" + "/".join(fichier.dossier)},
        "ams_info": {"ams_box_mapping": correspondances, "use_ams": True} if correspondances else None,
    })


async def transmettre_sechage(en_tetes, action, imprimante, temperature=TEMPERATURE_C, duree=DUREE_MIN):
    async def transport(corps):
        return await _requete_cloud("POST", API_ENDPOINT.send_order, en_tetes, corps=corps)
    return await envoyer_sechage(transport, action, imprimante, temperature, duree)


async def envoyer_sechage(transmettre, action, imprimante, temperature=TEMPERATURE_C, duree=DUREE_MIN):
    if not isinstance(action, str) or action not in ETATS_AVANT_SECHAGE or not identifiant(imprimante):
        raise ValueError("Ordre de séchage invalide")
    demarrer = action == "secher"
    if (type(temperature) is not int or temperature != TEMPERATURE_C or
            type(duree) is not int or not DUREE_MIN_AUTORISEE <= duree <= DUREE_MAX):
        raise ValueError("Réglages de séchage hors limites")
    sechage = {"status": int(demarrer), "remain_time": None,
               "target_temp": temperature if demarrer else 40, "duration": duree if demarrer else 0}
    return await envoyer_valider(transmettre, {
        "order_id": 1207, "printer_id": imprimante, "project_id": 0, "ams_info": None, "settings": None,
        "data": {"multi_color_box": [{"id": 0, "drying_status": sechage}]},
    })


async def transmettre_relais(en_tetes, action, imprimante):
    async def transport(corps):
        return await _requete_cloud("POST", API_ENDPOINT.send_order, en_tetes, corps=corps)
    return await envoyer_relais(transport, action, imprimante)


async def envoyer_relais(transmettre, action, imprimante):
    if not isinstance(action, str) or action not in ETATS_AVANT_RELAIS or not identifiant(imprimante):
        raise ValueError("Ordre de remplacement automatique invalide")
    return await envoyer_valider(transmettre, {
        "order_id": 1212, "printer_id": imprimante, "project_id": 0, "ams_info": None, "settings": None,
        "data": {"multi_color_box": [{"id": 0, "auto_feed": int(action == "activer-relais")}]},
    })


async def transmettre_emplacement(en_tetes, imprimante, choix):
    async def transport(corps):
        return await _requete_cloud("POST", API_ENDPOINT.send_order, en_tetes, corps=corps)
    return await envoyer_emplacement(transport, imprimante, choix)


async def envoyer_emplacement(transmettre, imprimante, choix):
    profil = profil_admis(choix)
    if not identifiant(imprimante) or not profil:
        raise ValueError("Ordre d’emplacement invalide")
    matiere, rgb = profil
    return await envoyer_valider(transmettre, {
        "order_id": 1211, "printer_id": imprimante, "project_id": 0, "ams_info": None, "settings": None,
        "data": {"multi_color_box": [{"id": 0, "slots": [{
            "index": choix["emplacement"] - 1, "type": matiere, "color": list(rgb),
        }]}]},
    })


async def transmettre_filament(en_tetes, action, imprimante, emplacement):
    async def transport(corps):
        return await _requete_cloud("POST", API_ENDPOINT.send_order, en_tetes, corps=corps)
    return await envoyer_filament(transport, action, imprimante, emplacement)


async def envoyer_filament(transmettre, action, imprimante, emplacement):
    if (not isinstance(action, str) or action not in ORDRES_FILAMENT
            or not identifiant(imprimante) or not emplacement_admis(emplacement)):
        raise ValueError("Ordre de filament invalide")
    trajet = {"type": ORDRES_FILAMENT[action], "slot_index": emplacement - 1 if action == "charger" else -1}
    return await envoyer_valider(transmettre, {
        "order_id": 1208, "printer_id": imprimante, "project_id": 0, "ams_info": None, "settings": None,
        "data": {"multi_color_box": [{"id": 0, "feed_status": trajet}]},
    })


async def transmettre_consigne(en_tetes, imprimante, tache, cible, valeur):
    async def transport(corps):
        return await _requete_cloud("POST", API_ENDPOINT.send_order, en_tetes, corps=corps)
    # L’éclairage ne dépend pas du projet : même ordre au repos et en impression.
    corps = (enveloppe_eclairage(imprimante, valeur) if famille(cible) == "eclairage"
             else enveloppe_repos(imprimante, cible, valeur) if tache is None
             else enveloppe_impression(imprimante, tache, cible, valeur))
    return await envoyer_valider(transport, corps)


async def transmettre_renommage(en_tetes, imprimante, nom):
    """Renomme l’imprimante dans le compte : acceptée, rejetée par le Cloud, ou incertaine."""
    if not identifiant(imprimante) or nom_imprimante(nom) != nom:
        raise ValueError("Renommage hors contrat")
    try:
        reponse = await _requete_cloud("POST", API_ENDPOINT.printer_update_name, en_tetes,
                                       corps={"id": str(imprimante), "name": nom})
    except AnycubicRateLimited:
        raise
    except Exception:
        return "incertaine"
    code = reponse.get("code") if isinstance(reponse, dict) else None
    if type(code) is not int:
        return "incertaine"
    return "acceptee" if code == 1 else "rejetee"


async def transmettre_camera(en_tetes, action, imprimante):
    async def transport(corps):
        return await _requete_cloud("POST", API_ENDPOINT.send_order, en_tetes, corps=corps)
    return await envoyer_camera(transport, action, imprimante)


async def transmettre_lecture_ia(en_tetes, imprimante):
    if not identifiant(imprimante):
        raise ValueError("Imprimante invalide")
    return await _requete_cloud("POST", API_ENDPOINT.send_order, en_tetes,
                                corps={"order_id": 1242, "printer_id": imprimante, "project_id": 0})


async def transmettre_sonde(en_tetes, imprimante):
    """Lecture de l’éclairage (ordre 1232, sans effet sur la machine) : la réponse ne revient que par MQTT (#807)."""
    if not identifiant(imprimante):
        raise ValueError("Imprimante invalide")
    return await _requete_cloud("POST", API_ENDPOINT.send_order, en_tetes,
                                corps={"order_id": 1232, "printer_id": imprimante, "project_id": 0})


async def transmettre_stockage_imprimante(en_tetes, ordre):
    if ordre.get("order_id") not in (101, 102, 103, 104, 1239) or not identifiant(ordre.get("printer_id")):
        raise ValueError("Ordre de stockage hors contrat")
    return await _requete_cloud("POST", API_ENDPOINT.send_order, en_tetes, corps=ordre)


async def envoyer_camera(transmettre, action, imprimante):
    codes = {"ouvrir": 1001, "fermer": 1002}
    if not isinstance(action, str) or action not in codes or not identifiant(imprimante):
        raise ValueError("Ordre caméra hors contrat")
    corps = {"order_id": codes[action], "printer_id": imprimante}
    if action == "ouvrir":
        corps["shengwang_rtc_support"] = True
    return await transmettre(corps)


async def envoyer_valider(transmettre, corps):
    try:
        reponse = await transmettre(corps)
    except AnycubicRateLimited:
        raise
    except Exception:
        return "incertaine"
    if not isinstance(reponse, dict):
        return "incertaine"
    code = reponse.get("code")
    donnees = reponse.get("data")
    msg = donnees.get("msgid") if isinstance(donnees, dict) else None
    if type(code) is int and code == 1 and isinstance(msg, str) and 0 < len(msg) <= 128:
        return "acceptee"
    return "incertaine"


async def transmettre_axes(entetes, ordre):
    if ordre.get("order_id") not in (201, 1213) or not identifiant(ordre.get("printer_id")):
        raise ValueError("Ordre d’axe hors contrat")
    return await _requete_cloud("POST", API_ENDPOINT.send_order, entetes, corps=ordre)
