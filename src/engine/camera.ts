import type { WebglSupport } from "./types";

export function detectWebglSupport(): WebglSupport {
  const probe = document.createElement("canvas");
  const gl2 = probe.getContext("webgl2");
  if (gl2) {
    gl2.getExtension("WEBGL_lose_context")?.loseContext();
    return "WebGL2";
  }
  const gl1 = probe.getContext("webgl");
  if (gl1) {
    gl1.getExtension("WEBGL_lose_context")?.loseContext();
    return "WebGL1";
  }
  return null;
}

export function isCameraApiAvailable(): boolean {
  return Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === "function");
}

export async function openFrontCamera(video: HTMLVideoElement): Promise<MediaStream> {
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: "user",
        width: { ideal: 1280 },
        height: { ideal: 720 },
      },
      audio: false,
    });
  } catch (err) {
    // Beberapa kamera lama atau Safari menolak constraint resolusi ideal; ulangi tanpa ukuran wajib.
    if (err instanceof DOMException && err.name === "OverconstrainedError") {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user" },
        audio: false,
      });
    } else {
      throw err;
    }
  }

  // Safari memerlukan playsInline dan muted agar video webcam diputar langsung di halaman.
  video.srcObject = stream;
  video.playsInline = true;
  video.muted = true;

  await new Promise<void>((resolve, reject) => {
    const onLoaded = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error("Gagal membaca metadata video dari kamera."));
    };
    const cleanup = () => {
      video.removeEventListener("loadedmetadata", onLoaded);
      video.removeEventListener("error", onError);
    };

    if (video.readyState >= 1) {
      resolve();
      return;
    }
    video.addEventListener("loadedmetadata", onLoaded, { once: true });
    video.addEventListener("error", onError, { once: true });
  });

  await video.play();
  return stream;
}

export function stopCameraStream(stream: MediaStream | null, video: HTMLVideoElement): void {
  if (stream) {
    for (const track of stream.getTracks()) {
      track.stop();
    }
  }
  video.srcObject = null;
}

// Ukur kecerahan rata-rata (0-255) pada kanvas kecil agar tidak membebani FPS.
export function sampleFrameBrightness(
  video: HTMLVideoElement,
  sampleCanvas: HTMLCanvasElement,
  sampleCtx: CanvasRenderingContext2D,
): number | null {
  if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
    return null;
  }
  const w = sampleCanvas.width;
  const h = sampleCanvas.height;
  sampleCtx.drawImage(video, 0, 0, w, h);
  const { data } = sampleCtx.getImageData(0, 0, w, h);

  let luminanceSum = 0;
  const pixelCount = w * h;
  for (let i = 0; i < data.length; i += 4) {
    luminanceSum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
  }
  return Math.round(luminanceSum / pixelCount);
}
