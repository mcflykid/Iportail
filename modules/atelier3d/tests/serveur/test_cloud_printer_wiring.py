"""Les imprimantes lues dans le cloud sont bien des imprimantes de l’atelier, et non celles de la bibliothèque amont (#536, lot 5b)."""

import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from anycubic.printer import CloudPrinter
from anycubic.cloud_functions import CloudAPIFunctions


def fake_api(data):
    """API fictive : seule la réponse HTTP est simulée."""
    return SimpleNamespace(_fetch_api_resp=AsyncMock(return_value={"data": data}))


class CloudPrinterWiringTest(unittest.IsolatedAsyncioTestCase):
    async def test_model_catalogue_builds_workshop_printers(self):
        api = fake_api({"printer_type": [{"id": 1}]})
        printer = object()
        with patch.object(CloudPrinter, "from_basic_json", return_value=printer) as build:
            result = await CloudAPIFunctions.anycubic_full_available_printer_list(api)

        self.assertEqual(result, [printer])
        build.assert_called_once_with(api, {"id": 1})

    async def test_status_list_builds_workshop_printers(self):
        api = fake_api([{"id": 2}])
        printer = object()
        with patch.object(CloudPrinter, "from_status_json", return_value=printer) as build:
            result = await CloudAPIFunctions.list_printers_status(api)

        self.assertEqual(result, [printer])
        build.assert_called_once_with(api, {"id": 2})

    async def test_account_printers_build_workshop_printers(self):
        api = fake_api([{"id": 3}])
        printer = object()
        with patch.object(CloudPrinter, "from_status_json", return_value=printer) as build:
            result = await CloudAPIFunctions.list_my_printers(api)

        self.assertEqual(result, [printer])
        build.assert_called_once_with(api, {"id": 3}, ignore_init_errors=False)

    async def test_printer_info_builds_workshop_printer(self):
        api = fake_api({"id": 4})
        printer = object()
        with patch.object(CloudPrinter, "from_info_json", return_value=printer) as build:
            result = await CloudAPIFunctions.printer_info_for_id(api, 4)

        self.assertIs(result, printer)
        build.assert_called_once_with(api, {"id": 4}, ignore_init_errors=False)


if __name__ == "__main__":
    unittest.main()
