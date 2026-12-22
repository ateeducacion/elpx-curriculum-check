import { expect, test } from "bun:test";
import { problems, verdict } from "../scripts/mutants.ts";

test("every mutant is unambiguous and every module is guarded", async () => {
  expect(await problems()).toEqual([]);
});

test("an ambiguous mutant, a missing module and an unguarded one are refused", async () => {
  const found = await problems({
    "core/elpx.ts": [
      ["anything", "return", "throw"],
      ["anything", 'if (root.name !== "ode")', 'if (root.name !== "ode")'],
    ],
    "core/gone.ts": [["gone", "x", "y"]],
  });
  for (const problem of [
    /«anything»: the text occurs \d+ times in core\/elpx.ts/,
    /«anything» changes nothing/,
    /«anything» names two mutants/,
    /src\/core\/gone.ts does not exist/,
    /src\/cli\/sources.ts has no mutant/,
  ]) {
    expect(found.join("\n")).toMatch(problem);
  }
});

test("only a test that fails or hangs kills a mutant that loads", () => {
  expect(verdict(0, 1)).toBe("killed");
  expect(verdict(0, null)).toBe("killed");
  expect(verdict(0, 0)).toBe("SURVIVED");
  expect(verdict(1, null)).toBe("BROKEN");
});
