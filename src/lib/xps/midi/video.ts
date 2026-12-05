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

/** Nível H.264 conforme a taxa de macroblocos (largura × altura × fps). */
function avcLevelHex(width: number, height: number, fps: number): string {
  const macroblocksPerSecond = Math.ceil(width / 16) * Math.ceil(height / 16) * fps;
  if (macroblocksPerSecond <= 108_000) return "1f"; // 3.1 (720p30)
  if (macroblocksPerSecond <= 245_760) return "28"; // 4.0 (720p60 / 1080p30)
  return "2a"; // 4.2 (1080p60)
}

async function pickEncoderConfig(width: number, height: number, fps: number, bitrate: number): Promise<VideoEncoderConfig> {
  const level = avcLevelHex(width, height, fps);
  const profiles = ["4200", "4d00", "6400"]; // baseline, main, high
  for (const profile of profiles) {
    const config: VideoEncoderConfig = {
      codec: `avc1.${profile}${level}`,
      width,
      height,
      bitrate,
      framerate: fps,
      avc: { format: "avc" },
    };
    try {
      const support = await VideoEncoder.isConfigSupported(config);
      if (support.supported && support.config) return { ...config, ...support.config, avc: { format: "avc" } };
    } catch {
      /* tenta o próximo perfil */
    }
  }
  throw new Error("Este aparelho não suporta gerar MP4 nessa resolução. Tente 720p e 30 fps.");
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
  encoder.configure(await pickEncoderConfig(width, height, request.fps, width >= 1920 ? 8_000_000 : 4_000_000));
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
    // Espera o encoder esvaziar a fila: sem isso, vídeos longos enchem a memória e o arquivo final falha.
    while (encoder.encodeQueueSize > 10) {
      if (encoderError) throw encoderError;
      await new Promise((resolve) => setTimeout(resolve, 8));
    }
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