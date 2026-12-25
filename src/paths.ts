/** Small repo-relative path helpers ("" is the repo root, always "/" separated). */

export function dirOf(rel: string): string {
  const i = rel.lastIndexOf("/");
  return i === -1 ? "" : rel.slice(0, i);
}

export function baseOf(rel: string): string {
  return rel.slice(rel.lastIndexOf("/") + 1);
}

/** Resolve `target` against `dir`; undefined when it leaves the repository. */
export function resolveRel(dir: string, target: string): string | undefined {
  const out: string[] = dir === "" ? [] : dir.split("/");
  for (const part of target.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (out.length === 0) return undefined;
      out.pop();
    } else {
      out.push(part);
    }
  }
  return out.join("/");
}

/** Root first: "a/b" gives ["", "a", "a/b"]. */
export function dirsDownTo(dir: string): string[] {
  const dirs = [""];
  if (dir === "") return dirs;
  const parts = dir.split("/");
  for (let i = 1; i <= parts.length; i++) dirs.push(parts.slice(0, i).join("/"));
  return dirs;
}

export function inDir(dir: string, name: string): string {
  return dir === "" ? name : `${dir}/${name}`;
}
