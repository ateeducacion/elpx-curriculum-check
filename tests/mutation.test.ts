import { expect, test } from "bun:test";
import { MUTANTS, part, problems, verdict } from "../scripts/mutants.ts";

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

test("the parts of the gate have every mutant once, and a part that does not exist is refused", () => {
  const names = Object.values(MUTANTS).flatMap((all) => all.map(([name]) => name));
  for (const total of [1, 3, 4]) {
    const parts = Array.from({ length: total }, (_, n) => part(names, `${n + 1}/${total}`));
    expect(parts.flat().sort()).toEqual([...names].sort());
    const sizes = parts.map((some) => some.length);
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
  }
  for (const wrong of ["0/3", "4/3", "1/0", "1", "1/3/2", "", "a/b"]) expect(() => part(names, wrong)).toThrow("K/N");
});
