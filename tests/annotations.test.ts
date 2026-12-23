/** From the teachers' sheets to labels. Every answer here is made up. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COLUMNS, convert, main, MAX_SHEET, readSheet, type ResourceFile, type Row } from "../scripts/annotations.ts";
import { main as measure } from "../scripts/labels.ts";
import type { Curriculum } from "../src/core/curriculum.ts";
import type { Idevice, Package } from "../src/core/elpx.ts";
import { DOWNLOAD_TIMEOUT, loadCorpus } from "./corpus.ts";

const encode = (text: string) => new TextEncoder().encode(text);
const HEADER = COLUMNS.join(";");

describe("a sheet", () => {
  test("the template opens in a Spanish spreadsheet and has no row", async () => {
    const template = await Bun.file(join(import.meta.dir, "../evaluation/plantilla-etiquetado.csv")).bytes();
    expect([...template.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(template)).toBe(`${HEADER}\n`);
    expect(readSheet("plantilla.csv", template)).toEqual([]);
  });

  test("is read as each program saves it", () => {
    const cells = ["Volcanes", "", "SA", "X", "R1", "Sí", "Página 1", 'El «juego»; "2"', "", "", "", "dos\r\nlíneas"];
    for (const delimiter of [";", ",", "\t"]) {
      const quoted = cells.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(delimiter);
      const text = `${COLUMNS.join(delimiter)}\r\n\r\n${quoted}${delimiter}\r\n${delimiter.repeat(11)}\r\n`;
      const rows = readSheet("a.csv", encode(text));
      expect(rows).toEqual([
        expect.objectContaining({ at: "a.csv, fila 3", Actividad: 'El «juego»; "2"', Comentarios: "dos líneas" }),
      ]);
    }
    // Excel's plain CSV in Spanish Windows is not UTF-8.
    const windows = Uint8Array.from(`${HEADER}\nVolcán`, (character) => character.charCodeAt(0));
    expect(readSheet("a.csv", windows)[0]!.Recurso).toBe("Volcán");
  });

  test("is refused when it is too large or is not the template", () => {
    expect(() => readSheet("a.csv", new Uint8Array(MAX_SHEET + 1))).toThrow("a.csv: ocupa más de 1 MB");
    expect(() => readSheet("a.csv", encode("Recurso;Nota\n"))).toThrow("no tiene las columnas de la plantilla");
    expect(() => readSheet("a.csv", encode(`${HEADER}\n"abierta`))).toThrow("comillas sin cerrar");
    expect(() => readSheet("a.csv", encode(`${HEADER}\n${";".repeat(12)}de más`))).toThrow("fila 2: tiene más celdas");
  });
});

const idevice = (pageName: string, blockName: string, ideviceId: string, type = "text"): Idevice => ({
  ...{ pageId: `p-${pageName}`, pageName, blockId: "b", blockName, ideviceId, type },
  ...{ jsonProperties: null, htmlView: "", learnerVisible: true, teacherOnly: false },
});
const pkg: Package = {
  sha256: "a".repeat(64),
  properties: {},
  pages: [],
  idevices: [
    idevice("Inicio", "", "i1"),
    idevice("Inicio", "Reto", "i2"),
    idevice("Inicio", "Juego", "i3"),
    idevice("Inicio", "Juego", "i4", "trueorfalse"),
  ],
};
const curriculum: Curriculum = {
  ...{ version: "1", sha256: "" },
  nodes: Object.fromEntries(
    [
      { id: "asig:X01" },
      { id: "crit:X01CE1.1", materia_curso: "asig:X01" },
      { id: "crit:X01CE1.2", materia_curso: "asig:X01" },
      { id: "crit:Y01CE1.1", materia_curso: "asig:Y01" },
    ].map((node) => [node.id, node]),
  ),
};
const file: ResourceFile = {
  ...{ name: "Volcanes de prueba", file: "volcanes.elpx", id: "res/volcanes", split: "evaluation" },
  ...{ license: "CC-BY-SA-4.0", redistributable: true, synthetic: true, scope: ["X01"], reviewers: ["R1", "R2"] },
};

describe("the labels", () => {
  const row = (Revisor: string, Criterio: string, worked: string, rest: Partial<Row> = {}): Row => ({
    ...(Object.fromEntries(COLUMNS.map((column) => [column, ""])) as Omit<Row, "at">),
    ...{ at: "fila", Recurso: "volcanes de  prueba", Tipología: "OA sin evaluación" },
    ...{ Revisor, Criterio, "¿Lo trabaja?": worked, ...rest },
  });
  const IN = { Página: "Inicio", Actividad: "Reto" };
  let rows: Row[];
  const run = (given: Row[] = rows, item: ResourceFile = file) =>
    convert([item], given, new Map([[file.file, pkg]]), curriculum);
  const swap = (index: number, ...given: Row[]) => rows.toSpliced(index, 1, ...given);

  beforeEach(() => {
    rows = [
      row("R1", "X01CE1.1", "Sí", IN),
      row("R1", "X01CE1.2", "No"),
      row("R2", "x01ce1.1", "si", { ...IN, Actividad: "juego (2)", Tipología: "" }),
      row("R2", "X01CE1.2", "no"),
    ];
  });

  test("have both answers and the evidence as ids", () => {
    const { labels, errors, pending } = run();
    expect([errors, pending]).toEqual([[], []]);
    expect(labels).toEqual([
      {
        ...{ id: "res/volcanes", split: "evaluation", scope: ["X01"], reviewers: ["R1", "R2"] },
        source: {
          ...{ kind: "resource", sha256: pkg.sha256, license: "CC-BY-SA-4.0", redistributable: true, synthetic: true },
        },
        resource_type: {
          ...{ value: "oa", agreement: "unanimous" },
          answers: [
            { reviewer: "R1", value: "oa" },
            { reviewer: "R2", value: "oa" },
          ],
        },
        criteria: [
          {
            ...{ code: "crit:X01CE1.1", worked: "yes", agreement: "unanimous" },
            answers: [
              { reviewer: "R1", worked: "yes" },
              { reviewer: "R2", worked: "yes" },
            ],
            evidence: [
              { page_id: "p-Inicio", idevice_id: "i2" },
              { page_id: "p-Inicio", idevice_id: "i4" },
            ],
          },
          {
            ...{ code: "crit:X01CE1.2", worked: "no", agreement: "unanimous" },
            answers: [
              { reviewer: "R1", worked: "no" },
              { reviewer: "R2", worked: "no" },
            ],
          },
        ],
      },
    ]);
  });

  test("find an activity by its title, its number or its id", () => {
    const found = (Actividad: string, Página = "INICIO") => {
      const { labels, errors } = run(swap(0, row("R1", "X01CE1.1", "Sí", { Página, Actividad })));
      return errors[0] ?? labels[0]!.criteria[0]!.evidence![0]!.idevice_id;
    };
    expect(["Reto", "Juego (1)", "#1", "(1)", "i3"].map((name) => found(name))).toEqual(["i2", "i3", "i1", "i1", "i3"]);
    expect(found("Reto", "p-Inicio")).toBe("i2");
    expect(found("Reto", "Otra")).toContain("no hay ninguna página «Otra»");
    expect(found("Juego")).toBe(
      "fila: en la página «INICIO» puede haber varias actividades «Juego»; escribe el identificador de la que es: «Juego (1)» (text, i3), «Juego (2)» (trueorfalse, i4).",
    );
    expect(found("Rueda")).toContain(
      "no hay ninguna actividad visible «Rueda»; tiene: «#1» (text, i1), «Reto» (text, i2), «Juego (1)»",
    );
    // Only that: the teacher did point at something.
    expect(run(swap(0, row("R1", "X01CE1.1", "Sí", { Página: "Inicio", Actividad: "Juego" }))).errors).toHaveLength(1);
    expect(found("Juego (3)")).toContain("no hay ninguna actividad visible «Juego (3)»");
    expect(found("")).toContain("escribe la página y la actividad, o ninguna de las dos");
  });

  /** The iDevice an activity is taken for, or the error. */
  const locatedIn = (idevices: Idevice[], Actividad: string, Página = "Inicio") => {
    const given = swap(0, row("R1", "X01CE1.1", "Sí", { Página, Actividad }));
    given[2] = row("R2", "X01CE1.1", "Sí", { Página: "Fin", Actividad: "Final" });
    const packages = new Map([[file.file, { ...pkg, idevices: [...idevices, idevice("Fin", "Final", "end")] }]]);
    const { labels, errors } = convert([file], given, packages, curriculum);
    return errors[0] ?? labels[0]!.criteria[0]!.evidence![0]!.idevice_id;
  };

  test("only what learners see has a number; the rest goes by id", () => {
    const hidden = { ...idevice("Inicio", "Nota", "h"), learnerVisible: false };
    const page = [hidden, idevice("Inicio", "Uno", "v")];
    expect(["#1", "(1)", "Uno", "h"].map((name) => locatedIn(page, name))).toEqual(["v", "v", "v", "h"]);
    expect(locatedIn(page, "Nota")).toContain(
      "no hay ninguna actividad visible «Nota»; tiene: «Uno» (text, v), «Nota» (oculta, text, h)",
    );
    const twins = [{ ...hidden, blockName: "Uno" }, idevice("Inicio", "Uno", "v")];
    expect(locatedIn(twins, "Uno (1)")).toBe("v");
  });

  test("with several blocks of the same title, a number that could be of a block or of an iDevice is ambiguous", () => {
    const page = ["a", "b", "c"].map((id) => ({ ...idevice("Inicio", "Juego", id), blockId: id === "c" ? "2" : "1" }));
    expect(locatedIn(page, "Juego (2)")).toContain(
      "escribe el identificador de la que es: «Juego (2)» (text, b), «Juego (3)» (text, c)",
    );
    expect(locatedIn(page, "Juego (3)")).toBe("c");
    expect(locatedIn(page.slice(1), "Juego (2)")).toBe("c");
  });

  test("a page or an activity without letters or numbers is not the one without title", () => {
    const page = [idevice("Inicio", "", "a"), idevice("Inicio", "Reto", "b"), idevice("", "Mapa", "c")];
    expect(locatedIn(page, "?")).toContain("no hay ninguna actividad visible «?»");
    expect(locatedIn(page, "Mapa", "?")).toContain("no hay ninguna página «?»");
  });

  test("two pages with the same name are not one", () => {
    const pages = [
      { ...idevice("Inicio", "Reto", "a"), pageId: "p1" },
      { ...idevice("Inicio", "Juego", "b"), pageId: "p2" },
      { ...idevice("Inicio", "Mapa", "c"), pageId: "p2" },
    ];
    expect(locatedIn(pages, "#1")).toBe(
      "fila: en la página «Inicio» puede haber varias actividades «#1»; escribe el identificador de la que es: «Reto» (text, a, página p1), «Juego» (text, b, página p2).",
    );
    expect(locatedIn(pages, "#1", "p2")).toBe("b");
    // Only one of them has it.
    expect(["Reto", "Mapa", "#2"].map((name) => locatedIn(pages, name))).toEqual(["a", "c", "c"]);
  });

  test("a title that reads like a number is ambiguous when both exist", () => {
    const page = ["Juego", "Juego", "Juego (2)"].map((name, n) => idevice("Inicio", name, `j${n + 1}`));
    expect(locatedIn(page, "Juego (2)")).toContain(
      "escribe el identificador de la que es: «Juego (2)» (text, j3), «Juego (2)» (text, j2)",
    );
    expect(["Juego (1)", "j2", "j3"].map((name) => locatedIn(page, name))).toEqual(["j1", "j2", "j3"]);
    expect(locatedIn(page.slice(1), "Juego (2)")).toBe("j3");
  });

  test("a second row adds an activity, without repeating the answer", () => {
    const more = row("R1", "X01CE1.1", "", { ...IN, Actividad: "(1)" });
    expect(run([...rows, more]).labels[0]!.criteria[0]!.evidence!.map((each) => each.idevice_id)).toEqual([
      "i2",
      "i1",
      "i4",
    ]);
  });

  test.each([
    ["a pseudonym", { Revisor: "Ana" }, "un seudónimo como R1, nunca un nombre"],
    ["a value it knows", { "¿Lo trabaja?": "Mucho" }, "«¿Lo trabaja?» tiene que ser Sí, Parcialmente o No"],
    ["a type it knows", { Tipología: "REA" }, "«Tipología» tiene que ser OA sin evaluación, OA con evaluación o SA"],
    [
      "a criterion of the curriculum",
      { Criterio: "X01CE9.9" },
      "el criterio «X01CE9.9» no existe en el currículo fijado",
    ],
    ["the criterion of an answer", { Criterio: "" }, "falta el criterio"],
    ["the license that was checked", { Licencia: "CC BY-NC 4.0" }, "no coincide con la de recursos.json"],
    ["an activity for «Sí»", { Página: "", Actividad: "" }, "R1 dice Sí sin señalar ninguna actividad"],
    ["no activity for «No»", { "¿Lo trabaja?": "No" }, "R1 dice No, pero señala una actividad"],
    ["one answer", { Criterio: "X01CE1.2" }, "R1 da respuestas distintas en X01CE1.2"],
    ["one type", { Tipología: "SA" }, "R1 da tipologías distintas"],
    [
      "no instrument without assessment",
      { Instrumento: "a", Técnica: "b", Herramienta: "c" },
      "dice OA sin evaluación, pero anota",
    ],
    ["the three cells", { Instrumento: "a" }, "rellena instrumento, técnica y herramienta"],
    ["no formula", { Instrumento: "=1+1", Técnica: "b", Herramienta: "c" }, "parece una fórmula"],
    ["a short text", { Instrumento: "a".repeat(201), Técnica: "b", Herramienta: "c" }, "200 caracteres"],
    ["a resource of the list", { Recurso: "Otro" }, "el recurso «Otro» no está en recursos.json"],
  ] as [string, Partial<Row>, string][])("need %s", (_, change, message) => {
    const { labels, errors } = run(swap(0, { ...rows[0]!, ...change }));
    expect(errors.join("\n")).toContain(message);
    expect(labels).toEqual([]);
  });

  test("the license may be written with spaces", () => {
    expect(run(swap(0, { ...rows[0]!, Licencia: "CC BY-SA 4.0" })).errors).toEqual([]);
  });

  test("what is not annotated is pending, never a «No»", () => {
    const { labels, errors, pending } = run([row("R1", "X01CE1.1", "", { Tipología: "" })]);
    expect([labels, errors]).toEqual([[], []]);
    expect(pending).toEqual([
      "Volcanes de prueba: falta la tipología de R1.",
      "Volcanes de prueba: falta la tipología de R2.",
      "Volcanes de prueba: R1 no ha respondido en X01CE1.1, X01CE1.2.",
      "Volcanes de prueba: R2 no ha respondido en X01CE1.1, X01CE1.2.",
    ]);
  });

  test("a criterion outside the scope also needs both", () => {
    expect(run([...rows, row("R2", "Y01CE1.1", "No")]).pending).toEqual([
      "Volcanes de prueba: R1 no ha respondido en Y01CE1.1.",
    ]);
  });

  test("a disagreement is pending until a third person decides, and both answers stay", () => {
    const disputed = swap(3, row("R2", "X01CE1.2", "Parcialmente", { Tipología: "SA" }));
    expect(run(disputed).pending).toEqual([
      "Volcanes de prueba: tipología: R1 dice OA sin evaluación y R2 dice SA; falta que decida una tercera persona.",
      "Volcanes de prueba: R2 no ha anotado el instrumento, la técnica y la herramienta en X01CE1.1, X01CE1.2 (o «no consta»).",
      "Volcanes de prueba: X01CE1.2: R1 dice No y R2 dice Parcialmente; falta que decida una tercera persona.",
    ]);
    const declared = { Instrumento: "Cuaderno", Técnica: "No consta", Herramienta: "no consta" };
    const instruments = ["X01CE1.1", "X01CE1.2"].map((code) => row("R2", code, "", { Tipología: "SA", ...declared }));
    const decided = [
      ...disputed.map((each) => ({ ...each })),
      ...instruments,
      row("R3", "", ""),
      row("R3", "X01CE1.2", "Sí", IN),
    ];
    const { labels, errors, pending } = run(decided);
    expect([errors, pending]).toEqual([[], []]);
    expect(labels[0]!.reviewers).toEqual(["R1", "R2", "R3"]);
    expect(labels[0]!.resource_type).toMatchObject({ value: "oa", decision: { reviewer: "R3", value: "oa" } });
    expect(labels[0]!.criteria[1]).toEqual({
      ...{ code: "crit:X01CE1.2", worked: "yes", agreement: "adjudicated" },
      answers: [
        { reviewer: "R1", worked: "no" },
        {
          ...{ reviewer: "R2", worked: "partial" },
          instruments: [{ instrument: "Cuaderno", technique: null, tool: null }],
        },
      ],
      decision: { reviewer: "R3", worked: "yes" },
      evidence: [{ page_id: "p-Inicio", idevice_id: "i2" }],
    });
    const fourth = run([...decided, row("R4", "X01CE1.2", "No", { Tipología: "" })]);
    expect(fourth.errors).toEqual(["Volcanes de prueba: X01CE1.2: deciden varias personas (R3, R4)."]);
  });

  test("nobody decides where the reviewers agree", () => {
    const { errors } = run([...rows, row("R3", "X01CE1.2", "Sí", { ...IN, Tipología: "" })]);
    expect(errors).toEqual(["Volcanes de prueba: X01CE1.2: R3 decide, pero R1 y R2 coinciden."]);
  });

  test("the maintainers' data is checked too", () => {
    const wrong = (change: object) => run(rows, { ...file, ...change } as ResourceFile).errors.join("\n");
    expect(wrong({ reviewers: ["R1", "R1"] })).toContain("reviewers tiene que tener dos revisores distintos");
    expect(wrong({ scope: [] })).toContain("scope tiene que tener materias y cursos del currículo fijado");
    expect(wrong({ scope: ["Z99"] })).toContain("scope tiene que tener");
    expect(wrong({ split: "otro" })).toContain("/split");
    expect(wrong({ file: "otro.elpx" })).toContain("no se puede leer otro.elpx");
    expect(wrong({ name: undefined })).toContain("falta name o file");
    expect(convert([file, file], rows, new Map([[file.file, pkg]]), curriculum).errors.join()).toContain("repetido");
    const twice = [file, { ...file, name: "Otro", id: "res/otro", file: "copia.elpx", split: "tuning" as const }];
    const copies = new Map([
      [file.file, pkg],
      ["copia.elpx", pkg],
    ]);
    expect(convert(twice, rows, copies, curriculum).errors).toEqual([
      "recursos.json, Otro: copia.elpx es el mismo .elpx que el de res/volcanes.",
    ]);
    expect(run([]).pending[0]).toBe("Volcanes de prueba: no hay ninguna fila.");
  });
});

describe("the command", () => {
  let dir: string;
  const at = (name: string) => join(dir, name);
  const call = async (...args: string[]) => {
    let out = "";
    const code = await main(args, (text) => (out += `${text}\n`), at("resources.json"));
    return { code, out };
  };
  const manifest = (change: object = {}) =>
    Bun.write(
      at("packages/recursos.json"),
      JSON.stringify([{ ...file, scope: ["SBIG01"], file: "a.elpx", ...change }]),
    );
  const sheet = async (reviewer: string, last = "No") => {
    const { nodes } = (await Bun.file(at("codes.json")).json()) as { nodes: string[] };
    const lines = nodes.map(
      (code, n) => `Volcanes de prueba;;OA sin evaluación;${code};${reviewer};${n ? "No" : last};;;;;;\x1b[2J`,
    );
    await Bun.write(at(`${reviewer}.csv`), [HEADER, ...lines].join("\n"));
    return at(`${reviewer}.csv`);
  };

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "elpx-annotations-"));
    const corpus = await loadCorpus();
    const { file: path } = corpus.cases.find(({ id }) => id === "valid/lomloe-with-quiz")!;
    await Bun.write(at("packages/a.elpx"), await corpus.read(path));
    const { pinnedCurriculum } = await import("./corpus.ts");
    const { nodes } = await pinnedCurriculum();
    const codes = Object.values(nodes).filter((n) => n.materia_curso === "asig:SBIG01" && n.id.startsWith("crit:"));
    await Bun.write(at("codes.json"), JSON.stringify({ nodes: codes.map(({ id }) => id.slice(5)) }));
    await manifest();
  }, DOWNLOAD_TIMEOUT);
  afterAll(() => rm(dir, { recursive: true }));

  test("writes nothing while something is pending or wrong", async () => {
    const pending = await call(at("packages"), await sheet("R1"));
    expect(pending).toMatchObject({ code: 0 });
    expect(pending.out).toContain("## Pendiente\n- Volcanes de prueba: falta la tipología de R2.");
    expect(pending.out).toContain("No se ha escrito ningún recurso");
    const wrong = await call(at("packages"), await sheet("R1"), await sheet("R2", "\x1b[31mQuizá"));
    expect(wrong.code).toBe(1);
    expect(wrong.out).toContain("R2.csv, fila 2: «¿Lo trabaja?» tiene que ser");
    expect(wrong.out).not.toContain("\x1b");
    expect(await Bun.file(at("resources.json")).exists()).toBe(false);
  });

  test("writes the labels, which can be measured, and replaces them on the next run", async () => {
    for (let n = 0; n < 2; n++) {
      const { code, out } = await call(at("packages"), await sheet("R1"), await sheet("R2"));
      expect([code, out]).toEqual([0, "Escrito: res/volcanes.\n"]);
    }
    expect(await Bun.file(at("resources.json")).json()).toHaveLength(1);
    let out = "";
    await measure([at("packages")], (text) => (out += text), at("resources.json"));
    expect(out).toContain("R1 y R2: coinciden en 16 de 16 criterios");
    // An item kept for evaluation never becomes one to tune with.
    await manifest({ split: "tuning" });
    const moved = await call(at("packages"), at("R1.csv"), at("R2.csv"));
    expect([moved.code, moved.out]).toEqual([
      1,
      expect.stringContaining("ya está en evaluation: el split no se cambia"),
    ]);
    await manifest();
  });

  test("the same .elpx does not enter again under another id", async () => {
    await manifest();
    await Bun.write(at("resources.json"), "[]");
    const sheets = [await sheet("R1"), await sheet("R2")];
    expect((await call(at("packages"), ...sheets)).code).toBe(0);
    await manifest({ id: "res/otro", split: "tuning" });
    const again = await call(at("packages"), ...sheets);
    expect(again.code).toBe(1);
    expect(again.out).toContain("res/volcanes y res/otro: son el mismo .elpx.");
    expect(await Bun.file(at("resources.json")).json()).toMatchObject([{ id: "res/volcanes" }]);
  });

  test("a rerun does not lose what only the labels had", async () => {
    await Bun.write(at("resources.json"), "[]");
    const sheets = [await sheet("R1"), await sheet("R2")];
    const own = { expected: [], notes: "Revisado", url: "https://example.org/a" };
    await manifest(own);
    expect((await call(at("packages"), ...sheets)).code).toBe(0);
    await manifest();
    const lost = await call(at("packages"), ...sheets);
    expect(lost.code).toBe(1);
    expect(lost.out).toContain(
      "res/volcanes: resources.json tiene expected, notes, url y recursos.json no: cópialo antes de repetir.",
    );
    await manifest({ ...own, notes: "Otra" });
    expect((await call(at("packages"), ...sheets)).code).toBe(0);
    expect(await Bun.file(at("resources.json")).json()).toMatchObject([{ expected: [], notes: "Otra" }]);
    await manifest();
  });

  test("explains what it cannot read", async () => {
    expect(await call(at("packages"))).toEqual({
      code: 2,
      out: "Uso: bun scripts/annotations.ts CARPETA HOJA.csv [HOJA.csv…]\n",
    });
    expect((await call(at("nada"), at("R1.csv"))).out).toContain("recursos.json");
    await manifest({ file: "R1.csv" });
    await Bun.write(at("packages/R1.csv"), "not a ZIP");
    expect((await call(at("packages"), at("R1.csv"))).out).toContain("no se puede leer R1.csv: ZIP_INVALID");
  });
});
