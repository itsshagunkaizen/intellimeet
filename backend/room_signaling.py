import asyncio
import uuid
import os

from datetime import timedelta
from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from livekit import api

from auth import me, connect
from meeting_history import lookup_room

router = APIRouter()
live_rooms = {}

MAX_PARTICIPANTS = max(2, min(600, int(os.getenv("MAX_PARTICIPANTS", "600"))))
MAX_STAGE = 8

from runtime_config import is_allowed_origin

LK_API = os.getenv("LIVEKIT_API_URL", "http://127.0.0.1:7880")
LK_WS = os.getenv("LIVEKIT_WS_URL", "ws://127.0.0.1:7880")
LK_KEY = os.getenv("LIVEKIT_API_KEY", "devkey")
LK_SECRET = os.getenv("LIVEKIT_API_SECRET", "secret")


async def deliver(peer, data):
    try:
        async with peer["lock"]:
            await peer["socket"].send_json(data)
    except Exception:
        pass


async def broadcast(room, data):
    await asyncio.gather(
        *[
            deliver(peer, data)
            for peer in list(room["active"].values())
        ],
        return_exceptions=True
    )


def peer_info(peer_id, peer):
    return {
        "id": peer_id,
        "name": peer["name"],
        "isHost": peer["host"]
    }


def media_token(code, peer_id, peer, publish):
    return (
        api.AccessToken(LK_KEY, LK_SECRET)
        .with_identity(peer_id)
        .with_name(peer["name"])
        .with_ttl(timedelta(minutes=10))
        .with_grants(api.VideoGrants(
            room_join=True,
            room=code,
            can_publish=publish,
            can_subscribe=True,
            can_publish_data=False
        ))
        .to_jwt()
    )


async def prepare_room(code):
    async with api.LiveKitAPI(
        LK_API, LK_KEY, LK_SECRET
    ) as lk:
        await lk.room.create_room(
            api.CreateRoomRequest(
                name=code,
                max_participants=MAX_PARTICIPANTS
            )
        )


async def set_media_permission(code, peer_id, allowed):
    async with api.LiveKitAPI(
        LK_API, LK_KEY, LK_SECRET
    ) as lk:
        await lk.room.update_participant(
            api.UpdateParticipantRequest(
                room=code,
                identity=peer_id,
                permission=api.ParticipantPermission(
                    can_publish=allowed,
                    can_subscribe=True,
                    can_publish_data=False
                )
            )
        )


async def waiting_list(room):
    waiting = [
        peer_info(pid, peer)
        for pid, peer in room["waiting"].items()
    ]

    await asyncio.gather(*[
        deliver(peer, {
            "type": "waiting-list",
            "waiting": waiting
        })
        for peer in list(room["active"].values())
        if peer["host"]
    ])


async def update_stage(room):
    await broadcast(room, {
        "type": "stage-state",
        "stage": list(room["stage"]),
        "raised": list(room["raised"])
    })


async def admit(room, code, peer_id, peer):

    if len(room["active"]) >= MAX_PARTICIPANTS:
        await deliver(peer, {
            "type": "denied",
            "reason": "Meeting is full"
        })
        room["waiting"].pop(peer_id, None)
        await peer["socket"].close(code=1000)
        return

    previous = list(room["active"].items())

    room["waiting"].pop(peer_id, None)
    room["active"][peer_id] = peer

    if peer["host"]:
        room["stage"].add(peer_id)

    await deliver(peer, {
        "type": "welcome",
        "id": peer_id,
        "isHost": peer["host"],
        "sfuUrl": LK_WS,
        "sfuToken": media_token(
            code, peer_id, peer,
            peer_id in room["stage"]
        ),
        "stage": list(room["stage"]),
        "raised": list(room["raised"]),
        "recordingAllowed": room["recording_allowed"],
        "recordingActive": bool(room["recorders"]),
        "peers": [
            peer_info(pid, participant)
            for pid, participant in previous
        ]
    })

    await asyncio.gather(*[
        deliver(other, {
            "type": "peer-joined",
            "peer": peer_info(peer_id, peer)
        })
        for _, other in previous
    ])

    await waiting_list(room)


@router.websocket("/ws/{room_code}")
async def hybrid_meeting(websocket: WebSocket, room_code: str):

    if not is_allowed_origin(websocket.headers.get("origin")):
        await websocket.close(code=1008)
        return

    await websocket.accept()

    try:
        auth = await asyncio.wait_for(
            websocket.receive_json(), timeout=10
        )

        if auth.get("type") != "authenticate":
            raise ValueError("Authentication required")

        user = me("Bearer " + auth.get("token", ""))

    except Exception:
        await websocket.send_json({
            "type": "denied",
            "reason": "Sign in required"
        })
        await websocket.close(code=1008)
        return

    registry = lookup_room(room_code)

    if not registry:
        await websocket.send_json({
            "type": "denied",
            "reason": "Meeting not found"
        })
        await websocket.close(code=1008)
        return

    room = live_rooms.setdefault(room_code, {
        "active": {},
        "waiting": {},
        "stage": set(),
        "raised": set(),
        "recorders": set(),
        "recording_allowed": bool(registry["recording_allowed"]),
        "lock": asyncio.Lock()
    })

    peer_id = uuid.uuid4().hex

    client = {
        "socket": websocket,
        "name": user["name"],
        "user_id": user["id"],
        "host": user["id"] == registry["host_user_id"],
        "lock": asyncio.Lock()
    }

    async with room["lock"]:

        if client["host"]:

            if any(p["host"] for p in room["active"].values()):
                await deliver(client, {
                    "type": "denied",
                    "reason": "Host is already connected"
                })
                await websocket.close(code=1000)
                return

            try:
                await prepare_room(room_code)
            except Exception:
                await deliver(client, {
                    "type": "denied",
                    "reason": "Media server unavailable"
                })
                await websocket.close(code=1011)
                return

            await admit(room, room_code, peer_id, client)

        else:
            if len(room["active"]) + len(room["waiting"]) >= MAX_PARTICIPANTS:
                await deliver(client, {
                    "type": "denied",
                    "reason": "Meeting capacity reached"
                })
                await websocket.close(code=1000)
                return

            room["waiting"][peer_id] = client

            await deliver(client, {"type": "waiting"})

            await waiting_list(room)

    try:
        while True:

            data = await websocket.receive_json()

            if not isinstance(data, dict):
                continue

            if peer_id not in room["active"]:
                continue

            event = data.get("type")

            if event in ("admit", "deny") and client["host"]:

                async with room["lock"]:

                    target_id = data.get("target")

                    target = room["waiting"].pop(target_id, None)

                    if target:
                        if event == "admit":
                            await admit(
                                room, room_code, target_id, target
                            )
                        else:
                            await deliver(target, {
                                "type": "denied",
                                "reason": "Host declined your request"
                            })
                            await target["socket"].close(code=1000)

                    await waiting_list(room)

            elif event == "raise-hand":

                if peer_id not in room["stage"]:

                    if peer_id in room["raised"]:
                        room["raised"].discard(peer_id)
                    else:
                        room["raised"].add(peer_id)

                    await update_stage(room)

            elif event == "set-stage" and client["host"]:

                async with room["lock"]:

                    target_id = data.get("target")
                    target = room["active"].get(target_id)

                    allowed = data.get("allowed") is True

                    if not target or target["host"]:
                        continue

                    if (
                        allowed and
                        target_id not in room["stage"] and
                        len(room["stage"]) >= MAX_STAGE
                    ):
                        await deliver(client, {
                            "type": "stage-error",
                            "message": "Stage is full (8 speakers)"
                        })
                        continue

                    try:
                        await set_media_permission(
                            room_code, target_id, allowed
                        )
                    except Exception:
                        await deliver(client, {
                            "type": "stage-error",
                            "message": "Participant media is not connected"
                        })
                        continue

                    if allowed:
                        room["stage"].add(target_id)
                        room["raised"].discard(target_id)
                    else:
                        room["stage"].discard(target_id)

                    await update_stage(room)

            elif event == "recording-policy" and client["host"]:

                room["recording_allowed"] = data.get("allowed") is True

                if not room["recording_allowed"]:
                    room["recorders"] = {
                        pid for pid in room["recorders"]
                        if room["active"].get(pid, {}).get("host")
                    }

                with connect() as conn:
                    conn.execute("""
                        UPDATE meeting_rooms
                        SET recording_allowed = ?
                        WHERE room_code = ?
                    """, (
                        int(room["recording_allowed"]), room_code
                    ))

                await broadcast(room, {
                    "type": "recording-policy",
                    "allowed": room["recording_allowed"],
                    "active": bool(room["recorders"])
                })

            elif event == "recording-state":

                if data.get("active") is True:
                    if client["host"] or room["recording_allowed"]:
                        room["recorders"].add(peer_id)
                else:
                    room["recorders"].discard(peer_id)

                await broadcast(room, {
                    "type": "recording-state",
                    "active": bool(room["recorders"])
                })

            elif event in ("chat", "transcript"):

                text = str(data.get("text", "")).strip()[:2000]

                if text:

                    await asyncio.gather(*[
                        deliver(peer, {
                            "type": event,
                            "from": peer_id,
                            "name": client["name"],
                            "text": text
                        })
                        for pid, peer in list(room["active"].items())
                        if pid != peer_id
                    ])

    except (WebSocketDisconnect, RuntimeError, ValueError):
        pass

    finally:

        room["waiting"].pop(peer_id, None)

        admitted = room["active"].pop(peer_id, None)

        room["stage"].discard(peer_id)
        room["raised"].discard(peer_id)
        room["recorders"].discard(peer_id)

        if admitted:

            try:
                async with api.LiveKitAPI(
                    LK_API, LK_KEY, LK_SECRET
                ) as lk:
                    await lk.room.remove_participant(
                        api.RoomParticipantIdentity(
                            room=room_code,
                            identity=peer_id
                        )
                    )
            except Exception:
                pass

            await broadcast(room, {
                "type": "peer-left",
                "from": peer_id
            })

        if client["host"]:

            room["recording_allowed"] = False
            room["recorders"].clear()

            await broadcast(room, {
                "type": "recording-policy",
                "allowed": False,
                "active": False
            })

        await update_stage(room)
        await waiting_list(room)

        await broadcast(room, {
            "type": "recording-state",
            "active": bool(room["recorders"])
        })

        if not room["active"] and not room["waiting"]:
            live_rooms.pop(room_code, None)


