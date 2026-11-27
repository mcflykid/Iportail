"""Imprimante propre à l’atelier : rapports MQTT, mesures récentes, séchage, fichiers et lancement, hors de la bibliothèque amont."""

from __future__ import annotations

import math
from collections.abc import Mapping
from time import monotonic
from typing import TYPE_CHECKING, Any

from anycubic.exceptions import AnycubicMQTTUnknownType
from anycubic.printer_properties import CloudMultiColorBox
from anycubic.project import _reported_int
from anycubic_cloud_api.const.enums import (
    AnycubicPrintStatus,
)
from anycubic.consumable import plain_data
from anycubic_cloud_api.data_models.consumable import AnycubicConsumableData
from anycubic_cloud_api.data_models.printer import AnycubicPrinter
from anycubic_cloud_api.data_models.printer_properties import (
    AnycubicMachineFirmwareInfo,
    AnycubicMultiColorBox,
)
from anycubic_cloud_api.exceptions.error_strings import (
    ErrorsDataParsing,
    ErrorsGeneral,
    ErrorsMQTTUpdate,
)
from anycubic_cloud_api.exceptions.exceptions import (
    AnycubicAPIError,
    AnycubicDataParsingError,
    AnycubicMQTTUnhandledData,
    AnycubicMQTTUnknownUpdate,
)
from anycubic_cloud_api.helpers.helpers import (
    get_part_from_mqtt_topic,
)

if TYPE_CHECKING:
    from anycubic_cloud_api.data_models.print_response import AnycubicPrintResponse
    from anycubic_cloud_api.data_models.printer_properties import (
        AnycubicDryingStatus,
        AnycubicMaterialMapping,
    )


class _UnreportedBoxFirmware:
    """Case sans rapport. Les accesseurs amont peuvent lire ses valeurs avant le premier relevé."""

    __slots__ = ()
    firmware_version = available_version = total_progress = update_available = is_updating = None


_UNREPORTED = _UnreportedBoxFirmware()


def firmware_report(report: object) -> AnycubicMachineFirmwareInfo | None:
    """Lit un rapport entier avant de toucher au modèle utilisé par le suivi MQTT."""
    if not isinstance(report, dict) or not isinstance(report.get("firmware_version"), str):
        return None
    if not report["firmware_version"].strip() or type(report.get("need_update")) not in (int, str):
        return None
    try:
        return AnycubicMachineFirmwareInfo.from_json(report)
    except (KeyError, TypeError, ValueError, OverflowError):
        return None


def box_firmware_reports(raw: object, count: int) -> dict:
    """Associe chaque rapport à sa case, par identifiant ou position si elle est certaine."""
    reports = [raw] if isinstance(raw, dict) else raw
    if not isinstance(reports, list):
        return {}
    by_box = {}
    for position, item in enumerate(reports):
        if not isinstance(item, dict):
            continue
        box = item.get("box_id")
        if box is None and len(reports) >= count:
            box = position
        if isinstance(box, str) and box in ("0", "1"):
            box = int(box)
        if type(box) is not int or not 0 <= box < max(2, count, len(reports)):
            continue
        # Deux entrées pour la même case rendent son identité ambiguë.
        by_box[box] = None if box in by_box else item
    return by_box


class CloudPrinter(AnycubicPrinter):
    """Reprend telles quelles nos versions du suivi d’une imprimante ; seul __init__ est réduit à nos propres données."""

    __slots__ = (
        "_mqtt_work_report",
        "_mqtt_drying_statuses",
        "_mqtt_ace_measurements",
        "_print_speed_project_id",
    )

    def __init__(self, *args: Any, **kwargs: Any) -> None:
        """Initialise l’imprimante amont, puis nos données MQTT ; ventilateur inconnu tant qu’aucun rapport ne l’a donné."""
        self._mqtt_work_report = None
        self._mqtt_drying_statuses = {}
        self._mqtt_ace_measurements = {}
        super().__init__(*args, **kwargs)
        self._fan_speed: int | None = None
        # Vitesse rapportée par la machine (#479) : inconnue tant qu’aucun rapport ne l’a donnée.
        self._print_speed_mode = None
        self._print_speed_pct = None
        self._print_speed_project_id: int | None = None

    def _set_multi_color_box(
        self, multi_color_box: list[dict[str, Any]] | dict[str, Any] | None
    ) -> None:
        """Reprend la méthode amont telle quelle, en créant des boîtes ACE de l’atelier."""
        try:
            if multi_color_box is None or isinstance(multi_color_box, list):
                multi_color_box_list = multi_color_box
            else:
                multi_color_box_list = list([multi_color_box])

            existing_multi_color_box = getattr(self, "_multi_color_box", None)

            if (
                existing_multi_color_box is not None
                and len(existing_multi_color_box) > 1
                and multi_color_box_list is not None
                and len(multi_color_box_list) == 1
            ):
                # Some MQTT reports contain only the changed ACE box. Preserve
                # other known boxes so dual-ACE setups do not flicker away.
                updated_box = CloudMultiColorBox.from_json(multi_color_box_list[0])
                if not updated_box:
                    raise AnycubicDataParsingError(ErrorsDataParsing.ace.format(multi_color_box))

                for box_index, existing_box in enumerate(existing_multi_color_box):
                    if existing_box.box_id == updated_box.box_id:
                        existing_multi_color_box[box_index] = updated_box
                        return

                existing_multi_color_box[0] = updated_box
                return

            self._multi_color_box: list[AnycubicMultiColorBox] | None = None
            if multi_color_box_list is not None:
                self._multi_color_box = list()
                for x in multi_color_box_list:
                    ace = CloudMultiColorBox.from_json(x)
                    if ace:
                        self._multi_color_box.append(ace)
                    else:
                        raise AnycubicDataParsingError(
                            ErrorsDataParsing.ace.format(multi_color_box)
                        )

        except Exception as e:
            self._initialisation_error = True
            if not self._ignore_init_errors:
                raise e

    def update_from_info_json(self, data: dict[str, Any] | None) -> None:
        """Applique les détails cloud au modèle existant, sans commande physique."""
        if data is None:
            return

        if str(self._id) != str(data["id"]):
            return

        extra_data = data.get("base", {})

        self._name = data["name"]
        self._key = data["key"]
        self._machine_type = data["machine_type"]
        self._machine_name = data["model"]
        self._user_img = data["img"]
        self._description = extra_data.get("description")
        self._device_status = data["device_status"]
        self._is_printing = data["is_printing"]
        if not self.printer_online:
            self._mqtt_work_report = None
            self._mqtt_drying_statuses.clear()
            self._mqtt_ace_measurements.clear()
        self._material_used = extra_data.get("material_used")
        self._set_total_print_time(extra_data.get("print_totaltime"))
        self._print_count = extra_data.get("print_count")
        self._machine_mac = extra_data.get("machine_mac")
        self._create_time = extra_data.get("create_time")
        self._set_machine_data(data.get("machine_data"))
        self._set_type_function_ids(data["type_function_ids"])
        self._set_material_type(extra_data.get("material_type"))
        self._set_parameter(data.get("parameter"))
        version = data.get("version")
        if firmware_report(version) is not None:
            self._update_fw_version_from_json(version)
        self._set_tools(data.get("tools"))
        versions = list(self._multi_color_box_fw_version or [])
        for box, report in box_firmware_reports(
            data.get("multi_color_box_version"), len(versions)
        ).items():
            parsed = firmware_report(report)
            if parsed is None:
                continue
            if box >= len(versions):
                versions.extend([_UNREPORTED] * (box + 1 - len(versions)))
            if versions[box] is _UNREPORTED:
                versions[box] = parsed
            else:
                versions[box].update_from_json(report)
        self._multi_color_box_fw_version = versions
        self._set_external_shelves(data.get("external_shelves"))
        self._set_multi_color_box(data.get("multi_color_box"))

    def _process_mqtt_update_lastwill(
        self,
        action: str,
        state: str,
        payload: AnycubicConsumableData,
    ) -> None:
        if action == "onlineReport" and state == "online":
            self._device_status = 1
            return
        elif action == "onlineReport" and state == "offline":
            self._device_status = 2
            self._mqtt_drying_statuses.clear()
            self._mqtt_ace_measurements.clear()
            return
        else:
            raise AnycubicMQTTUnknownUpdate(ErrorsMQTTUpdate.lastwill)

    def _process_mqtt_update_status(
        self,
        action: str,
        state: str,
        payload: AnycubicConsumableData,
    ) -> None:
        if action == "workReport" and state in ("free", "busy"):
            self._is_printing = 1 if state == "free" else 2
            self._mqtt_work_report = (self._is_printing, monotonic())
            return
        else:
            raise AnycubicMQTTUnknownUpdate(ErrorsMQTTUpdate.printer_status)

    def _process_mqtt_update_ota_multicolorbox(
        self,
        action: str,
        state: str,
        payload: AnycubicConsumableData,
        box_id: int,
    ) -> None:
        data = payload.get("data", {})
        versions = self.multi_color_box_fw_version or []
        if not 0 <= box_id < len(versions) or versions[box_id] is _UNREPORTED:
            return

        if action == "update" and state == "start":
            self.multi_color_box_fw_version[box_id].set_is_updating(True)
            return
        elif action == "update" and state in ["update-success", "updateSuccessProcessed"]:
            # Une réinstallation peut rapporter la même version ; le succès termine aussi cet état transitoire.
            firmware = self.multi_color_box_fw_version[box_id]
            firmware.set_is_updating(False)
            firmware.set_is_downloading(False)
            firmware.set_download_progress(0)
            firmware.set_update_progress(0)
            return
        elif action == "reportVersion" and state == "done":
            data.get("device_unionid")
            data.get("machine_version")
            data.get("peripheral_version")
            data.get("model_id")
            self.multi_color_box_fw_version[box_id].update_version(data["firmware_version"])
            return
        elif action == "update" and state == "downloading":
            self.multi_color_box_fw_version[box_id].set_is_updating(True)
            self.multi_color_box_fw_version[box_id].set_is_downloading(True)
            self.multi_color_box_fw_version[box_id].set_download_progress(data["progress"])
            return
        elif action == "update" and state == "updating":
            self.multi_color_box_fw_version[box_id].set_is_updating(True)
            self.multi_color_box_fw_version[box_id].set_is_downloading(False)
            self.multi_color_box_fw_version[box_id].set_update_progress(data["current_progress"])
            return
        else:
            raise AnycubicMQTTUnknownUpdate(ErrorsMQTTUpdate.ota_ace)

    def _process_mqtt_update_temperature(
        self,
        action: str,
        state: str,
        payload: AnycubicConsumableData,
    ) -> None:
        # L’atelier officiel lit ce rapport quels que soient action et état, dès que le code
        # vaut 0 ou 200 : filtrer sur « auto/done » perdait les autres envois de la machine.
        data = self._accepted_report_data(payload, ErrorsMQTTUpdate.temperature)
        self._apply_current_temps(data.get("curr_hotbed_temp"), data.get("curr_nozzle_temp"))
        self._apply_target_temps(data.get("target_hotbed_temp"), data.get("target_nozzle_temp"))

    @staticmethod
    def _accepted_report_data(payload: Mapping[str, Any], error: str) -> Mapping[str, Any]:
        """Renvoie `data` d’un rapport réussi. Lève AnycubicMQTTUnknownUpdate sinon."""
        data = payload.get("data")
        if payload.get("code") not in (None, 0, 200) or not isinstance(data, Mapping):
            raise AnycubicMQTTUnknownUpdate(error)
        return data

    def _apply_current_temps(self, hotbed: Any, nozzle: Any) -> None:
        """Applique les mesures présentes ; une mesure absente garde sa dernière valeur connue."""
        if not self.parameter or (hotbed is None and nozzle is None):
            return
        self.parameter.update_current_temps(
            self.parameter.curr_hotbed_temp if hotbed is None else hotbed,
            self.parameter.curr_nozzle_temp if nozzle is None else nozzle,
        )

    def _apply_target_temps(self, hotbed: Any, nozzle: Any) -> None:
        """Applique les consignes présentes au projet courant, sans en inventer."""
        project = self._latest_project
        if not project or (hotbed is None and nozzle is None):
            return
        hotbed = project.target_hotbed_temp if hotbed is None else hotbed
        nozzle = project.target_nozzle_temp if nozzle is None else nozzle
        if hotbed is not None and nozzle is not None:
            project.update_target_temps(hotbed, nozzle)

    def _apply_fans(self, values: Mapping[str, Any]) -> None:
        """Applique les ventilateurs présents ; l’atelier officiel arrondit au supérieur."""
        if "fan_speed_pct" in values:
            self._fan_speed = math.ceil(values["fan_speed_pct"])
        if "aux_fan_speed_pct" in values:
            self._aux_fan_speed_pct = math.ceil(values["aux_fan_speed_pct"])
        if "box_fan_level" in values:
            self._box_fan_level = math.ceil(values["box_fan_level"])

    def _apply_print_speed(self, project_id: Any, values: Mapping[str, Any]) -> None:
        """Retient le mode et le pourcentage de vitesse rapportés pour la tâche en cours.

        Une valeur absente, illisible ou négative garde la dernière valeur connue ; un rapport
        d’une autre tâche est lu sans être retenu.
        """
        reported = {
            key: _reported_int(values[key])
            for key in ("print_speed_mode", "print_speed_pct")
            if key in values
        }
        project = self._latest_project
        if project is None or not self._check_latest_project_id_valid(project_id):
            return
        if self._print_speed_project_id != project.id:
            # Nouvelle tâche : la vitesse observée pendant la précédente ne la décrit pas.
            self._print_speed_mode = self._print_speed_pct = None
            self._print_speed_project_id = project.id
        if reported.get("print_speed_mode") is not None:
            self._print_speed_mode = reported["print_speed_mode"]
        if reported.get("print_speed_pct") is not None:
            self._print_speed_pct = reported["print_speed_pct"]

    def _process_mqtt_update_fan(
        self,
        action: str,
        state: str,
        payload: AnycubicConsumableData,
    ) -> None:
        # Comme pour les températures, l’atelier officiel ne filtre que sur le code de réponse.
        self._apply_fans(self._accepted_report_data(payload, ErrorsMQTTUpdate.fan))

    def _process_mqtt_update_print(
        self,
        action: str,
        state: str,
        payload: AnycubicConsumableData,
    ) -> None:
        project_id = payload.get("data", {}).get("taskid", -1)
        if action == "start" and state == "printing":
            data = payload["data"]
            self._is_printing = 2
            self._update_latest_project_with_mqtt_print_status_data(
                project_id,
                AnycubicPrintStatus.Printing,
                data,
            )
            return
        elif action == "start" and state == "downloading":
            data = payload["data"]
            self._is_printing = 2
            self._update_latest_project_with_mqtt_download_status_data(
                project_id,
                data,
            )
            return
        elif action == "start" and state == "checking":
            self._is_printing = 2
            self._update_latest_project_with_mqtt_checking_status_data(
                project_id,
            )
            return
        elif action == "start" and state == "preheating":
            data = payload["data"]
            self._is_printing = 2
            self._update_latest_project_with_mqtt_print_status_data(
                project_id,
                AnycubicPrintStatus.Preheating,
                data,
            )
            return
        elif action == "start" and state in (
            "nozzle_purging",
            "nozzle_heating",
            "nozzle_cooling",
            "nozzle_cooling_off",
            "nozzle_wiping",
            "hotbed_heating",
            "hotbed_cooling_off",
            "auto_leveling",
            "z_offset_calibrating",
            "frequency_sweeping",
            "filament_cutting",
            "extfilbox_filament_feeding",
            "extfilbox_filament_unfeeding",
            "ace_filament_feeding",
            "ace_filament_unfeeding",
        ):
            data = payload["data"]
            project = self._latest_project
            if (
                project is not None
                and self._check_latest_project_id_valid(project_id)
                and (project.print_complete or project.print_failed)
            ):
                # Une préparation tardive ne doit pas réactiver un projet déjà terminé.
                data.force_empty()
                return
            self._is_printing = 2
            print_status = (
                AnycubicPrintStatus.Printing
                if project is not None
                and (
                    project.raw_print_status == AnycubicPrintStatus.Printing
                    or self._kobra_x_project_phase == "printing"
                )
                else AnycubicPrintStatus.Preheating
            )
            self._update_latest_project_with_mqtt_print_status_data(project_id, print_status, data)
            return
        elif action == "start" and state == "finished":
            data = payload["data"]
            self._is_printing = 1
            self._update_latest_project_with_mqtt_print_status_data(
                project_id,
                AnycubicPrintStatus.Complete,
                data,
            )
            return
        elif action == "pause" and state in ["pausing", "paused"]:
            data = payload["data"]
            self._is_printing = 2
            self._update_latest_project_with_mqtt_print_status_data(
                project_id,
                AnycubicPrintStatus.Printing,
                data,
                paused=1,
            )
            return
        elif action == "resume" and state in ["resuming", "resumed"]:
            data = payload["data"]
            self._is_printing = 2
            self._update_latest_project_with_mqtt_print_status_data(
                project_id,
                AnycubicPrintStatus.Printing,
                data,
                paused=0 if state == "resumed" else 1,
            )
            return
        elif action in ["start", "stop"] and state in ["stoped", "stopping"]:
            data = payload["data"]
            if not self._check_latest_project_id_valid(project_id):
                data.force_empty()
                return
            self._is_printing = 2 if state == "stopping" else 1
            self._mqtt_work_report = (self._is_printing, monotonic())
            if state == "stopping":
                # La tâche reste active tant que l’arrêt n’est pas confirmé.
                data.force_empty()
                return
            self._update_latest_project_with_mqtt_print_status_data(
                project_id,
                AnycubicPrintStatus.Cancelled,
                data,
            )
            return
        elif action == "getSliceParam" and state == "done":
            data = plain_data(payload["data"]["slice_param"])
            self._update_latest_project_slice_param(
                project_id,
                data,
            )
            return
        elif action in ["start", "update"] and state == "updated":
            data = payload["data"]
            self._update_latest_project_with_mqtt_print_status_data(
                project_id,
                AnycubicPrintStatus.Printing,
                data,
            )
            if self.parameter and "curr_hotbed_temp" in data and "curr_nozzle_temp" in data:
                self.parameter.update_current_temps(
                    data["curr_hotbed_temp"],
                    data["curr_nozzle_temp"],
                )
            settings = data.get("settings", {})
            if "fan_speed_pct" in settings:
                self._fan_speed = int(settings["fan_speed_pct"])
            if "aux_fan_speed_pct" in settings:
                self._aux_fan_speed_pct = int(settings["aux_fan_speed_pct"])
            if "box_fan_level" in settings:
                self._box_fan_level = int(settings["box_fan_level"])
            self._apply_print_speed(project_id, settings)
            settings.get("z_comp")
            settings.get("light")
            if "target_hotbed_temp" in settings and "target_nozzle_temp" in settings:
                self._update_latest_project_target_temps(
                    project_id,
                    settings["target_hotbed_temp"],
                    settings["target_nozzle_temp"],
                )
            if isinstance(settings, AnycubicConsumableData) and settings.is_empty:
                data.get("settings")
            return
        elif action in ["start", "stop"] and state in ["failed"]:
            err_msg = payload.get("msg")
            self._is_printing = 1
            self._update_latest_project_with_mqtt_print_status_data(
                project_id,
                AnycubicPrintStatus.Cancelled,
                reason=err_msg,
            )
            raise AnycubicAPIError(ErrorsGeneral.print_failed.format(err_msg))
        elif action == "update" and payload.get("code") in (None, 0, 200):
            # Autres états de « print/update » : l’atelier officiel en lit les mesures et réglages
            # sans changer l’état de la tâche. Températures à la racine, consignes dans settings.
            data = self._accepted_report_data(payload, ErrorsMQTTUpdate.job_status)
            data.get("taskid")
            self._apply_current_temps(data.get("curr_hotbed_temp"), data.get("curr_nozzle_temp"))
            settings = data.get("settings")
            if isinstance(settings, Mapping):
                self._apply_fans(settings)
                self._apply_print_speed(project_id, settings)
                self._apply_target_temps(
                    settings.get("target_hotbed_temp"), settings.get("target_nozzle_temp")
                )
            return
        else:
            raise AnycubicMQTTUnknownUpdate(ErrorsMQTTUpdate.job_status)

    def _update_mqtt_drying_status(
        self,
        ace: AnycubicMultiColorBox,
        drying_data: dict[str, Any] | None,
        action: str,
    ) -> None:
        box_id = ace.box_id
        previous = self._mqtt_drying_statuses.get(box_id)
        duration_in_seconds = False
        if (
            self.is_kobra_x
            and action in ("autoUpdateDryStatus", "getInfo")
            and drying_data is not None
        ):
            duration = int(drying_data.get("duration", 0))
            if previous is not None and previous.is_drying:
                duration_in_seconds = duration == previous.total_duration * 60
            elif (
                action == "autoUpdateDryStatus"
                and self.fw_version
                and self.fw_version.firmware_version == "2.0.2.2"
            ):
                # Ce firmware rapporte aussi des secondes après reconnexion.
                remaining = int(drying_data.get("remain_time", 0))
                duration_in_seconds = duration % 60 == 0 and 0 < remaining <= duration // 60

        drying_status = ace.set_drying_status(
            drying_data,
            duration_in_seconds=duration_in_seconds,
            count_down=self.is_kobra_x,
        )
        if self.is_kobra_x and drying_status is not None and drying_status.remaining_time > 0:
            self._mqtt_drying_statuses[box_id] = drying_status
        else:
            self._mqtt_drying_statuses.pop(box_id, None)

    @property
    def _kobra_x_project_phase(self) -> str | None:
        project = self.latest_project
        if not self.is_kobra_x or not self.is_busy or project is None:
            return None
        if project.raw_print_status in (19, 27, 29, 30) and (
            project.progress_percentage == 0 and project.print_current_layer in (None, 0)
        ):
            return "preheating"
        # Ces phases sont aussi rapportées lors des changements de filament en cours.
        if project.raw_print_status in (19, 26) and 0 < project.progress_percentage < 100:
            return "printing"
        return None

    def _drying_status_for_box(
        self, box: AnycubicMultiColorBox | None
    ) -> AnycubicDryingStatus | None:
        if box is None:
            return None

        mqtt_status = self._mqtt_drying_statuses.get(box.box_id)
        if self.printer_online and mqtt_status is not None and mqtt_status.is_drying:
            return mqtt_status
        return box.drying_status

    def _remember_ace_measurements(self, box_id, report):
        stamp = monotonic()
        for source, name, minimum, maximum in (
            ("temp", "temperature", -40, 150),
            ("humidity", "humidity", 0, 100),
        ):
            value = report.get(source)
            if type(value) in (int, float) and minimum <= value <= maximum:
                self._mqtt_ace_measurements.setdefault(box_id, {})[name] = (stamp, value)

    def recent_ace_measurements(self, box_id: int) -> dict[str, int | float]:
        """Privilégie MQTT pendant deux cycles HTTP, puis restitue la main au dernier relevé HTTP."""
        if not self.printer_online:
            return {}
        now = monotonic()
        return {
            name: value
            for name, (stamp, value) in self._mqtt_ace_measurements.get(box_id, {}).copy().items()
            if now - stamp <= 120
        }

    def _process_mqtt_update_multicolorbox(
        self,
        action: str,
        state: str,
        payload: AnycubicConsumableData,
    ) -> None:
        if action == "getInfo" and state == "success":
            payload_data = payload["data"]
            data = payload_data["multi_color_box"]
            payload_data.get("head_tools_model")
            self._set_multi_color_box(data)
            if data is not None:
                for box in data if isinstance(data, list) else [data]:
                    self._remember_ace_measurements(int(box["id"]), box)
            if self.is_kobra_x and data is not None and self._multi_color_box:
                # Le nouvel état MQTT remplace le précédent pour ce boîtier.
                for box in data if isinstance(data, list) else [data]:
                    box_index = self._multi_color_box_index_by_id(int(box["id"]))
                    drying_status = box["drying_status"]
                    if box_index is not None and drying_status is not None:
                        self._update_mqtt_drying_status(
                            self._multi_color_box[box_index], drying_status, action
                        )
            return
        elif action in ["setInfo", "refresh"] and state == "success":
            data = payload["data"]["multi_color_box"]
            for box in data:
                box_id = int(box["id"])
                box_index = self._multi_color_box_index_by_id(box_id)
                if box_index is None:
                    continue
                assert self._multi_color_box
                self._multi_color_box[box_index].update_slots_with_mqtt_data(box["slots"])
            return

        elif action == "autoUpdateInfo" and state == "done":
            data = payload["data"]
            box_id = int(data["id"])
            box_index = self._multi_color_box_index_by_id(box_id)
            if box_index is None:
                return

            assert self._multi_color_box
            if (loaded_slot := data.get("loaded_slot")) is not None:
                self._multi_color_box[box_index].set_slot_loaded(int(loaded_slot))
            self._remember_ace_measurements(box_id, data)
            return
        elif action in ["autoUpdateDryStatus", "setDry"] and state == "success":
            data = payload["data"]["multi_color_box"]
            for box in data:
                box_id = int(box["id"])
                box_index = self._multi_color_box_index_by_id(box_id)
                if box_index is None:
                    continue

                assert self._multi_color_box
                ace = self._multi_color_box[box_index]
                if (temperature := box.get("temp")) is not None:
                    ace.set_current_temperature(temperature)

                self._remember_ace_measurements(box_id, box)
                self._update_mqtt_drying_status(ace, box["drying_status"], action)
            return
        elif action == "feedFilament" and state == "done":
            data = payload["data"]["multi_color_box"]
            for box in data:
                box_id = int(box["id"])
                box_index = self._multi_color_box_index_by_id(box_id)
                if box_index is None:
                    continue

                loaded_slot = int(box["loaded_slot"])

                assert self._multi_color_box
                self._multi_color_box[box_index].set_slot_loaded(loaded_slot)
                if "feed_status" in box:
                    self._multi_color_box[box_index].set_feed_status(box["feed_status"])
            return
        elif action == "setAutoFeed" and state == "done":
            data = payload["data"]["multi_color_box"]
            for box in data:
                box_id = int(box["id"])
                box_index = self._multi_color_box_index_by_id(box_id)
                if box_index is None:
                    continue

                assert self._multi_color_box
                self._multi_color_box[box_index].set_auto_feed(box["auto_feed"])
            return
        else:
            raise AnycubicMQTTUnknownUpdate(ErrorsMQTTUpdate.ace)

    def _process_mqtt_update_shelves(
        self,
        action: str,
        state: str,
        payload: AnycubicConsumableData,
    ) -> None:
        if action == "reportInfo" and state == "success":
            data = payload["data"]
            if self.external_shelves:
                self.external_shelves.update_with_mqtt_data(data)
            return
        elif action in ("auto", "getInfo") and state == "done":
            # Ces champs décrivent le trajet du filament, pas une bobine : conserver le mapping cloud.
            data = payload["data"]
            for key in (
                "ace_connect_type",
                "auto_refill",
                "current_filament",
                "enable_clog_check",
                "enable_runout_check",
                "ext_spool",
                "ext_spool_status",
                "ext_spool_type",
                "ext_spool_colors",
                "ext_spool_icon_type",
                "flush_multiplier",
                "type",
            ):
                data.get(key)
            return
        else:
            raise AnycubicMQTTUnknownUpdate(ErrorsMQTTUpdate.shelves)

    def _process_mqtt_update_video(
        self,
        action: str,
        state: str,
        payload: AnycubicConsumableData,
    ) -> None:
        if action == "startCapture" and state in (
            "initSuccess",
            "joinSuccess",
            "pushStarted",
            "pushStoped",
            "pushStopped",
            "done",
        ):
            payload.force_empty()
            return
        elif action == "startCapture" and state in ("pushFailed", "initFailed"):
            raise AnycubicAPIError("Échec de la capture vidéo Anycubic")
        else:
            raise AnycubicMQTTUnknownUpdate(ErrorsMQTTUpdate.unknown.format("video"))

    def process_mqtt_update(
        self,
        topic: str,
        payload: AnycubicConsumableData,
    ) -> None:
        """Applique un rapport MQTT au modèle ; les champs non consommés signalent un protocole inconnu. Lève AnycubicMQTTUnhandledData, AnycubicMQTTUnknownUpdate si les données ou l’état requis sont invalides."""
        msg_type = payload["type"]
        action = payload["action"]
        state = payload.get("state")
        multi_color_topic = bool("multiColorBox" in topic)

        if msg_type == "lastWill":
            self._process_mqtt_update_lastwill(action, state, payload)

        elif msg_type == "user":
            self._process_mqtt_update_user(action, state, payload)

        elif msg_type == "status":
            self._process_mqtt_update_status(action, state, payload)

        elif msg_type == "ota" and multi_color_topic:
            box_id_str = get_part_from_mqtt_topic(topic, 9)
            box_id = int(box_id_str) if box_id_str and box_id_str.isdigit() else 0
            self._process_mqtt_update_ota_multicolorbox(action, state, payload, box_id)

        elif msg_type == "ota":
            self._process_mqtt_update_ota_printer(action, state, payload)

        elif msg_type == "tempature":
            self._process_mqtt_update_temperature(action, state, payload)

        elif msg_type == "fan":
            self._process_mqtt_update_fan(action, state, payload)

        elif msg_type == "print":
            self._process_mqtt_update_print(action, state, payload)

        elif msg_type == "multiColorBox":
            self._process_mqtt_update_multicolorbox(action, state, payload)

        elif msg_type == "extfilbox":
            self._process_mqtt_update_shelves(action, state, payload)

        elif msg_type == "file":
            self._process_mqtt_update_file(action, state, payload)

        elif msg_type == "peripherie":
            self._process_mqtt_update_peripherals(action, state, payload)

        elif msg_type == "light":
            self._process_mqtt_update_light(action, state, payload)

        elif msg_type == "video":
            self._process_mqtt_update_video(action, state, payload)

        elif msg_type == "extrudeControl" and action == "getInfo" and state == "done":
            data = payload["data"]
            for key in (
                "current_status",
                "filament_color",
                "has_filaments",
                "index",
                "laps",
                "move_type",
            ):
                data.get(key)

        elif msg_type == "properties" and action == "report" and state == "done":
            data = payload["data"]
            for key in ("assistant_settings", "head_channel_count", "option_settings"):
                data.get(key)
            for key, fields in (
                ("hardware_settings", ("diameter", "material")),
                ("hotbed_settings", ("material",)),
            ):
                settings = data.get(key)
                if isinstance(settings, AnycubicConsumableData):
                    for field in fields:
                        settings.get(field)
                    if settings.is_empty:
                        data.get(key)

        elif msg_type == "buried":
            self._process_mqtt_update_buried(action, state, payload)

        elif msg_type in ("info", "hardwareProfile", "aiSettings"):
            # Ces rapports informatifs de démarrage ne modifient aucun état exposé : les consommer évite les fausses alertes.
            payload.force_empty()

        else:
            raise AnycubicMQTTUnknownType("Type de rapport MQTT non pris en charge")

        remaining_data: AnycubicConsumableData | None = payload.get("data")

        if remaining_data:
            remaining_data.get("taskid")
            remaining_data.get("localtask")
            # Les rapports print ajoutent ces données de routage sans créer de mesure thermique.
            remaining_data.get("channel_no")
            remaining_data.get("unit_no")
            remaining_data.get("target_temp")

        payload.get("data")
        payload.get("msg")
        payload.get("timestamp")
        payload.get("msgid")
        payload.get("code")

        if not payload.is_empty:
            raise AnycubicMQTTUnhandledData(
                "process_mqtt_update",
                unhandled_mqtt_data=payload.remaining_data,
                unhandled_mqtt_type=msg_type,
                unhandled_mqtt_action=action,
                unhandled_mqtt_state=state,
            )

    @property
    def primary_drying_status(self) -> AnycubicDryingStatus | None:
        """État détaillé du séchage ACE ; premier boîtier ACE."""
        return self._drying_status_for_box(self.primary_multi_color_box)

    @property
    def secondary_drying_status(self) -> AnycubicDryingStatus | None:
        """État détaillé du séchage ACE ; second boîtier ACE."""
        return self._drying_status_for_box(self.secondary_multi_color_box)

    @property
    def local_file_list_object(self) -> list[dict[str, str | float | bool]] | None:
        """Fichiers de la mémoire interne sérialisés pour l’affichage, date du fichier comprise."""
        if self._local_file_list is None:
            return None

        file_list = list(
            [{**file.data_object, "timestamp": file.timestamp} for file in self._local_file_list]
        )
        return file_list

    @property
    def udisk_file_list_object(self) -> list[dict[str, str | float | bool]] | None:
        """Fichiers USB sérialisés pour l’affichage, date du fichier comprise."""
        if self._udisk_file_list is None:
            return None

        file_list = list(
            [{**file.data_object, "timestamp": file.timestamp} for file in self._udisk_file_list]
        )
        return file_list

    def _multi_color_box_spool_info_object(
        self,
        box: AnycubicMultiColorBox,
        display_slot_start: int,
    ) -> list[dict[str, Any]] | None:
        spool_info = box.spool_info_object
        if not spool_info:
            return None

        ace_spool_info = list()
        # Un rapport ACE peut omettre ou réordonner des logements.
        for spool in sorted(spool_info, key=lambda entry: entry["local_slot"]):
            display_slot = display_slot_start + spool["local_slot"] - 1
            slot = dict(spool)
            slot["slot"] = display_slot
            slot["display_slot"] = display_slot
            slot["source"] = "ace"
            slot["box_id"] = box.box_id
            ace_spool_info.append(slot)

        return ace_spool_info

    @property
    def latest_project_print_status_message(self) -> str | None:
        """Message associé à l’état d’impression interprété ; valeur du dernier projet connu."""
        if self.latest_project:
            return self._kobra_x_project_phase or self.latest_project.print_status_message

        return None

    @property
    def latest_project_print_in_progress(self) -> bool | None:
        """Indique si l’état du projet appartient aux phases d’impression actives ; valeur du dernier projet connu."""
        if self.latest_project:
            return self.latest_project.print_in_progress or self._kobra_x_project_phase is not None

        return None

    @property
    def latest_project_print_status(self) -> str | None:
        """État d’impression interprété depuis les données constructeur ; valeur du dernier projet connu."""
        if self.latest_project:
            if self._kobra_x_project_phase:
                return self._kobra_x_project_phase
            return self.latest_project.print_status

        return None

    @property
    def latest_project_fan_speed_pct(self) -> int | None:
        """Privilégie le relevé MQTT de la pièce, plus récent que le projet Cloud pendant la préparation."""
        if self._fan_speed is not None:
            return self._fan_speed
        if self.latest_project and self.latest_project.fan_speed_pct is not None:
            return self.latest_project.fan_speed_pct
        return self._project_fan_setting("fan_speed_pct")

    def _reported_print_speed(self, key: str) -> int | None:
        """Valeur rapportée par la machine pour la tâche affichée, ou None."""
        project = self.latest_project
        if project is None or self._print_speed_project_id != project.id:
            return None
        return getattr(self, f"_{key}")

    @property
    def print_speed_source(self) -> dict[str, str | None]:
        """Provenance du mode et du pourcentage affichés : « printer », « project » ou None."""
        sources: dict[str, str | None] = {}
        for key in ("print_speed_mode", "print_speed_pct"):
            if self._reported_print_speed(key) is not None:
                sources[key] = "printer"
            elif getattr(self, f"latest_project_{key}") is not None:
                sources[key] = "project"
            else:
                sources[key] = None
        return sources

    @property
    def current_print_speed_mode(self) -> int | None:
        """Mode rapporté par la machine pour la tâche, sinon réglage du projet (#479)."""
        reported = self._reported_print_speed("print_speed_mode")
        return reported if reported is not None else self.latest_project_print_speed_mode

    @property
    def current_print_speed_pct(self) -> int | None:
        """Pourcentage rapporté par la machine pour la tâche, sinon réglage du projet (#479)."""
        reported = self._reported_print_speed("print_speed_pct")
        return reported if reported is not None else self.latest_project_print_speed_pct

    @property
    def current_print_speed_mode_string(self) -> str | None:
        """Nom du mode affiché pris dans le catalogue du Cloud ; à défaut, son numéro."""
        mode = self.current_print_speed_mode
        if mode is None:
            return None
        for entry in self.latest_project_available_print_speed_modes_data_object or []:
            if entry.get("mode") == mode and entry.get("description"):
                return str(entry["description"])
        return str(mode)

    def _project_fan_setting(self, key: str) -> int | None:
        """Lit un ventilateur dans les réglages du projet Cloud ; None si la valeur est absente ou invalide."""
        project = self.latest_project
        if project is None:
            return None
        # Les réglages Cloud imbriquent parfois les valeurs sous une clé « settings ».
        value = project._get_print_setting(key)
        if value is None:
            value = project._get_inner_print_setting(key)
        try:
            return int(value) if value is not None and not isinstance(value, bool) else None
        except (TypeError, ValueError):
            return None

    @property
    def aux_fan_speed_pct(self) -> int | None:
        """Vitesse du ventilateur auxiliaire en pourcentage."""
        # La S1 ne renvoie pas toujours ce ventilateur par MQTT ; le Slicer Next le lit dans le projet Cloud.
        if self._aux_fan_speed_pct is not None:
            return self._aux_fan_speed_pct
        return self._project_fan_setting("aux_fan_speed_pct")

    @property
    def box_fan_level(self) -> int | None:
        """Niveau du ventilateur de l’enceinte, distinct d’un pourcentage."""
        if self._box_fan_level is not None:
            return self._box_fan_level
        return self._project_fan_setting("box_fan_level")

    async def update_info_from_api(
        self,
        with_project: bool = True,
        *,
        include_details: bool = False,
    ) -> dict[str, Any] | None:
        """Actualise la machine et son projet, puis renvoie le même relevé si include_details est vrai."""
        if self._id is None:
            raise AnycubicAPIError(ErrorsGeneral.noid_update_info_from_api)

        started = monotonic()
        details = None
        if include_details:
            response = await self._api_parent.printer_info_for_id(self._id, raw_data=True)
            details = response.get("data")
            if not isinstance(details, dict) or str(details.get("id")) != str(self._id):
                raise AnycubicAPIError(
                    "Le détail reçu ne correspond pas à l’imprimante sélectionnée"
                )
            self.update_from_info_json(details)
        else:
            await self._api_parent.printer_info_for_id(self._id, self)

        report = self._mqtt_work_report
        if self.printer_online and report and report[1] > started:
            # Un rapport reçu pendant la requête est plus récent que son état Cloud.
            self._is_printing = report[0]
        if with_project:
            self._latest_project = await self._api_parent.get_latest_project(
                printer_id=self.id, project_to_update=self._latest_project
            )
        return details

    def _build_manual_ams_mapping(
        self,
        slot_index_list: list[int] | None,
    ) -> list[AnycubicMaterialMapping] | None:
        if not slot_index_list:
            return None

        if not self._multi_color_box:
            raise AnycubicAPIError(ErrorsGeneral.no_ace_for_slot_list)

        material_list = list()
        for paint_index, slot_index in enumerate(slot_index_list):
            box_id = slot_index // 4
            local_slot_index = slot_index - (4 * box_id)
            material_type = "UNKNOWN"

            box_index = self._multi_color_box_index_by_id(box_id)
            if box_index is not None:
                box_slots = self._multi_color_box[box_index].slots
                material_type = next(
                    (slot.material_type for slot in box_slots if slot.index == local_slot_index),
                    material_type,
                )

            material_list.append(
                {
                    "filament_used": 0,
                    "material_type": material_type,
                    "paint_index": paint_index,
                }
            )

        return self.build_mapping_for_material_list(
            slot_index_list=slot_index_list,
            material_list=material_list,
        )

    async def print_local_file(
        self,
        file_name: str,
        file_path: str = "/",
        slot_index_list: list[int] | None = None,
        preparation: dict[str, int] | None = None,
    ) -> str | None:
        """Renvoie l’identifiant de demande d’impression depuis la mémoire interne, avec correspondance ACE éventuelle. slot_index_list suit l’ordre des matériaux avec des indices internes."""
        file_path = self._normalise_file_list_path(file_path).strip("/")
        ams_box_mapping = self._build_manual_ams_mapping(slot_index_list)

        return await self._api_parent._send_order_print_local_file(
            self,
            file_name=file_name,
            file_path=file_path,
            ams_box_mapping=ams_box_mapping,
            **({"preparation": preparation} if preparation else {}),
        )

    async def print_with_cloud_gcode_id(
        self,
        gcode_id: int,
        slot_index_list: list[int] | None = None,
        *,
        allow_retry: bool = False,
    ) -> AnycubicPrintResponse:
        """Renvoie une réponse d’impression ; allow_retry autorise uniquement une reprise sur fichier explicitement introuvable."""
        return await self._api_parent.print_with_cloud_gcode_id(
            printer=self,
            gcode_id=gcode_id,
            slot_index_list=slot_index_list,
            allow_retry=allow_retry,
        )
