// Human-readable formatting shared by the UI and the signals explanations. Pure.

const UNITS = ["B", "KB", "MB", "GB", "TB"];

/** 0 -> "0 B", 1536 -> "1.5 KB". Bytes are shown whole, larger units with one decimal. */
export function formatSize(bytes: number): string {
  let value = bytes;
  let unit = 0;
  // Compare the ROUNDED value so 1048575 B reads "1.0 MB" instead of "1024.0 KB".
  while (unit < UNITS.length - 1 && Math.round(value * 10) / 10 >= 1024) {
    value /= 1024;
    unit++;
  }
  return unit === 0 ? `${Math.round(value)} B` : `${value.toFixed(1)} ${UNITS[unit]}`;
}
