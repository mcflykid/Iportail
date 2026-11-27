"""Le mode intégré garde des confirmations explicites liées à la session privée."""
import asyncio
import json
import os
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from atelier.web_host import INTEGRATED_TICKETS, consume_action_ticket, reauthenticate


class Body:
    def __init__(self, value):
        self.value = value.encode()

    async def readexactly(self, size):
        return self.value


class IntegratedActionTests(unittest.TestCase):
    def test_ticket_requires_portal_session_action_printer_expiry_and_single_use(self):
        session_a = "a" * 64
        session_b = "b" * 64
        app = {INTEGRATED_TICKETS: {}}
        headers = {"X-Printer-Key": "printer-a", "X-Iportail-Session": session_a}
        request = SimpleNamespace(
            content_type="application/json",
            content=Body(json.dumps({"action": "firmware"})),
            app=app,
            headers=headers,
        )

        with patch.dict(os.environ, {"ATELIER3D_INTEGRE": "1"}):
            issued = asyncio.run(reauthenticate(request))
            token = json.loads(issued.text)["confirmation"]
            wrong_session = SimpleNamespace(headers={"X-Iportail-Session": session_b}, app=app, get=lambda key: "printer-a")
            same_session = SimpleNamespace(headers={"X-Iportail-Session": session_a}, app=app, get=lambda key: "printer-a")
            self.assertFalse(consume_action_ticket(wrong_session, "firmware", token))
            self.assertFalse(consume_action_ticket(same_session, "factory-reset", token))
            self.assertTrue(consume_action_ticket(same_session, "firmware", token))
            self.assertFalse(consume_action_ticket(same_session, "firmware", token))

    def test_integrated_ticket_issuance_requires_valid_action_printer_and_session(self):
        for headers, action in [
            ({"X-Printer-Key": "printer-a"}, "firmware"),
            ({"X-Printer-Key": "", "X-Iportail-Session": "a" * 64}, "firmware"),
            ({"X-Printer-Key": "printer-a", "X-Iportail-Session": "a" * 64}, "unlisted"),
        ]:
            request = SimpleNamespace(
                content_type="application/json",
                content=Body(json.dumps({"action": action})),
                app={INTEGRATED_TICKETS: {}},
                headers=headers,
            )
            with patch.dict(os.environ, {"ATELIER3D_INTEGRE": "1"}):
                response = asyncio.run(reauthenticate(request))
            self.assertEqual(response.status, 400)

    def test_integrated_ticket_expires_after_two_minutes(self):
        app = {INTEGRATED_TICKETS: {}}
        request = SimpleNamespace(
            content_type="application/json",
            content=Body(json.dumps({"action": "factory-reset"})),
            app=app,
            headers={"X-Printer-Key": "printer-a", "X-Iportail-Session": "a" * 64},
        )
        with patch.dict(os.environ, {"ATELIER3D_INTEGRE": "1"}), patch(
            "atelier.web_host.time.monotonic", return_value=100
        ):
            issued = asyncio.run(reauthenticate(request))
        token = json.loads(issued.text)["confirmation"]
        same_session = SimpleNamespace(
            headers={"X-Iportail-Session": "a" * 64}, app=app, get=lambda key: "printer-a"
        )
        with patch.dict(os.environ, {"ATELIER3D_INTEGRE": "1"}), patch(
            "atelier.web_host.time.monotonic", return_value=221
        ):
            self.assertFalse(consume_action_ticket(same_session, "factory-reset", token))


if __name__ == "__main__":
    unittest.main()
