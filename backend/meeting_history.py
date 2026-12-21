import secrets
import re

from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from auth import connect, me

router = APIRouter(prefix="/api/meetings")


def now():
    return datetime.now(timezone.utc).isoformat()


with connect() as conn:
    conn.execute("""
        CREATE TABLE IF NOT EXISTS meetings (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER NOT NULL,
            room_code TEXT NOT NULL,
            title TEXT NOT NULL,
            status TEXT NOT NULL,
            created_at TEXT NOT NULL,
            scheduled_at TEXT,
            started_at TEXT,
            ended_at TEXT,
            duration_seconds INTEGER DEFAULT 0,
            participants INTEGER DEFAULT 1,
            notes TEXT DEFAULT '',
            UNIQUE(user_id, room_code)
        )
    """)


class Schedule(BaseModel):
    title: str
    scheduled_at: datetime


class JoinMeeting(BaseModel):
    title: str = "Instant meeting"


class Notes(BaseModel):
    notes: str


class LeaveMeeting(BaseModel):
    notes: str = ""
    participants: int = 1


def validate_notes(notes):
    if len(notes) > 30000:
        raise HTTPException(status_code=400, detail="Notes are too long")


def get_record(conn, user_id, code):
    row = conn.execute(
        "SELECT * FROM meetings WHERE user_id = ? AND room_code = ?",
        (user_id, code)
    ).fetchone()

    if not row:
        raise HTTPException(status_code=404, detail="Meeting not found")

    return dict(row)


@router.get("")
def list_meetings(user: dict = Depends(me)):
    with connect() as conn:
        rows = conn.execute("""
            SELECT * FROM meetings
            WHERE user_id = ?
            ORDER BY COALESCE(started_at, scheduled_at, created_at) DESC
        """, (user["id"],)).fetchall()

        return [dict(row) for row in rows]


@router.post("/schedule")
def schedule(data: Schedule, user: dict = Depends(me)):
    title = data.title.strip()

    if not 1 <= len(title) <= 150:
        raise HTTPException(status_code=400, detail="Enter a valid meeting title")

    code = secrets.token_hex(6)

    with connect() as conn:
        conn.execute(
            "INSERT INTO meeting_rooms (room_code, host_user_id, title) VALUES (?, ?, ?)",
            (code, user["id"], title)
        )

        conn.execute("""
            INSERT INTO meetings
            (user_id, room_code, title, status, created_at, scheduled_at)
            VALUES (?, ?, ?, ?, ?, ?)
        """, (
            user["id"], code, title,
            "Scheduled", now(), data.scheduled_at.isoformat()
        ))

        return get_record(conn, user["id"], code)


@router.post("/{code}/join")
def join(code: str, data: JoinMeeting, user: dict = Depends(me)):
    if not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", code):
        raise HTTPException(status_code=400, detail="Invalid meeting code")

    with connect() as conn:
        existing = conn.execute("""
            SELECT * FROM meetings WHERE user_id = ? AND room_code = ?
        """, (user["id"], code)).fetchone()

        if not existing:
            conn.execute("""
                INSERT INTO meetings
                (user_id, room_code, title, status, created_at, started_at)
                VALUES (?, ?, ?, ?, ?, ?)
            """, (
                user["id"], code,
                data.title.strip()[:150] or "Instant meeting",
                "In progress", now(), now()
            ))
        elif existing["status"] != "In progress":
            conn.execute("""
                UPDATE meetings
                SET status = 'In progress', started_at = ?, ended_at = NULL
                WHERE user_id = ? AND room_code = ?
            """, (now(), user["id"], code))

        return get_record(conn, user["id"], code)


@router.patch("/{code}/notes")
def update_notes(code: str, data: Notes, user: dict = Depends(me)):
    validate_notes(data.notes)

    with connect() as conn:
        get_record(conn, user["id"], code)

        conn.execute("""
            UPDATE meetings SET notes = ?
            WHERE user_id = ? AND room_code = ?
        """, (data.notes, user["id"], code))

        return get_record(conn, user["id"], code)


@router.post("/{code}/leave")
def leave(code: str, data: LeaveMeeting, user: dict = Depends(me)):
    validate_notes(data.notes)

    with connect() as conn:
        record = get_record(conn, user["id"], code)

        duration = record["duration_seconds"] or 0

        if record["status"] == "In progress" and record["started_at"]:
            started = datetime.fromisoformat(record["started_at"])
            duration += max(
                0,
                int((datetime.now(timezone.utc) - started).total_seconds())
            )

        conn.execute("""
            UPDATE meetings
            SET status = 'Completed',
                ended_at = ?,
                duration_seconds = ?,
                participants = ?,
                notes = ?
            WHERE user_id = ? AND room_code = ?
        """, (
            now(),
            duration,
            max(1, min(data.participants, 1000)),
            data.notes,
            user["id"],
            code
        ))

        return get_record(conn, user["id"], code)



with connect() as conn:
    conn.execute("""
        CREATE TABLE IF NOT EXISTS meeting_rooms (
            room_code TEXT PRIMARY KEY,
            host_user_id INTEGER NOT NULL,
            title TEXT NOT NULL,
            recording_allowed INTEGER DEFAULT 0
        )
    """)

    conn.execute("""
        INSERT OR IGNORE INTO meeting_rooms
        (room_code, host_user_id, title)
        SELECT room_code, user_id, title
        FROM meetings
        ORDER BY id
    """)


@router.post("/instant")
def create_instant_meeting(user: dict = Depends(me)):
    code = secrets.token_hex(8)

    with connect() as conn:
        conn.execute("""
            INSERT INTO meeting_rooms
            (room_code, host_user_id, title)
            VALUES (?, ?, ?)
        """, (code, user["id"], "Instant meeting"))

    return {
        "room_code": code,
        "title": "Instant meeting"
    }


def lookup_room(code):
    with connect() as conn:
        row = conn.execute(
            "SELECT * FROM meeting_rooms WHERE room_code = ?",
            (code,)
        ).fetchone()

        return dict(row) if row else None
