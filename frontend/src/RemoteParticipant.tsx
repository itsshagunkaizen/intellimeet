import { useEffect, useRef } from "react";

type Props = {
  name: string;
  isHost?: boolean;
  stream?: MediaStream;
  state?: string;
};

export default function RemoteParticipant({ name, stream, state, isHost }: Props) {
  const ref = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    if (ref.current && stream) {
      ref.current.srcObject = stream;
      void ref.current.play().catch(() => {});
    }
  }, [stream]);

  return (
    <div className="video-stage remote-stage">
      {stream ? (
        <video ref={ref} autoPlay playsInline
          onClick={() => void ref.current?.play().catch(() => {})}/>
      ) : (
        <div className="video-placeholder">
          <div className="room-avatar">
            {name.slice(0, 2).toUpperCase()}
          </div>
          <p>{state || "Connecting..."}</p>
        </div>
      )}
      <div className="participant-name">
        {name}
        <span className={`role-tag ${isHost ? "host-tag" : ""}`}>
          {isHost ? "HOST" : "PARTICIPANT"}
        </span>
      </div>
    </div>
  );
}

