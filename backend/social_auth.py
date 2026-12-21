import os
import re
import secrets
import time

from pathlib import Path
from urllib.parse import quote

from authlib.integrations.starlette_client import OAuth
from dotenv import load_dotenv
from fastapi import APIRouter, Request, HTTPException
from fastapi.responses import RedirectResponse
from pydantic import BaseModel

from auth import (
    connect, hash_password, hash_token,
    create_session, public_user
)

load_dotenv(Path(__file__).resolve().parent / "oauth.env", encoding="utf-8-sig")

router = APIRouter(prefix="/api/auth/oauth")

FRONTEND = "http://localhost:5173"
BACKEND = "http://localhost:8001"

oauth = OAuth()
configured = []


def register_provider(name, **settings):
    client_id = os.getenv(f"{name.upper()}_CLIENT_ID")
    client_secret = os.getenv(f"{name.upper()}_CLIENT_SECRET")

    if client_id and client_secret:
        oauth.register(
            name=name,
            client_id=client_id,
            client_secret=client_secret,
            **settings
        )
        configured.append(name)


register_provider(
    "google",
    server_metadata_url=(
        "https://accounts.google.com/.well-known/openid-configuration"
    ),
    client_kwargs={"scope": "openid email profile"}
)

register_provider(
    "github",
    authorize_url="https://github.com/login/oauth/authorize",
    access_token_url="https://github.com/login/oauth/access_token",
    api_base_url="https://api.github.com/",
    client_kwargs={"scope": "read:user user:email"}
)

tenant = os.getenv("MICROSOFT_TENANT", "consumers")

register_provider(
    "microsoft",
    server_metadata_url=(
        f"https://login.microsoftonline.com/{tenant}/v2.0/"
        ".well-known/openid-configuration"
    ),
    client_kwargs={"scope": "openid email profile"}
)


with connect() as conn:
    conn.executescript("""
        CREATE TABLE IF NOT EXISTS oauth_identities (
            provider TEXT NOT NULL,
            subject TEXT NOT NULL,
            user_id INTEGER NOT NULL,
            PRIMARY KEY(provider, subject)
        );

        CREATE TABLE IF NOT EXISTS oauth_codes (
            code_hash TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL,
            expires_at INTEGER NOT NULL
        );
    """)


class Exchange(BaseModel):
    code: str


@router.get("/providers")
def providers():
    return {"enabled": configured}


@router.get("/{provider}/start")
async def start(provider: str, request: Request):
    if provider not in configured:
        raise HTTPException(
            status_code=503,
            detail="Sign-in provider not configured"
        )

    client = oauth.create_client(provider)

    return await client.authorize_redirect(
        request,
        f"{BACKEND}/api/auth/oauth/{provider}/callback"
    )


@router.get("/{provider}/callback")
async def callback(provider: str, request: Request):
    if provider not in configured:
        raise HTTPException(status_code=400, detail="Unknown provider")

    try:
        client = oauth.create_client(provider)
        token = await client.authorize_access_token(request)

        if provider == "github":
            result = await client.get("user", token=token)
            result.raise_for_status()
            profile = result.json()

            result = await client.get("user/emails", token=token)
            result.raise_for_status()

            emails = result.json()

            verified = [
                entry for entry in emails
                if entry.get("verified")
            ]

            chosen = next(
                (entry for entry in verified if entry.get("primary")),
                verified[0] if verified else None
            )

            email = chosen["email"] if chosen else ""
            subject = str(profile["id"])
            name = profile.get("name") or profile["login"]

        else:
            profile = token.get("userinfo")

            if not profile:
                raise ValueError("Missing verified identity")

            if provider == "google" and not profile.get("email_verified"):
                raise ValueError("Email not verified")

            email = profile.get("email") or profile.get("preferred_username") or ""
            subject = f"{profile.get('iss', '')}:{profile['sub']}"
            name = profile.get("name") or email.split("@")[0]

        email = email.strip().lower()

        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
            raise ValueError("Provider did not return a usable email")

        with connect() as conn:
            conn.execute("BEGIN IMMEDIATE")

            existing = conn.execute("""
                SELECT users.*
                FROM users
                JOIN oauth_identities
                ON oauth_identities.user_id = users.id
                WHERE provider = ? AND subject = ?
            """, (provider, subject)).fetchone()

            if existing:
                user_id = existing["id"]

            else:
                duplicate = conn.execute(
                    "SELECT id FROM users WHERE email = ?",
                    (email,)
                ).fetchone()

                if duplicate:
                    return RedirectResponse(
                        FRONTEND + "/?oauth_error=" +
                        quote("An account already uses this email. Sign in using your original method.")
                    )

                salt = secrets.token_hex(16)
                password = hash_password(secrets.token_urlsafe(48), salt)

                cursor = conn.execute("""
                    INSERT INTO users
                    (name, email, salt, password_hash)
                    VALUES (?, ?, ?, ?)
                """, (name[:80], email, salt, password))

                user_id = cursor.lastrowid

                conn.execute("""
                    INSERT INTO oauth_identities
                    (provider, subject, user_id)
                    VALUES (?, ?, ?)
                """, (provider, subject, user_id))

            code = secrets.token_urlsafe(32)

            conn.execute(
                "DELETE FROM oauth_codes WHERE expires_at < ?",
                (int(time.time()),)
            )

            conn.execute("""
                INSERT INTO oauth_codes VALUES (?, ?, ?)
            """, (
                hash_token(code),
                user_id,
                int(time.time()) + 60
            ))

        return RedirectResponse(
            FRONTEND + "/?oauth_code=" + quote(code)
        )

    except Exception as error:
        print("OAuth sign-in failed:", type(error).__name__)

        return RedirectResponse(
            FRONTEND + "/?oauth_error=" +
            quote("Social sign-in failed. Please try again.")
        )


@router.post("/exchange")
def exchange(data: Exchange):
    with connect() as conn:
        conn.execute("BEGIN IMMEDIATE")

        row = conn.execute("""
            SELECT * FROM oauth_codes
            WHERE code_hash = ? AND expires_at > ?
        """, (
            hash_token(data.code),
            int(time.time())
        )).fetchone()

        if not row:
            raise HTTPException(status_code=401, detail="Sign-in expired")

        conn.execute(
            "DELETE FROM oauth_codes WHERE code_hash = ?",
            (hash_token(data.code),)
        )

        user = conn.execute(
            "SELECT * FROM users WHERE id = ?",
            (row["user_id"],)
        ).fetchone()

        return {
            "user": public_user(user),
            "token": create_session(conn, user["id"])
        }
