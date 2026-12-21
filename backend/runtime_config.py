import os
import re
import secrets
from pathlib import Path
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent

load_dotenv(ROOT / ".env")

APP_ENV = os.getenv("APP_ENV", "development").lower()
IS_PROD = APP_ENV == "production"

ALLOWED_ORIGINS = [
    origin.strip().rstrip("/")
    for origin in os.getenv("ALLOWED_ORIGINS", "").split(",")
    if origin.strip()
]

LOCAL_ORIGIN_REGEX = r"http://(localhost|127\.0\.0\.1):\d+"

SESSION_SECRET = (
    os.getenv("OAUTH_SESSION_SECRET")
    or secrets.token_urlsafe(48)
)

DB_FILE = Path(
    os.getenv("INTELLIMEET_DB_PATH", str(ROOT / "intellimeet.db"))
).expanduser().resolve()

DB_FILE.parent.mkdir(parents=True, exist_ok=True)

if APP_ENV not in {"development", "production"}:
    raise RuntimeError("Invalid APP_ENV")

if IS_PROD:
    if not ALLOWED_ORIGINS or any(
        not origin.startswith("https://") or "*" in origin
        for origin in ALLOWED_ORIGINS
    ):
        raise RuntimeError("Configure HTTPS ALLOWED_ORIGINS")

    if len(os.getenv("OAUTH_SESSION_SECRET", "")) < 32:
        raise RuntimeError("Configure a secure session secret")

    if not os.getenv("LIVEKIT_API_URL"):
        raise RuntimeError("Configure LIVEKIT_API_URL")

    if os.getenv("LIVEKIT_API_KEY", "devkey") == "devkey":
        raise RuntimeError("Development LiveKit key forbidden")

    if len(os.getenv("LIVEKIT_API_SECRET", "")) < 32:
        raise RuntimeError("Configure a secure LiveKit secret")

    if not os.getenv("LIVEKIT_WS_URL", "").startswith("wss://"):
        raise RuntimeError("Secure LiveKit WebSocket required")


def is_allowed_origin(origin):
    if not origin:
        return not IS_PROD

    if origin in ALLOWED_ORIGINS:
        return True

    return not IS_PROD and bool(
        re.fullmatch(LOCAL_ORIGIN_REGEX, origin)
    )

