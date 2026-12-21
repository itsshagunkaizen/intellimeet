import hashlib
import hmac
import secrets
import sqlite3
import time
import re

from pathlib import Path
from fastapi import APIRouter, HTTPException, Header
from pydantic import BaseModel

router = APIRouter(prefix="/api/auth")

from runtime_config import DB_FILE
DB = DB_FILE


def connect():
    conn = sqlite3.connect(DB, timeout=10)
    conn.row_factory = sqlite3.Row
    return conn


with connect() as conn:
    conn.executescript("""
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            email TEXT UNIQUE NOT NULL,
            salt TEXT NOT NULL,
            password_hash TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sessions (
            token_hash TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL,
            expires_at INTEGER NOT NULL
        );
    """)


class SignUp(BaseModel):
    name: str
    email: str
    password: str


class SignIn(BaseModel):
    email: str
    password: str


def hash_password(password, salt):
    return hashlib.pbkdf2_hmac(
        "sha256",
        password.encode(),
        bytes.fromhex(salt),
        600000
    ).hex()


def hash_token(token):
    return hashlib.sha256(token.encode()).hexdigest()


def create_session(conn, user_id):
    token = secrets.token_urlsafe(32)

    conn.execute(
        "INSERT INTO sessions VALUES (?, ?, ?)",
        (hash_token(token), user_id, int(time.time()) + 604800)
    )

    return token


def public_user(row):
    return {
        "id": row["id"],
        "name": row["name"],
        "email": row["email"]
    }


def get_token(authorization):
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Sign in required")

    return authorization.split(" ", 1)[1]


@router.post("/signup")
def signup(data: SignUp):
    name = data.name.strip()
    email = data.email.strip().lower()

    if not 2 <= len(name) <= 80:
        raise HTTPException(status_code=400, detail="Enter a valid name")

    if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
        raise HTTPException(status_code=400, detail="Enter a valid email")

    if not 8 <= len(data.password) <= 128:
        raise HTTPException(
            status_code=400,
            detail="Password must contain 8 to 128 characters"
        )

    salt = secrets.token_hex(16)
    password_hash = hash_password(data.password, salt)

    with connect() as conn:
        try:
            cursor = conn.execute(
                """
                INSERT INTO users (name, email, salt, password_hash)
                VALUES (?, ?, ?, ?)
                """,
                (name, email, salt, password_hash)
            )
        except sqlite3.IntegrityError:
            raise HTTPException(
                status_code=409,
                detail="This email is already registered"
            )

        user_id = cursor.lastrowid

        token = create_session(conn, user_id)

        return {
            "token": token,
            "user": {"id": user_id, "name": name, "email": email}
        }


@router.post("/signin")
def signin(data: SignIn):

    if len(data.password) > 128:
        raise HTTPException(status_code=401, detail="Invalid credentials")

    with connect() as conn:
        user = conn.execute(
            "SELECT * FROM users WHERE email = ?",
            (data.email.strip().lower(),)
        ).fetchone()

        if not user or not hmac.compare_digest(
            hash_password(data.password, user["salt"]),
            user["password_hash"]
        ):
            raise HTTPException(
                status_code=401,
                detail="Incorrect email or password"
            )

        return {
            "token": create_session(conn, user["id"]),
            "user": public_user(user)
        }


@router.get("/me")
def me(authorization: str | None = Header(default=None)):
    token = get_token(authorization)

    with connect() as conn:
        user = conn.execute("""
            SELECT users.*
            FROM users
            JOIN sessions ON sessions.user_id = users.id
            WHERE sessions.token_hash = ?
            AND sessions.expires_at > ?
        """, (hash_token(token), int(time.time()))).fetchone()

        if not user:
            raise HTTPException(status_code=401, detail="Session expired")

        return public_user(user)


@router.post("/logout")
def logout(authorization: str | None = Header(default=None)):
    token = get_token(authorization)

    with connect() as conn:
        conn.execute(
            "DELETE FROM sessions WHERE token_hash = ?",
            (hash_token(token),)
        )

    return {"status": "signed out"}

