// Detects a picture-in-picture/letterbox artifact: a hard horizontal seam spanning the whole width
// in the top or bottom part of a vertical image (the model pasted a landscape photo inside the portrait frame).
import sharp from 'sharp';

export async function seamScore(file: string): Promise<{ score: number; row: number; top: number; bottom: number }> {
  const W = 48;
  const H = 384;
  const px = await sharp(file).resize(W, H, { fit: 'fill' }).grayscale().raw().toBuffer();
  const diffs: number[] = [];
  for (let y = 1; y < H; y++) {
    let sum = 0;
    let consistent = 0;
    for (let x = 0; x < W; x++) {
      const d = px[y * W + x] - px[(y - 1) * W + x];
      sum += Math.abs(d);
      if (Math.abs(d) > 6) consistent++;
    }
    // Seam rows change across almost the whole width at once.
    diffs.push((sum / W) * (consistent / W));
  }
  const sorted = [...diffs].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] || 0.01;
  let best = { score: 0, row: 0 };
  let top = 0;
  let bottom = 0;
  diffs.forEach((d, i) => {
    const pos = (i + 1) / H;
    const score = d / Math.max(median, 0.5);
    if (pos > 0.12 && pos < 0.42) top = Math.max(top, score);
    if (pos > 0.58 && pos < 0.9) bottom = Math.max(bottom, score);
    if (score > best.score && ((pos > 0.12 && pos < 0.42) || (pos > 0.58 && pos < 0.9))) best = { score, row: i + 1 };
  });
  return { ...best, top, bottom };
}

// Nano Banana sometimes pastes a landscape photo inside the portrait frame, leaving hard seams and repeated bands.
export async function hasSeams(file: string): Promise<boolean> {
  const { top, bottom } = await seamScore(file);
  return Math.sqrt(top * bottom) >= 33 || Math.max(top, bottom) >= 48;
}
