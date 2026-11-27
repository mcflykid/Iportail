"""Lit les métadonnées d'une seule Apple TV déjà appairée, sans la réveiller."""
import asyncio
import ipaddress
import json
import logging
import sys

import pyatv
from pyatv.const import Protocol, FeatureName, FeatureState


async def relever(config):
    adresse = ipaddress.ip_address(config["adresse"])
    boucle = asyncio.get_running_loop()
    appareils = await pyatv.scan(boucle, hosts=[str(adresse)], timeout=2)
    appareil = next((a for a in appareils if a.address == adresse), None)
    if appareil is None:
        return {}
    for nom, protocole in (("airplay", Protocol.AirPlay), ("companion", Protocol.Companion)):
        if config.get(nom) and appareil.get_service(protocole):
            appareil.set_credentials(protocole, config[nom])
    tv = await pyatv.connect(appareil, boucle)
    try:
        lecture = await tv.metadata.playing()
        app = None
        if tv.features.get_feature(FeatureName.App).state == FeatureState.Available:
            app = tv.metadata.app
        return {"titre": lecture.title, "app": app.name if app else None,
                "lecture": lecture.device_state.name, "alimentation": tv.power.power_state.name}
    finally:
        await asyncio.gather(*tv.close(), return_exceptions=True)


if __name__ == "__main__":
    logging.disable(logging.CRITICAL)
    try:
        print(json.dumps(asyncio.run(asyncio.wait_for(relever(json.load(sys.stdin)), 8))))
    except Exception:
        print("{}")
