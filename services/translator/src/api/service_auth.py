"""
Jeton de service des routeurs HTTP internes (#18728).

Le jeton se présente dans l'en-tête `X-Service-Token`, jamais dans
`Authorization` : ce dernier porte l'identité de l'appelant pour voice_api, et
y loger le secret en ferait dériver des identifiants (dossiers, clés Redis).
Fail-closed : jeton serveur absent ou vide, en-tête absent, vide ou différent
⇒ 401 au corps identique, sans journaliser la valeur présentée.
"""

import hmac
import os
from typing import Optional

from fastapi import HTTPException, Request

SERVICE_TOKEN_ENV = "TRANSLATOR_SERVICE_TOKEN"
SERVICE_TOKEN_HEADER = "X-Service-Token"
UNAUTHORIZED_DETAIL = "Unauthorized"


def _token_matches(presented: Optional[str], expected: str) -> bool:
    if not presented or not expected:
        return False
    return hmac.compare_digest(presented.encode("utf-8"), expected.encode("utf-8"))


def require_service_token(request: Request) -> None:
    expected = os.environ.get(SERVICE_TOKEN_ENV, "")
    presented = request.headers.get(SERVICE_TOKEN_HEADER)
    if not _token_matches(presented, expected):
        raise HTTPException(status_code=401, detail=UNAUTHORIZED_DETAIL)
