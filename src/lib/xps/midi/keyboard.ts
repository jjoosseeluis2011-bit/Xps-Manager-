import type { StageState } from "./engine";

export interface KeyHit {
  note: number;
  x: number;
  y: number;
  w: number;
  h: number;
  black: boolean;
}

export interface WheelHit {
  kind: "pitch" | "mod";
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Hits {
  keys: KeyHit[];
  wheels: WheelHit[];
}

export interface PaintInput {
  stage: StageState;
  baseC: number;
  recording: boolean;
  clock: string;
  title: string;
  device: string;
  /** Altura mínima das teclas brancas em pixels do canvas (útil em telas estreitas). */
  minKeyHeight?: number;
}

/** Proporção real de uma tecla branca: altura ≈ 5,6 × largura (como o teclado da referência). */
const KEY_ASPECT = 5.6;

const WHITES = [0, 2, 4, 5, 7, 9, 11];

function round(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function whiteMidi(baseC: number, index: number) {
  const oct = Math.floor(index / 7);
  return baseC + oct * 12 + WHITES[index % 7];
}

export function paintKeyboard(ctx: CanvasRenderingContext2D, w: number, h: number, input: PaintInput): Hits {
  const hits: Hits = { keys: [], wheels: [] };
  ctx.clearRect(0, 0, w, h);
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, "#121216");
  bg.addColorStop(1, "#070708");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const pad = Math.round(Math.min(w, h) * 0.035);
  round(ctx, pad, pad, w - pad * 2, h - pad * 2, Math.max(16, pad * 1.4));
  ctx.fillStyle = "#101014";
  ctx.fill();
  ctx.strokeStyle = "#2a2a30";
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = "#f4f4f5";
  ctx.font = `600 ${Math.max(12, Math.round(h * 0.045))}px Oswald, sans-serif`;
  ctx.textAlign = "center";
  ctx.fillText("XPS", w / 2, pad + Math.max(18, h * 0.07));
  ctx.font = `${Math.max(11, Math.round(h * 0.032))}px Outfit, sans-serif`;
  ctx.fillStyle = "#a5a5aa";
  const device = input.device || "Teclado na tela";
  ctx.fillText(device.slice(0, 42), w / 2, pad + Math.max(34, h * 0.115));

  if (input.recording) {
    ctx.fillStyle = "#e52b32";
    ctx.beginPath();
    ctx.arc(pad + 22, pad + 22, 6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.textAlign = "right";
  ctx.fillStyle = "#ffffff";
  ctx.font = `600 ${Math.max(13, Math.round(h * 0.04))}px Outfit, sans-serif`;
  ctx.fillText(input.clock, w - pad - 16, pad + Math.max(26, h * 0.08));
  ctx.textAlign = "left";
  ctx.fillStyle = "#a5a5aa";
  ctx.font = `${Math.max(11, Math.round(h * 0.03))}px Outfit, sans-serif`;
  ctx.fillText(input.title.slice(0, 28), pad + 16, h - pad - 10);

  const side = Math.max(72, Math.round(w * 0.15));
  const wellX = pad + side;
  const wellW = w - pad * 2 - side - 8;
  const innerPad = 10;
  const kx = wellX + innerPad;
  const kw = wellW - innerPad * 2;
  // Roland XPS-10X: 61 teclas, de C2 a C7 (36 brancas + 25 pretas).
  // Todas as teclas são desenhadas no mesmo painel; não limitar a três oitavas.
  const whiteCount = 36;
  const whiteW = kw / whiteCount;

  // A altura das teclas vem da largura (proporção realista), e não da altura do canvas.
  // Assim o teclado não fica esticado para cima quando o espaço disponível é alto.
  const regionTop = pad + Math.round(h * 0.16);
  const regionH = h - regionTop - pad - Math.round(h * 0.08);
  const maxKeyH = Math.max(40, regionH - innerPad * 2);
  const minKeyH = Math.min(maxKeyH, input.minKeyHeight ?? 0);
  const kh = Math.max(minKeyH, Math.min(whiteW * KEY_ASPECT, maxKeyH));
  const wellH = kh + innerPad * 2;
  const wellY = regionTop + (regionH - wellH) / 2;
  round(ctx, wellX, wellY, wellW, wellH, 18);
  ctx.fillStyle = "#0c0c0f";
  ctx.fill();

  const wheelGap = 10;
  const wheelW = Math.min(36, (side - pad - wheelGap) / 2);
  const wheelH = wellH * 0.72;
  const wheelY = wellY + (wellH - wheelH) / 2;
  drawWheel(ctx, hits, "pitch", pad + 8, wheelY, wheelW, wheelH, (input.stage.pitch + 8192) / 16383);
  drawWheel(ctx, hits, "mod", pad + 12 + wheelW, wheelY, wheelW, wheelH, input.stage.mod / 127);

  const ky = wellY + innerPad;
  const blackW = whiteW * 0.62;
  const blackH = kh * 0.62;

  for (let i = 0; i < whiteCount; i += 1) {
    const note = whiteMidi(input.baseC, i);
    if (note < 0 || note > 127) continue;
    const x = kx + i * whiteW + 1;
    const pressed = input.stage.vel[note] ?? 0;
    const keyH = kh - 2 - (pressed ? 3 : 0);
    const y = ky + (pressed ? 3 : 0);
    const grad = ctx.createLinearGradient(0, y, 0, y + keyH);
    if (pressed) {
      const light = 150 + Math.round((pressed / 127) * 70);
      grad.addColorStop(0, `rgb(${light},${light + 4},${light + 10})`);
      grad.addColorStop(1, "#9aa3b2");
    } else {
      grad.addColorStop(0, "#3c3c44");
      grad.addColorStop(0.45, "#2a2a30");
      grad.addColorStop(1, "#1a1a1e");
    }
    round(ctx, x, y, whiteW - 2, keyH, Math.min(6, whiteW * 0.25));
    ctx.fillStyle = grad;
    ctx.fill();
    if (pressed) {
      ctx.strokeStyle = `rgba(232, 236, 255, ${0.35 + pressed / 300})`;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    hits.keys.push({ note, x, y, w: whiteW - 2, h: keyH, black: false });
  }

  for (let i = 0; i < whiteCount - 1; i += 1) {
    const left = whiteMidi(input.baseC, i);
    const right = whiteMidi(input.baseC, i + 1);
    if (right !== left + 2) continue;
    const note = left + 1;
    if (note < 0 || note > 127) continue;
    const pressed = input.stage.vel[note] ?? 0;
    const x = kx + (i + 1) * whiteW - blackW / 2;
    const y = ky + (pressed ? 2 : 0);
    const hKey = blackH - (pressed ? 2 : 0);
    const grad = ctx.createLinearGradient(0, y, 0, y + hKey);
    if (pressed) {
      grad.addColorStop(0, "#5c6778");
      grad.addColorStop(1, "#2e3542");
    } else {
      grad.addColorStop(0, "#1a1a1e");
      grad.addColorStop(1, "#050506");
    }
    round(ctx, x, y, blackW, hKey, Math.min(4, blackW * 0.25));
    ctx.fillStyle = grad;
    ctx.fill();
    if (pressed) {
      ctx.strokeStyle = `rgba(180, 198, 255, ${0.4 + pressed / 280})`;
      ctx.stroke();
    }
    hits.keys.push({ note, x, y, w: blackW, h: hKey, black: true });
  }
  return hits;
}

function drawWheel(
  ctx: CanvasRenderingContext2D,
  hits: Hits,
  kind: "pitch" | "mod",
  x: number,
  y: number,
  w: number,
  h: number,
  amount: number,
) {
  round(ctx, x, y, w, h, w / 2);
  ctx.fillStyle = "#1a1a1e";
  ctx.fill();
  ctx.strokeStyle = "#3a3a42";
  ctx.stroke();
  const marker = y + h - 10 - amount * (h - 20);
  ctx.strokeStyle = kind === "pitch" ? "#e52b32" : "#1685ff";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(x + 4, marker);
  ctx.lineTo(x + w - 4, marker);
  ctx.stroke();
  ctx.fillStyle = "#a5a5aa";
  ctx.font = `${Math.max(9, Math.round(w * 0.28))}px Outfit, sans-serif`;
  ctx.textAlign = "center";
  ctx.fillText(kind === "pitch" ? "PITCH" : "MOD", x + w / 2, y + h + 14);
  hits.wheels.push({ kind, x, y, w, h });
}

export function hitTest(hits: Hits, x: number, y: number): { type: "key"; note: number } | { type: "wheel"; kind: "pitch" | "mod"; y: number; top: number; height: number } | null {
  for (let i = hits.keys.length - 1; i >= 0; i -= 1) {
    const key = hits.keys[i];
    if (!key.black) continue;
    if (x >= key.x && x <= key.x + key.w && y >= key.y && y <= key.y + key.h) return { type: "key", note: key.note };
  }
  for (const key of hits.keys) {
    if (key.black) continue;
    if (x >= key.x && x <= key.x + key.w && y >= key.y && y <= key.y + key.h) return { type: "key", note: key.note };
  }
  for (const wheel of hits.wheels) {
    if (x >= wheel.x && x <= wheel.x + wheel.w && y >= wheel.y && y <= wheel.y + wheel.h) {
      return { type: "wheel", kind: wheel.kind, y, top: wheel.y, height: wheel.h };
    }
  }
  return null;
}