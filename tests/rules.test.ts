import { expect, spyOn, test } from "bun:test";
import type { Idevice, Package, Page } from "../src/core/elpx.ts";
import { mentionsSelfOrPeer } from "../src/core/rules/assessment.ts";
import { check as checkPackage } from "../src/core/rules/index.ts";
import { reflects } from "../src/core/rules/oa.ts";
import type { Result } from "../src/core/rules/result.ts";
import {
  adviceText,
  decodedBlocks,
  gameData,
  guidePages,
  isTemplateGuidance,
  readableBlocks,
} from "../src/core/rules/text.ts";

const NO_CURRICULUM = { version: "1", sha256: "0", nodes: {} };
const idevice = (changes: Partial<Idevice> = {}): Idevice => ({
  pageId: "p",
  pageName: "Página",
  blockId: "b",
  ideviceId: "i",
  type: "text",
  jsonProperties: null,
  learnerVisible: true,
  htmlView: null,
  blockName: "",
  teacherOnly: false,
  ...changes,
});
const page = (pageId: string, name: string, parentId = ""): Page => ({
  pageId,
  name,
  parentId,
  order: 1,
  learnerVisible: true,
});
const pkg = (idevices: Idevice[], pages: Page[] = []): Package => ({ sha256: "0", idevices, properties: {}, pages });

/** The results of a package as an OA for the OA rules, and as an SA for the others. */
function check(given: Package, { glossary = "canarias", codes = ["X01CE1.1"] } = {}): Record<string, Result> {
  const lomloeSelections = codes.map((codigoCriterio) => ({ type: "criterio", codigoCriterio }));
  const jsonProperties = JSON.stringify({ lomloeDataset: "ES-CN", lomloeSelections });
  const declaration = idevice({ type: "lomloe", ideviceId: "lomloe", jsonProperties });
  const pkg = { ...given, idevices: [...given.idevices, declaration] };
  const results = (["oa", "sa"] as const).flatMap((type) =>
    checkPackage(pkg, NO_CURRICULUM, { resourceType: type, glossary }).results.filter(
      ({ rule }) => rule.startsWith("OA-") === (type === "oa"),
    ),
  );
  return Object.fromEntries(results.map((each) => [each.rule, each]));
}
const status = (given: Package, rule: string) => check(given)[rule]?.status;

/** eXeLearning's encrypt(): each unit of the JSON XOR 146, then escape(). */
const encode = (data: unknown) =>
  Array.from({ length: JSON.stringify(data).length }, (_, n) => {
    const code = JSON.stringify(data).charCodeAt(n) ^ 146;
    const hex = code.toString(16).toUpperCase();
    return code < 256 ? `%${hex.padStart(2, "0")}` : `%u${hex.padStart(4, "0")}`;
  }).join("");

test("a question or an instruction about one's own learning is a reflection", () => {
  for (const text of [
    "¿Qué has aprendido hoy?",
    "¿Qué te ha costado más aprender?",
    "Escribe qué estrategias te han ayudado.",
    "¿Sabes qué han aprendido",
    "Piensa en tu propio proceso de aprendizaje.",
    "¿Qué dificultades has encontrado y cómo las has superado?",
    "Comprueba qué has aprendido. ¿Cómo lo has aprendido?",
    "No hay examen, pero ¿qué has aprendido?",
  ]) {
    expect([text, reflects(text)]).toEqual([text, true]);
  }
});

test("a knowledge check, a denial or somebody else's learning is not", () => {
  for (const text of [
    "",
    "Comprueba qué has aprendido.",
    "No escribas sobre tu aprendizaje.",
    "No hay que pensar en tu aprendizaje.",
    "¿Qué ha aprendido el protagonista?",
    "Describe el volcán.",
    "Sé que has aprendido mucho.",
  ]) {
    expect([text, reflects(text)]).toEqual([text, false]);
  }
});

test("OA-004 looks where learners see it, outside the guide, the template and the lomloe iDevice", () => {
  const htmlView = "<p>¿Qué has aprendido hoy?</p>";
  const passed = check(pkg([idevice({ htmlView })]))["OA-004"]!;
  expect(passed.status).toBe("PASS");
  expect(passed.evidence).toEqual([
    { page_id: "p", page_name: "Página", block_id: "b", idevice_id: "i", type: "text" },
  ]);
  for (const changes of [
    { learnerVisible: false },
    { teacherOnly: true },
    { type: "lomloe" },
    { pageName: "Guía didáctica" },
    { blockName: "Recomendaciones para el profesorado" },
    { htmlView: `<p>Borrar antes de publicar.</p>${htmlView}` },
    { htmlView: `<div hidden>${htmlView}</div>` },
  ]) {
    expect([changes, status(pkg([idevice({ htmlView, ...changes })]), "OA-004")]).toEqual([changes, "REVIEW"]);
  }
  const pages = [page("g", "Guía"), page("p", "Evaluación", "g")];
  expect(status(pkg([idevice({ htmlView })], pages), "OA-004")).toBe("REVIEW");
});

test("OA-004: a heading helps an open instruction, unless it is a test", () => {
  const under = (name: string, changes: Partial<Idevice>) =>
    status(pkg([idevice(changes)], [page("top", name), page("p", "Página", "top")]), "OA-004");
  expect(under("¿Qué he aprendido?", { htmlView: "<p>Escribe tres ideas clave.</p>" })).toBe("PASS");
  expect(under("El volcán", { htmlView: "<p>Escribe tres ideas clave.</p>" })).toBe("REVIEW");
  expect(under("¿Qué he aprendido?", { htmlView: "<p>Escribe tres ideas clave.</p>", type: "form" })).toBe("REVIEW");
  expect(under("¿Qué he aprendido?", { htmlView: "<p>Test</p><p>Escribe tres ideas clave.</p>" })).toBe("REVIEW");
  expect(under("¿Qué he aprendido?", { htmlView: "<p>Mapa</p>" })).toBe("REVIEW");
});

test("OA-004 reads JSON properties and encoded games, but not their settings", () => {
  const reads = (changes: Partial<Idevice>) => status(pkg([idevice({ type: "form", ...changes })]), "OA-004");
  const question = "¿Qué has aprendido hoy?";
  expect(reads({ jsonProperties: JSON.stringify({ questions: [{ question }] }) })).toBe("PASS");
  expect(
    reads({ jsonProperties: JSON.stringify({ msgs: { text: question }, other: question, candadoMsg: question }) }),
  ).toBe("REVIEW");
  expect(reads({ jsonProperties: "{broken", htmlView: `<p>${question}</p>` })).toBe("PASS");
  const game = encode({ typeGame: "x", levels: [{ item: `${question} 🙂` }] });
  expect(reads({ htmlView: `<div hidden>${game}</div>` })).toBe("PASS");
  expect(decodedBlocks(`<p>${game}</p>`)).toEqual([`${question} 🙂`]);
  // A game's own names for its texts, some of them escaped too; and a game that is not encoded.
  expect(
    reads({ htmlView: `<div>${encode({ typeGame: "QuExt", questionsGame: [{ quextion: question }] })}</div>` }),
  ).toBe("PASS");
  const instructions = "<div>Une las parejas.</div><p>Suerte.</p>";
  const plain = {
    typeGame: "Relaciona",
    instructions,
    cardsGame: [{ eTextBk: escape("<p>Dos días</p><p>y más</p>"), url: "a b" }],
  };
  expect(decodedBlocks(`<div class="x-DataGame">${JSON.stringify(plain)}</div><p>c d</p>`)).toEqual([
    "Une las parejas. Suerte.",
    "Dos días",
    "y más",
  ]);
  expect(decodedBlocks(`<div>${JSON.stringify(plain)}</div>`)).toEqual([]);
  expect(decodedBlocks(`<p>${encode({ typeGame: "x", title: "T", text: "a" })}</p>`, { includeTitle: true })).toEqual([
    "T",
    "a",
  ]);
});

test("only a game is a game", () => {
  expect(gameData(encode({ candadoText: "a" }))).toEqual({ candadoText: "a" });
  for (const data of [{ other: 1 }, [1], null, "typeGame"]) expect(gameData(encode(data))).toBeNull();
  expect(gameData("%zz")).toBeNull();
  // %D2 is «@»; in its place, the first half of an emoji.
  const half = encode({ typeGame: "@" }).replace("%D2", "%uD8AF");
  expect(gameData(half)).toEqual({ typeGame: "\ufffd" });
  const long = (size: number) => encode({ typeGame: "" }) + "%B2".repeat(size);
  expect(gameData(long(100))).toEqual({ typeGame: "" });
  expect(gameData(long(20_000))).not.toBeNull();
  expect(gameData(long(333_334))).toBeNull();
});

test("the template's checklist is the template's until a statement is the author's", () => {
  const checklist = (...items: unknown[]) => {
    const levels = items.map((item) => ({ item }));
    return idevice({ type: "checklist", htmlView: `<div>${encode({ typeGame: "x", levels })}</div>` });
  };
  const template = "<p>Sé ... (aprendizaje 1 del bloque).</p>";
  expect(isTemplateGuidance(checklist(template, "Sé explicar cómo lo he conseguido."))).toBe(true);
  expect(isTemplateGuidance(checklist(template, "Sé medir ángulos."))).toBe(false);
  expect(isTemplateGuidance(checklist(5, " "))).toBe(false);
  const wrong = idevice({ type: "checklist", htmlView: encode({ typeGame: "x", levels: 5 }) });
  expect(isTemplateGuidance(wrong)).toBe(false);
});

test("a teacher recommendation counts for what the author wrote in it", () => {
  const advice = (htmlView: string) => idevice({ blockName: "Recomendaciones para el profesorado", htmlView });
  expect(adviceText(advice("<p>Se recomienda …</p><p>Llevar lupas.</p>"))).toEqual(["Llevar lupas."]);
  expect(isTemplateGuidance(advice("<p>Se recomienda …</p><p>No es una prueba ni recoge calificación.</p>"))).toBe(
    true,
  );
  expect(adviceText(idevice({ htmlView: "<p>Hola</p>" }))).toEqual([]);
});

test("the subpages of the guide are the guide, through cycles and thousands of pages", () => {
  const ids = (...pages: Page[]) => [...guidePages(pkg([], pages))];
  expect(ids(page("g", "Guía"), page("a", "A", "g"), page("b", "B", "a"), page("c", "C"))).toEqual(["g", "a", "b"]);
  expect(ids(page("a", "A", "b"), page("b", "B", "a"), page("c", "C", "lost"))).toEqual([]);
  const chain = Array.from({ length: 20_000 }, (_, n) => page(`${n}`, n ? "x" : "Guía", n ? `${n - 1}` : ""));
  expect(ids(...chain)).toHaveLength(20_000);
});

test("OA-005 asks what, through what and what for", () => {
  const justify = (text: string, changes: Partial<Idevice> = {}) =>
    check(pkg([idevice({ pageName: "Justificación", htmlView: `<p>${text}</p>`, ...changes })]))["OA-005"]!;
  expect(justify("Trabajarás los ángulos mediante un juego para medir un tejado.").status).toBe("PASS");
  expect(justify("Aprenderás a medir. Fernando es bueno para cualquier cosa.").message).toBe(
    "A la justificación le falta: a través de qué, con qué finalidad.",
  );
  expect(justify("De todas maneras, a partir de los 8 años.").message).toBe(
    "A la justificación le falta: qué se aprenderá, a través de qué, con qué finalidad.",
  );
  expect(justify("x", { learnerVisible: false }).message).toBe("No se encuentra una página de justificación.");
});

const guide = (html: string, changes: Partial<Idevice> = {}) =>
  idevice({ pageId: "g", pageName: "Guía", ideviceId: "g", htmlView: html, ...changes });
/** A resource with a quiz on the page «Los volcanes y el mar», and the guide's text. */
const sa = (html: string, changes: Partial<Idevice> = {}) =>
  pkg(
    [guide(html, changes), idevice({ type: "trueorfalse" })],
    [page("g", "Guía"), page("p", "Los volcanes y el mar")],
  );

test("SA-006 counts different instruments, not tools nor self-assessment", () => {
  const variety = (html: string) => check(sa(html))["SA-006"]!;
  expect(variety("<p>Instrumentos: maqueta (X01CE1.1) y exposición oral</p>").message).toBe(
    "Los instrumentos son variados.",
  );
  expect(variety("<p>Instrumento: maqueta</p><p>INSTRUMENTO DE EVALUACIÓN: Maqueta X01CE1.1.</p>").status).toBe(
    "REVIEW",
  );
  expect(variety("<p>Instrumento: la rúbrica</p>").status).toBe("NOT_APPLICABLE");
  const own = variety("<p>Instrumento: autoevaluación</p>");
  expect([own.status, own.message.startsWith("No constan instrumentos. La autoevaluación")]).toEqual([
    "NOT_APPLICABLE",
    true,
  ]);
  expect(check(sa("<p>Instrumento: maqueta</p>"), { glossary: "general" })["SA-006"]!.message).toBe(
    "Solo consta un tipo de producción del alumnado.",
  );
});

test("a denied self or peer assessment is not mentioned", () => {
  for (const text of ["Sin autoevaluación.", "No se incluyen actividades de coevaluación.", "Nada."]) {
    expect([text, mentionsSelfOrPeer(text)]).toEqual([text, false]);
  }
  for (const text of ["Sin autoevaluación, con coevaluación.", "No hay examen: autoevaluación.", "Auto-evaluación"]) {
    expect([text, mentionsSelfOrPeer(text)]).toEqual([text, true]);
  }
});

test("a denial is looked for in the 80 characters before, not UTF-16 units", () => {
  expect(mentionsSelfOrPeer(`no contempl${"𝐚".repeat(40)} autoevaluación`)).toBe(false);
});

test("SA-008 is compared too: the metacognition of a learning situation", () => {
  expect(status(pkg([idevice({ htmlView: "<p>¿Qué has aprendido hoy?</p>" })]), "SA-008")).toBe("PASS");
});

test("a combining iota before a label hides it: in JavaScript, without case, it is a letter", () => {
  expect(status(sa("<p>\u0345instrumento: maqueta</p>"), "SA-003")).toBe("REVIEW");
});

test("a text is read once, however many instruments it declares", () => {
  // Reading it again for each one took minutes and gigabytes with a package of 1.4 KB.
  const count = (labels: number) => {
    let bytes = 0;
    const native = JSON.stringify;
    const spy = spyOn(JSON, "stringify").mockImplementation(((value: unknown) => {
      const text = native(value);
      bytes += text.length;
      return text;
    }) as typeof JSON.stringify);
    try {
      const learning = sa(`<p>${"Instrumento: a; ".repeat(labels)}</p>`);
      expect(status(learning, "SA-003")).toBe("PASS");
    } finally {
      spy.mockRestore();
    }
    return bytes / labels;
  };
  expect(count(2000)).toBeLessThan(count(200) * 2);
});

test("a declaration or a text with more elements than a call admits is still reviewed", () => {
  // V8, in Chromium, admits some 120,000 arguments: push(...array) failed there, though not in Bun. Here, 1,000.
  const many = 2000;
  const native = Array.prototype.push;
  const spy = spyOn(Array.prototype, "push").mockImplementation(function (this: unknown[], ...items: unknown[]) {
    if (items.length > 1000) throw new RangeError("Maximum call stack size exceeded");
    return native.apply(this, items);
  });
  try {
    const jsonProperties = `{"lomloeDataset":"ES-CN","lomloeSelections":[${"1,".repeat(many)}1]}`;
    expect(() => checkPackage(pkg([idevice({ type: "lomloe", jsonProperties })]), NO_CURRICULUM)).not.toThrow();
    const text = idevice({ jsonProperties: `{"text":"${"<p>a b</p>".repeat(many)}"}` });
    expect(readableBlocks(text)).toHaveLength(many);
  } finally {
    spy.mockRestore();
  }
});

test("thousands of accents in disorder do not hang the rules", () => {
  // Without a limit of its own: what makes it linear is tested in py.test.ts, on any machine.
  const htmlView = `<p>e${"\u0301\u0323".repeat(25_000)}</p>`;
  expect(status(pkg([idevice({ pageName: "Justificación", htmlView })]), "OA-005")).toBe("REVIEW");
});

test("SA-009 asks for review only when an instrument is done in a page of the resource", () => {
  const used = (html: string, changes: Partial<Idevice> = {}) => check(sa(html, changes))["SA-009"]!;
  const review = used(
    "<p>Instrumento: cuestionario de Los volcanes y el mar. Técnica: observación. Herramienta: rúbrica</p>",
  );
  expect(review.message).toBe("Se usa un iDevice como instrumento de evaluación: «Los volcanes y el mar».");
  expect(review.evidence.map((e) => e.idevice_id)).toEqual(["g"]);
  expect(used("<p>Instrumento: maqueta de los volcanes y el mar</p>").status).toBe("PASS");
  expect(used("<p>Instrumento: exposición de la página «Los volcanes y el mar»</p>").status).toBe("REVIEW");
  expect(used("<p>Instrumento: mural descrito en la página Los volcanes y el mar</p>").status).toBe("PASS");
  expect(used("<p>Instrumento: redacción</p>").status).toBe("PASS");
  const quiz = (pageId: string) => idevice({ pageId, type: "trueorfalse" });
  const named = guide("<p>Instrumento: los volcanes y el mar</p>");
  // The longest name wins, whatever the order of the pages.
  const both = pkg([named, quiz("a"), quiz("p")], [page("a", "Los volcanes"), page("p", "Los volcanes y el mar")]);
  expect(check(both)["SA-009"]!.message).toEndWith(": «Los volcanes y el mar».");
  // A page of the guide is about the resource: what is there is no instrument.
  const inGuide = pkg([named, quiz("p")], [page("g", "Guía"), page("p", "Los volcanes y el mar", "g")]);
  expect(check(inGuide)["SA-009"]!.status).toBe("PASS");
  expect(used("<p>Hola</p>").status).toBe("NOT_APPLICABLE");
  // A recommendation declares nothing, but warns.
  const advice = used("<p>Instrumento: los volcanes y el mar</p>", {
    blockName: "Recomendaciones para el profesorado",
  });
  expect(advice.status).toBe("REVIEW");
});
