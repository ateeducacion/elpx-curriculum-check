import { expect, test } from "bun:test";
import { loadJson, MAX_JSON_DEPTH } from "../src/core/json.ts";

const nested = (depth: number, inner = "1") => "[".repeat(depth) + inner + "]".repeat(depth);
const objects = (depth: number) => '{"a": '.repeat(depth) + "1" + "}".repeat(depth);

test("JSON is read down to the depth limit and no further", () => {
  for (const make of [nested, objects]) {
    expect(loadJson(make(MAX_JSON_DEPTH))).toEqual(JSON.parse(make(MAX_JSON_DEPTH)));
    expect(() => loadJson(make(MAX_JSON_DEPTH + 1))).toThrow("nested");
  }
  expect(() => loadJson(nested(2_000_000))).toThrow("nested");
  expect(loadJson(`[${nested(60)}, ${nested(60)}]`)).toHaveLength(2);
});

test("brackets inside strings are not nesting", () => {
  const texts = { html: "[".repeat(500), quoted: 'dice "[[[[" y \\ sigue', cierra: "]".repeat(500) };
  expect(loadJson(JSON.stringify([texts, "\\", "[", { "]": '"' }]))).toEqual([texts, "\\", "[", { "]": '"' }]);
});

test("what is not JSON is an error, unbalanced or not", () => {
  for (const text of [
    "[".repeat(100_000),
    "]".repeat(5),
    "][",
    '["' + "[".repeat(100_000),
    "{not json",
    "",
    "[1,]",
    "[}",
    "NaN",
    "[Infinity]",
  ]) {
    expect(() => loadJson(text)).toThrow(SyntaxError);
  }
});

test("a string that never closes is read in linear time", () => {
  for (const tail of ['\\"'.repeat(500_000), "[".repeat(500_000)]) {
    const started = performance.now();
    expect(() => loadJson(`{"lomloeSelections": "${tail}`)).toThrow(SyntaxError);
    expect(performance.now() - started).toBeLessThan(4000);
  }
  expect(loadJson(`["${'\\"'.repeat(1000)}"]`)).toEqual(['"'.repeat(1000)]);
});

test("the brackets after an escaped quote are still in the string", () => {
  const value = `"${"[".repeat(100)}`;
  expect(loadJson(JSON.stringify(value))).toBe(value);
});
