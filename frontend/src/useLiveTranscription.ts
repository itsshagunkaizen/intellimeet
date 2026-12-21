import { API_BASE } from "./deploymentConfig";
import { useEffect, useRef, useState } from "react";

export function useLiveTranscription(
  enabled: boolean,
  track: MediaStreamTrack | null,
  onText: (text: string) => void,
  language = "en"
) {
  const [status, setStatus] = useState("Stopped");
  const [error, setError] = useState("");

  const callback = useRef(onText);
  const mounted = useRef(false);
  const uploadQueue = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    callback.current = onText;
  }, [onText]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!enabled) {
      setStatus("Stopped");
      return;
    }

    if (!track) {
      setStatus("Waiting for microphone");
      return;
    }

    if (typeof MediaRecorder === "undefined") {
      setError("Audio recording is unsupported in this browser.");
      return;
    }

    let active = true;
    let recorder: MediaRecorder | null = null;
    let timer: number | undefined;

    const stream = new MediaStream([track]);

    setStatus("Listening");
    setError("");

    function upload(blob: Blob) {
      uploadQueue.current = uploadQueue.current.then(async () => {
        if (!mounted.current) return;

        try {
          setStatus("Transcribing");

          const form = new FormData();
          form.append("language", language);

          form.append(
            "file",
            blob,
            blob.type.includes("ogg") ? "audio.ogg" : "audio.webm"
          );

          const response = await fetch(
            `${API_BASE}/api/transcribe`,
            { method: "POST",
                headers: {
                    Authorization: "Bearer " + (sessionStorage.getItem("intellimeet_session") || "")
                }, body: form }
          );

          if (!response.ok) {
            throw new Error(`Transcription failed: ${response.status}`);
          }

          const data = await response.json();

          if (mounted.current && data.text?.trim()) {
            callback.current(data.text.trim());
          }

          if (mounted.current) {
            setStatus(active ? "Listening" : "Stopped");
            setError("");
          }
        } catch {
          if (mounted.current) {
            setError("Transcription server unavailable or model loading failed.");
            setStatus("Error");
          }
        }
      });
    }

    function recordChunk() {
      if (!active || track?.readyState !== "live") return;

      const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : MediaRecorder.isTypeSupported("audio/ogg;codecs=opus")
        ? "audio/ogg;codecs=opus"
        : undefined;

      try {
        const current = new MediaRecorder(
          stream,
          mime ? { mimeType: mime } : undefined
        );

        recorder = current;

        const chunks: Blob[] = [];
        const started = Date.now();

        current.ondataavailable = event => {
          if (event.data.size) chunks.push(event.data);
        };

        current.onstop = () => {
          const blob = new Blob(chunks, { type: current.mimeType });

          if (blob.size > 0 && Date.now() - started > 1000) {
            upload(blob);
          }

          if (active) recordChunk();
        };

        current.start();

        timer = window.setTimeout(() => {
          if (current.state === "recording") {
            current.stop();
          }
        }, 9000);

      } catch {
        setStatus("Error");
        setError("Unable to record microphone audio.");
      }
    }

    recordChunk();

    return () => {
      active = false;
      window.clearTimeout(timer);

      if (recorder?.state === "recording") {
        recorder.stop();
      }
    };
  }, [enabled, track, language]);

  return { status, error };
}



