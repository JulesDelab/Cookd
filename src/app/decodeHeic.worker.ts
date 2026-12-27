import decoderUrl from "libheif-js/libheif-wasm/libheif-bundle.mjs?url";
import {
  avatarInputPixelError,
  avatarInputPixelLimit,
  avatarReadError,
} from "./profile";

type HeifImage = {
  is_primary(): boolean;
  get_width(): number;
  get_height(): number;
  display(
    target: ImageData,
    callback: (pixels: ImageData | null) => void,
  ): void;
};

type HeifModule = {
  HeifDecoder: new () => { decode(bytes: Uint8Array): HeifImage[] };
};

self.onmessage = async ({ data: file }: MessageEvent<File>) => {
  try {
    const { default: createDecoder }: { default: () => Promise<HeifModule> } =
      await import(/* @vite-ignore */ decoderUrl);
    const { HeifDecoder } = await createDecoder();
    const images = new HeifDecoder().decode(
      new Uint8Array(await file.arrayBuffer()),
    );
    const photo = images.find((image) => image.is_primary()) ?? images[0];
    if (!photo) throw new Error(avatarReadError);
    const width = photo.get_width();
    const height = photo.get_height();
    if (!width || !height) throw new Error(avatarReadError);
    if (width * height > avatarInputPixelLimit) {
      self.postMessage({ error: avatarInputPixelError });
      return;
    }
    const pixels = await new Promise<ImageData>((resolve, reject) => {
      photo.display(new ImageData(width, height), (result) => {
        if (result) resolve(result);
        else reject(new Error(avatarReadError));
      });
    });
    const image = await createImageBitmap(pixels);
    self.postMessage({ image }, { transfer: [image] });
  } catch {
    self.postMessage({ error: avatarReadError });
  }
};

self.addEventListener("unhandledrejection", () => {
  self.postMessage({ error: avatarReadError });
});
