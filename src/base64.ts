// Standard and URL-safe base64 accept omitted padding. Validate the shape
// before Buffer decodes it, since Buffer may silently stop at a malformed tail.
export function normalizeBase64(input: string): string | undefined {
  const match = /^([A-Za-z0-9+/_-]+)(={0,2})$/.exec(input);
  if (!match) return undefined;
  const [, digits, padding] = match;
  const needed = (4 - digits.length % 4) % 4;
  if (needed === 3 || (padding.length !== 0 && padding.length !== needed)) return undefined;
  return digits.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat(needed);
}
