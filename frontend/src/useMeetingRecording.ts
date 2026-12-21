import { useEffect, useRef, useState, useCallback } from "react";

type RecordingSource = {
  id: string;
  name: string;
  stream?: MediaStream;
  isHost?: boolean;
};

type Session = {
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D;
  canvasStream: MediaStream;
  audio: AudioContext;
  destination: MediaStreamAudioDestinationNode;
  recorder: MediaRecorder;
  videos: Map<string, HTMLVideoElement>;
  audioNodes: Map<string, MediaStreamAudioSourceNode>;
  frame: number;
  completion: Promise<void>;
};

function syncSources(
  session: Session,
  sources: RecordingSource[],
  microphone: MediaStreamTrack | null
) {

  const activeIds = new Set(sources.map(source => source.id));

  for (const [id, video] of session.videos) {
    if (!activeIds.has(id)) {
      video.pause();
      video.srcObject = null;
      session.videos.delete(id);
    }
  }

  for (const source of sources) {

    let video = session.videos.get(source.id);

    if (!source.stream) {
      if (video) {
        video.pause();
        video.srcObject = null;
        session.videos.delete(source.id);
      }
      continue;
    }

    if (!video) {
      video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      session.videos.set(source.id, video);
    }

    if (video.srcObject !== source.stream) {
      video.srcObject = source.stream;
      void video.play().catch(() => {});
    }
  }

  const tracks = new Map<string, MediaStreamTrack>();

  for (const source of sources) {

    for (const track of source.stream?.getAudioTracks() || []) {
      if (track.readyState === "live") {
        tracks.set(track.id, track);
      }
    }
  }

  if (microphone?.readyState === "live") {
    tracks.set(microphone.id, microphone);
  }

  for (const [id, node] of session.audioNodes) {
    if (!tracks.has(id)) {
      node.disconnect();
      session.audioNodes.delete(id);
    }
  }

  for (const [id, track] of tracks) {
    if (!session.audioNodes.has(id)) {
      try {
        const node = session.audio.createMediaStreamSource(
          new MediaStream([track])
        );

        node.connect(session.destination);
        session.audioNodes.set(id, node);
      } catch {
        // Audio track disconnected.
      }
    }
  }
}

export function useMeetingRecording(
  allowed: boolean,
  microphone: MediaStreamTrack | null,
  code: string,
  publishState: (active: boolean) => void,
  sources: RecordingSource[]
) {

  const [recording, setRecording] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");

  const sessionRef = useRef<Session | null>(null);
  const sourcesRef = useRef(sources);
  const micRef = useRef(microphone);
  const allowedRef = useRef(allowed);
  const callback = useRef(publishState);
  const mounted = useRef(false);

  useEffect(() => {
    sourcesRef.current = sources;
    micRef.current = microphone;
    allowedRef.current = allowed;
    callback.current = publishState;

    if (sessionRef.current) {
      syncSources(sessionRef.current, sources, microphone);
    }

  }, [sources, microphone, allowed, publishState]);

  const stop = useCallback(async () => {
    const session = sessionRef.current;

    if (!session) return;

    if (session.recorder.state !== "inactive") {
      session.recorder.stop();
    }

    await session.completion;
  }, []);

  useEffect(() => {
    mounted.current = true;

    return () => {
      mounted.current = false;
      void stop();
    };
  }, [stop]);

  useEffect(() => {
    if (!allowed) void stop();
  }, [allowed, stop]);

  async function start() {

    if (!allowed || starting || sessionRef.current) return;

    if (!window.confirm(
      "Inform all participants and obtain their consent before recording."
    )) return;

    setStarting(true);
    setError("");

    let audio: AudioContext | null = null;
    let canvasStream: MediaStream | null = null;

    try {

      const canvas = document.createElement("canvas");
      canvas.width = 1280;
      canvas.height = 720;

      const context = canvas.getContext("2d");

      if (!context || !canvas.captureStream) {
        throw new Error("Meeting recording is not supported in this browser.");
      }

      audio = new AudioContext();
      await audio.resume();

      if (!mounted.current || !allowedRef.current) {
        await audio.close();
        return;
      }

      const destination = audio.createMediaStreamDestination();

      canvasStream = canvas.captureStream(30);

      const mixed = new MediaStream([
        ...canvasStream.getVideoTracks(),
        ...destination.stream.getAudioTracks()
      ]);

      const mime = MediaRecorder.isTypeSupported(
        "video/webm;codecs=vp8,opus"
      ) ? "video/webm;codecs=vp8,opus" : undefined;

      const recorder = new MediaRecorder(mixed, {
        ...(mime ? { mimeType: mime } : {}),
        videoBitsPerSecond: 2500000
      });

      let resolveComplete: () => void = () => {};

      const completion = new Promise<void>(resolve => {
        resolveComplete = resolve;
      });

      const session: Session = {
        canvas,
        context,
        canvasStream,
        audio,
        destination,
        recorder,
        videos: new Map(),
        audioNodes: new Map(),
        frame: 0,
        completion
      };

      sessionRef.current = session;

      syncSources(session, sourcesRef.current, micRef.current);

      const chunks: Blob[] = [];
      const startedAt = Date.now();

      function draw() {

        if (sessionRef.current !== session) return;

        const ctx = session.context;

        ctx.fillStyle = "#0b0c14";
        ctx.fillRect(0, 0, 1280, 720);

        ctx.fillStyle = "#b29aff";
        ctx.font = "bold 20px sans-serif";
        ctx.fillText("intellimeet.", 24, 35);

        ctx.fillStyle = "#ff607b";
        ctx.font = "bold 15px sans-serif";
        ctx.fillText("● REC", 1110, 34);

        ctx.fillStyle = "#e0deee";
        ctx.font = "14px sans-serif";
        ctx.fillText(
          `${Math.floor((Date.now() - startedAt) / 1000)}s`,
          1180,
          34
        );

        const people = sourcesRef.current;
        const count = Math.max(people.length, 1);

        const columns = Math.ceil(Math.sqrt(count));
        const rows = Math.ceil(count / columns);

        const gap = 12;
        const top = 55;

        const width = (1280 - gap * (columns + 1)) / columns;
        const height = (720 - top - gap * (rows + 1)) / rows;

        people.forEach((person, index) => {

          const x = gap + (index % columns) * (width + gap);
          const y = top + gap + Math.floor(index / columns) * (height + gap);

          ctx.fillStyle = "#181925";
          ctx.fillRect(x, y, width, height);

          const video = session.videos.get(person.id);

          const track = person.stream?.getVideoTracks()[0];

          if (
            video &&
            video.readyState >= 2 &&
            video.videoWidth > 0 &&
            track?.readyState === "live" &&
            !track.muted
          ) {
            const scale = Math.min(
              width / video.videoWidth,
              height / video.videoHeight
            );

            const vw = video.videoWidth * scale;
            const vh = video.videoHeight * scale;

            ctx.drawImage(
              video,
              x + (width - vw) / 2,
              y + (height - vh) / 2,
              vw,
              vh
            );

          } else {

            ctx.fillStyle = "#443066";
            ctx.beginPath();
            ctx.arc(x + width / 2, y + height / 2, Math.min(42, height / 4), 0, Math.PI * 2);
            ctx.fill();

            ctx.fillStyle = "#e8deff";
            ctx.font = "bold 24px sans-serif";
            ctx.textAlign = "center";

            ctx.fillText(
              person.name.slice(0, 2).toUpperCase(),
              x + width / 2,
              y + height / 2 + 8
            );

            ctx.textAlign = "left";
          }

          ctx.fillStyle = "#080910cc";
          ctx.fillRect(x, y + height - 36, width, 36);

          ctx.fillStyle = "#ffffff";
          ctx.font = "14px sans-serif";

          ctx.fillText(
            `${person.name}${person.isHost ? " · HOST" : ""}`,
            x + 12,
            y + height - 13,
            Math.max(20, width - 24)
          );
        });

        session.frame = requestAnimationFrame(draw);
      }

      recorder.ondataavailable = event => {
        if (event.data.size) chunks.push(event.data);
      };

      recorder.onstop = () => {

        cancelAnimationFrame(session.frame);

        try {
          const blob = new Blob(chunks, {
            type: recorder.mimeType || "video/webm"
          });

          if (blob.size) {
            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");

            link.href = url;
            link.download = `IntelliMeet-${code}-${Date.now()}.webm`;
            link.click();

            window.setTimeout(() => URL.revokeObjectURL(url), 1000);
          }
        } finally {

          for (const video of session.videos.values()) {
            video.pause();
            video.srcObject = null;
          }

          session.audioNodes.forEach(node => node.disconnect());

          session.canvasStream.getTracks().forEach(track => track.stop());
          session.destination.stream.getTracks().forEach(track => track.stop());

          void session.audio.close().catch(() => {});

          sessionRef.current = null;

          if (mounted.current) setRecording(false);

          callback.current(false);
          resolveComplete();
        }
      };

      recorder.onerror = () => {
        setError("Recording failed.");
        void stop();
      };

      draw();
      recorder.start(1000);

      setRecording(true);
      callback.current(true);

    } catch (error) {

      if (sessionRef.current) {
        cancelAnimationFrame(sessionRef.current.frame);

        sessionRef.current.videos.forEach(video => {
          video.pause();
          video.srcObject = null;
        });

        sessionRef.current = null;
      }

      canvasStream?.getTracks().forEach(track => track.stop());
      void audio?.close().catch(() => {});

      setError(
        error instanceof Error ? error.message : "Unable to start recording"
      );

    } finally {
      if (mounted.current) setStarting(false);
    }
  }

  return { recording, starting, error, start, stop };
}
