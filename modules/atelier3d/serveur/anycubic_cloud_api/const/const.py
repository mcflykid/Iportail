"""Constantes de protocole et messages serveur reconnus par le client."""
from anycubic.vendor_config import secret_client

BASE_DOMAIN = "cloud-universe.anycubic.com"
AUTH_DOMAIN = "uc.makeronline.com"

PUBLIC_API_ENDPOINT = "p/p/workbench/api"

PROJECT_IMAGE_URL_BASE = "https://workbentch.s3.us-east-2.amazonaws.com/"

DEFAULT_USER_AGENT = (
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) '
    'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 '
    'Safari/537.36'
)

AC_KNOWN_CID_WEB = '672efcd4ec11a66c8513'
AC_KNOWN_CID_APP = 'ca4c8416cced85a1dc02'
AC_KNOWN_AID = 'f9b3528877c94d5c9c5af32245db46ef'
# Ne pas aligner cet identifiant du client WEB constructeur sur la version de cette application.
AC_KNOWN_VID_WEB = '1.0.0'
AC_KNOWN_VID_APP = '1.4.8'
AC_KNOWN_VID_SLICER_NEXT = 'V3.0.0'
AC_KNOWN_SEC = secret_client()

MAX_API_FETCH_TIME_WARN = 20

WARN_INTERVAL_API_DURATION = 60 * 10
