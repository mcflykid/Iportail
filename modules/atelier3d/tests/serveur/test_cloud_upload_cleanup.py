"""Cycle de quota cloud avec transport simulé et fichier de démonstration."""

import asyncio
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch
from functools import partial

from anycubic.cloud_upload import CloudUpload
from anycubic.cloud_functions import CloudAPIFunctions
from anycubic.exceptions import AnycubicCloudFileNotReady, AnycubicSlicerNotReady
from anycubic_cloud_api.api.functions import AnycubicAPIFunctions
from anycubic_cloud_api.data_models.files import AnycubicCloudFile
from anycubic_cloud_api.exceptions.exceptions import AnycubicAPIError, AnycubicFileNotFoundError


class CloudUploadCleanup(unittest.IsolatedAsyncioTestCase):
    """La réservation est libérée dans les cas d’échec et d’annulation."""

    async def test_local_file_measurement_uses_real_async_stat(self):
        """Le chemin multipart doit être mesurable sans remplacer aiofiles par un faux lecteur."""
        with TemporaryDirectory() as directory:
            path = Path(directory) / "fixture.gcode"
            path.write_bytes(b"; fixture, aucun envoi\n")
            upload = CloudUpload(api_parent=SimpleNamespace(), full_file_path=str(path))
            await upload.async_check_path_is_valid()
            await upload.async_measure_file()
            self.assertEqual(upload.file_size, path.stat().st_size)

    async def test_local_upload_streams_file_and_releases_reservation(self):
        """Le parcours fichier complet mesure puis transfère sans conserver les octets en mémoire."""
        with TemporaryDirectory() as directory:
            path = Path(directory) / "fixture.gcode"
            content = b"; aucun ordre, transport simule\n"
            path.write_bytes(content)

            async def receive(*, final_url, put_data):
                self.assertEqual(final_url, "https://example.test/upload")
                self.assertEqual(put_data.read(), content)

            api = SimpleNamespace(
                get_user_cloud_store=AsyncMock(
                    side_effect=[
                        SimpleNamespace(available_bytes=1024),
                        SimpleNamespace(available_bytes=1024 - len(content)),
                    ]
                ),
                _lock_storage_space=AsyncMock(
                    return_value={"id": 42, "preSignUrl": "https://example.test/upload"}
                ),
                _fetch_aws_put_resp=AsyncMock(side_effect=receive),
                _claim_file_upload_from_aws=AsyncMock(return_value=99),
                _unlock_storage_space=AsyncMock(),
                _log_to_debug=Mock(),
            )
            upload = CloudUpload(api, full_file_path=str(path))
            self.assertEqual(await upload.async_process_upload(), 99)
            api._lock_storage_space.assert_awaited_once_with(
                file_size=len(content), file_name="fixture.gcode", is_temp_file=False
            )
            api._unlock_storage_space.assert_awaited_once_with(42, is_delete_cos=False)
            api._fetch_aws_put_resp.assert_awaited_once()
            self.assertIsNone(upload.file_bytes)

    async def test_client_upload_uses_workshop_upload(self):
        """Le client envoie en flux, garde le nom choisi et libère le quota si le transfert échoue."""
        with TemporaryDirectory() as directory:
            path = Path(directory) / "chemin.gcode"
            path.write_bytes(b"; aucun ordre, transport simule\n")
            streamed = []

            async def receive(*, final_url, put_data):
                streamed.append(not isinstance(put_data, bytes))

            api = SimpleNamespace(
                get_user_cloud_store=AsyncMock(
                    side_effect=[
                        SimpleNamespace(available_bytes=1024),
                        SimpleNamespace(available_bytes=990),
                    ]
                ),
                _lock_storage_space=AsyncMock(
                    return_value={"id": 42, "preSignUrl": "https://example.test/upload"}
                ),
                _fetch_aws_put_resp=AsyncMock(side_effect=receive),
                _claim_file_upload_from_aws=AsyncMock(return_value=99),
                _unlock_storage_space=AsyncMock(),
                _log_to_debug=Mock(),
            )
            sent = await CloudAPIFunctions.upload_file_to_cloud(
                api, full_file_path=str(path), file_name="nom-choisi.gcode"
            )
            self.assertEqual(sent, 99)
            self.assertEqual(streamed, [True])
            self.assertEqual(
                api._lock_storage_space.await_args.kwargs["file_name"], "nom-choisi.gcode"
            )

            api._unlock_storage_space.reset_mock()
            api._fetch_aws_put_resp.side_effect = TimeoutError()
            api.get_user_cloud_store.side_effect = [SimpleNamespace(available_bytes=1024)]
            with self.assertRaises(TimeoutError):
                await CloudAPIFunctions.upload_file_to_cloud(
                    api, full_file_path=str(path), temp_file=True
                )
            api._unlock_storage_space.assert_awaited_once_with(42, is_delete_cos=True)

    async def test_failure_and_cancellation_release_quota(self):
        """Un échec du PUT ne valide pas le fichier et demande le nettoyage."""
        for failure in (TimeoutError(), asyncio.CancelledError()):
            with self.subTest(failure=type(failure).__name__):
                api = SimpleNamespace(
                    _lock_storage_space=AsyncMock(
                        return_value={"id": 42, "preSignUrl": "https://example.test/upload"}
                    ),
                    _fetch_aws_put_resp=AsyncMock(side_effect=failure),
                    _claim_file_upload_from_aws=AsyncMock(),
                    _unlock_storage_space=AsyncMock(),
                    _log_to_debug=Mock(),
                )
                upload = CloudUpload(
                    api, file_name="fixture.gcode", file_bytes=b"G28", is_temp_file=True
                )
                with self.assertRaises(type(failure)) as caught:
                    await upload.async_process_upload()
                self.assertIs(caught.exception, failure)
                api._claim_file_upload_from_aws.assert_not_awaited()
                api._unlock_storage_space.assert_awaited_once_with(42, is_delete_cos=True)

    async def test_missing_print_acknowledgement_never_repeats_order(self):
        """Une réponse sans identifiant reste incertaine même avec reprise explicite autorisée."""
        printer = SimpleNamespace(primary_multi_color_box=None)
        send = AsyncMock(return_value=None)
        api = SimpleNamespace(_send_order_start_print=send)
        for options in ({}, {"allow_retry": True}):
            self.assertIsNone(
                await CloudAPIFunctions.print_with_cloud_file_id(api, printer, 42, **options)
            )
            send.assert_awaited_once()
            send.reset_mock()
        send.side_effect = AnycubicFileNotFoundError()
        with self.assertRaises(AnycubicFileNotFoundError):
            await CloudAPIFunctions.print_with_cloud_file_id(api, printer, 42)
        send.assert_awaited_once()

    async def test_saved_and_temporary_uploads_send_at_most_one_order(self):
        """Les deux chemins passent par le vrai choix de reprise du client."""
        printer = SimpleNamespace(id=7, primary_multi_color_box=None)
        send = AsyncMock()
        upload = AsyncMock(return_value=42)
        file = SimpleNamespace(id=42, gcode_id=80, slice_material_info_list=[])
        api = SimpleNamespace(
            upload_file_to_cloud=upload,
            get_user_cloud_files=AsyncMock(return_value=[file]),
            fetch_project_gcode_info_fdm=AsyncMock(return_value=file),
            _send_order_start_print=send,
        )
        api.print_with_cloud_file_id = partial(CloudAPIFunctions.print_with_cloud_file_id, api)
        api.print_with_cloud_gcode_id = partial(CloudAPIFunctions.print_with_cloud_gcode_id, api)
        for method, temporary in (
            (CloudAPIFunctions.print_and_upload_save_in_cloud, False),
            (CloudAPIFunctions.print_and_upload_no_cloud_save, True),
        ):
            with self.subTest(temporary=temporary):
                upload.reset_mock()
                send.reset_mock(side_effect=True)
                send.return_value = None
                response = await method(api, printer, file_name="fixture.gcode", file_bytes=b"G28")
                self.assertIsNone(response.event_dict["order_msg_id"])
                self.assertEqual(response.event_dict["saved_in_cloud"], not temporary)
                self.assertEqual(upload.await_args.kwargs.get("temp_file", False), temporary)
                send.assert_awaited_once()

                send.reset_mock()
                send.side_effect = AnycubicFileNotFoundError()
                with self.assertRaises(AnycubicFileNotFoundError):
                    await method(api, printer, file_name="fixture.gcode", file_bytes=b"G28")
                send.assert_awaited_once()

                send.reset_mock()
                send.side_effect = [AnycubicSlicerNotReady(), "fixture-order"]
                upload.reset_mock()
                with patch("anycubic.cloud_functions.asyncio.sleep", new_callable=AsyncMock):
                    response = await method(
                        api, printer, file_name="fixture.gcode", file_bytes=b"G28"
                    )
                self.assertEqual(response.event_dict["order_msg_id"], "fixture-order")
                self.assertEqual(send.await_count, 2)
                upload.assert_awaited_once()

    async def test_saved_upload_waits_for_its_cloud_file_to_be_ready(self):
        """Lance uniquement le fichier envoyé, après son indexation Cloud différée."""
        printer = SimpleNamespace(id=7, primary_multi_color_box=None)
        send = AsyncMock(return_value="fixture-order")
        upload = AsyncMock(return_value=42)
        old_file = SimpleNamespace(id=41, gcode_id=79)
        pending_file = SimpleNamespace(id=42, gcode_id=None)
        ready_file = SimpleNamespace(id=42, gcode_id=80)
        api = SimpleNamespace(
            upload_file_to_cloud=upload,
            get_user_cloud_files=AsyncMock(side_effect=[[old_file], [pending_file], [ready_file]]),
            fetch_project_gcode_info_fdm=AsyncMock(
                return_value=SimpleNamespace(id=42, slice_material_info_list=[])
            ),
            _send_order_start_print=send,
        )
        api.print_with_cloud_file_id = partial(CloudAPIFunctions.print_with_cloud_file_id, api)
        api.print_with_cloud_gcode_id = partial(CloudAPIFunctions.print_with_cloud_gcode_id, api)

        with patch("anycubic.cloud_functions.asyncio.sleep", new_callable=AsyncMock) as sleep:
            response = await CloudAPIFunctions.print_and_upload_save_in_cloud(
                api, printer, file_name="fixture.gcode", file_bytes=b"G28"
            )

        self.assertEqual(response.event_dict["order_msg_id"], "fixture-order")
        self.assertEqual(api.get_user_cloud_files.await_count, 3)
        api.fetch_project_gcode_info_fdm.assert_awaited_once_with(80)
        send.assert_awaited_once()
        self.assertEqual(sleep.await_count, 2)

    async def test_saved_upload_expiry_does_not_send_print_order(self):
        """À l’expiration, l’absence du G-code est un résultat connu sans ordre d’impression."""
        printer = SimpleNamespace(id=7, primary_multi_color_box=None)
        send = AsyncMock()
        upload = AsyncMock(return_value=42)
        file_without_gcode = SimpleNamespace(id=42, gcode_id=None)
        api = SimpleNamespace(
            upload_file_to_cloud=upload,
            get_user_cloud_files=AsyncMock(return_value=[file_without_gcode]),
            fetch_project_gcode_info_fdm=AsyncMock(),
            _send_order_start_print=send,
        )

        with patch("anycubic.cloud_functions.asyncio.sleep", new_callable=AsyncMock) as sleep:
            with self.assertRaises(AnycubicCloudFileNotReady):
                await CloudAPIFunctions.print_and_upload_save_in_cloud(
                    api, printer, file_name="fixture.gcode", file_bytes=b"G28"
                )

        self.assertEqual(api.get_user_cloud_files.await_count, 5)
        self.assertEqual(sleep.await_count, 4)
        api.fetch_project_gcode_info_fdm.assert_not_awaited()
        send.assert_not_awaited()

    async def test_saved_upload_does_not_treat_zero_gcode_id_as_ready(self):
        """L’identifiant nul de l’index Cloud ne déclenche ni lecture du projet ni ordre."""
        printer = SimpleNamespace(id=7, primary_multi_color_box=None)
        send = AsyncMock()
        upload = AsyncMock(return_value=42)
        file_without_gcode = AnycubicCloudFile.from_json({"id": 42, "gcode_id": 0})
        self.assertEqual(file_without_gcode.gcode_id, 0)
        api = SimpleNamespace(
            upload_file_to_cloud=upload,
            get_user_cloud_files=AsyncMock(return_value=[file_without_gcode]),
            fetch_project_gcode_info_fdm=AsyncMock(),
            _send_order_start_print=send,
        )
        api.print_with_cloud_gcode_id = partial(CloudAPIFunctions.print_with_cloud_gcode_id, api)

        with patch("anycubic.cloud_functions.CLOUD_FILE_READY_MAX_ATTEMPTS", 1):
            with self.assertRaises(AnycubicCloudFileNotReady):
                await CloudAPIFunctions.print_and_upload_save_in_cloud(
                    api, printer, file_name="fixture.gcode", file_bytes=b"G28"
                )

        api.fetch_project_gcode_info_fdm.assert_not_awaited()
        send.assert_not_awaited()

    async def test_saved_upload_lookup_error_means_no_print_order_was_sent(self):
        """Une erreur de lecture après transfert devient un résultat connu sans demande d’impression."""
        printer = SimpleNamespace(id=7, primary_multi_color_box=None)
        send = AsyncMock()
        upload = AsyncMock(return_value=42)
        api = SimpleNamespace(
            upload_file_to_cloud=upload,
            get_user_cloud_files=AsyncMock(side_effect=RuntimeError("fixture-private-error")),
            fetch_project_gcode_info_fdm=AsyncMock(),
            _send_order_start_print=send,
        )

        with self.assertRaises(AnycubicCloudFileNotReady) as caught:
            await CloudAPIFunctions.print_and_upload_save_in_cloud(
                api, printer, file_name="fixture.gcode", file_bytes=b"G28"
            )

        self.assertNotIn("fixture-private-error", str(caught.exception))
        upload.assert_awaited_once()
        api.fetch_project_gcode_info_fdm.assert_not_awaited()
        send.assert_not_awaited()


class CloudPrintRetry(unittest.IsolatedAsyncioTestCase):
    """Injecte les réponses de sendOrder sans connexion au Cloud ni à l’imprimante."""

    def api_replying(self, *replies):
        """Branche les méthodes de lancement sur un transport HTTP fictif."""
        api = SimpleNamespace(_fetch_api_resp=AsyncMock(side_effect=replies), _log_to_error=Mock())
        api._send_anycubic_order = partial(CloudAPIFunctions._send_anycubic_order, api)
        api._send_order_start_print = partial(AnycubicAPIFunctions._send_order_start_print, api)
        api.print_with_cloud_file_id = partial(CloudAPIFunctions.print_with_cloud_file_id, api)
        return api

    async def test_existing_cloud_file_and_reprint_never_retry_slicer_refusal(self):
        """Le lancement depuis les fichiers et la réimpression gardent un seul envoi."""
        printer = SimpleNamespace(id=7, primary_multi_color_box=None)
        slicer = {"code": 0, "data": None, "msg": "No slicer found"}
        success = {"code": 1, "data": {"msgid": "fixture-order"}}
        for options in ({}, {"allow_retry": False}):
            with self.subTest(options=options):
                api = self.api_replying(slicer, success)
                api.fetch_project_gcode_info_fdm = AsyncMock(
                    return_value=SimpleNamespace(id=42, slice_material_info_list=[])
                )
                with patch(
                    "anycubic.cloud_functions.asyncio.sleep", new_callable=AsyncMock
                ) as sleep:
                    with self.assertRaises(AnycubicSlicerNotReady):
                        await CloudAPIFunctions.print_with_cloud_gcode_id(
                            api, printer, 80, **options
                        )
                api._fetch_api_resp.assert_awaited_once()
                sleep.assert_not_awaited()

    async def test_mixed_refusals_share_five_attempts(self):
        """Le cinquième refus remonte et une éventuelle acceptation au sixième reste ignorée."""
        printer = SimpleNamespace(id=7, primary_multi_color_box=None)
        slicer = {"code": 0, "data": None, "msg": "No slicer found"}
        missing = {"code": 0, "data": None, "msg": "No file found"}
        success = {"code": 1, "data": {"msgid": "fixture-order"}}
        for replies, refusal in (
            ([slicer] * 5, AnycubicSlicerNotReady),
            ([missing, slicer, slicer, missing, slicer], AnycubicSlicerNotReady),
            ([slicer, missing, slicer, slicer, missing], AnycubicFileNotFoundError),
        ):
            with self.subTest(replies=replies):
                api = self.api_replying(*replies, success)
                with patch(
                    "anycubic.cloud_functions.asyncio.sleep", new_callable=AsyncMock
                ) as sleep:
                    with self.assertRaises(refusal):
                        await api.print_with_cloud_file_id(
                            printer, 42, allow_retry=True, retry_slicer_not_ready=True
                        )
                self.assertEqual(api._fetch_api_resp.await_count, 5)
                self.assertEqual([call.args for call in sleep.await_args_list], [(3,)] * 4)

    async def test_file_not_found_keeps_its_own_retry_limit(self):
        """Même après un refus slicer, le troisième refus de fichier arrête les essais."""
        printer = SimpleNamespace(id=7, primary_multi_color_box=None)
        slicer = {"code": 0, "data": None, "msg": "No slicer found"}
        missing = {"code": 0, "data": None, "msg": "No file found"}
        api = self.api_replying(slicer, missing, missing, missing)
        with patch("anycubic.cloud_functions.asyncio.sleep", new_callable=AsyncMock) as sleep:
            with self.assertRaises(AnycubicFileNotFoundError):
                await api.print_with_cloud_file_id(
                    printer, 42, allow_retry=True, retry_slicer_not_ready=True
                )
        self.assertEqual(api._fetch_api_resp.await_count, 4)
        self.assertEqual(sleep.await_count, 3)

    async def test_uncertain_result_or_other_error_ends_retries(self):
        """Une absence d’accusé, un autre refus ou une panne interrompt la série."""
        printer = SimpleNamespace(id=7, primary_multi_color_box=None)
        slicer = {"code": 0, "data": None, "msg": "No slicer found"}
        for reply, error in (
            ({"code": 1, "data": {}}, None),
            ({"code": 0, "data": None, "msg": "Device busy"}, AnycubicAPIError),
            (TimeoutError(), TimeoutError),
        ):
            with self.subTest(reply=reply):
                api = self.api_replying(slicer, reply)
                with patch(
                    "anycubic.cloud_functions.asyncio.sleep", new_callable=AsyncMock
                ) as sleep:
                    if error is None:
                        self.assertIsNone(
                            await api.print_with_cloud_file_id(
                                printer, 42, retry_slicer_not_ready=True
                            )
                        )
                    else:
                        with self.assertRaises(error):
                            await api.print_with_cloud_file_id(
                                printer, 42, retry_slicer_not_ready=True
                            )
                self.assertEqual(api._fetch_api_resp.await_count, 2)
                sleep.assert_awaited_once_with(3)
