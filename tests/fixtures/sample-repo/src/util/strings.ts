// Small string helpers.
export function upper(s: string): string {
  // TODO: handle locale-specific casing
  return s.toUpperCase();
}

// FIXME: trim is not unicode aware
export function trim(s: string): string {
  return s.trim();
}
