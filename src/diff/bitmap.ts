/** A picture as the bytes Electron hands over. */
export type Bitmap = {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray | ArrayLike<number>;
};

/**
 * The size a bitmap's bytes actually describe.
 *
 * Electron reports a picture's size in the units the screen uses, and hands
 * over the bytes at whatever density the display has — so a "1200×800" capture
 * on a retina machine arrives as 2400×1600 worth of bytes. Reading the width
 * off the label and the pixels off the buffer would then walk diagonally
 * through the image and report the whole page as changed. Believing the buffer
 * is the only thing that survives moving the app to another monitor.
 */
export function realSize(picture: Bitmap): { width: number; height: number } {
  const claimed = picture.width * picture.height * 4;
  if (claimed <= 0) return { width: 0, height: 0 };
  const scale = Math.sqrt(picture.data.length / claimed);
  const rounded = Math.max(1, Math.round(scale));
  // Only trust a clean whole-number density. Anything else and we are guessing
  // at somebody's display, which is how a picture ends up sheared.
  const exact = Math.abs(scale - rounded) < 0.01;
  const factor = exact ? rounded : 1;
  return { width: picture.width * factor, height: picture.height * factor };
}
