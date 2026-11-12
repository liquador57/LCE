// Records keyed by file path. A path can be any text, including "constructor", "toString" or "__proto__",
// which an ordinary `{}` treats specially (it inherits those names from Object.prototype, and assigning
// to "__proto__" changes the prototype instead of adding a key). Two small helpers keep that from mattering.

/** An empty record with no prototype, so every string is a plain key. */
export function pathRecord<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}

/**
 * Reads `rec[key]` only if `key` is the record's own key. Needed on records that crossed a worker
 * boundary: structured cloning turns them back into ordinary objects, which inherit Object.prototype.
 */
export function ownGet<T>(rec: Readonly<Record<string, T>>, key: string): T | undefined {
  return Object.hasOwn(rec, key) ? rec[key] : undefined;
}
