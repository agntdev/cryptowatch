import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { buildBot } from "../src/bot.js";
import { runSpecs, parseBotSpec } from "../src/toolkit/index.js";

const __dirname = new URL(".", import.meta.url);

function loadSpecsDir(dir: string) {
  const files = readdirSync(new URL(dir, __dirname))
    .filter((f) => f.endsWith(".json"))
    .sort();
  return files.flatMap((f) => {
    const raw = JSON.parse(
      readFileSync(new URL(`${dir}/${f}`, import.meta.url), "utf8"),
    ) as unknown[];
    return raw.map(parseBotSpec);
  });
}

describe("CryptoWatch features", () => {
  it("all specs pass", async () => {
    const specs = [
      ...loadSpecsDir("specs"),
    ];
    const suite = await runSpecs(() => buildBot("test-token"), specs);
    if (suite.failed > 0) {
      for (const r of suite.results) {
        if (r.ok) continue;
        for (const st of r.steps) {
          if (!st.ok) {
            console.error(`FAIL ${r.name} step:`, st.failures);
          }
        }
      }
    }
    expect(suite.failed).toBe(0);
    expect(suite.passed).toBeGreaterThan(0);
  });
});
