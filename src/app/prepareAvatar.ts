import {
  avatarInputPixelError,
  avatarInputPixelLimit,
  avatarReadError,
  avatarSizeError,
  avatarSizeLimit,
  avatarTypes,
} from "./profile";

const inputSizeLimit = 20 * 1024 * 1024;
const avatarMaxSide = 512;
const heicTypes = [
  "image/heic",
  "image/heif",
  "image/heic-sequence",
  "image/heif-sequence",
];
export const avatarInputAccept = [
  ...avatarTypes,
  ...heicTypes,
  ".heic",
  ".heif",
].join(",");

function jpegDimensions(data: DataView) {
  if (data.byteLength < 2 || data.getUint16(0) !== 0xffd8) return;
  let offset = 2;
  while (offset + 3 < data.byteLength && data.getUint8(offset) === 0xff) {
    const marker = data.getUint8(++offset);
    if (marker === 0xff) continue;
    if (marker === 0xda || marker === 0xd9) return;
    const length = data.getUint16(++offset);
    if (length < 2 || offset + length > data.byteLength) return;
    // The SOF segment gives the dimensions without decoding image data.
    if (
      length >= 8 &&
      marker >= 0xc0 &&
      marker <= 0xcf &&
      ![0xc4, 0xc8, 0xcc].includes(marker)
    ) {
      return {
        width: data.getUint16(offset + 5),
        height: data.getUint16(offset + 3),
      };
    }
    offset += length;
  }
}

function webpDimensions(data: DataView) {
  const bytes = new Uint8Array(data.buffer);
  const decoder = new TextDecoder();
  if (
    decoder.decode(bytes.subarray(0, 4)) !== "RIFF" ||
    decoder.decode(bytes.subarray(8, 12)) !== "WEBP"
  )
    return;
  const chunk = decoder.decode(bytes.subarray(12, 16));
  // Extended WebP stores the canvas size, while simple WebP uses the frame header.
  if (chunk === "VP8X" && bytes.length >= 30) {
    return {
      width: 1 + data.getUint16(24, true) + bytes[26] * 65536,
      height: 1 + data.getUint16(27, true) + bytes[29] * 65536,
    };
  }
  if (chunk === "VP8L" && bytes.length >= 25 && bytes[20] === 0x2f) {
    const packed = data.getUint32(21, true);
    return {
      width: 1 + (packed & 0x3fff),
      height: 1 + ((packed >>> 14) & 0x3fff),
    };
  }
  if (
    chunk === "VP8 " &&
    bytes.length >= 30 &&
    bytes[23] === 0x9d &&
    bytes[24] === 0x01 &&
    bytes[25] === 0x2a
  ) {
    return {
      width: data.getUint16(26, true) & 0x3fff,
      height: data.getUint16(28, true) & 0x3fff,
    };
  }
}

async function originalDimensions(file: Blob) {
  // JPEG can have metadata segments ahead of its frame header. PNG and WebP
  // place their dimensions near the start of the file.
  if (file.type === "image/jpeg")
    return jpegDimensions(new DataView(await file.arrayBuffer()));
  const header = new DataView(await file.slice(0, 30).arrayBuffer());
  if (file.type === "image/webp") return webpDimensions(header);
  if (
    header.byteLength >= 24 &&
    header.getUint32(0) === 0x89504e47 &&
    header.getUint32(4) === 0x0d0a1a0a &&
    header.getUint32(12) === 0x49484452
  )
    return { width: header.getUint32(16), height: header.getUint32(20) };
}

async function decodeHeic(file: File, signal: AbortSignal) {
  const worker = new Worker(
    new URL("./decodeHeic.worker.ts", import.meta.url),
    { type: "module" },
  );
  let abort: (() => void) | undefined;
  try {
    return await new Promise<ImageBitmap>((resolve, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      worker.onmessage = ({
        data,
      }: MessageEvent<{ image?: ImageBitmap; error?: string }>) => {
        if (data.image) resolve(data.image);
        else reject(new Error(data.error ?? avatarReadError));
      };
      worker.onerror = () => reject(new Error(avatarReadError));
      worker.postMessage(file);
    });
  } finally {
    worker.terminate();
    if (abort) signal.removeEventListener("abort", abort);
  }
}

export async function decodeAvatar(file: File, signal: AbortSignal) {
  if (file.size > inputSizeLimit)
    throw new Error("Choisissez une photo originale de 20 Mo ou moins.");
  signal.throwIfAborted();
  if (!avatarTypes.some((type) => type === file.type)) {
    if (heicTypes.includes(file.type) || /\.(heic|heif)$/i.test(file.name))
      return decodeHeic(file, signal);
    throw new Error("Choisissez une photo JPEG, PNG, WebP, HEIC ou HEIF.");
  }
  const dimensions = await originalDimensions(file);
  if (!dimensions?.width || !dimensions.height)
    throw new Error(avatarReadError);
  if (dimensions.width * dimensions.height > avatarInputPixelLimit)
    throw new Error(avatarInputPixelError);
  signal.throwIfAborted();
  return createImageBitmap(file, {
    imageOrientation: "from-image",
  }).catch(() => {
    throw new Error(avatarReadError);
  });
}

export type AvatarFraming = { x: number; y: number; zoom: number };

export function avatarFrame(
  image: Pick<ImageBitmap, "width" | "height">,
  framing: AvatarFraming,
) {
  const size = Math.max(1, Math.min(image.width, image.height) / framing.zoom);
  return {
    size,
    left: (image.width - size) * framing.x,
    top: (image.height - size) * framing.y,
  };
}

export async function prepareAvatar(
  image: ImageBitmap,
  framing: AvatarFraming,
) {
  const { left, top, size } = avatarFrame(image, framing);
  const canvas = document.createElement("canvas");
  const outputSize = Math.min(avatarMaxSide, image.width, image.height);
  canvas.width = canvas.height = outputSize;
  const context = canvas.getContext("2d");
  if (!context) throw new Error(avatarReadError);
  context.imageSmoothingQuality = "high";
  context.drawImage(image, left, top, size, size, 0, 0, outputSize, outputSize);
  // Encoding freshly drawn pixels drops the original photo's metadata.
  const avatar = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/webp", 0.85),
  );
  if (!avatar?.size || !avatarTypes.some((type) => type === avatar.type))
    throw new Error(avatarReadError);
  if (avatar.size > avatarSizeLimit) throw new Error(avatarSizeError);
  return avatar;
}
