"""Envoi vers le stockage cloud propre à l'atelier : fichier envoyé en flux et quota toujours libéré, hors de la bibliothèque amont."""

from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING

from aiofiles.os import stat as aio_stat

from anycubic_cloud_api.exceptions.error_strings import ErrorsCloudUpload
from anycubic_cloud_api.exceptions.exceptions import AnycubicAPIError
from anycubic_cloud_api.models.cloud_upload import AnycubicCloudUpload

if TYPE_CHECKING:
    from anycubic_cloud_api.anycubic_api import AnycubicAPI


class CloudUpload(AnycubicCloudUpload):
    """Reprend telles quelles nos versions de la mesure, du transfert et du cycle de réservation."""

    __slots__ = ()

    def __init__(
        self,
        api_parent: AnycubicAPI,
        full_file_path: str | None = None,
        file_name: str | None = None,
        file_bytes: bytes | None = None,
        is_temp_file: bool = False,
    ) -> None:
        """Garde le nom donné pour un fichier local (l'amont prend toujours le nom du chemin) ; le reste vient de l'amont."""
        super().__init__(
            api_parent,
            full_file_path=full_file_path,
            file_name=file_name,
            file_bytes=file_bytes,
            is_temp_file=is_temp_file,
        )
        if full_file_path is not None and file_name:
            self._file_name = file_name

    def check_data_is_valid(self) -> None:
        """Refuse un transfert sans chemin ni contenu binaire. Lève AnycubicAPIError si les données ou l’état requis sont invalides."""
        if not self._is_file and not self.valid_bytes:
            raise AnycubicAPIError(ErrorsCloudUpload.empty_file_bytes.format(self.file_name))

    async def async_measure_file(self) -> None:
        """Déduit la taille avant réservation sans charger les fichiers locaux."""
        if self.full_file_path:
            self.set_file_size((await aio_stat(self.full_file_path)).st_size)
        elif self.file_bytes is not None:
            self.set_file_size(len(self.file_bytes))

    async def async_upload_and_set_cloud_file_id(self) -> None:
        """Transfère vers le stockage signé puis enregistre le fichier ; propage les erreurs de transfert. Lève AnycubicAPIError si les données ou l’état requis sont invalides."""
        if self._lock_data is None:
            raise AnycubicAPIError(ErrorsCloudUpload.missing_lock_data)
        if self.lock_file_id is None:
            raise AnycubicAPIError(ErrorsCloudUpload.missing_lock_file_id)

        url = self._lock_data["preSignUrl"]
        if self.full_file_path:
            with open(self.full_file_path, "rb") as source:
                await self._api_parent._fetch_aws_put_resp(final_url=url, put_data=source)
        elif self.file_bytes is not None:
            await self._api_parent._fetch_aws_put_resp(final_url=url, put_data=self.file_bytes)
        else:
            raise AnycubicAPIError(ErrorsCloudUpload.missing_file_bytes)

        cloud_file_id = await self._api_parent._claim_file_upload_from_aws(self.lock_file_id)
        self.set_cloud_file_id(cloud_file_id)

    async def async_process_upload(self) -> int:
        """Renvoie l’identifiant cloud et tente la libération du quota même si le transfert échoue."""
        await self.async_check_path_is_valid()
        await self.async_measure_file()
        self.check_data_is_valid()
        self.check_size_is_valid()
        await self.async_check_available_cloud_space()
        await self.async_lock_storage_space()

        try:
            await self.async_upload_and_set_cloud_file_id()
        except (Exception, asyncio.CancelledError) as error:
            self.set_error(type(error).__name__)
            raise
        finally:
            try:
                await self.async_unlock_storage_space()
            except Exception as cleanup_error:
                if self.upload_error is None:
                    raise
                # Une erreur de nettoyage ne doit pas masquer la cause du transfert.
                self._api_parent._log_to_debug(
                    "Libération du quota non confirmée (" + type(cleanup_error).__name__ + ")"
                )

        assert self.cloud_file_id is not None
        await self.async_check_decreased_cloud_space()
        return self.cloud_file_id
