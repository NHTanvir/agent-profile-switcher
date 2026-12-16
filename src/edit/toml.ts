const HEADER = /^\s*\[{1,2}[^\]]+\]{1,2}\s*(?:#.*)?$/;
const q = (s: string): string => JSON.stringify(s);

function firstTable(lines: string[]): number {
  const i = lines.findIndex((l) => HEADER.test(l));
  return i === -1 ? lines.length : i;
}

/** Set a top-level `key = "value"`, replacing that one line or inserting before the first table. Everything else is untouched. */
export function setTop(text: string, key: string, value: string): string {
  const lines = text.split("\n");
  const end = firstTable(lines);
  const re = new RegExp(`^\\s*${key}\\s*=`);
  const at = lines.slice(0, end).findIndex((l) => re.test(l));
  if (at !== -1) lines[at] = `${key} = ${q(value)}`;
  else {
    let pos = end;
    while (pos > 0 && lines[pos - 1]?.trim() === "") pos--;
    lines.splice(pos, 0, `${key} = ${q(value)}`);
    if (end < lines.length - 1 && lines[pos + 1]?.trim() !== "") lines.splice(pos + 1, 0, "");
  }
  return lines.join("\n");
}

export function removeTop(text: string, key: string): string {
  const lines = text.split("\n");
  const end = firstTable(lines);
  const re = new RegExp(`^\\s*${key}\\s*=`);
  const at = lines.slice(0, end).findIndex((l) => re.test(l));
  if (at !== -1) lines.splice(at, 1);
  return lines.join("\n");
}

export function topValue(text: string, key: string): string | null {
  const lines = text.split("\n");
  const re = new RegExp(`^\\s*${key}\\s*=\\s*"([^"]*)"`);
  for (const l of lines.slice(0, firstTable(lines))) {
    const m = re.exec(l);
    if (m) return m[1] as string;
  }
  return null;
}

/** Replace (or append) one `[name]` table with the given entries, leaving all other tables and comments alone. */
export function setTable(text: string, name: string, entries: [string, string][]): string {
  const lines = text.split("\n");
  const body = [`[${name}]`, ...entries.map(([k, v]) => `${k} = ${q(v)}`)];
  const header = new RegExp(`^\\s*\\[${name.replace(/[.[\]]/g, "\\$&")}\\]\\s*(?:#.*)?$`);
  const at = lines.findIndex((l) => header.test(l));
  if (at === -1) {
    while (lines.length && lines[lines.length - 1]?.trim() === "") lines.pop();
    return `${[...lines, ...(lines.length ? [""] : []), ...body].join("\n")}\n`;
  }
  let next = lines.findIndex((l, i) => i > at && HEADER.test(l));
  if (next === -1) next = lines.length;
  let end = next;
  while (end > at + 1 && lines[end - 1]?.trim() === "") end--;
  lines.splice(at, end - at, ...body);
  return lines.join("\n");
}

/** Remove every table whose name starts with `prefix` (for example `model_providers.aps-`). */
export function removeTables(text: string, prefix: string): { text: string; removed: string[] } {
  const lines = text.split("\n");
  const removed: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const m = /^\s*\[([^\]]+)\]\s*(?:#.*)?$/.exec(lines[i] as string);
    if (m && (m[1] as string).startsWith(prefix)) {
      let next = lines.findIndex((l, j) => j > i && HEADER.test(l));
      if (next === -1) next = lines.length;
      lines.splice(i, next - i);
      removed.push(m[1] as string);
    } else i++;
  }
  while (lines.length > 1 && lines[lines.length - 1]?.trim() === "" && lines[lines.length - 2]?.trim() === "")
    lines.pop();
  return { text: lines.join("\n"), removed };
}
