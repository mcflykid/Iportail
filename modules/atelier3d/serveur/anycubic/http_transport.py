"""Transport HTTP propre à l'atelier : 401, 429, transferts en flux et ordres sans redirection, hors de la bibliothèque amont."""

from __future__ import annotations

import asyncio
from email.utils import parsedate_to_datetime
import json
import math
import os
import time
from typing import Any, BinaryIO

import aiohttp

from anycubic_cloud_api.const.api_endpoints import API_ENDPOINT
from anycubic_cloud_api.const.const import (
    AUTH_DOMAIN,
    MAX_API_FETCH_TIME_WARN,
    WARN_INTERVAL_API_DURATION,
)
from anycubic_cloud_api.exceptions.error_strings import (
    ErrorsAPIParsing,
)
from anycubic_cloud_api.exceptions.exceptions import (
    AnycubicAPIParsingError,
    AnycubicAuthError,
)
from anycubic_cloud_api.models.http import HTTP_METHODS, AnycubicAPIEndpoint

from anycubic_cloud_api.api.base import AnycubicAPIBase

# Remplace les valeurs par défaut {} de l'amont : chaque appel reçoit un dictionnaire neuf, None garde son sens.
DEFAULT_EMPTY: Any = object()


class AnycubicHTTPUnauthorized(AnycubicAPIParsingError):
    """Réponse HTTP 401, sans conserver ni exposer son éventuel corps d’authentification."""

    def __init__(self, has_data=False):
        """Marque une réponse 401 contenant un résultat exploitable, sans conserver le corps."""
        self.has_data = bool(has_data)
        super().__init__("Refus HTTP 401 Anycubic")


class AnycubicRateLimited(AnycubicAPIParsingError):
    """Limitation fournisseur avec délai seul, sans corps ni secret et sans reprise implicite."""

    def __init__(self, retry_after=60):
        """Conserve un délai positif en secondes pour bloquer les appels suivants du compte."""
        self.retry_after = max(1, math.ceil(retry_after))
        super().__init__(
            "Le Cloud limite temporairement les requêtes. Réessayez après le délai indiqué."
        )

    @classmethod
    def from_header(cls, value, *, now=None):
        """Accepte Retry-After en secondes ou date HTTP ; applique 60 s si la valeur est absente ou invalide."""
        now = time.time() if now is None else now
        try:
            if isinstance(value, str) and value.isdecimal():
                seconds = int(value)
            else:
                seconds = parsedate_to_datetime(value).timestamp() - now
            if not math.isfinite(seconds) or seconds <= 0:
                seconds = 60
        except (TypeError, ValueError, OverflowError, AttributeError):
            seconds = 60
        return cls(seconds)


# Preuve : veille amont du 17/11 (docs/protocole/JOURNAL-VEILLE.md, A1). Non vu chez nous sur le cloud réel.
TOKEN_EXCHANGE_RATE_LIMIT_MESSAGE = "请求过于频繁"
TOKEN_EXCHANGE_RATE_LIMIT_WAIT = 6
TOKEN_EXCHANGE_RATE_LIMIT_RETRIES = 3
TOKEN_EXCHANGE_RETRY_LATER_SECONDS = 60


class AnycubicTokenExchangeRateLimited(AnycubicRateLimited):
    """Échange de jeton refusé « trop fréquent » après les attentes bornées ; ni jeton rejeté ni reconnexion requise."""

    def __init__(self):
        """Demande de réessayer plus tard, sans conserver le message du fournisseur."""
        super().__init__(TOKEN_EXCHANGE_RETRY_LATER_SECONDS)


def _is_token_exchange_rate_limited(resp: Any) -> bool:
    """Reconnaît code 0 + message « trop fréquent » sans jeton ; le message n’est jamais recopié."""
    return (
        isinstance(resp, dict)
        and str(resp.get("code")) == "0"
        and not resp.get("data")
        and isinstance(resp.get("msg"), str)
        and TOKEN_EXCHANGE_RATE_LIMIT_MESSAGE in resp["msg"]
    )


class CloudHTTPTransport(AnycubicAPIBase):
    """Reprend telles quelles nos versions des méthodes HTTP de l'amont ; insérée dans CloudPageAPI avant la bibliothèque."""

    __slots__ = ()

    async def _fetch_ext_resp(
        self,
        method: HTTP_METHODS,
        base_url: str,
        query: dict[str, Any] | None = None,
        params: dict[str, Any] | list[Any] | str | None = DEFAULT_EMPTY,
        extra_headers: dict[str, Any] = DEFAULT_EMPTY,
        with_origin: str | None = AUTH_DOMAIN,
        put_data: bytes | BinaryIO | None = None,
        is_json: bool = True,
        return_url: bool = False,
        *,
        allow_redirects: bool = True,
    ) -> dict[Any, Any] | str:
        params = {} if params is DEFAULT_EMPTY else params
        extra_headers = {} if extra_headers is DEFAULT_EMPTY else extra_headers
        url = base_url
        time_start = time.monotonic()
        headers = {**self._web_headers(with_origin=with_origin), **extra_headers}
        if method == HTTP_METHODS.POST:
            if params is not None and (isinstance(params, dict) or isinstance(params, list)):
                data = json.dumps(params)
            elif params is not None:
                data = str(params)
            else:
                data = None
            h_coro = self._session.post(
                url, params=query, data=data, headers=headers, allow_redirects=allow_redirects
            )
        elif method == HTTP_METHODS.PUT:
            # Le transfert signé suit sa taille, indépendamment des appels API courts.
            size = (
                len(put_data or b"")
                if isinstance(put_data, (bytes, type(None)))
                else os.fstat(put_data.fileno()).st_size
            )
            transfer_seconds = min(3600, 120 + size / 32768)
            h_coro = self._session.put(
                url,
                params=query,
                data=put_data,
                headers=headers,
                timeout=aiohttp.ClientTimeout(
                    total=transfer_seconds, sock_connect=30, sock_read=120
                ),
            )
        else:
            if allow_redirects:
                h_coro = self._session.get(url, params=query, headers=headers)
            else:
                dispatched = False

                async def once(request, handler):
                    # Le firmware utilise un GET alors qu’une reconnexion peut rejouer cette mutation.
                    nonlocal dispatched
                    if dispatched:
                        raise AnycubicAPIParsingError("Résultat de la demande Anycubic inconnu")
                    dispatched = True
                    return await handler(request)

                h_coro = self._session.get(
                    url, params=query, headers=headers, allow_redirects=False, middlewares=(once,)
                )

        response_url = None

        status = None
        try:
            async with h_coro as resp:
                status = resp.status
                if status == 429:
                    raise AnycubicRateLimited.from_header(resp.headers.get("Retry-After"))
                if not allow_redirects and 300 <= status < 400:
                    raise AnycubicAPIParsingError(f"Ordre Anycubic redirigé (HTTP {status})")
                if method == HTTP_METHODS.PUT and not 200 <= resp.status < 300:
                    raise AnycubicAPIParsingError(f"Transfert cloud refusé (HTTP {status})")
                if is_json:
                    resp_data: dict[str, Any] | str = await resp.json()
                else:
                    resp_data = await resp.text()

                response_url = resp.url
                if status == 401:
                    has_data = (
                        isinstance(resp_data, dict)
                        and "data" in resp_data
                        and resp_data.get("data") is not None
                    )
                    raise AnycubicHTTPUnauthorized(has_data=has_data)
        except asyncio.TimeoutError as error:
            raise AnycubicAPIParsingError("Délai de réponse Anycubic dépassé") from error
        except (aiohttp.ContentTypeError, ValueError, UnicodeError) as error:
            if status == 401:
                raise AnycubicHTTPUnauthorized() from None
            suffix = f" (HTTP {status})" if status is not None else ""
            raise AnycubicAPIParsingError(f"Réponse Anycubic illisible{suffix}") from error
        except aiohttp.ClientResponseError as error:
            if error.status == 401:
                raise AnycubicHTTPUnauthorized() from None
            raise AnycubicAPIParsingError(
                f"Requête Anycubic refusée (HTTP {error.status})"
            ) from error
        except (aiohttp.ClientError, OSError) as error:
            raise AnycubicAPIParsingError("Connexion Anycubic interrompue") from error

        time_end = time.monotonic()
        time_diff: float = time_end - time_start
        over_limit: bool = int(time_diff) > MAX_API_FETCH_TIME_WARN
        if over_limit and (
            self._last_warn_api_duration is None
            or time_end >= self._last_warn_api_duration + WARN_INTERVAL_API_DURATION
        ):
            self._last_warn_api_duration = time_end
            self._log_to_warn(
                f"Responses from server are taking over {MAX_API_FETCH_TIME_WARN}s (Took {int(time_diff)}s)"
            )
        if self._log_api_call_info:
            destination = "stockage cloud" if method == HTTP_METHODS.PUT else "API Anycubic"
            self._log_to_debug(f"Finished fetching {destination} in {time_diff:.2f}s.")

        if return_url:
            return str(response_url)
        return resp_data

    async def _fetch_aws_put_resp(
        self, final_url: str, put_data: bytes | BinaryIO
    ) -> dict[Any, Any] | str:
        resp = await self._fetch_ext_resp(
            method=HTTP_METHODS.PUT,
            base_url=final_url,
            is_json=False,
            put_data=put_data,
        )

        if isinstance(resp, str) and len(resp) > 0:
            raise AnycubicAPIParsingError(ErrorsAPIParsing.api_error_aws.format(resp))

        return resp

    async def _fetch_api_resp(
        self,
        endpoint: AnycubicAPIEndpoint,
        query: dict[str, Any] | None = None,
        params: dict[str, Any] = DEFAULT_EMPTY,
        extra_headers: dict[str, Any] = DEFAULT_EMPTY,
        with_origin: str | None = AUTH_DOMAIN,
        with_token: bool = True,
    ) -> dict[Any, Any]:
        resp = await self._fetch_ext_resp(
            method=endpoint.method,
            base_url=self._build_api_url(endpoint),
            query=query,
            params={} if params is DEFAULT_EMPTY else params,
            extra_headers=self.anycubic_auth.get_auth_headers(with_token=with_token),
            with_origin=with_origin,
            # Une redirection 307/308 peut rejouer le POST après réception de l’ordre.
            allow_redirects=endpoint
            not in (
                API_ENDPOINT.send_order,
                API_ENDPOINT.printer_firmware_update,
                API_ENDPOINT.printer_multi_color_box_firmware_update,
            ),
        )
        capture = getattr(self, "printer_capture", None)
        if capture is not None and getattr(endpoint, "endpoint", None) == (
            API_ENDPOINT.printer_info.endpoint
        ):
            capture.record((query or {}).get("id"), "cloud", "printer_info", resp)
        return resp

    async def _get_user_token_with_access_token(self) -> None:
        params = self.anycubic_auth.auth_access_token_payload
        for attempt in range(TOKEN_EXCHANGE_RATE_LIMIT_RETRIES + 1):
            resp = await self._fetch_api_resp(
                endpoint=API_ENDPOINT.auth_sig_token,
                query=None,
                params=params,
                with_token=False,
            )
            if not _is_token_exchange_rate_limited(resp):
                break
            # Refus « trop fréquent » : le jeton d’accès n’est pas en cause, on attend puis on refait l’échange.
            if attempt == TOKEN_EXCHANGE_RATE_LIMIT_RETRIES:
                self._log_to_debug("Échange de jeton refusé comme trop fréquent; abandon.")
                raise AnycubicTokenExchangeRateLimited()
            self._log_to_debug("Échange de jeton refusé comme trop fréquent; nouvelle tentative.")
            await asyncio.sleep(TOKEN_EXCHANGE_RATE_LIMIT_WAIT)
        if (
            not isinstance(resp, dict)
            or not isinstance(resp.get("data"), dict)
            or not isinstance(resp["data"].get("token"), str)
            or not resp["data"]["token"]
        ):
            # Le fournisseur peut inclure sa requête dans msg : ne jamais recopier ce texte dans un diagnostic.
            error_message = "Connexion de session Anycubic refusée"
            self._log_to_debug(f"{error_message}; has_response={resp is not None}")
            raise AnycubicAuthError(error_message)
        self.anycubic_auth.set_auth_token(resp["data"]["token"])
        self._log_to_debug("Logged in and retrieved user token with access_token.")
