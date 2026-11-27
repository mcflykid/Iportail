"""Les boîtes ACE, bobines et séchages lus dans les rapports sont bien ceux de l’atelier, et non ceux de la bibliothèque amont (#536, lot 5d)."""

import unittest
from unittest.mock import Mock

from anycubic.printer import CloudPrinter
from anycubic.printer_properties import CloudDryingStatus, CloudMultiColorBox, CloudSpoolInfo


def box_report(box_id=0, slot_index=0):
    """Rapport fictif d’une boîte ACE avec une bobine et un séchage en cours."""
    return {
        "id": box_id,
        "status": 1,
        "model_id": 1,
        "auto_feed": 0,
        "loaded_slot": 0,
        "temp": 35,
        "drying_status": {"status": 1, "target_temp": 45, "duration": 240, "remain_time": 120},
        "slots": [
            {
                "index": slot_index,
                "sku": "SKU-FICTIF",
                "type": "PLA",
                "color": [0, 0, 255],
                "status": 5,
                "edit_status": 0,
            }
        ],
    }


class CloudBoxWiringTest(unittest.TestCase):
    def setUp(self):
        """Vrai modèle d’imprimante, transport neutralisé."""
        self.printer = CloudPrinter(
            api_parent=Mock(),
            machine_type=20025,
            machine_name="Anycubic Kobra S1",
            id=1,
            device_status=1,
            ignore_init_errors=True,
        )

    def assert_workshop_box(self, box):
        self.assertIsInstance(box, CloudMultiColorBox)
        self.assertTrue(box.slots)
        for spool in box.slots:
            self.assertIsInstance(spool, CloudSpoolInfo)
        self.assertIsInstance(box.drying_status, CloudDryingStatus)

    def test_reported_boxes_are_workshop_boxes(self):
        self.printer._set_multi_color_box([box_report(0), box_report(1)])

        self.assertEqual(len(self.printer.multi_color_box), 2)
        for box in self.printer.multi_color_box:
            self.assert_workshop_box(box)

    def test_partial_box_report_keeps_workshop_boxes(self):
        self.printer._set_multi_color_box([box_report(0), box_report(1)])
        self.printer._set_multi_color_box(box_report(1))

        for box in self.printer.multi_color_box:
            self.assert_workshop_box(box)

    def test_partial_slot_report_builds_workshop_spools(self):
        self.printer._set_multi_color_box(box_report(0))
        box = self.printer.multi_color_box[0]
        box.update_slots_with_mqtt_data([box_report(0, slot_index=2)["slots"][0]])

        self.assertEqual([spool.index for spool in box.slots], [0, 2])
        for spool in box.slots:
            self.assertIsInstance(spool, CloudSpoolInfo)
            self.assertTrue(spool.rfid)


if __name__ == "__main__":
    unittest.main()
