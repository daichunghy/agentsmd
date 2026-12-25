import { parseMarkdown } from "../markdown.js";

/** One shell command written in code (an inline span or a fenced block). */
export interface CodeCommand {
  line: number;
  words: string[];
}

/** Prose is never a command: "make sure" and "make changes" stay prose. */
export function codeCommands(text: string): CodeCommand[] {
  const out: CodeCommand[] = [];
  for (const line of parseMarkdown(text).lines) {
    if (line.kind === "comment") continue;
    const chunks =
      line.kind === "fence"
        ? [line.text]
        : [...line.text.matchAll(/`([^`]+)`/g)].map((m) => m[1]!);
    for (const chunk of chunks) {
      for (const part of chunk.replace(/(^|\s)#.*$/, "").split(/&&|\|\||;|\|/)) {
        const words = part.trim().split(/\s+/).filter((w) => w !== "");
        if (words[0] === "$") words.shift();
        while (/^[A-Z_][A-Z0-9_]*=/.test(words[0] ?? "")) words.shift();
        if (words.length > 1) out.push({ line: line.n, words });
      }
    }
  }
  return out;
}
