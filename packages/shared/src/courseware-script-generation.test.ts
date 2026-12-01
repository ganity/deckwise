import { describe, expect, it } from "vitest";
import { generationScriptPrompt, isGenerationScript, parseGenerationScript } from "./courseware-script-generation.js";

describe("script-driven generation", () => {
  it("preserves page order, speech, decimals and multiple segments", () => {
    const pages = parseGenerationScript("\uFEFFP1：Hello, class!\r\n1.25 kg.  Watch!\n第2页\nOriginal *words*.\nNext.");
    expect(pages).toEqual([{ pageNumber: 1, segments: ["Hello, class!", "1.25 kg.  Watch!"] }, { pageNumber: 2, segments: ["Original *words*.", "Next."] }]);
    expect(isGenerationScript(pages)).toBe(true);
    expect(generationScriptPrompt(pages)).toContain("exactly 2 body pages");
    expect(generationScriptPrompt(pages)).toContain("separately");
  });
  it("rejects missing headings, gaps, empty pages and excessive body pages before creation", () => {
    for (const text of ["Hello", "P2: Two", "P1\nP2: Two", "P1: One\nP3: Three", "P1: One\nP2", "P1: One\nP2: Two\nP1: Again"])
      expect(() => parseGenerationScript(text)).toThrow();
    expect(() => parseGenerationScript(Array.from({ length: 31 }, (_, i) => `P${i + 1}: Page ${i + 1}`).join("\n"))).toThrow();
    expect(isGenerationScript([{ pageNumber: 1, segments: [" "] }])).toBe(false);
    expect(isGenerationScript([{ pageNumber: 1, segments: ["Text"], extra: true }])).toBe(false);
  });
});
