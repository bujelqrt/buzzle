import { config } from "./config.js";
import { AppError } from "./errors.js";

let active = 0;

export function acquireSlot() {
  if (active >= config.globalConcurrency) throw new AppError("BUSY");
  active += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    active -= 1;
  };
}

// Slot khusus preview/stream. Seek memicu banyak koneksi berumur pendek,
// jadi batasnya terpisah dari download/resolve.
let activeStreams = 0;

export function acquireStreamSlot() {
  if (activeStreams >= config.streamConcurrency) throw new AppError("BUSY");
  activeStreams += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeStreams -= 1;
  };
}

// ffmpeg (YouTube/IG) hanya boleh satu proses pada satu waktu.
let ffmpegChain = Promise.resolve();

export function withFfmpeg(task) {
  const run = ffmpegChain.then(task, task);
  ffmpegChain = run.catch(() => {});
  return run;
}

export async function withTimeout(promise, ms, code = "INTERNAL") {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new AppError(code)), ms);
    timer.unref?.();
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
