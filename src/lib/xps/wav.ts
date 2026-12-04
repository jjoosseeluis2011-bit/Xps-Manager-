export interface WavInfo {
  valid: boolean;
  sampleRate?: number;
  bits?: number;
  channels?: number;
  format?: string;
  notes: string[];
}

function readFourCC(view: DataView, offset: number): string {
  let out = "";
  for (let i = 0; i < 4; i += 1) out += String.fromCharCode(view.getUint8(offset + i));
  return out;
}

export function inspectWav(buffer: ArrayBuffer): WavInfo {
  if (buffer.byteLength < 44) {
    return { valid: false, notes: ["Arquivo curto demais para ser um WAV válido."] };
  }
  const view = new DataView(buffer);
  if (readFourCC(view, 0) !== "RIFF" || readFourCC(view, 8) !== "WAVE") {
    return { valid: false, notes: ["Cabeçalho WAV não reconhecido. O XPS-10X só importa WAV de verdade."] };
  }
  let offset = 12;
  let sampleRate: number | undefined;
  let bits: number | undefined;
  let channels: number | undefined;
  let audioFormat: number | undefined;
  while (offset + 8 <= view.byteLength) {
    const id = readFourCC(view, offset);
    const size = view.getUint32(offset + 4, true);
    const start = offset + 8;
    if (id === "fmt " && start + 16 <= view.byteLength) {
      audioFormat = view.getUint16(start, true);
      channels = view.getUint16(start + 2, true);
      sampleRate = view.getUint32(start + 4, true);
      bits = view.getUint16(start + 14, true);
      break;
    }
    offset = start + size + (size % 2);
  }
  const notes: string[] = [];
  const format = audioFormat === 1 ? "PCM" : audioFormat === 3 ? "IEEE float" : audioFormat ? `formato ${audioFormat}` : "desconhecido";
  if (audioFormat !== 1) notes.push("O manual do XPS-10X descreve WAV PCM de 16 ou 24 bits.");
  if (sampleRate !== 44100 && sampleRate !== 48000) {
    notes.push("Sample rate fora do aceito para importação: use 44,1 kHz ou 48 kHz.");
  }
  if (bits !== 16 && bits !== 24) notes.push("Profundidade fora do aceito para importação: use 16 ou 24 bits.");
  if (!notes.length) notes.push("Cabeçalho compatível com a importação de sample do XPS-10X.");
  return { valid: notes.length === 1 && notes[0].startsWith("Cabeçalho compatível"), sampleRate, bits, channels, format, notes };
}
