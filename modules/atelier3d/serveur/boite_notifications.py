# SPDX-License-Identifier: GPL-3.0-or-later
"""État de la boîte de notifications Anycubic (#227) : lecture, marquage et effacement.

Le module ne connaît ni le lecteur ni le client Cloud. Il reçoit :
- ``transport(chemin, corps)`` : coroutine qui envoie un POST JSON au Cloud et renvoie la réponse décodée ;
- ``lire_contexte()`` : identité courante du compte (par exemple génération de session et client).

Le contexte est relu avant et après chaque attente : une réponse arrivée après un changement de compte
n’alimente ni le cache, ni la table de clés, ni un résultat. ``vider()`` est appelé par la réinitialisation
de session du lecteur.
"""
import asyncio
import secrets
import time
import uuid

from messages_compte import (
    TableCles, compteurs_historique, confirmee, corps_mutation, non_lus_slicer, page as page_normalisee,
)

LISTE_SLICER = "/farm/message/list"
STATISTIQUES_SLICER = "/farm/message/statistics"
LISTE_HISTORIQUE = "/v2/message/getMessages"
COMPTEUR_HISTORIQUE = "/v2/message/getMessageCount"
CHEMINS = frozenset({LISTE_SLICER, STATISTIQUES_SLICER, LISTE_HISTORIQUE, COMPTEUR_HISTORIQUE,
                     "/farm/message/read", "/farm/message/bulkDelete", "/v2/message/setReadById", "/v2/message/delete"})
SAISIE = "EFFACER"
DUREE_CACHE = 30
DUREE_TICKET = 60
MAX_TICKETS = 16
MAX_PAGES = 250
INTERVALLE_ECRITURES = 3


class ContexteChange(Exception):
    """Le compte ou la session a changé pendant une attente."""


class BoiteNotifications:
    def __init__(self, transport, lire_contexte, *, horloge=time.monotonic, compteurs=True):
        self.transport = transport
        self.lire_contexte = lire_contexte
        self.horloge = horloge
        self.compteurs = compteurs
        self.verrou = asyncio.Lock()
        self.vider()

    def vider(self):
        self.cles = TableCles()
        self.cache = {}
        self.tickets = {}
        self.derniere_ecriture = float("-inf")

    async def _appeler(self, contexte, chemin, corps):
        if chemin not in CHEMINS:
            raise ValueError("Chemin hors contrat")
        if self.lire_contexte() != contexte:
            raise ContexteChange()
        reponse = await self.transport(chemin, corps)
        if self.lire_contexte() != contexte:
            raise ContexteChange()
        return reponse

    async def lire(self, numero, imprimantes=None):
        """Page ``numero`` (1 à 250) ; journal du slicer, repli sur le journal historique s’il est vide ou absent."""
        if type(numero) is not int or not 1 <= numero <= MAX_PAGES:
            raise ValueError("Page invalide")
        contexte = self.lire_contexte()
        if contexte is None:
            return {"etat": "selection_indisponible"}
        async with self.verrou:
            cache = self.cache.get(numero)
            if cache and cache[0] == contexte and cache[1] > self.horloge():
                return cache[2]
            try:
                resultat = await self._lire(contexte, numero, imprimantes)
            except ContexteChange:
                return {"etat": "selection_indisponible"}
            if len(self.cache) >= 10:
                self.cache.pop(next(iter(self.cache)))
            self.cache[numero] = (contexte, self.horloge() + DUREE_CACHE, resultat)
            return resultat

    async def _lire(self, contexte, numero, imprimantes):
        slicer = None
        try:
            reponse = await self._appeler(contexte, LISTE_SLICER, {
                "page": numero, "limit": 20, "status": -1, "aggregate_mode": 0, "update_status": 0, "keyword": ""})
            slicer = page_normalisee("slicer", reponse, numero, self.cles, imprimantes)
        except ContexteChange:
            raise
        except Exception:
            slicer = None
        if slicer is not None and (slicer["notifications"] or numero > 1):
            if self.compteurs:
                try:
                    statistiques = await self._appeler(contexte, STATISTIQUES_SLICER, {"aggregate_mode": 0})
                    slicer["non_lus"] = non_lus_slicer(statistiques)
                except ContexteChange:
                    raise
                except Exception:
                    slicer["non_lus"] = None
            return {"etat": "disponible", **slicer}
        try:
            reponse = await self._appeler(contexte, LISTE_HISTORIQUE, {"type": 1, "page": numero, "limit": 20})
            total = non_lus = None
            if self.compteurs:
                try:
                    total, non_lus = compteurs_historique(await self._appeler(contexte, COMPTEUR_HISTORIQUE, {}))
                except ContexteChange:
                    raise
                except Exception:
                    pass
            historique = page_normalisee("historique", reponse, numero, self.cles, imprimantes, non_lus, total)
        except ContexteChange:
            raise
        except Exception:
            if slicer is not None:
                return {"etat": "disponible", **slicer}
            return {"etat": "notifications_indisponibles"}
        return {"etat": "disponible", **historique}

    async def _ecrire(self, contexte, source, action, numeros, journal):
        """Envoie une mutation de compte ; renvoie ``acceptee``, ``rejetee`` ou ``incertaine``.

        Le journal historique marque une notification à la fois : une sélection y devient une suite d’envois
        arrêtée au premier échec, et un arrêt après un envoi accepté vaut ``partielle``.
        """
        lots = [[n] for n in numeros] if (source, action) == ("historique", "lire") else [numeros]
        evenement = {"id": str(uuid.uuid4()), "action": action + "-notifications",
                     "date": int(time.time() * 1000)}
        try:
            await asyncio.to_thread(journal.noter, {**evenement, "resultat": "en_cours"})
        except (OSError, ValueError):
            return "journal_indisponible"
        self.derniere_ecriture = self.horloge()
        acceptes = 0
        resultat = "acceptee"
        for lot in lots:
            chemin, corps = corps_mutation(source, action, lot)
            try:
                reponse = await self._appeler(contexte, chemin, corps)
            except ContexteChange:
                resultat = "incertaine"
                break
            except Exception:
                resultat = "incertaine"
                break
            if not confirmee(reponse):
                resultat = "rejetee"
                break
            acceptes += 1
        # Une réponse perdue ou un refus laisse l’état réel inconnu jusqu’à la prochaine lecture.
        self.cache.clear()
        if resultat == "acceptee" and action == "effacer":
            self.cles.oublier(source, numeros)
        try:
            await asyncio.to_thread(journal.noter, {
                **evenement, "resultat": "acceptee" if resultat == "acceptee" else
                "rejetee" if resultat == "rejetee" and acceptes == 0 else "incertaine"})
        except (OSError, ValueError):
            return "incertaine"
        if resultat != "acceptee" and acceptes:
            return "partielle"
        return resultat

    async def marquer_lues(self, cles, journal):
        contexte = self.lire_contexte()
        selection = self.cles.resoudre(cles)
        if contexte is None or selection is None:
            return "rejetee"
        if self.verrou.locked() or self.horloge() - self.derniere_ecriture < INTERVALLE_ECRITURES:
            return "occupee"
        async with self.verrou:
            source, numeros = selection
            return await self._ecrire(contexte, source, "lire", numeros, journal)

    def preparer_effacement(self, session, cles):
        """Demande liée à la session, au compte courant et à la sélection exacte ; jeton à usage unique."""
        contexte = self.lire_contexte()
        selection = self.cles.resoudre(cles)
        if not isinstance(session, str) or contexte is None or selection is None:
            raise ValueError("Sélection inconnue : actualisez la liste")
        maintenant = self.horloge()
        self.tickets = {j: t for j, t in self.tickets.items() if t[1] > maintenant}
        while len(self.tickets) >= MAX_TICKETS:
            self.tickets.pop(next(iter(self.tickets)))
        jeton = secrets.token_hex(16)
        self.tickets[jeton] = (session, maintenant + DUREE_TICKET, contexte, selection[0], tuple(selection[1]))
        return {"jeton": jeton, "nombre": len(selection[1])}

    async def confirmer_effacement(self, session, jeton, saisie, journal):
        if self.verrou.locked() or self.horloge() - self.derniere_ecriture < INTERVALLE_ECRITURES:
            return "occupee"
        ticket = self.tickets.pop(jeton, None) if isinstance(jeton, str) else None
        if (ticket is None or ticket[0] != session or ticket[1] <= self.horloge() or saisie != SAISIE
                or ticket[2] != self.lire_contexte()):
            return "rejetee"
        async with self.verrou:
            return await self._ecrire(ticket[2], ticket[3], "effacer", list(ticket[4]), journal)
