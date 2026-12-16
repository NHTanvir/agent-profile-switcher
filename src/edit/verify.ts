export class VerifyError extends Error {}

type Obj = Record<string, unknown>;

function flatten(v: unknown, prefix = "", out = new Map<string, string>()): Map<string, string> {
  if (v && typeof v === "object" && !Array.isArray(v) && Object.keys(v as Obj).length > 0)
    for (const [k, x] of Object.entries(v as Obj)) flatten(x, prefix ? `${prefix}.${k}` : k, out);
  else out.set(prefix, JSON.stringify(v));
  return out;
}

/** Every dotted path whose value differs between two parsed documents. */
export function changedPaths(before: unknown, after: unknown): string[] {
  const a = flatten(before);
  const b = flatten(after);
  const keys = new Set([...a.keys(), ...b.keys()]);
  return [...keys].filter((k) => a.get(k) !== b.get(k)).sort();
}

/** Abort unless every changed path equals, or sits under, an allowed path. */
export function assertOnly(before: unknown, after: unknown, allowed: string[], where: string): void {
  const stray = changedPaths(before, after).filter(
    (p) => !allowed.some((a) => p === a || p.startsWith(`${a}.`) || a.startsWith(`${p}.`)),
  );
  if (stray.length)
    throw new VerifyError(
      `${where}: the edit would change keys outside the connection settings (${stray.join(", ")}); nothing was written`,
    );
}
