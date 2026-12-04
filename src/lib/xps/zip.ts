function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    crc ^= data[i];
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return ~crc >>> 0;
}

function u16(view: DataView, offset: number, value: number) {
  view.setUint16(offset, value, true);
}

function u32(view: DataView, offset: number, value: number) {
  view.setUint32(offset, value, true);
}

function copyBytes(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}

export async function zipStore(files: { path: string; data: Blob }[]): Promise<Blob> {
  const encoder = new TextEncoder();
  const parts: BlobPart[] = [];
  const central: ArrayBuffer[] = [];
  let offset = 0;

  for (const file of files) {
    const name = encoder.encode(file.path.replace(/\\/g, "/").replace(/^\/+/, ""));
    const data = new Uint8Array(await file.data.arrayBuffer());
    if (data.length > 0xffffffff || offset > 0xffffffff) {
      throw new Error("O pacote passou do limite do ZIP. Envie em grupos menores.");
    }
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    u32(local, 0, 0x04034b50);
    u16(local, 4, 20);
    u16(local, 8, 0);
    u32(local, 14, crc);
    u32(local, 18, data.length);
    u32(local, 22, data.length);
    u16(local, 26, name.length);
    const nameBytes = copyBytes(name);
    const dataBytes = copyBytes(data);
    parts.push(local.buffer, nameBytes, dataBytes);

    const centralDir = new Uint8Array(46 + name.length);
    const view = new DataView(centralDir.buffer);
    u32(view, 0, 0x02014b50);
    u16(view, 4, 20);
    u16(view, 6, 20);
    u32(view, 16, crc);
    u32(view, 20, data.length);
    u32(view, 24, data.length);
    u16(view, 28, name.length);
    u32(view, 42, offset);
    centralDir.set(name, 46);
    central.push(copyBytes(centralDir));
    offset += 30 + name.length + data.length;
  }

  const centralSize = central.reduce((sum, part) => sum + part.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  u32(end, 0, 0x06054b50);
  u16(end, 8, files.length);
  u16(end, 10, files.length);
  u32(end, 12, centralSize);
  u32(end, 16, offset);
  return new Blob([...parts, ...central, end.buffer], { type: "application/zip" });
}
