import { describe, expect, it } from "vitest";
import { headingOf, parseMarkdown } from "../src/markdown.js";

describe("parseMarkdown", () => {
  it("classifies heading, comment, fence, text", () => {
    const doc = parseMarkdown(
      "# T\n\n<!-- c -->\n\n```sh\nnpm run x\n```\nplain `src/lib`",
    );
    expect(doc.lines.map((l) => l.kind)).toEqual([
      "heading",
      "text",
      "comment",
      "text",
      "fence",
      "fence",
      "fence",
      "text",
    ]);
    expect(doc.lines[7]?.text).toContain("`src/lib`");
  });

  it("marks list lines and keeps 1-based numbering", () => {
    const doc = parseMarkdown("intro\n- item\n2. ordered");
    expect(doc.lines[1]).toMatchObject({ n: 2, kind: "list" });
    expect(doc.lines[2]).toMatchObject({ n: 3, kind: "list" });
  });

  it("treats indented comment-only lines as comments", () => {
    const doc = parseMarkdown("  <!-- x -->");
    expect(doc.lines[0]?.kind).toBe("comment");
  });

  it("keeps an opposite delimiter inside the opening fence", () => {
    const input = ["```md","~~~","# example","~~~","```","# real"].join("\n");
    const doc = parseMarkdown(input);
    expect(doc.lines.map((l) => l.kind)).toEqual(["fence","fence","fence","fence","fence","heading"]);
    expect(doc.lines.map((l) => l.text)).toEqual(input.split("\n"));
    expect(doc.lines.map((l) => l.n)).toEqual([1,2,3,4,5,6]);
  });

  it("requires a closing fence at least as long as the opener", () => {
    const input = ["````md","```","- example","`````","- real"].join("\n");
    const doc = parseMarkdown(input);
    expect(doc.lines.map((l) => l.kind)).toEqual(["fence","fence","fence","fence","list"]);
    expect(doc.lines.map((l) => l.text)).toEqual(input.split("\n"));
    expect(doc.lines.map((l) => l.n)).toEqual([1,2,3,4,5]);
  });

  it("rejects a closing fence with non-whitespace suffix", () => {
    const input = ["~~~text","~~~ not a closer","# example","  ~~~~\t","# real"].join("\n");
    const doc = parseMarkdown(input);
    expect(doc.lines.map((l) => l.kind)).toEqual(["fence","fence","fence","fence","heading"]);
    expect(doc.lines.map((l) => l.text)).toEqual(input.split("\n"));
    expect(doc.lines.map((l) => l.n)).toEqual([1,2,3,4,5]);
  });

  it("allows up to three leading spaces on fences", () => {
    const input = ["   ```sh","npm run build"," ```","plain"].join("\n");
    const doc = parseMarkdown(input);
    expect(doc.lines.map((l) => l.kind)).toEqual(["fence","fence","fence","text"]);
    expect(doc.lines.map((l) => l.text)).toEqual(input.split("\n"));
    expect(doc.lines.map((l) => l.n)).toEqual([1,2,3,4]);
  });

  it("does not open a backtick fence with a backtick in its info string", () => {
    const input = ["```bad`info","# real"].join("\n");
    const doc = parseMarkdown(input);
    expect(doc.lines.map((l) => l.kind)).toEqual(["text","heading"]);
    expect(doc.lines.map((l) => l.text)).toEqual(input.split("\n"));
    expect(doc.lines.map((l) => l.n)).toEqual([1,2]);
  });

  it("keeps an unclosed fence open to EOF", () => {
    const input = ["~~~","- example","# still fenced"].join("\n");
    const doc = parseMarkdown(input);
    expect(doc.lines.map((l) => l.kind)).toEqual(["fence","fence","fence"]);
    expect(doc.lines.map((l) => l.text)).toEqual(input.split("\n"));
    expect(doc.lines.map((l) => l.n)).toEqual([1,2,3]);
  });

  it("headingOf returns level and normalized title", () => {
    const doc = parseMarkdown("## Setup & Install\n");
    expect(headingOf(doc.lines[0]!)).toEqual({
      level: 2,
      title: "setup & install",
    });
    expect(headingOf({ n: 1, kind: "text", text: "nope" })).toBeUndefined();
  });
});
