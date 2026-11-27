"""Appels cloud propres à l’atelier : ordres refusés explicites, caméra sans secret, lancements et créations d’objets de l’atelier, hors de la bibliothèque amont."""

from __future__ import annotations

import asyncio
import re
from typing import (
    Any,
    Literal,
    overload,
)

from anycubic_cloud_api.const.api_endpoints import API_ENDPOINT
from anycubic_cloud_api.const.const import (
    MAX_PROJECT_LIST_RESULTS,
    AnycubicServerMessage,
)
from anycubic_cloud_api.const.enums import (
    AnycubicOrderID,
    AnycubicPrintStatus,
)
from anycubic_cloud_api.data_models.gcode_file import AnycubicGcodeFile
from anycubic_cloud_api.data_models.orders import (
    AnycubicBaseOrderRequest,
    AnycubicCameraSession,
    AnycubicStartPrintRequestCloud,
)
from anycubic_cloud_api.data_models.print_response import AnycubicPrintResponse
from anycubic_cloud_api.data_models.printer import AnycubicPrinter
from anycubic_cloud_api.data_models.printer_properties import AnycubicMaterialMapping
from anycubic_cloud_api.data_models.project import AnycubicProject
from anycubic_cloud_api.exceptions.error_strings import (
    ErrorsAPIParsing,
    ErrorsDataParsing,
    ErrorsFileNotFound,
    ErrorsGcodeParsing,
    ErrorsGeneral,
)
from anycubic_cloud_api.exceptions.exceptions import (
    AnycubicAPIError,
    AnycubicAPIParsingError,
    AnycubicDataParsingError,
    AnycubicFileNotFoundError,
    AnycubicGcodeParsingError,
)
from anycubic.orders import AnycubicCameraSessionPrivate, AnycubicStartPrintRequestLocalPrepared
from anycubic.exceptions import (
    AnycubicCameraSessionError,
    AnycubicCloudFileNotReady,
    AnycubicOrderRefused,
    AnycubicSlicerNotReady,
)
from anycubic.gcode_file import CloudGcodeFile
from anycubic.cloud_upload import CloudUpload
from anycubic.printer import CloudPrinter
from anycubic.project import CloudProject
from anycubic_cloud_api.api.functions import AnycubicAPIFunctions

# Cadence du refus « No slicer found » relevée par 0xnolanyu/anycubic-mcp sur Kobra X (#492).
CLOUD_PRINT_MAX_ATTEMPTS = 5
CLOUD_PRINT_RETRY_DELAY_SECONDS = 3
CLOUD_FILE_READY_MAX_ATTEMPTS = 5
CLOUD_FILE_READY_RETRY_DELAY_SECONDS = 3


class CloudAPIFunctions(AnycubicAPIFunctions):
    """Reprend telles quelles nos versions des appels cloud ; insérée dans CloudPageAPI avant la bibliothèque."""

    __slots__ = ()

    @overload
    async def fetch_project_gcode_info_fdm(
        self,
        project_id: int,
    ) -> AnycubicProject | None:
        """Renvoie les métadonnées du G-code FDM, ou l’enveloppe complète avec raw_data."""
        ...

    @overload
    async def fetch_project_gcode_info_fdm(
        self,
        project_id: int,
        raw_data: Literal[True] = ...,
    ) -> dict[str, Any]:
        """Renvoie les métadonnées du G-code FDM, ou l’enveloppe complète avec raw_data."""
        ...

    async def fetch_project_gcode_info_fdm(
        self,
        project_id: int,
        raw_data: bool = False,
    ) -> AnycubicProject | None | dict[str, Any]:
        """Renvoie les métadonnées du G-code FDM, ou l’enveloppe complète avec raw_data."""
        query = {
            "id": str(project_id),
        }
        resp = await self._fetch_api_resp(endpoint=API_ENDPOINT.project_gcode_info_fdm, query=query)
        if raw_data:
            return resp

        data = resp["data"]

        return CloudProject.from_gcode_json(self, data)

    @overload
    async def _send_anycubic_order(
        self,
        order_request: AnycubicBaseOrderRequest,
    ) -> str | None: ...

    @overload
    async def _send_anycubic_order(
        self, order_request: AnycubicBaseOrderRequest, raw_data: Literal[True] = ...
    ) -> dict[str, Any]: ...

    @overload
    async def _send_anycubic_order(
        self,
        order_request: AnycubicBaseOrderRequest,
        raw_data: bool = False,
    ) -> str | None | dict[str, Any]: ...

    async def _send_anycubic_order(
        self,
        order_request: AnycubicBaseOrderRequest,
        raw_data: bool = False,
    ) -> str | None | dict[str, Any]:
        params = order_request.order_request_data

        resp = await self._fetch_api_resp(endpoint=API_ENDPOINT.send_order, params=params)
        if raw_data:
            return resp

        error_message = resp.get("msg") if resp is not None else None

        if resp is None or resp.get("data") is None:
            code = resp.get("code") if resp else None
            # Un statut HTTP ou une phrase d’erreur ne suffit pas à identifier un code de la machine.
            if type(code) in (str, int) and re.fullmatch(r"[1-9][0-9]{4}", str(code)):
                raise AnycubicOrderRefused(str(code))
            if (
                resp is not None
                and resp.get("data") is None
                and error_message == AnycubicServerMessage.FILE_NOT_FOUND
            ):
                raise AnycubicFileNotFoundError(ErrorsFileNotFound.in_cloud)
            if error_message == AnycubicSlicerNotReady.SERVER_MESSAGE:
                raise AnycubicSlicerNotReady(ErrorsGeneral.send_order_fail.format(error_message))
            raise AnycubicAPIError(ErrorsGeneral.send_order_fail.format(error_message))

        data: str | None = resp["data"].get("msgid")

        if data is None:
            self._log_to_error(
                f"Empty reply when sending order to Anycubic Cloud, message: {error_message}"
            )

        return data

    async def get_camera_session(
        self,
        printer: AnycubicPrinter,
        raw_data: bool = False,
    ) -> AnycubicCameraSession | None | dict[str, Any]:
        """Renvoie la session Agora ou None sans imprimante ; AnycubicCameraSessionError distingue manque, format et transport, sans réponse privée."""
        if not printer:
            return None

        order_request = AnycubicBaseOrderRequest(
            order_id=int(AnycubicOrderID.CAMERA_OPEN),
            printer_id=printer.id,
        )
        params = {
            **order_request.order_request_data,
            "shengwang_rtc_support": True,
        }
        resp = await self._fetch_api_resp(
            endpoint=API_ENDPOINT.send_order,
            params=params,
        )
        if raw_data:
            return resp

        data = (
            resp.get("data") if isinstance(resp, dict) and resp.get("code") in (None, 1) else None
        )
        if not isinstance(data, dict):
            raise AnycubicCameraSessionError("invalid_format") from None
        shengwang = data.get("shengwang")
        if shengwang is None:
            reason = (
                "unsupported_transport"
                if isinstance(data.get("token"), dict)
                else "missing_credentials"
            )
            raise AnycubicCameraSessionError(reason) from None
        if not isinstance(shengwang, dict):
            raise AnycubicCameraSessionError("invalid_format") from None
        fields = [
            "appid",
            "channel",
            "rtc_token",
            "encryption_kdf_salt",
            "encryption_key",
            "encryption_mode",
        ]
        if any(shengwang.get(k) in (None, "") for k in [*fields, "client_uid"]):
            raise AnycubicCameraSessionError("missing_credentials") from None
        if any(not isinstance(shengwang[k], str) for k in fields):
            raise AnycubicCameraSessionError("invalid_format") from None
        uid = shengwang["client_uid"]
        if isinstance(uid, bool) or not isinstance(uid, (str, int)) or not str(uid).isdecimal():
            raise AnycubicCameraSessionError("invalid_format") from None

        device = data.get("shengwang_device") if isinstance(data, dict) else None
        printer_uid = device.get("uid") if isinstance(device, dict) else None
        if printer_uid is not None and (
            isinstance(printer_uid, bool)
            or not isinstance(printer_uid, (int, str))
            or not str(printer_uid).isdecimal()
        ):
            raise AnycubicCameraSessionError("invalid_format") from None

        return AnycubicCameraSessionPrivate(
            appid=shengwang["appid"],
            channel=shengwang["channel"],
            rtc_token=shengwang["rtc_token"],
            client_uid=shengwang["client_uid"],
            printer_uid=printer_uid,
            msg_id=data.get("msgid"),
            encryption_kdf_salt=shengwang["encryption_kdf_salt"],
            encryption_key=shengwang["encryption_key"],
            encryption_mode=shengwang["encryption_mode"],
        )

    async def _send_order_print_local_file(
        self,
        printer: AnycubicPrinter,
        file_name: str,
        file_path: str = "",
        ams_box_mapping: list[AnycubicMaterialMapping] | None = None,
        preparation: dict[str, int] | None = None,
    ) -> str | None:
        if not printer:
            return None

        print_request = AnycubicStartPrintRequestLocalPrepared(
            filename=file_name,
            filepath=file_path,
            preparation=preparation,
        )

        return await self._send_order_start_print(
            printer=printer,
            print_request=print_request,
            ams_box_mapping=ams_box_mapping,
        )

    async def multi_color_box_drying_stop(
        self,
        printer: AnycubicPrinter,
        box_id: int = -1,
    ) -> str | None:
        """Renvoie la demande d’arrêt ou None sans ACE ; box_id cible un boîtier, une valeur négative les cible tous."""
        if not printer:
            return None

        if not printer.primary_multi_color_box:
            return None

        # Sans identifiant explicite, la sérialisation utiliserait zéro et arrêterait le premier ACE.
        if box_id >= 0:
            order_params: list[dict[str, Any]] | dict[str, Any] = {
                "status": 0,
                "box_id": box_id,
            }
        else:
            order_params = [{"status": 0} for x in range(printer.connected_ace_units)]

        resp = await self._send_order_multi_color_box_dry(
            printer,
            order_params,
        )

        return resp

    async def anycubic_full_available_printer_list(
        self,
    ) -> list[AnycubicPrinter]:
        """Renvoie le catalogue des modèles disponibles, sans se limiter aux machines du compte."""
        resp = await self._fetch_api_resp(endpoint=API_ENDPOINT.printer_all)
        data = list([CloudPrinter.from_basic_json(self, x) for x in resp["data"]["printer_type"]])
        return data

    async def list_printers_status(
        self,
    ) -> list[AnycubicPrinter]:
        """Renvoie les états des machines du compte sous forme de modèles locaux."""
        resp = await self._fetch_api_resp(endpoint=API_ENDPOINT.printers_status)
        data = list([CloudPrinter.from_status_json(self, x) for x in resp["data"]])
        return data

    @overload
    async def list_my_printers(
        self,
        ignore_init_errors: bool = False,
    ) -> list[AnycubicPrinter]:
        """Renvoie les machines du compte ; raw_data conserve l’enveloppe complète du cloud."""
        ...

    @overload
    async def list_my_printers(
        self, ignore_init_errors: bool = False, raw_data: Literal[True] = ...
    ) -> dict[str, Any]:
        """Renvoie les machines du compte ; raw_data conserve l’enveloppe complète du cloud."""
        ...

    async def list_my_printers(
        self,
        ignore_init_errors: bool = False,
        raw_data: bool = False,
    ) -> list[AnycubicPrinter] | dict[str, Any]:
        """Renvoie les machines du compte ; raw_data conserve l’enveloppe complète du cloud."""
        resp = await self._fetch_api_resp(endpoint=API_ENDPOINT.printer_get_printers)
        if raw_data:
            return resp

        data = list(
            [
                CloudPrinter.from_status_json(
                    self,
                    x,
                    ignore_init_errors=ignore_init_errors,
                )
                for x in resp["data"]
            ]
        )
        if ignore_init_errors:
            for x in data:
                if x is None or x.initialisation_error:
                    self._log_to_error(
                        f"Failed to load data for printer list from response: {resp}"
                    )
                    break

        return data

    @overload
    async def printer_info_for_id(
        self,
        printer_id: int,
        update_object: AnycubicPrinter | None = None,
        ignore_init_errors: bool = False,
    ) -> AnycubicPrinter | None:
        """Renvoie le modèle ou l’enveloppe raw_data ; update_object est mis à jour sur place avec un retour None, ignore_init_errors tolère certaines conversions."""
        ...

    @overload
    async def printer_info_for_id(
        self,
        printer_id: int,
        update_object: AnycubicPrinter | None = None,
        ignore_init_errors: bool = False,
        raw_data: Literal[True] = ...,
    ) -> dict[str, Any]:
        """Renvoie le modèle ou l’enveloppe raw_data ; update_object est mis à jour sur place avec un retour None, ignore_init_errors tolère certaines conversions."""
        ...

    async def printer_info_for_id(
        self,
        printer_id: int,
        update_object: AnycubicPrinter | None = None,
        ignore_init_errors: bool = False,
        raw_data: bool = False,
    ) -> AnycubicPrinter | None | dict[str, Any]:
        """Renvoie le modèle ou l’enveloppe raw_data ; update_object est mis à jour sur place avec un retour None, ignore_init_errors tolère certaines conversions. Lève AnycubicAPIParsingError si les données ou l’état requis sont invalides."""
        query = {"id": str(printer_id)}
        resp = await self._fetch_api_resp(endpoint=API_ENDPOINT.printer_info, query=query)

        if raw_data:
            return resp

        if update_object is not None:
            update_object.update_from_info_json(resp["data"])
            return None

        try:
            data = CloudPrinter.from_info_json(
                self,
                resp["data"],
                ignore_init_errors=ignore_init_errors,
            )

            if ignore_init_errors:
                if data is None or data.initialisation_error:
                    self._log_to_error(
                        f"Failed to load data for printer list from response: {resp}"
                    )
        except Exception as e:
            if resp and (resp_msg := resp.get("msg")):
                if resp_msg == "request error":
                    raise AnycubicAPIParsingError(ErrorsAPIParsing.api_error_rate_limited) from e

            self._log_to_error(
                f"Failed to parse Anycubic printer information ({type(e).__name__})."
            )
            raise e

        return data

    @overload
    async def list_all_projects(
        self,
        page: int = 1,
        print_status: AnycubicPrintStatus | None = None,
    ) -> list[AnycubicProject]:
        """Renvoie la page de projets filtrée par état éventuel ; raw_data conserve l’enveloppe complète."""
        ...

    @overload
    async def list_all_projects(
        self,
        page: int = 1,
        print_status: AnycubicPrintStatus | None = None,
        raw_data: Literal[True] = ...,
    ) -> dict[str, Any]:
        """Renvoie la page de projets filtrée par état éventuel ; raw_data conserve l’enveloppe complète."""
        ...

    async def list_all_projects(
        self, page: int = 1, print_status: AnycubicPrintStatus | None = None, raw_data: bool = False
    ) -> list[AnycubicProject] | dict[str, Any]:
        """Renvoie la page de projets filtrée par état éventuel ; raw_data conserve l’enveloppe complète. Lève AnycubicDataParsingError si les données ou l’état requis sont invalides."""
        query = {
            "page": str(int(page)),
            "limit": MAX_PROJECT_LIST_RESULTS,
        }
        if print_status is not None:
            query["print_status"] = str(int(print_status))

        resp = await self._fetch_api_resp(endpoint=API_ENDPOINT.project_get_projects, query=query)
        if raw_data:
            return resp

        if resp is None or resp.get("data") is None:
            return list()

        proj_list = list()
        for x in resp["data"]:
            proj = CloudProject.from_list_json(self, x)
            if proj:
                proj_list.append(proj)
            else:
                raise AnycubicDataParsingError(ErrorsDataParsing.projects.format(resp["data"]))

        return proj_list

    async def read_gcode_file(
        self,
        full_file_path: str | None = None,
        file_name: str | None = None,
        file_bytes: bytes | None = None,
    ) -> AnycubicGcodeFile:
        """Renvoie les métadonnées du chemin local ou de file_bytes ; seuls les noms .gcode sont admis. Lève AnycubicGcodeParsingError si les données ou l’état requis sont invalides."""
        if (not full_file_path or len(full_file_path) <= 0) and file_bytes is None:
            raise AnycubicGcodeParsingError(ErrorsGcodeParsing.invalid_path)

        elif (full_file_path and not full_file_path.endswith(".gcode")) or (
            file_name and not file_name.endswith(".gcode")
        ):
            raise AnycubicGcodeParsingError(ErrorsGcodeParsing.invalid_ext)

        return await CloudGcodeFile.async_read_from_file(
            full_file_path=full_file_path,
            file_bytes=file_bytes,
        )

    async def upload_file_to_cloud(
        self,
        full_file_path: str | None = None,
        file_name: str | None = None,
        file_bytes: bytes | None = None,
        temp_file: bool = False,
    ) -> int:
        """Renvoie l’identifiant du fichier transféré ; temp_file réserve un transfert sans conservation cloud."""
        file_upload = CloudUpload(
            api_parent=self,
            full_file_path=full_file_path,
            file_name=file_name,
            file_bytes=file_bytes,
            is_temp_file=temp_file,
        )

        return await file_upload.async_process_upload()

    async def print_with_cloud_file_id(
        self,
        printer: AnycubicPrinter,
        cloud_file_id: int,
        ams_box_mapping: list[AnycubicMaterialMapping] | None = None,
        temp_file: bool = False,
        *,
        allow_retry: bool = False,
        retry_slicer_not_ready: bool = False,
    ) -> str | None:
        """Renvoie l’identifiant ou None si incertain. Les refus explicites partagent cinq essais.

        allow_retry autorise deux reprises sur « No file found ». retry_slicer_not_ready est
        réservé au lancement juste après un transfert.
        """
        if printer is None:
            raise AnycubicAPIError(ErrorsGeneral.no_printer_to_print)

        if ams_box_mapping and not printer.primary_multi_color_box:
            raise AnycubicAPIError(ErrorsGeneral.no_ace_for_map)

        if ams_box_mapping is None and printer.primary_multi_color_box:
            raise AnycubicAPIError(ErrorsGeneral.no_map_for_ace)

        print_request = AnycubicStartPrintRequestCloud(
            file_id=cloud_file_id,
            is_delete_file=temp_file,
        )

        file_retries = 2 if allow_retry else 0
        for attempt in range(1, CLOUD_PRINT_MAX_ATTEMPTS + 1):
            try:
                return await self._send_order_start_print(
                    printer=printer,
                    print_request=print_request,
                    ams_box_mapping=ams_box_mapping,
                )
            except (AnycubicFileNotFoundError, AnycubicSlicerNotReady) as refusal:
                if attempt == CLOUD_PRINT_MAX_ATTEMPTS:
                    raise
                if isinstance(refusal, AnycubicFileNotFoundError):
                    if not file_retries:
                        raise
                    file_retries -= 1
                elif not retry_slicer_not_ready:
                    raise
                await asyncio.sleep(CLOUD_PRINT_RETRY_DELAY_SECONDS)

    async def print_with_cloud_gcode_id(
        self,
        printer: AnycubicPrinter,
        gcode_id: int,
        slot_index_list: list[int] | None = None,
        file_name: str | None = None,
        *,
        allow_retry: bool = False,
        retry_slicer_not_ready: bool = False,
    ) -> AnycubicPrintResponse:
        """Renvoie une réponse d’impression ; slot_index_list suit l’ordre des matériaux du G-code. Lève AnycubicAPIError, AnycubicGcodeParsingError si les données ou l’état requis sont invalides."""
        if printer is None:
            raise AnycubicAPIError(ErrorsGeneral.no_printer_to_print)

        if slot_index_list is not None and not printer.primary_multi_color_box:
            raise AnycubicAPIError(ErrorsGeneral.no_ace_for_slot_list)

        if slot_index_list is None and printer.primary_multi_color_box:
            raise AnycubicAPIError(ErrorsGeneral.no_slot_list_for_ace)

        proj = await self.fetch_project_gcode_info_fdm(gcode_id)

        if not proj:
            raise AnycubicGcodeParsingError(ErrorsGcodeParsing.fetch_failed)

        if slot_index_list is not None:
            material_list = proj.slice_material_info_list

            if not material_list:
                raise AnycubicGcodeParsingError(ErrorsGcodeParsing.material_list_empty)

            if len(slot_index_list) != len(material_list):
                raise AnycubicGcodeParsingError(
                    ErrorsGcodeParsing.slot_material_list_mismatch.format(
                        len(slot_index_list),
                        len(material_list),
                    )
                )

            ams_box_mapping = printer.build_mapping_for_material_list(
                slot_index_list=slot_index_list,
                material_list=material_list,
            )

        else:
            ams_box_mapping = None

        order_msg_id = await self.print_with_cloud_file_id(
            printer=printer,
            cloud_file_id=proj.id,
            ams_box_mapping=ams_box_mapping,
            allow_retry=allow_retry,
            retry_slicer_not_ready=retry_slicer_not_ready,
        )

        return AnycubicPrintResponse(
            order_msg_id=order_msg_id,
            printer_id=printer.id,
            saved_in_cloud=True,
            file_name=file_name,
            cloud_file_id=proj.id,
            gcode_id=gcode_id,
            material_list=proj.slice_material_info_list,
            ams_box_mapping=ams_box_mapping,
        )

    async def print_and_upload_save_in_cloud(
        self,
        printer: AnycubicPrinter,
        full_file_path: str | None = None,
        file_name: str | None = None,
        file_bytes: bytes | None = None,
        slot_index_list: list[int] | None = None,
    ) -> AnycubicPrintResponse:
        """Transfère puis lance le G-code indexé.

        Lève AnycubicCloudFileNotReady à l’expiration sans envoyer d’ordre d’impression.
        """
        if printer is None:
            raise AnycubicAPIError(ErrorsGeneral.no_printer_to_print)
        if slot_index_list is not None and not printer.primary_multi_color_box:
            raise AnycubicAPIError(ErrorsGeneral.no_ace_for_slot_list)
        if slot_index_list is None and printer.primary_multi_color_box:
            raise AnycubicAPIError(ErrorsGeneral.no_slot_list_for_ace)

        cloud_file_id = await self.upload_file_to_cloud(
            full_file_path=full_file_path,
            file_name=file_name,
            file_bytes=file_bytes,
        )
        uploaded_file = None
        for attempt in range(CLOUD_FILE_READY_MAX_ATTEMPTS):
            try:
                cloud_files = await self.get_user_cloud_files(
                    printable=True,
                    machine_type=0,
                    page=1,
                    limit=10,
                )
            except Exception:
                raise AnycubicCloudFileNotReady() from None
            uploaded_file = next(
                (cloud_file for cloud_file in cloud_files or [] if cloud_file.id == cloud_file_id),
                None,
            )
            if uploaded_file and uploaded_file.gcode_id and uploaded_file.gcode_id > 0:
                break
            if attempt + 1 < CLOUD_FILE_READY_MAX_ATTEMPTS:
                await asyncio.sleep(CLOUD_FILE_READY_RETRY_DELAY_SECONDS)
        else:
            raise AnycubicCloudFileNotReady()

        return await self.print_with_cloud_gcode_id(
            printer=printer,
            gcode_id=uploaded_file.gcode_id,
            slot_index_list=slot_index_list,
            file_name=file_name,
            retry_slicer_not_ready=True,
        )

    async def print_and_upload_no_cloud_save(
        self,
        printer: AnycubicPrinter,
        full_file_path: str | None = None,
        file_name: str | None = None,
        file_bytes: bytes | None = None,
        slot_index_list: list[int] | None = None,
    ) -> AnycubicPrintResponse:
        """Transfère temporairement puis demande l’impression ; renvoie une réponse sans conservation cloud. slot_index_list donne un emplacement interne par filament du projet (lu au paint_index) ou par filament utilisé (ordre de paint_info). Lève AnycubicAPIError, AnycubicGcodeParsingError si les données ou l’état requis sont invalides."""
        if printer is None:
            raise AnycubicAPIError(ErrorsGeneral.no_printer_to_print)

        if slot_index_list is not None and not printer.primary_multi_color_box:
            raise AnycubicAPIError(ErrorsGeneral.no_ace_for_slot_list)

        if slot_index_list is None and printer.primary_multi_color_box:
            raise AnycubicAPIError(ErrorsGeneral.no_slot_list_for_ace)

        if slot_index_list is not None:
            gcode_file = await self.read_gcode_file(
                full_file_path=full_file_path,
                file_name=file_name,
                file_bytes=file_bytes,
            )
            material_list = gcode_file.material_list

            if not material_list:
                raise AnycubicGcodeParsingError(ErrorsGcodeParsing.material_list_empty)

            aligned_slots = gcode_file.slots_for_materials(slot_index_list)
            if aligned_slots is None:
                raise AnycubicGcodeParsingError(
                    ErrorsGcodeParsing.slot_material_list_mismatch.format(
                        len(slot_index_list),
                        len(material_list),
                    )
                )

            ams_box_mapping = printer.build_mapping_for_material_list(
                slot_index_list=aligned_slots,
                material_list=material_list,
            )

        else:
            material_list = None
            ams_box_mapping = None

        cloud_file_id = await self.upload_file_to_cloud(
            full_file_path=full_file_path,
            file_name=file_name,
            file_bytes=file_bytes,
            temp_file=True,
        )

        order_msg_id = await self.print_with_cloud_file_id(
            printer=printer,
            cloud_file_id=cloud_file_id,
            ams_box_mapping=ams_box_mapping,
            temp_file=True,
            retry_slicer_not_ready=True,
        )

        return AnycubicPrintResponse(
            order_msg_id=order_msg_id,
            printer_id=printer.id,
            saved_in_cloud=False,
            file_name=file_name,
            cloud_file_id=cloud_file_id,
            material_list=material_list,
            ams_box_mapping=ams_box_mapping,
        )
