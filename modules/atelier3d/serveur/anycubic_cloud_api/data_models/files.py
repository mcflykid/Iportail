"""Modèles des fichiers machine, des fichiers cloud et du quota de stockage."""
from __future__ import annotations

from typing import Any


class AnycubicCloudFile:
    """Métadonnées et références d’un fichier conservé dans le stockage cloud."""
    __slots__ = (
        "_id",
        "_user_id",
        "_post_id",
        "_filename",
        "_time",
        "_size",
        "_status",
        "_ip",
        "_old_filename",
        "_img_status",
        "_device_type",
        "_file_type",
        "_md5",
        "_url",
        "_thumbnail",
        "_is_delete",
        "_update_time",
        "_uuid",
        "_store_type",
        "_bucket",
        "_region",
        "_path",
        "_thumbnail_nonce",
        "_sliceparse_nonce",
        "_file_extension",
        "_name_counts",
        "_source_user_upload_id",
        "_origin_post_id",
        "_stl_user_upload_id",
        "_is_official_slice",
        "_triangles_count",
        "_is_parse",
        "_source_type",
        "_file_source",
        "_user_lock_space_id",
        "_origin_file_md5",
        "_is_temp_file",
        "_official_file_key",
        "_official_file_id",
        "_simplify_model",
        "_size_x",
        "_size_y",
        "_size_z",
        "_estimate",
        "_material_name",
        "_layer_height",
        "_supplies_usage",
        "_gcode_id",
        "_printer_names",
        "_slice_param",
    )

    def __init__(
        self,
        id: int,
        user_id: Any = None,
        post_id: Any = None,
        filename: Any = None,
        time: Any = None,
        size: int | None = None,
        status: Any = None,
        ip: Any = None,
        old_filename: str | None = None,
        img_status: Any = None,
        device_type: Any = None,
        file_type: Any = None,
        md5: Any = None,
        url: Any = None,
        thumbnail: Any = None,
        is_delete: Any = None,
        update_time: Any = None,
        uuid: Any = None,
        store_type: Any = None,
        bucket: Any = None,
        region: Any = None,
        path: Any = None,
        thumbnail_nonce: Any = None,
        sliceparse_nonce: Any = None,
        file_extension: Any = None,
        name_counts: Any = None,
        source_user_upload_id: Any = None,
        origin_post_id: Any = None,
        stl_user_upload_id: Any = None,
        is_official_slice: Any = None,
        triangles_count: Any = None,
        is_parse: Any = None,
        source_type: Any = None,
        file_source: Any = None,
        user_lock_space_id: Any = None,
        origin_file_md5: Any = None,
        is_temp_file: Any = None,
        official_file_key: Any = None,
        official_file_id: Any = None,
        simplify_model: Any = None,
        size_x: Any = None,
        size_y: Any = None,
        size_z: Any = None,
        estimate: Any = None,
        material_name: Any = None,
        layer_height: Any = None,
        supplies_usage: Any = None,
        gcode_id: int | None = None,
        printer_names: Any = None,
        slice_param: Any = None,
    ) -> None:
        """Initialise le modèle et ses données locales depuis les paramètres fournis."""
        self._id: int = int(id)
        self._user_id = user_id
        self._post_id = post_id
        self._filename = filename
        self._time = time
        self._size: int = int(size) if size is not None else 0
        self._status = status
        self._ip = ip
        self._old_filename: str | None = str(old_filename) if old_filename is not None else None
        self._img_status = img_status
        self._device_type = device_type
        self._file_type = file_type
        self._md5 = md5
        self._url = url
        self._thumbnail = thumbnail
        self._is_delete = is_delete
        self._update_time = update_time
        self._uuid = uuid
        self._store_type = store_type
        self._bucket = bucket
        self._region = region
        self._path = path
        self._thumbnail_nonce = thumbnail_nonce
        self._sliceparse_nonce = sliceparse_nonce
        self._file_extension = file_extension
        self._name_counts = name_counts
        self._source_user_upload_id = source_user_upload_id
        self._origin_post_id = origin_post_id
        self._stl_user_upload_id = stl_user_upload_id
        self._is_official_slice = is_official_slice
        self._triangles_count = triangles_count
        self._is_parse = is_parse
        self._source_type = source_type
        self._file_source = file_source
        self._user_lock_space_id = user_lock_space_id
        self._origin_file_md5 = origin_file_md5
        self._is_temp_file = is_temp_file
        self._official_file_key = official_file_key
        self._official_file_id = official_file_id
        self._simplify_model = simplify_model
        self._size_x = size_x
        self._size_y = size_y
        self._size_z = size_z
        self._estimate = estimate
        self._material_name = material_name
        self._layer_height = layer_height
        self._supplies_usage = supplies_usage
        self._gcode_id: int | None = int(gcode_id) if gcode_id is not None else None
        self._printer_names = printer_names
        self._slice_param = slice_param

    @classmethod
    def from_json(cls, data: dict[str, Any] | None) -> AnycubicCloudFile | None:
        """Construit AnycubicCloudFile depuis data ; renvoie None si data vaut None ; champs absents à None, id à -999."""
        if data is None:
            return None

        return cls(
            id=data.get('id', -999),
            user_id=data.get('user_id'),
            post_id=data.get('post_id'),
            filename=data.get('filename'),
            time=data.get('time'),
            size=data.get('size'),
            status=data.get('status'),
            ip=data.get('ip'),
            old_filename=data.get('old_filename'),
            img_status=data.get('img_status'),
            device_type=data.get('device_type'),
            file_type=data.get('file_type'),
            md5=data.get('md5'),
            url=data.get('url'),
            thumbnail=data.get('thumbnail'),
            is_delete=data.get('is_delete'),
            update_time=data.get('update_time'),
            uuid=data.get('uuid'),
            store_type=data.get('store_type'),
            bucket=data.get('bucket'),
            region=data.get('region'),
            path=data.get('path'),
            thumbnail_nonce=data.get('thumbnail_nonce'),
            sliceparse_nonce=data.get('sliceparse_nonce'),
            file_extension=data.get('file_extension'),
            name_counts=data.get('name_counts'),
            source_user_upload_id=data.get('source_user_upload_id'),
            origin_post_id=data.get('origin_post_id'),
            stl_user_upload_id=data.get('stl_user_upload_id'),
            is_official_slice=data.get('is_official_slice'),
            triangles_count=data.get('triangles_count'),
            is_parse=data.get('is_parse'),
            source_type=data.get('source_type'),
            file_source=data.get('file_source'),
            user_lock_space_id=data.get('user_lock_space_id'),
            origin_file_md5=data.get('origin_file_md5'),
            is_temp_file=data.get('is_temp_file'),
            official_file_key=data.get('official_file_key'),
            official_file_id=data.get('official_file_id'),
            simplify_model=data.get('simplify_model'),
            size_x=data.get('size_x'),
            size_y=data.get('size_y'),
            size_z=data.get('size_z'),
            estimate=data.get('estimate'),
            material_name=data.get('material_name'),
            layer_height=data.get('layer_height'),
            supplies_usage=data.get('supplies_usage'),
            gcode_id=data.get('gcode_id'),
            printer_names=data.get('printer_names'),
            slice_param=data.get('slice_param'),
        )

    @property
    def id(self) -> int:
        """Identifiant constructeur de cet objet."""
        return self._id

    @property
    def gcode_id(self) -> int | None:
        """Identifiant cloud du G-code associé."""
        return self._gcode_id

    @property
    def old_filename(self) -> str | None:
        """Nom d’origine du fichier dans le stockage cloud."""
        return self._old_filename

    @property
    def size(self) -> int:
        """Taille du fichier en octets, telle que rapportée par le stockage constructeur."""
        return self._size

    @property
    def size_mb(self) -> float:
        """Taille du fichier convertie en mégaoctets par le modèle."""
        return self._size / 1e6

    @property
    def data_object(self) -> dict[str, Any]:
        """Dictionnaire avec id, name (ancien nom de fichier) et size_mb."""
        return {
            'id': self.id,
            'name': self.old_filename,
            'size_mb': self.size_mb,
        }

    def __repr__(self) -> str:
        """Renvoie une représentation de diagnostic du modèle ; peut contenir des données constructeur privées."""
        return (
            f"AnycubicCloudFile("
            f"id={self._id}, "
            f"user_id={self._user_id}, "
            f"post_id={self._post_id}, "
            f"filename={self._filename}, "
            f"time={self._time}, "
            f"size={self._size}, "
            f"status={self._status}, "
            f"ip={self._ip}, "
            f"old_filename={self._old_filename}, "
            f"img_status={self._img_status}, "
            f"device_type={self._device_type}, "
            f"file_type={self._file_type}, "
            f"md5={self._md5}, "
            f"url={self._url}, "
            f"thumbnail={self._thumbnail}, "
            f"is_delete={self._is_delete}, "
            f"update_time={self._update_time}, "
            f"uuid={self._uuid}, "
            f"store_type={self._store_type}, "
            f"bucket={self._bucket}, "
            f"region={self._region}, "
            f"path={self._path}, "
            f"thumbnail_nonce={self._thumbnail_nonce}, "
            f"sliceparse_nonce={self._sliceparse_nonce}, "
            f"file_extension={self._file_extension}, "
            f"name_counts={self._name_counts}, "
            f"source_user_upload_id={self._source_user_upload_id}, "
            f"origin_post_id={self._origin_post_id}, "
            f"stl_user_upload_id={self._stl_user_upload_id}, "
            f"is_official_slice={self._is_official_slice}, "
            f"triangles_count={self._triangles_count}, "
            f"is_parse={self._is_parse}, "
            f"source_type={self._source_type}, "
            f"file_source={self._file_source}, "
            f"user_lock_space_id={self._user_lock_space_id}, "
            f"origin_file_md5={self._origin_file_md5}, "
            f"is_temp_file={self._is_temp_file}, "
            f"official_file_key={self._official_file_key}, "
            f"official_file_id={self._official_file_id}, "
            f"simplify_model={self._simplify_model}, "
            f"size_x={self._size_x}, "
            f"size_y={self._size_y}, "
            f"size_z={self._size_z}, "
            f"estimate={self._estimate}, "
            f"material_name={self._material_name}, "
            f"layer_height={self._layer_height}, "
            f"supplies_usage={self._supplies_usage}, "
            f"gcode_id={self._gcode_id}, "
            f"printer_names={self._printer_names}, "
            f"slice_param={self._slice_param})"
        )


class AnycubicCloudStore:
    """Quota de stockage cloud exprimé en octets."""
    __slots__ = (
        "_used_bytes",
        "_total_bytes",
        "_used_str",
        "_total_str",
        "_user_file_exists",
    )

    def __init__(
        self,
        used_bytes: int = 0,
        total_bytes: int = 0,
        used_str: str = "",
        total_str: str = "",
        user_file_exists: bool = False,
    ) -> None:
        """Initialise le modèle et ses données locales depuis les paramètres fournis."""
        self._used_bytes: int = int(used_bytes)
        self._total_bytes: int = int(total_bytes)
        self._used_str: str = used_str
        self._total_str: str = total_str
        self._user_file_exists = bool(user_file_exists)

    @classmethod
    def from_json(cls, data: dict[str, Any] | None) -> AnycubicCloudStore | None:
        """Construit AnycubicCloudStore depuis data ; renvoie None si data vaut None, lève KeyError si un champ requis manque."""
        if data is None:
            return None

        return cls(
            used_bytes=data['used_bytes'],
            total_bytes=data['total_bytes'],
            used_str=data['used'],
            total_str=data['total'],
            user_file_exists=data['user_file_exists'],
        )

    @property
    def used_bytes(self) -> int:
        """Espace cloud occupé en octets."""
        return self._used_bytes

    @property
    def total_bytes(self) -> int:
        """Quota total du stockage cloud en octets."""
        return self._total_bytes

    @property
    def available_bytes(self) -> int:
        """Espace cloud encore libre, en octets."""
        return self._total_bytes - self._used_bytes

    def __repr__(self) -> str:
        """Renvoie une représentation de diagnostic du modèle ; peut contenir des données constructeur privées."""
        return (
            f"AnycubicCloudStore("
            f"used={self._used_str}, "
            f"total={self._total_str}, "
            f"user_file_exists={self._user_file_exists})"
        )


class AnycubicFile:
    """Entrée de fichier ou de dossier avec nom, horodatage, taille et chemin du dossier parent."""
    __slots__ = (
        "_filename",
        "_timestamp",
        "_size",
        "_is_dir",
        "_path",
    )

    def __init__(
        self,
        filename: str,
        timestamp: int | None,
        size: int | None,
        is_dir: bool,
        path: str = "/",
    ) -> None:
        """Initialise le modèle et ses données locales depuis les paramètres fournis."""
        self._filename: str = str(filename)
        self._timestamp: int = int(timestamp) if timestamp is not None else 0
        self._size: int = int(size) if size is not None else 0
        self._is_dir: bool = bool(is_dir)
        self._path: str = path

    @classmethod
    def from_json(cls, data: dict[str, Any] | None, path: str = "/") -> AnycubicFile | None:
        """Construit AnycubicFile depuis data ; renvoie None si data vaut None, lève KeyError si un champ requis manque."""
        if data is None:
            return None

        return cls(
            filename=data['filename'],
            timestamp=data.get('timestamp'),
            size=data.get('size'),
            is_dir=data['is_dir'],
            path=path,
        )

    @property
    def filename(self) -> str:
        """Nom du fichier rapporté par l’imprimante."""
        return self._filename

    @property
    def timestamp(self) -> int:
        """Horodatage de l’entrée ; 0 si absent."""
        return self._timestamp

    @property
    def size(self) -> int:
        """Taille du fichier en octets, telle que rapportée par le stockage constructeur."""
        return self._size

    @property
    def size_mb(self) -> float:
        """Taille du fichier convertie en mégaoctets par le modèle."""
        return self._size / 1e6 if self._size else self._size

    @property
    def is_dir(self) -> bool:
        """Indique si l’entrée représente un dossier."""
        return self._is_dir

    @property
    def path(self) -> str:
        """Dossier parent de l’entrée de fichier."""
        return self._path

    @property
    def data_object(self) -> dict[str, str | float | bool]:
        """Représentation sérialisée des champs du modèle."""
        return {
            'name': self._filename,
            'size_mb': self.size_mb,
            'is_dir': self.is_dir,
            'path': self.path,
        }

    def __repr__(self) -> str:
        """Renvoie une représentation de diagnostic du modèle ; peut contenir des données constructeur privées."""
        return (
            f"AnycubicFile("
            f"filename={self._filename}, "
            f"timestamp={self._timestamp}, "
            f"size={self._size}, "
            f"is_dir={self._is_dir}, "
            f"path={self._path})"
        )
