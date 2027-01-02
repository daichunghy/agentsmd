import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";

export interface FileReader {
  /** UTF-8 content of a file, or undefined when it does not exist. */
  readUtf8(path: string): string | undefined;
  /** Raw bytes of a file, or undefined when it does not exist. */
  readBytes(path: string): Uint8Array | undefined;
  /** True when the path exists as a file or as a directory. */
  exists(path: string): boolean;
  /** Direct child names of a directory, sorted; undefined for missing paths. */
  listDir(path: string): string[] | undefined;
  /** True when the path itself is a symbolic link. */
  isLink(path: string): boolean;
  /** Path with every symlink resolved, or undefined when it does not exist. */
  realPath(path: string): string | undefined;
}

export interface WriteReader extends FileReader {
  /** Existing regular file whose inode is shared by more than one directory entry. */
  isHardLinked(path: string): boolean;
  writeUtf8(path: string, content: string): void;
}

/** Whether a repository-relative write target or any parent below root is a symlink.
 * Check each component so missing output files under linked directories are covered too.
 */
export function hasLinkedComponent(fs: FileReader, root: string, rel: string): boolean {
  let path = root;
  for (const component of rel.split("/")) {
    path = path === "" ? component : `${path}/${component}`;
    if (fs.isLink(path)) return true;
  }
  return false;
}

/** Real filesystem implementation. */
export class RealFs implements WriteReader {
  readUtf8(path: string): string | undefined {
    try {
      return readFileSync(path, "utf8");
    } catch {
      return undefined;
    }
  }

  readBytes(path: string): Uint8Array | undefined {
    try {
      return new Uint8Array(readFileSync(path));
    } catch {
      return undefined;
    }
  }

  exists(path: string): boolean {
    return existsSync(path);
  }

  listDir(path: string): string[] | undefined {
    try {
      return readdirSync(path).sort();
    } catch {
      return undefined;
    }
  }

  isLink(path: string): boolean {
    try {
      return lstatSync(path).isSymbolicLink();
    } catch {
      return false;
    }
  }

  realPath(path: string): string | undefined {
    try {
      return realpathSync(path);
    } catch {
      return undefined;
    }
  }

  isHardLinked(path: string): boolean {
    try {
      const stat = lstatSync(path);
      return stat.isFile() && stat.nlink > 1;
    } catch {
      return false;
    }
  }

  writeUtf8(path: string, content: string): void {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content, "utf8");
  }
}
