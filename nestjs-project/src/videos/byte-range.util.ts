export interface ByteRange {
  start: number;
  end: number;
}

/**
 * Parses a single HTTP `Range: bytes=...` header (RFC 9110, section 14.1.2) against a
 * resource of `totalSize` bytes. Supports `a-b`, open-ended `a-` and suffix
 * `-n`. Multiple ranges, other units and unsatisfiable ranges return null.
 */
export function parseByteRange(
  header: string,
  totalSize: number,
): ByteRange | null {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!match) return null;
  const [, first, last] = match;
  if (!first && !last) return null;

  const start = first ? Number(first) : Math.max(0, totalSize - Number(last));
  const end =
    first && last ? Math.min(totalSize - 1, Number(last)) : totalSize - 1;

  return start <= end ? { start, end } : null;
}
