"""
#25045 — une exception non gérée d'une route HTTP sert une 500 au detail FIXE.

`app.add_exception_handler(Exception, …)` ne suffit pas : Starlette le sert
depuis `ServerErrorMiddleware`, qui RE-LÈVE l'exception après la réponse, et
uvicorn journalise alors la trace avec son message. Ce middleware ASGI pur se
pose à l'intérieur de CORS (la 500 garde ses en-têtes) et à l'extérieur de
`ExceptionMiddleware` (les HTTPException gardent code et detail) ; il ne
journalise que le TYPE de l'exception et ne la relève jamais.
"""

import logging

from fastapi.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

logger = logging.getLogger(__name__)

UNHANDLED_ERROR_DETAIL = "Internal server error"


class FixedServerErrorMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        response_started = False

        async def tracking_send(message: Message) -> None:
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.app(scope, receive, tracking_send)
        except Exception as e:
            logger.error(
                "[TRANSLATOR] Unhandled exception (response started: %s): %s",
                response_started,
                type(e).__name__,
            )
            if response_started:
                return
            response = JSONResponse(status_code=500, content={"detail": UNHANDLED_ERROR_DETAIL})
            await response(scope, receive, send)
