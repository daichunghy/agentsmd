import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config.js";
import { MemFs } from "./helpers.js";

describe("configuration object validation", () => {
  it.each([
    ["[]", "agentsmd.config.json must be an object"],
    ['{"budgets":[]}', "budgets must be an object"],
    ['{"budgets":[32768]}', "budgets must be an object"],
  ])("rejects array-shaped config %s", (raw, message) => {
    const fs = new MemFs({ "agentsmd.config.json": raw });
    const read = () => loadConfig(fs, "");
    expect(read).toThrow(ConfigError);
    expect(read).toThrow(message);
  });

  it("preserves defaults for empty objects", () => {
    for (const raw of ["{}", '{"budgets":{}}']) {
      const fs = new MemFs({ "agentsmd.config.json": raw });
      expect(loadConfig(fs, "")).toEqual({
        failOn: "error",
        budgets: { codexChainBytes: 32768 },
        rules: {},
        ignore: [],
      });
    }
  });

  it("preserves valid custom budgets", () => {
    const fs = new MemFs({
      "agentsmd.config.json": '{"budgets":{"codexChainBytes":4096}}',
    });
    expect(loadConfig(fs, "").budgets.codexChainBytes).toBe(4096);
  });
});
