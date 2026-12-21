import asyncio
import re
import uuid
from fastapi import FastAPI, WebSocket, WebSocketDisconnect

app = FastAPI(title="IntelliMeet Signaling Server")
rooms = {}


@app.get("/")
async def health():
    return {"service": "IntelliMeet", "status": "online"}


async def send(peer, data):
    try:
        async with peer["lock"]:
            await peer["socket"].send_json(data)
    except Exception:
        pass


# Legacy signaling route disabled
async def meeting_socket(websocket: WebSocket, room_code: str):

    if not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", room_code):
        await websocket.close(code=1008)
        return

    await websocket.accept()

    peer_id = uuid.uuid4().hex

    name = websocket.query_params.get("name", "Guest").strip()[:60]
    name = name or "Guest"

    room = rooms.setdefault(room_code, {})
    previous = list(room.items())

    client = {
        "socket": websocket,
        "name": name,
        "lock": asyncio.Lock()
    }

    room[peer_id] = client

    await send(client, {
        "type": "welcome",
        "id": peer_id,
        "peers": [
            {"id": pid, "name": peer["name"]}
            for pid, peer in previous
        ]
    })

    for _, peer in previous:
        await send(peer, {
            "type": "peer-joined",
            "peer": {"id": peer_id, "name": name}
        })

    try:
        while True:
            data = await websocket.receive_json()

            if not isinstance(data, dict):
                continue

            event = data.get("type")

            if event in ("offer", "answer", "ice"):
                target = room.get(data.get("target"))

                if target:
                    await send(target, {
                        "type": event,
                        "from": peer_id,
                        "description": data.get("description"),
                        "candidate": data.get("candidate")
                    })

            elif event in ("chat", "transcript"):
                text = str(data.get("text", "")).strip()[:2000]

                if not text:
                    continue

                for pid, peer in list(room.items()):
                    if pid != peer_id:
                        await send(peer, {
                            "type": event,
                            "from": peer_id,
                            "name": name,
                            "text": text
                        })

    except (WebSocketDisconnect, RuntimeError, ValueError):
        pass

    finally:
        room.pop(peer_id, None)

        for peer in list(room.values()):
            await send(peer, {
                "type": "peer-left",
                "from": peer_id
            })

        if not room:
            rooms.pop(room_code, None)


import os
import tempfile
import threading

from fastapi import File, UploadFile, HTTPException, Form
from fastapi.middleware.cors import CORSMiddleware
from fastapi import Depends
from runtime_config import ALLOWED_ORIGINS, LOCAL_ORIGIN_REGEX, IS_PROD, SESSION_SECRET
from runtime_security import RequestGuard, transcription_access
from faster_whisper import WhisperModel

app.add_middleware(RequestGuard)
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_origin_regex=None if IS_PROD else LOCAL_ORIGIN_REGEX,
    allow_methods=["*"],
    allow_headers=["*"]
)

whisper_model = None
whisper_lock = threading.Lock()


@app.post("/api/transcribe")
def transcribe_audio(
    file: UploadFile = File(...),
    language: str = Form("en"),
    authenticated_user: str = Depends(transcription_access)
):
    if file.size is not None and file.size > 4 * 1024 * 1024:
        raise HTTPException(413, "Audio file too large")

    global whisper_model

    data = file.file.read(12 * 1024 * 1024 + 1)

    if not data:
        raise HTTPException(status_code=400, detail="Empty audio")

    if len(data) > 12 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Audio too large")

    suffix = ".ogg" if "ogg" in (file.content_type or "") else ".webm"

    handle, path = tempfile.mkstemp(suffix=suffix)

    try:
        with os.fdopen(handle, "wb") as audio:
            audio.write(data)

        with whisper_lock:

            if whisper_model is None:
                whisper_model = WhisperModel(
                    "base",
                    device="cpu",
                    compute_type="int8"
                )

            segments, info = whisper_model.transcribe(
                path,
                language=language if language in ("en", "hi") else None,
                beam_size=3,
                vad_filter=True,
                condition_on_previous_text=False
            )

            text = " ".join(
                segment.text.strip()
                for segment in segments
            ).strip()

        return {
            "text": text,
            "language": info.language
        }

    except Exception as error:
        print("Transcription error:", error)

        raise HTTPException(
            status_code=500,
            detail="Unable to transcribe audio"
        )

    finally:
        if os.path.exists(path):
            os.remove(path)


from auth import router as auth_router

app.include_router(auth_router)

from meeting_history import router as meeting_router

app.include_router(meeting_router)

import secrets
from starlette.middleware.sessions import SessionMiddleware
from social_auth import router as social_router

app.add_middleware(
    SessionMiddleware,
    secret_key=SESSION_SECRET,
    same_site="lax",
    https_only=IS_PROD
)

app.include_router(social_router)


from room_signaling import router as secure_room_router
app.include_router(secure_room_router)

from ai_copilot import router as ai_router
app.include_router(ai_router)


