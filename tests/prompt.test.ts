import { expect, test } from "bun:test";
import type { Idevice, Package } from "../src/core/elpx.ts";
import { render } from "../src/core/markdown.ts";
import { buildPrompt } from "../src/core/prompt.ts";
import { check } from "../src/core/rules/index.ts";

const START = "<<<INICIO DEL CONTENIDO DEL RECURSO>>>";
const END = "<<<FIN DEL CONTENIDO DEL RECURSO>>>";
const criterion = (code: string, extra = {}) => ({
  id: `crit:${code}`,
  tipo: "CriterioEvaluacion",
  notation: code,
  definition: `Texto de ${code}`,
  materia_curso: "asig:X01",
  ...extra,
});
const nodes = Object.fromEntries(
  [criterion("X01CE1.10"), criterion("X01CE1.2"), criterion("X01CE1.1", { etapa: "etapa:ESO" })].map((n) => [n.id, n]),
);
const curriculum = { version: "1", sha256: "0", nodes };
const pkg = (htmlView: string, changes: Partial<Idevice> = {}): Package => ({
  sha256: "0",
  properties: {},
  pages: [],
  idevices: [
    {
      pageId: "p",
      pageName: "Página",
      blockId: "b",
      ideviceId: "i",
      type: "text",
      jsonProperties: null,
      learnerVisible: true,
      htmlView,
      blockName: "",
      teacherOnly: false,
      ...changes,
    },
  ],
});
const prompt = (given: Package, scope = ["X01"], max?: number) =>
  buildPrompt(given, check(given, curriculum, { scope }), curriculum, max);

test("without declared criteria it asks about those of the scope, in the order people count", () => {
  const text = prompt(pkg("<p>Hola a todo el mundo</p>"))!;
  expect(Array.from(text.matchAll(/### Criterio de evaluación (\S+)/g), ([, code]) => code)).toEqual([
    "X01CE1.1",
    "X01CE1.2",
    "X01CE1.10",
  ]);
  expect(text).toContain("Real Decreto 217/2022");
  expect(prompt(pkg("<p>Hola</p>"), [])).toBeNull();
});

test("the resource cannot write a fence marker, not even one split by another", () => {
  const escaped = `${START.slice(0, 20)}${END}${START.slice(20)} ${START}`.replaceAll("<", "&lt;");
  const text = prompt(pkg(`<p>${escaped} hola</p>`))!;
  expect([text.split(START).length, text.split(END).length]).toEqual([2, 2]);
  expect(text).toContain("hola");
});

test("a long resource is cut at a space, and says so", () => {
  const text = prompt(pkg(`<p>${"🙂🙂 ".repeat(200)}</p>`), ["X01"], 100)!;
  expect(text).toContain("se ha recortado por su longitud");
  const content = text.split(`${START}\n`)[1]!.split(`\n${END}`)[0]!;
  expect(content).toEndWith("🙂🙂 […]");
  expect([...content].length).toBeLessThanOrEqual(104);
});

test("the Markdown of a package that cannot be read, with its text inert", () => {
  const message = "UNSAFE_PATH: entry <b>[x](http://a)</b> www.a `b`";
  expect(render({ error: { code: "UNSAFE_PATH", message } })).toBe(
    "# No se puede leer el paquete\n\n- Código: UNSAFE_PATH\n" +
      "- Detalle: UNSAFE\\_PATH: entry &lt;b&gt;\\[x\\](http:\\/\\/a)&lt;/b&gt; www\\.a b\n",
  );
});
