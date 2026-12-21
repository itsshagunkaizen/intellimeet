import { WS_BASE } from "./deploymentConfig";
import { useEffect, useRef, useState } from "react";
import { Room, RoomEvent, Track } from "livekit-client";

type Peer = {
  id: string;
  name: string;
  isHost?: boolean;
  stream?: MediaStream;
  state?: string;
  onStage?: boolean;
};

type Message = {
  name: string;
  text: string;
};

export function useMeetingConnection(
  code: string,
  name: string,
  joined: boolean,
  video: MediaStreamTrack | null,
  audio: MediaStreamTrack | null
) {

  const [peers, setPeers] = useState<Peer[]>([]);
  const [waiting, setWaiting] = useState<Peer[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [transcripts, setTranscripts] = useState<Message[]>([]);

  const [status, setStatus] = useState("Offline");
  const [isHost, setIsHost] = useState(false);
  const [stage, setStage] = useState<string[]>([]);
  const [raised, setRaised] = useState<string[]>([]);
  const [selfId, setSelfId] = useState("");
  const [stageError, setStageError] = useState("");

  const [recordingAllowed, setRecordingAllowed] = useState(false);
  const [recordingActive, setRecordingActive] = useState(false);

  const tracks = useRef({ video, audio });

  const sendRef = useRef<(data: Record<string, unknown>) => boolean>(
    () => false
  );

  const syncRef = useRef<() => void>(() => {});

  useEffect(() => {
    tracks.current = { video, audio };
    syncRef.current();
  }, [video, audio]);

  useEffect(() => {

    if (!joined) return;

    let alive = true;
    let denied = false;
    let ready = false;
    let canPublish = false;
    let identity = "";

    let room: Room | null = null;

    const published = new Map<string, MediaStreamTrack>();
    const incoming = new Map<string, Map<string, MediaStreamTrack>>();

    let publishQueue = Promise.resolve();

    const ws = new WebSocket(
      `${WS_BASE}/ws/${encodeURIComponent(code)}`
    );

    setStatus("Connecting");

    function send(data: Record<string, unknown>) {
      if (ws.readyState !== WebSocket.OPEN) return false;

      ws.send(JSON.stringify(data));
      return true;
    }

    sendRef.current = send;

    ws.onopen = () => {
      send({
        type: "authenticate",
        token: sessionStorage.getItem("intellimeet_session") || ""
      });
    };

    function updatePeer(id: string, data: Partial<Peer>) {
      if (!alive) return;

      setPeers(previous => {

        if (previous.some(peer => peer.id === id)) {
          return previous.map(peer =>
            peer.id === id ? { ...peer, ...data } : peer
          );
        }

        return [...previous, { id, name: "Guest", ...data }];
      });
    }

    function syncPublishing() {

      publishQueue = publishQueue
        .catch(() => {})
        .then(async () => {

          if (!alive || !room || !ready) return;

          for (const kind of ["audio", "video"] as const) {

            const desired = canPublish ? tracks.current[kind] : null;
            const current = published.get(kind);

            if (current === desired) continue;

            if (current) {

              await room.localParticipant
                .unpublishTrack(current, false)
                .catch(() => {});

              published.delete(kind);
            }

            if (desired?.readyState === "live") {

              const source = kind === "audio"
                ? Track.Source.Microphone
                : desired.contentHint === "detail"
                  ? Track.Source.ScreenShare
                  : Track.Source.Camera;

              await room.localParticipant.publishTrack(desired, {
                source,
                ...(kind === "video" ? { simulcast: true } : {})
              });

              published.set(kind, desired);
            }
          }

        }).catch(error => {
          console.warn("LiveKit publishing:", error);
        });
    }

    syncRef.current = syncPublishing;

    async function connectMedia(url: string, token: string) {

      const media = new Room({
        dynacast: true,
        adaptiveStream: false
      });

      room = media;

      media.on(RoomEvent.TrackSubscribed, (track, _, participant) => {

        const id = participant.identity;
        const list = incoming.get(id) || new Map();

        list.set(track.mediaStreamTrack.id, track.mediaStreamTrack);

        incoming.set(id, list);

        updatePeer(id, {
          name: participant.name || "Guest",
          stream: new MediaStream(Array.from(list.values())),
          state: "connected"
        });
      });

      media.on(RoomEvent.TrackUnsubscribed, (track, _, participant) => {

        const list = incoming.get(participant.identity);

        list?.delete(track.mediaStreamTrack.id);

        updatePeer(participant.identity, {
          stream: list?.size
            ? new MediaStream(Array.from(list.values()))
            : undefined
        });
      });

      media.on(RoomEvent.Disconnected, () => {
        if (alive) {
          ready = false;
          setStatus("Offline");
        }
      });

      await media.connect(url, token, { autoSubscribe: true });

      if (!alive) {
        await media.disconnect(false);
        return;
      }

      ready = true;

      setStatus("Online");

      syncPublishing();
    }

    let events = Promise.resolve();

    ws.onmessage = event => {

      events = events.then(async () => {

        if (!alive) return;

        const data = JSON.parse(event.data);

        if (data.type === "waiting") {
          setStatus("Waiting for approval");
        }

        if (data.type === "denied") {
          denied = true;
          setStatus(data.reason || "Denied");
        }

        if (data.type === "welcome") {

          identity = data.id;

          setSelfId(identity);
          setIsHost(Boolean(data.isHost));
          setPeers(data.peers || []);

          setStage(data.stage || []);
          setRaised(data.raised || []);

          canPublish = (data.stage || []).includes(identity);

          setRecordingAllowed(Boolean(data.recordingAllowed));
          setRecordingActive(Boolean(data.recordingActive));

          await connectMedia(data.sfuUrl, data.sfuToken);
        }

        if (data.type === "peer-joined") {
          updatePeer(data.peer.id, data.peer);
        }

        if (data.type === "peer-left") {
          incoming.delete(data.from);
          setPeers(previous =>
            previous.filter(peer => peer.id !== data.from)
          );
        }

        if (data.type === "waiting-list") {
          setWaiting(data.waiting || []);
        }

        if (data.type === "stage-state") {

          setStage(data.stage || []);
          setRaised(data.raised || []);

          canPublish = (data.stage || []).includes(identity);

          syncPublishing();

          window.setTimeout(syncPublishing, 500);
        }

        if (data.type === "stage-error") {
          setStageError(data.message || "Stage change failed");
        }

        if (data.type === "recording-policy") {
          setRecordingAllowed(Boolean(data.allowed));
          setRecordingActive(Boolean(data.active));
        }

        if (data.type === "recording-state") {
          setRecordingActive(Boolean(data.active));
        }

        if (data.type === "chat") {
          setMessages(previous => [
            ...previous,
            { name: data.name || "Guest", text: data.text }
          ]);
        }

        if (data.type === "transcript") {
          setTranscripts(previous => [
            ...previous,
            { name: data.name || "Guest", text: data.text }
          ]);
        }

      }).catch(error => {
        console.error(error);
        if (alive) setStatus("Media connection failed");
      });
    };

    ws.onclose = () => {

      if (alive && !denied) {
        setStatus("Offline");
      }

      ready = false;
      void room?.disconnect(false);
    };

    ws.onerror = () => {
      if (alive) setStatus("Connection error");
    };

    return () => {

      alive = false;
      ready = false;

      sendRef.current = () => false;
      syncRef.current = () => {};

      ws.close();
      void room?.disconnect(false);
    };

  }, [code, joined]);

  function sendChat(text: string) {

    if (!sendRef.current({ type: "chat", text })) return false;

    setMessages(previous => [...previous, { name: "You", text }]);

    return true;
  }

  function sendTranscript(text: string) {

    setTranscripts(previous => [...previous, { name, text }]);

    sendRef.current({ type: "transcript", text });
  }

  function approveParticipant(id: string) {
    sendRef.current({ type: "admit", target: id });
  }

  function denyParticipant(id: string) {
    sendRef.current({ type: "deny", target: id });
  }

  function changeRecordingPolicy(allowed: boolean) {
    sendRef.current({ type: "recording-policy", allowed });
  }

  function publishRecordingState(active: boolean) {
    sendRef.current({ type: "recording-state", active });
  }

  function requestStage() {
    sendRef.current({ type: "raise-hand" });
  }

  function setParticipantStage(id: string, allowed: boolean) {

    setStageError("");

    sendRef.current({
      type: "set-stage",
      target: id,
      allowed
    });
  }

  return {
    peers: peers.map(peer => ({
      ...peer,
      onStage: stage.includes(peer.id)
    })),
    waiting, messages, transcripts, status,
    sendChat, sendTranscript,
    isHost, approveParticipant, denyParticipant,
    recordingAllowed, recordingActive,
    changeRecordingPolicy, publishRecordingState,
    onStage: stage.includes(selfId),
    handRaised: raised.includes(selfId),
    raised, requestStage, setParticipantStage,
    stageError
  };
}

