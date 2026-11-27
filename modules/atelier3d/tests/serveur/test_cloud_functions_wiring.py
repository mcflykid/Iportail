"""L’API de l’atelier appelle nos versions des ordres, de la caméra et des lancements, et non celles de la bibliothèque amont (#536, lot 7)."""

import unittest

from anycubic.cloud_functions import CloudAPIFunctions
from anycubic_cloud_api.api.functions import AnycubicAPIFunctions
from imprimante.printer_engine import CloudPageAPI

MOVED = (
    "fetch_project_gcode_info_fdm",
    "get_camera_session",
    "_send_order_print_local_file",
    "multi_color_box_drying_stop",
    "anycubic_full_available_printer_list",
    "list_printers_status",
    "list_my_printers",
    "printer_info_for_id",
    "list_all_projects",
    "read_gcode_file",
    "upload_file_to_cloud",
    "print_with_cloud_file_id",
    "print_with_cloud_gcode_id",
    "print_and_upload_no_cloud_save",
)


class CloudFunctionsWiringTest(unittest.TestCase):
    def test_workshop_versions_come_before_the_library(self):
        mro = CloudPageAPI.__mro__
        self.assertLess(mro.index(CloudAPIFunctions), mro.index(AnycubicAPIFunctions))
        for name in MOVED:
            with self.subTest(name=name):
                self.assertIs(getattr(CloudPageAPI, name), getattr(CloudAPIFunctions, name))
                self.assertIsNot(getattr(CloudPageAPI, name), getattr(AnycubicAPIFunctions, name))

    def test_order_sending_reaches_workshop_version(self):
        """CloudPageAPI garde sa propre surcharge ; la suivante dans l’ordre est la nôtre."""
        mro = CloudPageAPI.__mro__
        after_engine = next(cls for cls in mro[1:] if "_send_anycubic_order" in cls.__dict__)
        self.assertIs(after_engine, CloudAPIFunctions)


if __name__ == "__main__":
    unittest.main()
