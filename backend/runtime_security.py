import time
import threading

from collections import deque
from fastapi import Header, HTTPException
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import JSONResponse
from auth import me

transcription_calls = deque()
transcription_lock = threading.Lock()


def transcription_access(
    authorization: str | None = Header(default=None)
):
    account = me(authorization=authorization)

    user = account.get("user", account) if isinstance(account, dict) else {}

    if not isinstance(user, dict) or user.get("id") is None:
        raise HTTPException(401, "Sign in required")

    uid = str(user["id"])
    now = time.monotonic()

    with transcription_lock:
        while transcription_calls and now - transcription_calls[0][0] >= 60:
            transcription_calls.popleft()

        if len(transcription_calls) >= 60:
            raise HTTPException(429, "Transcription service busy")

        if sum(1 for _, actor in transcription_calls if actor == uid) >= 12:
            raise HTTPException(429, "Transcription rate limit reached")

        transcription_calls.append((now, uid))

    return uid


class RequestGuard(BaseHTTPMiddleware):

    def __init__(self, app):
        super().__init__(app)
        self.auth_calls = deque()

    async def dispatch(self, request, call_next):

        path = request.url.path

        if request.method == "POST":

            limits = {
                "/api/transcribe": 5 * 1024 * 1024,
                "/api/auth/signin": 65536,
                "/api/auth/signup": 65536,
                "/api/ai/copilot": 131072
            }

            if path in limits:
                length = request.headers.get("content-length")

                if length:
                    try:
                        if int(length) > limits[path]:
                            return JSONResponse(
                                {"detail": "Request is too large"},
                                status_code=413
                            )
                    except ValueError:
                        return JSONResponse(
                            {"detail": "Invalid request"},
                            status_code=400
                        )

            if path in {"/api/auth/signin", "/api/auth/signup"}:

                now = time.monotonic()
                ip = request.client.host if request.client else "unknown"

                while self.auth_calls and now - self.auth_calls[0][0] >= 60:
                    self.auth_calls.popleft()

                if len(self.auth_calls) >= 1200 or sum(
                    1 for _, address in self.auth_calls if address == ip
                ) >= 30:
                    return JSONResponse(
                        {"detail": "Too many attempts. Try again shortly."},
                        status_code=429
                    )

                self.auth_calls.append((now, ip))

        response = await call_next(request)

        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"

        return response

