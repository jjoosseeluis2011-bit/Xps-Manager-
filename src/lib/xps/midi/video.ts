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

function toError(reason: unknown): Error {
  if (reason instanceof Error) return reason;
  return new Error(String(reason));
}

function describe(reason: unknown): string {
  const error = toError(reason);
  return error.name && error.name !== "Error" ? `${error.name}: ${error.message}` : error.message;
}

function withTimeout<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Tempo esgotado em ${what}.`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (reason) => {
        clearTimeout(timer);
        reject(toError(reason));
      },
    );
  });
}

/** Várias combinações de perfil/latência/aceleração: cada aparelho aceita uma diferente. */
function buildCandidates(width: number, height: number, fps: number, bitrate: number): VideoEncoderConfig[] {
  const level = avcLevelHex(width, height, fps);
  const list: VideoEncoderConfig[] = [];
  for (const profile of ["4200", "4d00", "6400"]) {
    for (const latencyMode of ["realtime", "quality"] as const) {
      for (const acceleration of [undefined, "prefer-software"] as const) {
        const config: VideoEncoderConfig = {
          codec: `avc1.${profile}${level}`,
          width,
          height,
          bitrate,
          framerate: fps,
          avc: { format: "avc" },
          latencyMode,
        };
        if (acceleration) config.hardwareAcceleration = acceleration;
        list.push(config);
      }
    }
  }
  return list;
}

/** Codifica 3 quadros de teste. Se o aparelho "diz que suporta" mas falha na prática, descobrimos aqui. */
async function probeEncoder(config: VideoEncoderConfig, width: number, height: number): Promise<void> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#101014";
    ctx.fillRect(0, 0, width, height);
  }
  const state: { error: Error | null } = { error: null };
  const encoder = new VideoEncoder({
    output: () => {},
    error: (reason) => {
      state.error = toError(reason);
    },
  });
  try {
    encoder.configure(config);
    for (let i = 0; i < 3; i += 1) {
      const frame = new VideoFrame(canvas, { timestamp: i * 33_333 });
      encoder.encode(frame, { keyFrame: i === 0 });
      frame.close();
    }
    await withTimeout(encoder.flush(), 8000, "teste do codificador");
    if (state.error) throw state.error;
  } finally {
    try {
      encoder.close();
    } catch {
      /* já fechado pelo erro */
    }
  }
}

async function encodeWithConfig(request: VideoRequest, config: VideoEncoderConfig, width: number, height: number): Promise<Blob> {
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
  const state: { error: Error | null } = { error: null };
  const encoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (reason) => {
      state.error = toError(reason);
    },
  });
  try {
    encoder.configure(config);
    const player = new TakePlayer(request.events, request.durationMs, request.mode);
    const into = blankStage();
    const frames = Math.max(1, Math.round((request.durationMs / 1000) * request.fps));
    for (let frame = 0; frame < frames; frame += 1) {
      if (state.error) throw state.error;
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
      // Espera o encoder esvaziar a fila: sem isso, vídeos longos enchem a memória.
      while (encoder.encodeQueueSize > 10) {
        if (state.error) throw state.error;
        await new Promise((resolve) => setTimeout(resolve, 8));
      }
      const videoFrame = new VideoFrame(canvas, { timestamp: Math.round((frame * 1_000_000) / request.fps) });
      encoder.encode(videoFrame, { keyFrame: frame % (request.fps * 2) === 0 });
      videoFrame.close();
      if (frame % 8 === 0) {
        // Nunca mostra 100% antes de o arquivo estar de fato pronto.
        request.onProgress?.(Math.min(0.97, (frame / frames) * 0.97));
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }
    request.onProgress?.(0.98);
    await withTimeout(encoder.flush(), 60_000, "finalização do vídeo");
    if (state.error) throw state.error;
    muxer.finalize();
    request.onProgress?.(1);
    const blob = new Blob([target.buffer], { type: "video/mp4" });
    if (blob.size < 1024) throw new Error("O arquivo MP4 saiu vazio.");
    return blob;
  } finally {
    try {
      encoder.close();
    } catch {
      /* já fechado */
    }
  }
}

/**
 * Plano B: grava o canvas em tempo real com MediaRecorder (só quando o Chrome sabe gravar MP4).
 * Demora o mesmo tempo da música, mas não depende do codificador por quadros.
 */
async function recordWithMediaRecorder(request: VideoRequest, width: number, height: number): Promise<Blob> {
  if (typeof MediaRecorder === "undefined") throw new Error("MediaRecorder indisponível.");
  const mime = ["video/mp4;codecs=avc1.42E01E", "video/mp4;codecs=avc1", "video/mp4"].find((type) => MediaRecorder.isTypeSupported(type));
  if (!mime) throw new Error("O navegador não grava MP4 por MediaRecorder.");
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx || typeof canvas.captureStream !== "function") throw new Error("captureStream indisponível.");
  const stream = canvas.captureStream(request.fps);
  const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: width >= 1920 ? 8_000_000 : 4_000_000 });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (event) => {
    if (event.data.size > 0) chunks.push(event.data);
  };
  const stopped = new Promise<void>((resolve, reject) => {
    recorder.onstop = () => resolve();
    recorder.onerror = () => reject(new Error("Falha na gravação do vídeo."));
  });
  const player = new TakePlayer(request.events, request.durationMs, request.mode);
  const into = blankStage();
  recorder.start(500);
  const startedAt = performance.now();
  for (;;) {
    const time = Math.min(request.durationMs, performance.now() - startedAt);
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
    request.onProgress?.(Math.min(0.97, (time / request.durationMs) * 0.97));
    if (time >= request.durationMs) break;
    await new Promise((resolve) => setTimeout(resolve, Math.max(4, Math.round(1000 / request.fps))));
  }
  await new Promise((resolve) => setTimeout(resolve, 300));
  recorder.stop();
  await withTimeout(stopped, 15_000, "fim da gravação");
  stream.getTracks().forEach((track) => track.stop());
  const blob = new Blob(chunks, { type: "video/mp4" });
  if (blob.size < 1024) throw new Error("O arquivo MP4 saiu vazio.");
  request.onProgress?.(1);
  return blob;
}

export async function renderPerformanceMp4(request: VideoRequest): Promise<Blob> {
  const width = request.width - (request.width % 2);
  const height = request.height - (request.height % 2);
  const problems: string[] = [];

  if (typeof VideoEncoder !== "undefined" && typeof VideoFrame !== "undefined") {
    const bitrate = width >= 1920 ? 8_000_000 : 4_000_000;
    for (const candidate of buildCandidates(width, height, request.fps, bitrate)) {
      try {
        const support = await VideoEncoder.isConfigSupported(candidate);
        if (!support.supported) continue;
      } catch {
        continue;
      }
      try {
        await probeEncoder(candidate, width, height);
      } catch (reason) {
        problems.push(`${candidate.codec}/${candidate.latencyMode}/${candidate.hardwareAcceleration ?? "auto"}: ${describe(reason)}`);
        continue;
      }
      try {
        return await encodeWithConfig(request, candidate, width, height);
      } catch (reason) {
        problems.push(`${candidate.codec}: ${describe(reason)}`);
      }
    }
  } else {
    problems.push("WebCodecs indisponível");
  }

  try {
    return await recordWithMediaRecorder(request, width, height);
  } catch (reason) {
    problems.push(`MediaRecorder: ${describe(reason)}`);
  }

  console.error("Falha ao gerar MP4:", problems);
  const detail = problems.slice(-3).join(" | ");
  throw new Error(`Não consegui gerar o MP4 neste aparelho. Detalhe técnico: ${detail}`);
}