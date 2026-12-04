"""
Jeton de service des routeurs HTTP internes (#18728, #21141).

Le jeton se présente dans l'en-tête `X-Service-Token`, jamais dans
`Authorization` : ce dernier porte l'identité de l'appelant pour voice_api, et
y loger le secret en ferait dériver des identifiants (dossiers, clés Redis).
Fail-closed : jeton serveur absent, de moins de 32 caractères ou entouré
d'espaces, en-tête absent, vide ou différent ⇒ 401 au corps identique, sans
journaliser la valeur présentée ni la valeur attendue.
"""

import hmac
import logging
import os
from typing import Optional

from fastapi import HTTPException, Request

SERVICE_TOKEN_ENV = "TRANSLATOR_SERVICE_TOKEN"
SERVICE_TOKEN_HEADER = "X-Service-Token"
UNAUTHORIZED_DETAIL = "Unauthorized"
MIN_SERVICE_TOKEN_LENGTH = 32

logger = logging.getLogger(__name__)


def service_token_problem(token: Optional[str]) -> Optional[str]:
    if not token:
        return "absent"
    if token != token.strip():
        return "entouré d'espaces"
    if len(token) < MIN_SERVICE_TOKEN_LENGTH:
        return f"trop court (moins de {MIN_SERVICE_TOKEN_LENGTH} caractères)"
    return None


def warn_if_service_token_unusable() -> None:
    problem = service_token_problem(os.environ.get(SERVICE_TOKEN_ENV))
    if problem is None:
        return
    logger.warning(
        f"[TRANSLATOR] {SERVICE_TOKEN_ENV} {problem} : les routes à jeton de service répondront 401"
    )


def _token_matches(presented: Optional[str], expected: str) -> bool:
    if not presented or service_token_problem(expected) is not None:
        return False
    return hmac.compare_digest(presented.encode("utf-8"), expected.encode("utf-8"))


def require_service_token(request: Request) -> None:
    expected = os.environ.get(SERVICE_TOKEN_ENV, "")
    presented = request.headers.get(SERVICE_TOKEN_HEADER)
    if not _token_matches(presented, expected):
        raise HTTPException(status_code=401, detail=UNAUTHORIZED_DETAIL)
