import { Muxer, ArrayBufferTarget } from "mp4-muxer";
import { blankStage, formatClock, TakePlayer } from "./engine";
import { paintKeyboard } from "./keyboard";
import type { MidiEvent, SustainMode } from "./types";

export interface VideoRequest {
  events: MidiEvent[];
  durationMs: number;
  mode: SustainMode;
  title: string;
  width: number;
  height: number;
  fps: number;
  onProgress?: (ratio: number) => void;
}

export async function renderPerformanceMp4(request: VideoRequest): Promise<Blob> {
  if (typeof VideoEncoder === "undefined" || typeof VideoFrame === "undefined") {
    throw new Error("Este navegador não gera MP4 em segundo plano. Use o aplicativo Android ou um Chrome atual.");
  }
  const width = request.width - (request.width % 2);
  const height = request.height - (request.height % 2);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Não foi possível preparar o quadro do vídeo.");
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: { codec: "avc", width, height, frameRate: request.fps },
    fastStart: "in-memory",
    firstTimestampBehavior: "offset",
  });
  let encoderError: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (reason) => {
      encoderError = reason instanceof Error ? reason : new Error(String(reason));
    },
  });
  encoder.configure({
    codec: "avc1.42001f",
    width,
    height,
    bitrate: width >= 1920 ? 8_000_000 : 4_000_000,
    framerate: request.fps,
    avc: { format: "avc" },
    latencyMode: "quality",
  });
  const player = new TakePlayer(request.events, request.durationMs, request.mode);
  const into = blankStage();
  const frames = Math.max(1, Math.round((request.durationMs / 1000) * request.fps));
  for (let frame = 0; frame < frames; frame += 1) {
    if (encoderError) throw encoderError;
    const time = Math.min(request.durationMs, (frame / request.fps) * 1000);
    player.seek(time);
    player.tick(into);
    paintKeyboard(ctx, width, height, {
      stage: into,
      baseC: 36,
      recording: false,
      clock: formatClock(time),
      title: request.title,
      device: "XPS MIDI",
    });
    const videoFrame = new VideoFrame(canvas, { timestamp: Math.round((frame * 1_000_000) / request.fps) });
    encoder.encode(videoFrame, { keyFrame: frame % (request.fps * 2) === 0 });
    videoFrame.close();
    if (frame % 8 === 0) {
      request.onProgress?.(frame / frames);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  await encoder.flush();
  if (encoderError) throw encoderError;
  encoder.close();
  muxer.finalize();
  request.onProgress?.(1);
  return new Blob([target.buffer], { type: "video/mp4" });
}
