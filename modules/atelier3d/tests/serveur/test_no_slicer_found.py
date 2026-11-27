"""Reconnaissance du refus « No slicer found » dans la réponse d’un seul ordre (#492)."""

import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock

from anycubic.cloud_functions import CloudAPIFunctions
from anycubic.exceptions import AnycubicOrderRefused, AnycubicSlicerNotReady
from anycubic_cloud_api.exceptions.exceptions import AnycubicAPIError

ORDER = SimpleNamespace(order_request_data={"order_id": 1, "printer_id": 7})


def api_replying(reply):
    """Doublure du transport HTTP qui renvoie toujours la même réponse."""
    return SimpleNamespace(_fetch_api_resp=AsyncMock(return_value=reply))


class NoSlicerFoundTests(unittest.IsolatedAsyncioTestCase):
    """La lecture de la réponse distingue le refus des autres résultats."""

    async def test_refusal_is_identified_and_sent_once(self):
        """Une seule demande au cloud ; le type d'erreur suffit à reconnaître le refus."""
        api = api_replying({"code": 0, "data": None, "msg": "No slicer found"})
        with self.assertRaises(AnycubicSlicerNotReady) as error:
            await CloudAPIFunctions._send_anycubic_order(api, ORDER)
        self.assertIsInstance(error.exception, AnycubicAPIError)
        self.assertNotIsInstance(error.exception, AnycubicOrderRefused)
        self.assertEqual(api._fetch_api_resp.await_count, 1)
        self.assertEqual(
            str(error.exception),
            "Error sending order to Anycubic Cloud, is the printer online? "
            "Message: No slicer found",
        )

    async def test_other_messages_keep_the_generic_error(self):
        """Une phrase voisine ou absente n'est pas prise pour ce refus."""
        for msg in ("No slicer found yet", "no slicer", None, "Device busy, operation unavailable"):
            with self.subTest(msg=msg):
                api = api_replying({"code": 0, "data": None, "msg": msg})
                with self.assertRaises(AnycubicAPIError) as error:
                    await CloudAPIFunctions._send_anycubic_order(api, ORDER)
                self.assertNotIsInstance(error.exception, AnycubicSlicerNotReady)

    async def test_machine_code_still_wins(self):
        """Un code constructeur valide reste un refus codé, quel que soit le texte."""
        for message in ("No slicer found", "No file found"):
            with self.subTest(message=message):
                api = api_replying({"code": 10113, "data": None, "msg": message})
                with self.assertRaises(AnycubicOrderRefused):
                    await CloudAPIFunctions._send_anycubic_order(api, ORDER)
                api._fetch_api_resp.assert_awaited_once()

    async def test_acknowledgement_takes_priority_over_refusal_text(self):
        """Un accusé avec ce texte reste une acceptation Cloud."""
        api = api_replying(
            {"code": 1, "data": {"msgid": "fixture-order"}, "msg": "No slicer found"}
        )
        self.assertEqual(await CloudAPIFunctions._send_anycubic_order(api, ORDER), "fixture-order")
        api._fetch_api_resp.assert_awaited_once()


if __name__ == "__main__":
    unittest.main()
