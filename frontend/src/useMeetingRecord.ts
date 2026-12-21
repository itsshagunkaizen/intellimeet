import { useEffect, useRef, useState } from "react";
import { meetingApi } from "./meetingApi";

export function useMeetingRecord(
  code: string,
  title: string,
  joined: boolean,
  participants: number
) {
  const [notes, setNotes] = useState("");
  const [status, setStatus] = useState("Loading...");
  const [ready, setReady] = useState(false);

  const latestNotes = useRef("");
  const highestCount = useRef(1);
  const timer = useRef<number | undefined>(undefined);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    highestCount.current = Math.max(highestCount.current, participants);
  }, [participants]);

  useEffect(() => {
    if (!joined) return;

    let active = true;

    meetingApi.join(code, title)
      .then(record => {
        if (!active) return;

        setNotes(record.notes || "");
        latestNotes.current = record.notes || "";
        setReady(true);
        setStatus("Saved");
      })
      .catch(() => {
        if (active) setStatus("Unable to load meeting record");
      });

    return () => { active = false; };
  }, [code, title, joined]);

  useEffect(() => {
    if (!ready) return;

    timer.current = window.setTimeout(() => {
      const snapshot = latestNotes.current;

      queue.current = queue.current
        .catch(() => {})
        .then(async () => {
          try {
            await meetingApi.saveNotes(code, snapshot);

            if (latestNotes.current === snapshot) {
              setStatus("Saved");
            }
          } catch {
            setStatus("Not saved — retrying on next edit");
          }
        });
    }, 700);

    return () => window.clearTimeout(timer.current);
  }, [notes, code, ready]);

  function updateNotes(value: string) {
    latestNotes.current = value;
    setNotes(value);
    setStatus("Saving...");
  }

  async function finish() {
    window.clearTimeout(timer.current);

    try {
      await queue.current.catch(() => {});

      await meetingApi.leave(
        code,
        latestNotes.current,
        highestCount.current
      );

      return true;
    } catch {
      setStatus("Unable to save meeting");
      return false;
    }
  }

  return {
    notes,
    setNotes: updateNotes,
    status,
    ready,
    finish
  };
}
