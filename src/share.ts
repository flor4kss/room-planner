import type { PlannerData } from './types';
import { normalizeData } from './defaults';

/** Формат файла плана и payload внутри ссылки «Поделиться» */
export interface PlanFile extends PlannerData {
  app: 'room-planner';
  version: 1;
}

export function buildPlanFile(data: PlannerData): PlanFile {
  return {
    app: 'room-planner',
    version: 1,
    room: data.room,
    objects: data.objects,
    openings: data.openings,
    outlets: data.outlets,
    viewpoints: data.viewpoints,
  };
}

function bytesToB64Url(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64UrlToBytes(str: string): Uint8Array {
  const norm = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
  const bin = atob(norm + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function pipeBytes(bytes: Uint8Array, stream: TransformStream<Uint8Array, Uint8Array>): Promise<Uint8Array> {
  const writer = stream.writable.getWriter();
  const done = writer.write(bytes).then(() => writer.close());
  const [buf] = await Promise.all([new Response(stream.readable).arrayBuffer(), done]);
  return new Uint8Array(buf);
}

async function deflateRaw(bytes: Uint8Array): Promise<Uint8Array | null> {
  try {
    if (typeof CompressionStream === 'undefined') return null;
    return await pipeBytes(bytes, new CompressionStream('deflate-raw') as unknown as TransformStream<Uint8Array, Uint8Array>);
  } catch {
    return null;
  }
}

async function inflateRaw(bytes: Uint8Array): Promise<Uint8Array> {
  return await pipeBytes(bytes, new DecompressionStream('deflate-raw') as unknown as TransformStream<Uint8Array, Uint8Array>);
}

/** Упаковывает план в короткий код для ссылки: 'z…' — сжатый, 'j…' — просто base64 (запасной вариант) */
export async function encodePlan(data: PlannerData): Promise<string> {
  const raw = new TextEncoder().encode(JSON.stringify(buildPlanFile(data)));
  const packed = await deflateRaw(raw);
  return packed ? `z${bytesToB64Url(packed)}` : `j${bytesToB64Url(raw)}`;
}

/** Разбирает код из ссылки; null — если код битый или это не план комнаты */
export async function decodePlan(code: string): Promise<PlannerData | null> {
  try {
    const kind = code[0];
    const body = b64UrlToBytes(code.slice(1));
    let raw: Uint8Array;
    if (kind === 'z') raw = await inflateRaw(body);
    else if (kind === 'j') raw = body;
    else return null;
    const parsed = JSON.parse(new TextDecoder().decode(raw)) as Partial<PlannerData>;
    if (!parsed || typeof parsed !== 'object' || !parsed.room || !Array.isArray(parsed.objects)) return null;
    return normalizeData(parsed);
  } catch {
    return null;
  }
}

export async function buildShareUrl(data: PlannerData): Promise<string> {
  const code = await encodePlan(data);
  return `${location.origin}${location.pathname}#plan=${code}`;
}

/** Достаёт код плана из hash адреса (#plan=… или #plan=…&…) */
export function readPlanCode(hash: string): string | null {
  const m = /[#&]plan=([^&]+)/.exec(hash);
  return m ? m[1] : null;
}
