import MeetingCopilot from "./MeetingCopilot";
import { Sparkles as CopilotSparkles } from "lucide-react";
import { Hand as StageHand } from "lucide-react";
import { useMeetingRecording } from "./useMeetingRecording";
import { useCameraEffects, type CameraFilter } from "./useCameraEffects";
import { useMeetingRecord } from "./useMeetingRecord";
import { exportNotes } from "./meetingApi";

import { useLiveTranscription } from "./useLiveTranscription";
import RemoteParticipant from "./RemoteParticipant";
import { useMeetingConnection } from "./useMeetingConnection";

import { useEffect, useRef, useState } from "react";
import {
  Video, VideoOff, Mic, MicOff, MonitorUp, PhoneOff,
  MessageSquare, Users, Copy, Check, ArrowLeft, Send, Captions, NotebookPen, SlidersHorizontal, CircleDot
} from "lucide-react";
import "./meeting.css";

type Props = {
  code: string;
  defaultName?: string;
  recordTitle?: string;
  onLeave: () => void;
};

export default function MeetingRoom({ code, onLeave, defaultName = "Guest", recordTitle = "Instant meeting" }: Props) {
  const [joined, setJoined] = useState(false);
  const [joinRequested, setJoinRequested] = useState(false);
  const [inviteCopied, setInviteCopied] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [transcriptionLanguage, setTranscriptionLanguage] = useState("en");
  const [camera, setCamera] = useState<MediaStream | null>(null);
  const [screen, setScreen] = useState<MediaStream | null>(null);
  const [mic, setMic] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [panel, setPanel] = useState("");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [displayName, setDisplayName] = useState(defaultName);
  const videoRef = useRef<HTMLVideoElement>(null);
  const cameraRef = useRef<MediaStream | null>(null);
  const micRef = useRef<MediaStream | null>(null);
  const screenRef = useRef<MediaStream | null>(null);

  const [cameraMirror, setCameraMirror] = useState(false);
  const [cameraRotation, setCameraRotation] = useState(0);
  const [cameraFilter, setCameraFilter] = useState<CameraFilter>("none");
  const [cameraDevices, setCameraDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDevice, setSelectedDevice] = useState("");

  const processedCamera = useCameraEffects(camera, {
    mirror: cameraMirror,
    rotation: cameraRotation,
    filter: cameraFilter
  });

  useEffect(() => {
    let active = true;

    async function refreshDevices() {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();

        if (active) {
          setCameraDevices(devices.filter(device => device.kind === "videoinput"));

          const currentId = camera?.getVideoTracks()[0]?.getSettings().deviceId;

          if (currentId) setSelectedDevice(currentId);
        }
      } catch {
        // Device enumeration is unavailable.
      }
    }

    if (navigator.mediaDevices) {
      void refreshDevices();
      navigator.mediaDevices.addEventListener("devicechange", refreshDevices);
    }

    return () => {
      active = false;
      navigator.mediaDevices?.removeEventListener("devicechange", refreshDevices);
    };
  }, [camera]);

  const { peers, messages, status, sendChat, transcripts, sendTranscript, waiting, isHost, approveParticipant, denyParticipant, recordingAllowed, recordingActive, changeRecordingPolicy, publishRecordingState, onStage, handRaised, raised, requestStage, setParticipantStage, stageError } = useMeetingConnection(
    code,
    displayName,
    joinRequested,
    (screen || processedCamera)?.getVideoTracks()[0] || null,
    mic ? micRef.current?.getAudioTracks()[0] || null : null
  );

  useEffect(() => {
    if (status === "Online") {
      setJoined(true);
    } else if (
      status !== "Connecting" &&
      status !== "Waiting for approval" &&
      status !== "Offline"
    ) {
      setJoinRequested(false);
    }
  }, [status]);

  const [rosterSearch, setRosterSearch] = useState("");
    const [rosterPage, setRosterPage] = useState(0);

    const stagePeers = peers.filter(peer => peer.onStage);
    const stageCount = stagePeers.length + (onStage ? 1 : 0);

    const roster = peers
        .filter(peer => peer.name.toLowerCase().includes(rosterSearch.toLowerCase()))
        .sort((a, b) =>
            Number(raised.includes(b.id)) - Number(raised.includes(a.id)) ||
            Number(b.onStage) - Number(a.onStage)
        );

    const pageSize = 40;
    const pageCount = Math.max(1, Math.ceil(roster.length / pageSize));
    const safePage = Math.min(rosterPage, pageCount - 1);

    useEffect(() => {
        if (!joined || onStage) return;

        if (mic) void toggleMic();
        if (camera) void toggleCamera();
        if (screen) void toggleScreen();

        if (transcribing) setTranscribing(false);
        if (panel === "Camera") setPanel("");
    }, [joined, onStage, mic, camera, screen, transcribing, panel]);

    const captureRecording = useMeetingRecording(
    joined && (isHost || recordingAllowed) && status === "Online",
    mic ? micRef.current?.getAudioTracks()[0] || null : null,
    code,
    publishRecordingState,
    [
      {
        id: "local",
        name: displayName,
        stream: screen || processedCamera || undefined,
        isHost
      },
      ...stagePeers.map(peer => ({
        id: peer.id,
        name: peer.name,
        stream: peer.stream,
        isHost: peer.isHost
      }))
    ]
  );

  const record = useMeetingRecord(code, recordTitle, joined, peers.length + 1);

  const transcription = useLiveTranscription(
    joined && transcribing,
    mic ? micRef.current?.getAudioTracks()[0] || null : null,
    sendTranscript,
    transcriptionLanguage
  );

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.srcObject = screen || processedCamera;
    }
  }, [processedCamera, screen, joined]);

  useEffect(() => {
    if (!joined) return;
    const timer = window.setInterval(() => setSeconds(s => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [joined]);

  useEffect(() => {
    return () => {
      [cameraRef.current, micRef.current, screenRef.current]
        .forEach(stream => stream?.getTracks().forEach(t => t.stop()));
    };
  }, []);

  async function toggleCamera() {
    setError("");
    if (cameraRef.current) {
      cameraRef.current.getTracks().forEach(t => t.stop());
      cameraRef.current = null;
      setCamera(null);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 30, max: 30 },
          ...(selectedDevice ? { deviceId: { exact: selectedDevice } } : { facingMode: { ideal: "user" } })
        }
      });
      stream.getVideoTracks()[0].contentHint = "motion";
      cameraRef.current = stream;
      setCamera(stream);
    } catch {
      setError("Camera unavailable. Check your browser permissions.");
    }
  }

  async function switchCamera(deviceId: string) {
    setError("");
    setSelectedDevice(deviceId);

    cameraRef.current?.getTracks().forEach(track => track.stop());
    cameraRef.current = null;
    setCamera(null);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          deviceId: { exact: deviceId },
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 30, max: 30 }
        }
      });

      stream.getVideoTracks()[0].contentHint = "motion";

      cameraRef.current = stream;
      setCamera(stream);
    } catch {
      setError("Unable to switch camera.");
    }
  }

  async function toggleMic() {
    setError("");
    if (micRef.current) {
      micRef.current.getTracks().forEach(t => t.stop());
      micRef.current = null;
      setMic(false);
      return;
    }
    try {
      micRef.current = await navigator.mediaDevices.getUserMedia({
        audio: true
      });
      setMic(true);
    } catch {
      setError("Microphone unavailable. Check your browser permissions.");
    }
  }

  async function toggleScreen() {
    setError("");
    if (screenRef.current) {
      screenRef.current.getTracks().forEach(t => t.stop());
      screenRef.current = null;
      setScreen(null);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true
      });
      stream.getVideoTracks()[0].contentHint = "detail";
      screenRef.current = stream;
      setScreen(stream);
      stream.getVideoTracks()[0].onended = () => {
        screenRef.current = null;
        setScreen(null);
      };
    } catch {
      setError("Screen sharing was cancelled or unavailable.");
    }
  }

  async function copyInvite() {
    try {
      const link = new URL(window.location.origin);
      link.searchParams.set("room", code);
      await navigator.clipboard.writeText(link.toString());
      setInviteCopied(true);
      window.setTimeout(() => setInviteCopied(false), 1500);
    } catch {
      setError("Could not copy invite link.");
    }
  }

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setError("Unable to copy. Select the meeting code manually.");
    }
  }

  function sendMessage() {
    if (!message.trim()) return;
    if (!sendChat(message.trim())) {
      setError("Signaling server is not connected.");
      return;
    }
    setMessage("");
  }

  async function leave() {
    await captureRecording.stop();
    if (joined && !(await record.finish())) {
      if (!window.confirm("Meeting notes could not be saved. Leave anyway?")) return;
    }
    [cameraRef.current, micRef.current, screenRef.current]
      .forEach(stream => stream?.getTracks().forEach(t => t.stop()));
    onLeave();
  }

  const cameraControls = <div className="camera-tools">

    <label>Camera device</label>

    <select value={selectedDevice}
      onChange={e => void switchCamera(e.target.value)}>

      {!selectedDevice && <option value="">Select camera</option>}

      {cameraDevices.map((device, index) =>
        <option key={device.deviceId} value={device.deviceId}>
          {device.label || `Camera ${index + 1}`}
        </option>
      )}
    </select>

    <label>Orientation</label>

    <div className="camera-tool-row">
      <button className={`secondary ${cameraMirror ? "tool-active" : ""}`}
        onClick={() => setCameraMirror(v => !v)}>
        Mirror
      </button>

      <button className="secondary"
        onClick={() => setCameraRotation(v => (v + 90) % 360)}>
        Rotate {cameraRotation}°
      </button>
    </div>

    <label>Video filters</label>

    <div className="filter-grid">
      {([
        ["none", "Natural"],
        ["studio", "Studio"],
        ["warm", "Warm"],
        ["cool", "Cool"],
        ["monochrome", "B&W"],
        ["sepia", "Sepia"]
      ] as [CameraFilter, string][]).map(([value, label]) =>
        <button key={value}
          className={`filter-option ${cameraFilter === value ? "tool-active" : ""}`}
          onClick={() => setCameraFilter(value)}>
          <div className={`filter-preview filter-${value}`}/>
          {label}
        </button>
      )}
    </div>

    <button className="secondary"
      onClick={() => {
        setCameraMirror(false);
        setCameraRotation(0);
        setCameraFilter("none");
      }}>
      Reset effects
    </button>

  </div>;

  const timer = `${String(Math.floor(seconds / 60)).padStart(2,"0")}:${String(seconds % 60).padStart(2,"0")}`;

  return (
    <div className="room">
      <header className="room-header">
        <div className="room-brand">
          <Video size={24}/>
          <strong>intellimeet.</strong>
        </div>
        <div className="room-info">
          <span className="room-dot"/>
          {joined ? `${status} · ${timer}` : "Meeting lobby"}
        </div>
        {joined && <div className={`recording-indicator ${recordingActive ? "recording-live" : ""}`}>
          <span className="recording-status-dot"/>
          {recordingActive
            ? "Recording in progress"
            : recordingAllowed
              ? "Recording allowed"
              : "Participant recording prohibited"}
        </div>}

        <div className="invite-actions">
        <button className="room-code" onClick={copyInvite}>
          {inviteCopied ? "Link copied" : "Copy invite link"}
        </button>
        <button className="room-code" onClick={copyCode}>
          {code} {copied ? <Check size={16}/> : <Copy size={16}/>}
        </button>
        </div>
      </header>

      {!joined && <h1 className="lobby-title">Ready to meet?</h1>}

      <div className={`room-body ${!joined ? "lobby-body" : ""}`}>
        <div className={`room-live-grid gallery-${!joined ? 1 : Math.max(1, Math.min(stageCount, 8))}`}>
        {(!joined || onStage) && <section className="video-stage">
          {(camera || screen) ?
            <video ref={videoRef} autoPlay playsInline muted/> :
            <div className="video-placeholder">
              <div className="room-avatar">{displayName.slice(0,2).toUpperCase()}</div>
              <p>Camera is off</p>
            </div>
          }
          <div className="participant-name">
            {screen ? "Your screen" : `${displayName} (You)`}
            <span className={`role-tag ${isHost ? "host-tag" : ""}`}>
              {isHost ? "HOST" : onStage ? "SPEAKER" : "AUDIENCE"}
            </span>
            {!mic && <MicOff size={15}/>}
          </div>
        </section>}

        {joined && !onStage && stageCount === 0 && <div className="stage-empty">Waiting for speakers...</div>}{joined && stagePeers.map(peer =>
          <RemoteParticipant key={peer.id} name={peer.name} isHost={peer.isHost}
            stream={peer.stream} state={peer.state}/>
        )}
        </div>

        {!joined && <section className="lobby-details">
          <h2>Set up your meeting</h2>
          <p>{joinRequested
          ? "Please wait while the host reviews your request."
          : "Check your camera and microphone before entering the room."}</p>
          {!joined && status !== "Offline" && <p className="lobby-status">{status}</p>}
          <input className="name-input"
          aria-label="Display name"
          value={displayName}
          placeholder="Your name"
          onChange={e => setDisplayName(e.target.value)}
        />
        <div className="device-buttons">
            <button className={`room-control ${camera ? "" : "off"}`}
              onClick={toggleCamera} aria-label="Toggle camera">
              {camera ? <Video/> : <VideoOff/>}
            </button>
            <button className={`room-control ${mic ? "" : "off"}`}
              onClick={toggleMic} aria-label="Toggle microphone">
              {mic ? <Mic/> : <MicOff/>}
            </button>
          </div>
          <details className="lobby-camera-tools">
          <summary>Camera settings</summary>
          {cameraControls}
        </details>
        <button className="primary" disabled={joinRequested}
            onClick={() => setJoinRequested(true)}>
            {joinRequested ? "Waiting for approval..." : "Request to join"}
          </button>
          <button className="back-button" onClick={leave}>
            <ArrowLeft size={16}/> Back to dashboard
          </button>
        </section>}

        {joined && panel && <aside className="room-panel">
          <div className="panel-heading">
            <h3>{panel === "AI" ? "AI Copilot" : panel}</h3>
            <button onClick={() => setPanel("")}>Close</button>
          </div>

          {panel === "AI" ?
            <MeetingCopilot
                transcripts={transcripts}
                notes={record.notes}
                canSave={record.ready}
                onSave={text => record.setNotes(record.notes + text)}
            /> : panel === "Camera" ? <div className="camera-panel">{cameraControls}</div> : panel === "Notes" ? <div className="meeting-notes-panel">
            <div className="notes-save-status">{record.status}</div>
            <textarea
              value={record.notes}
              disabled={!record.ready}
              maxLength={30000}
              onChange={e => record.setNotes(e.target.value)}
              placeholder="Write meeting notes, ideas, decisions and tasks..."
            />
            <button className="secondary"
              onClick={() => exportNotes(recordTitle, record.notes)}>
              Export notes
            </button>
          </div> : panel === "Transcript" ? <>
            <div className="transcript-controls">
              <label>Spoken language</label>
              <select className="transcript-language"
                value={transcriptionLanguage}
                disabled={transcribing}
                onChange={e => setTranscriptionLanguage(e.target.value)}>
                <option value="en">English</option>
                <option value="hi">Hindi</option>
                <option value="auto">Auto-detect</option>
              </select>
              <span className="transcript-status">
                {transcription.status}
              </span>
              <p>Only your microphone is processed locally. Text is shared with the meeting. Notify everyone before starting.</p>
              <button className="primary"
                disabled={!mic && !transcribing}
                onClick={() => setTranscribing(v => !v)}>
                {transcribing ? "Stop transcription" : "Start shared transcription"}
              </button>
              {!mic && <small>Enable your microphone first.</small>}
              {transcription.error && <small className="transcription-error">{transcription.error}</small>}
            </div>
            <div className="chat-messages">
              {!transcripts.length && <p>Live transcript will appear here.</p>}
              {transcripts.map((item, index) =>
                <div className="transcript-entry" key={index}>
                  <strong>{item.name}</strong>
                  <p>{item.text}</p>
                </div>
              )}
            </div>
          </> : panel === "Participants" ? <div>

          {isHost && <section className="host-controls">
            <h4>Host controls</h4>

            <label className="recording-toggle">
              <input type="checkbox"
                checked={recordingAllowed}
                onChange={e => changeRecordingPolicy(e.target.checked)}/>
              Allow participants to record
            </label>

            <small>{recordingAllowed
              ? "Participant recording permitted"
              : "Participant recording disabled"}</small>

            <h4>Waiting room ({waiting.length})</h4>

            {!waiting.length && <small>No pending requests.</small>}

            {waiting.map(person =>
              <div className="waiting-person" key={person.id}>
                <strong>{person.name}</strong>
                <div className="camera-tool-row">
                  <button className="primary"
                    onClick={() => approveParticipant(person.id)}>Admit</button>
                  <button className="secondary"
                    onClick={() => denyParticipant(person.id)}>Deny</button>
                </div>
              </div>
            )}
          </section>}
          <div className="person">
            <div className="room-tiny-avatar">{displayName.slice(0,2).toUpperCase()}</div>
            <span>{displayName} (You)</span>
            <span className={`role-tag ${isHost ? "host-tag" : ""}`}>
              {isHost ? "HOST" : onStage ? "SPEAKER" : "AUDIENCE"}
            </span>
            {mic ? <Mic size={17}/> : <MicOff size={17}/>}
          </div>
          <div className="hybrid-roster">
    <div className="hybrid-stats">
        <span><b>{peers.length + 1}</b> Participants</span>
        <span><b>{stageCount}/8</b> On stage</span>
        <span><b>{raised.length}</b> Hands raised</span>
    </div>

    {stageError && <p className="transcription-error">{stageError}</p>}

    <input
        className="roster-search"
        placeholder="Search participants..."
        value={rosterSearch}
        onChange={e => {
            setRosterSearch(e.target.value);
            setRosterPage(0);
        }}
    />

    {roster.slice(safePage * pageSize, (safePage + 1) * pageSize).map(peer =>
        <div className="hybrid-person" key={peer.id}>
            <div className="room-tiny-avatar">
                {peer.name.slice(0, 2).toUpperCase()}
            </div>

            <div className="hybrid-person-info">
                <strong>{peer.name}</strong>
                <small>
                    {peer.isHost ? "HOST" : peer.onStage ? "SPEAKER" : "AUDIENCE"}
                    {raised.includes(peer.id) ? " · Hand raised" : ""}
                </small>

                {isHost && !peer.isHost &&
                    <button
                        className="stage-action"
                        disabled={!peer.onStage && stageCount >= 8}
                        onClick={() => setParticipantStage(peer.id, !peer.onStage)}
                    >
                        {peer.onStage ? "Remove from stage" : "Invite to stage"}
                    </button>
                }
            </div>

            {raised.includes(peer.id) && <StageHand size={18}/>}
        </div>
    )}

    {pageCount > 1 && <div className="roster-pagination">
        <button disabled={safePage === 0}
            onClick={() => setRosterPage(safePage - 1)}>Previous</button>
        <span>{safePage + 1} / {pageCount}</span>
        <button disabled={safePage >= pageCount - 1}
            onClick={() => setRosterPage(safePage + 1)}>Next</button>
    </div>}
</div>
          </div> : <>
            <div className="chat-messages">
              {messages.length === 0 && <p>No messages yet.</p>}
              {messages.map((item, index) =>
                <div className="chat-message" key={index}>
                  <small>{item.name}</small>
                  <p>{item.text}</p>
                </div>
              )}
            </div>
            <form className="chat-input" onSubmit={e => {
              e.preventDefault(); sendMessage();
            }}>
              <input value={message} onChange={e => setMessage(e.target.value)}
                placeholder="Send a message..."/>
              <button type="submit" aria-label="Send message"><Send size={18}/></button>
            </form>
          </>}
        </aside>}
      </div>

      {error && <p className="room-error" role="alert">{error}</p>}
      {captureRecording.error && <p className="room-error">{captureRecording.error}</p>}

      {joined && <footer className="room-toolbar">
    <button
        className={"room-control " + (panel === "AI" ? "enabled" : "")}
        title="AI Copilot"
        onClick={() => setPanel(panel === "AI" ? "" : "AI")}>
        <CopilotSparkles/>
    </button>
    {!onStage && <button
        className={"room-control " + (handRaised ? "enabled" : "")}
        title={handRaised ? "Lower hand" : "Raise hand"}
        aria-pressed={handRaised}
        onClick={requestStage}>
        <StageHand/>
    </button>}
        <button className={`room-control ${mic ? "" : "off"}`} disabled={!onStage} onClick={toggleMic} title="Microphone">
          {mic ? <Mic/> : <MicOff/>}
        </button>
        <button className={`room-control ${camera ? "" : "off"}`} disabled={!onStage} onClick={toggleCamera} title="Camera">
          {camera ? <Video/> : <VideoOff/>}
        </button>
        <button className={`room-control ${screen ? "enabled" : ""}`} disabled={!onStage} onClick={toggleScreen} title="Share screen"><MonitorUp/></button>
        <button className="room-control" onClick={() => setPanel(p => p === "Chat" ? "" : "Chat")} title="Chat"><MessageSquare/></button>
        <button className="room-control" onClick={() => setPanel(p => p === "Participants" ? "" : "Participants")} title="Participants"><Users/>{waiting.length > 0 && <span className="waiting-badge">{waiting.length}</span>}</button>
        <button className={`room-control ${transcribing ? "enabled" : ""}`} onClick={() => setPanel(p => p === "Transcript" ? "" : "Transcript")} title="Live transcription"><Captions/></button>
        <button className="room-control" onClick={() => setPanel(p => p === "Notes" ? "" : "Notes")} title="Meeting notes"><NotebookPen/></button>
        <button className="room-control" title="Camera settings" onClick={() => setPanel(p => p === "Camera" ? "" : "Camera")}><SlidersHorizontal/></button>
        {<button
          className={`room-control ${captureRecording.recording ? "recording-control-active" : ""}`}
          disabled={(!isHost && !recordingAllowed) || captureRecording.starting}
          title={(isHost || recordingAllowed)
            ? captureRecording.recording
              ? "Stop recording"
              : "Record meeting"
            : "The host has prohibited participant recording"}
          onClick={() => {
            if (captureRecording.recording) {
              void captureRecording.stop();
            } else {
              void captureRecording.start();
            }
          }}>
          <CircleDot/>
        </button>}

        <button className="room-control end-call" onClick={leave} title="Leave meeting"><PhoneOff/></button>
      </footer>}
    </div>
  );
}
















