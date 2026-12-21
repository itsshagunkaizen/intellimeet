import { useEffect, useRef, useState } from "react";

export const cameraFilters = {
  none: "none",
  studio: "brightness(1.12) contrast(1.08) saturate(1.05)",
  warm: "sepia(0.18) saturate(1.15) brightness(1.04)",
  cool: "hue-rotate(12deg) saturate(0.9) contrast(1.05)",
  monochrome: "grayscale(1)",
  sepia: "sepia(0.8)"
};

export type CameraFilter = keyof typeof cameraFilters;

type Options = {
  mirror: boolean;
  rotation: number;
  filter: CameraFilter;
};

export function useCameraEffects(
  camera: MediaStream | null,
  options: Options
) {
  const [processed, setProcessed] = useState<MediaStream | null>(null);
  const settings = useRef(options);

  const enabled =
    options.mirror ||
    options.rotation !== 0 ||
    options.filter !== "none";

  useEffect(() => {
    settings.current = options;
  }, [options]);

  useEffect(() => {
    setProcessed(null);

    if (!camera || !enabled) return;

    const video = document.createElement("video");
    video.srcObject = camera;
    video.muted = true;
    video.playsInline = true;

    const canvas = document.createElement("canvas");
    const sourceSettings = camera.getVideoTracks()[0]?.getSettings();

    canvas.width = sourceSettings?.width || 1280;
    canvas.height = sourceSettings?.height || 720;

    const context = canvas.getContext("2d");

    if (!context || typeof canvas.captureStream !== "function") {
      video.srcObject = null;
      return;
    }

    let active = true;
    let frame = 0;

    const output = canvas.captureStream(30);
    const outputTrack = output.getVideoTracks()[0];

    if (outputTrack) outputTrack.contentHint = "motion";

    function draw() {

      if (!active || !context) return;

      const config = settings.current;
      const width = canvas.width;
      const height = canvas.height;

      context.fillStyle = "#080910";
      context.fillRect(0, 0, width, height);

      if (video.videoWidth && video.videoHeight) {

        const turned = config.rotation % 180 !== 0;

        const rotatedWidth = turned
          ? video.videoHeight
          : video.videoWidth;

        const rotatedHeight = turned
          ? video.videoWidth
          : video.videoHeight;

        const scale = Math.min(
          width / rotatedWidth,
          height / rotatedHeight
        );

        const drawWidth = video.videoWidth * scale;
        const drawHeight = video.videoHeight * scale;

        context.save();
        context.translate(width / 2, height / 2);
        context.rotate(config.rotation * Math.PI / 180);

        if (config.mirror) context.scale(-1, 1);

        context.filter = cameraFilters[config.filter];

        context.drawImage(
          video,
          -drawWidth / 2,
          -drawHeight / 2,
          drawWidth,
          drawHeight
        );

        context.restore();
      }

      frame = requestAnimationFrame(draw);
    }

    void video.play().then(() => {
      if (active) {
        draw();
        setProcessed(output);
      }
    }).catch(() => {});

    return () => {
      active = false;
      cancelAnimationFrame(frame);

      output.getTracks().forEach(track => track.stop());

      video.pause();
      video.srcObject = null;
    };
  }, [camera, enabled]);

  return enabled && processed ? processed : camera;
}
