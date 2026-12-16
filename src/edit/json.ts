type Obj = Record<string, unknown>;

export const indentOf = (text: string | null): string | number =>
  text && /^\t/m.test(text) ? "\t" : (/^( +)\S/m.exec(text ?? "")?.[1]?.length ?? 2);

export function parseObject(text: string | null, where: string): Obj {
  if (text === null || text.trim() === "") return {};
  try {
    const v = JSON.parse(text);
    if (typeof v !== "object" || v === null || Array.isArray(v)) throw new Error("must be a JSON object");
    return v as Obj;
  } catch (error) {
    throw new Error(`${where} is not plain JSON (${(error as Error).message}); not touching it`);
  }
}

/** Set or remove (value === undefined) a dotted key path, keeping every other key and its order. Empty parents are pruned. */
export function setPath(root: Obj, path: string[], value: unknown): void {
  const parents: Obj[] = [root];
  let node = root;
  for (const k of path.slice(0, -1)) {
    if (typeof node[k] !== "object" || node[k] === null || Array.isArray(node[k])) {
      if (value === undefined) return;
      node[k] = {};
    }
    node = node[k] as Obj;
    parents.push(node);
  }
  const last = path[path.length - 1] as string;
  if (value === undefined) delete node[last];
  else node[last] = value;
  for (let i = parents.length - 1; i > 0; i--) {
    if (Object.keys(parents[i] as Obj).length === 0) delete (parents[i - 1] as Obj)[path[i - 1] as string];
  }
}

export function serialize(root: Obj, before: string | null): string {
  return `${JSON.stringify(root, null, indentOf(before))}\n`;
}
