/** SA-010: what the teacher's grading tools value, against their criterion (#77). */
import { beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { reportErrors } from "../scripts/schemas.ts";
import type { Curriculum } from "../src/core/curriculum.ts";
import { type Idevice, type Package, type Page, readPackage } from "../src/core/elpx.ts";
import { tables } from "../src/core/html-text.ts";
import { loadRubrics, type Rubrics } from "../src/core/rubrics.ts";
import { type Aspect, aspectsOf, unrelatedAspect } from "../src/core/rules/aspects.ts";
import { SELF_OR_PEER_NOTE } from "../src/core/rules/assessment.ts";
import { check, type Options } from "../src/core/rules/index.ts";
import type { Result } from "../src/core/rules/result.ts";
import { decodedBlocks, gameData } from "../src/core/rules/text.ts";
import { checkTools, claimsOfficial } from "../src/core/rules/tools.ts";
import { DOWNLOAD_TIMEOUT, loadCorpus, pinnedCurriculum } from "./corpus.ts";

const rubrics = await loadRubrics(await Bun.file(join(import.meta.dir, "fixtures/rubrics.json")).bytes());
const [A, B, OWN, LANGUAGE] = ["SBIG01CE6.1", "SBIG01CE1.1", "SBIG01CE2.1", "SLCL01CE5.1"] as const;
const DEFINITIONS = {
  [A]: "Valorar la importancia del paisaje como patrimonio natural y analizar la fragilidad de sus elementos.",
  [B]: "Analizar conceptos y procesos biológicos con actitud crítica, para obtener conclusiones.",
  [OWN]: "Resolver cuestiones sobre las ciencias localizando y citando fuentes adecuadas.",
  [LANGUAGE]: "Redactar textos escritos coherentes, con precisión léxica y corrección ortográfica y gramatical.",
};
const curriculum: Curriculum = {
  version: "1",
  sha256: "0",
  nodes: Object.fromEntries(
    Object.entries(DEFINITIONS).map(([code, definition]) => [`crit:${code}`, { id: `crit:${code}`, definition }]),
  ),
};
const LEVELS = ["Insuficiente", "Suficiente/Bien", "Notable", "Sobresaliente"];
const officialOf = (code: string) => rubrics.byCriterion.get(`crit:${code}`)!.descriptors;
const MINE = ["Describe el paisaje.", "Relaciona sus elementos.", "Explica su fragilidad.", "Argumenta su fragilidad."];

const idevice = (changes: Partial<Idevice> = {}): Idevice => ({
  pageId: "g",
  pageName: "Guía didáctica",
  blockId: "b",
  ideviceId: "i",
  type: "text",
  jsonProperties: null,
  learnerVisible: false,
  htmlView: null,
  blockName: "",
  teacherOnly: true,
  ...changes,
});
const payload = (data: unknown) => `<div class="exe-rubrics-DataGame js-hidden">${escape(JSON.stringify(data))}</div>`;
type Rows = Record<string, readonly unknown[]>;
const data = (title: unknown, rows: Rows, scores: readonly unknown[] = LEVELS) => ({
  title,
  categories: Object.keys(rows),
  scores,
  descriptions: Object.values(rows).map((cells) => cells.map((text) => ({ weight: "", text }))),
});
const rubric = (title: string, rows: Rows, scores?: readonly unknown[], changes: Partial<Idevice> = {}) =>
  idevice({
    type: "rubric",
    ideviceId: "r",
    // As eXeLearning saves it: its instructions, and the table, with its fields again for older versions.
    htmlView: `<p>Marca un nivel por fila.</p>${payload({ typeGame: "Rubric", table: data(title, rows, scores), ...data(title, rows, scores) })}`,
    ...changes,
  });
const encode = (value: unknown) =>
  Array.from(JSON.stringify(value), (c) => `%u${(c.charCodeAt(0) ^ 146).toString(16).padStart(4, "0")}`).join("");
/** Encoded as eXeLearning does: characters below 256 as %XX. */
const checklist = (title: string, items: string[], changes: Partial<Idevice> = {}) =>
  idevice({
    type: "checklist",
    htmlView: `<div>${encode({ typeGame: "Cotejo", title, levels: items.map((item) => ({ item })) }).replaceAll("%u00", "%")}</div>`,
    ...changes,
  });
const guide = (text: string) => idevice({ ideviceId: "g", htmlView: `<p>${text}</p>` });
const LOMLOE_GUIDE = guide(`Instrumento: cuaderno (${A}) · Herramienta: rúbrica LOMLOE Canarias del criterio.`);

interface Given extends Options {
  codes?: string[];
  rubrics?: Rubrics | null;
  pages?: Page[];
  nodes?: Curriculum["nodes"];
}
function report(
  idevices: Idevice[],
  { codes = [A], rubrics: given = rubrics, pages = [], nodes = curriculum.nodes, ...options }: Given = {},
) {
  const lomloeSelections = codes.map((codigoCriterio) => ({ type: "criterio", codigoCriterio }));
  const jsonProperties = JSON.stringify({ lomloeDataset: "ES-CN", lomloeSelections });
  const lomloe = idevice({ type: "lomloe", learnerVisible: true, teacherOnly: false, jsonProperties });
  const pkg: Package = { sha256: "0", properties: {}, pages, idevices: [...idevices, lomloe] };
  return check(pkg, { ...curriculum, nodes }, { resourceType: "sa", ...options }, given);
}
const results = (idevices: Idevice[], given?: Given): Result[] =>
  report(idevices, given).results.filter(({ rule }) => rule === "SA-010");
/** The only result, as «status target» and message. */
function only(idevices: Idevice[], given?: Given): [string, string] {
  const [first, ...rest] = results(idevices, given);
  expect(rest).toEqual([]);
  return [`${first!.status} ${first!.target}`, first!.message];
}

const table = (head: readonly string[], ...rows: (readonly string[])[]) =>
  `<table><thead><tr>${head.map((c) => `<th>${c}</th>`).join("")}</tr></thead>${rows
    .map((row) => `<tr>${row.map((c) => `<td>${c}</td>`).join("")}</tr>`)
    .join("")}</table>`;
const reversed = [...LEVELS].reverse();
const OFFICIAL_ROW = { "Criterio 6.1": officialOf(A) };

describe("the official rubric of the criterion", () => {
  const html = officialOf(A).map((text) => `<p>&nbsp;<b>${text.replace(/\.$/, "").toUpperCase()}</b>\n </p>`);
  test.each<[string, Idevice]>([
    ["as it is", rubric("Rúbrica", OFFICIAL_ROW)],
    ["with other HTML, spaces, case and final period", rubric("Rúbrica", { x: html })],
    ["with the best level first", rubric("Rúbrica", { x: [...officialOf(A)].reverse() }, reversed)],
    ["with its levels numbered", rubric("Rúbrica", { x: officialOf(A) }, ["1", 2, "3 puntos", "Nivel 4"])],
    [
      "with marks beside its levels",
      rubric(
        "Rúbrica",
        { x: officialOf(A) },
        LEVELS.map((l) => `${l} (9-10)`),
      ),
    ],
    [
      "saved by an older version, without «table»",
      idevice({ type: "rubric", htmlView: payload(data("Rúbrica", OFFICIAL_ROW)) }),
    ],
    [
      "as the document has it, in a table of the guide",
      idevice({
        teacherOnly: false,
        learnerVisible: true,
        htmlView:
          `<table><tr><td colspan="4">6.1. Valorar el paisaje</td></tr><tr>${LEVELS.map((l) => `<th>${l}</th>`).join("")}</tr>` +
          `<tr>${officialOf(A)
            .map((d) => `<td><p>${d}</p></td>`)
            .join("")}</tr></table>`,
      }),
    ],
  ])("%s passes", (_, tool) => {
    const [status, message] = only([tool]);
    expect(status).toBe(`PASS crit:${A}`);
    expect(message).toStartWith("Es la rúbrica oficial del criterio.");
  });

  test("passes under its criterion, and not with text that nobody compared", () => {
    const over = (cell: string) => only([idevice({ htmlView: table([cell], LEVELS, officialOf(A)) })]);
    for (const cell of [`Criterio ${A}`, `6.1. ${DEFINITIONS[A]}`, "Rúbrica LOMLOE Canarias"]) {
      expect([cell, over(cell)[0]]).toEqual([cell, `PASS crit:${A}`]);
    }
    const [status, message] = over("Se resta un punto si no participa");
    expect(status).toBe(`REVIEW crit:${A}`);
    expect(message).not.toContain("Es la rúbrica oficial");
    expect(message).toContain("otro texto que no se ha comparado: «Se resta un punto si no participa»");
  });

  test("passes with the number of the criterion or without it, on either side, and with invisible spaces", () => {
    const written = (code: string, change: (text: string) => string): Rubrics => {
      const rubric = rubrics.byCriterion.get(`crit:${code}`)!;
      const descriptors = rubric.descriptors.map(change);
      return { ...rubrics, byCriterion: new Map([[`crit:${code}`, { ...rubric, descriptors }]]) };
    };
    const as = (change: (text: string) => string) => rubric("Rúbrica", { x: officialOf(A).map(change) });
    const same = (text: string) => text;
    const spaced = (text: string) => text.replace(" ", "\u2003").replace(/$/, "\u200B").normalize("NFD");
    for (const number of ["6.1 ", "6.1. ", "6.1."]) {
      const numbered = (text: string) => number + text;
      for (const [tool, official] of [
        [as(numbered), rubrics],
        [as(same), written(A, numbered)],
        [as(spaced), written(A, numbered)],
        [as(numbered), written(A, spaced)],
      ] as const) {
        expect([number, only([tool], { rubrics: official })[0]]).toEqual([number, `PASS crit:${A}`]);
      }
    }
    // The number of another criterion, or a longer one, is text of the descriptor.
    for (const number of ["1.1 ", "6.10 ", "6 "]) {
      expect([number, only([as((text) => number + text)])[0]]).toEqual([number, `REVIEW crit:${A}`]);
    }
  });
  /** Two tables of the official documents: the first criterion of a competence comes under the competence. */
  const REAL: [code: string, title: string, subject: string, ...[string, string, string, string]][] = [
    [
      "SBIG01CE6.1",
      "RÚBRICA – BIOLOGÍA Y GEOLOGÍA – 1º ESO",
      "Biología y Geología · 1º ESO",
      "Analizar los elementos de un paisaje concreto valorándolo como patrimonio natural y utilizando conocimientos sobre Geología y Ciencias de la Tierra para explicar su historia geológica, proponer acciones encaminadas a su protección e identificar posibles riesgos naturales.",
      "STEM1, STEM2, STEM5, CC4, CE1, CCEC1",
      "Valorar la importancia del paisaje de las islas Canarias como patrimonio natural a través del estudio de algunos ecosistemas y analizar la fragilidad de los elementos que lo componen con el fin de planificar acciones preventivas relacionadas con los impactos generados por el ser humano, adoptando una postura crítica ante las alteraciones del medio natural.",
      "STEM1, STEM2, STEM5, CC4, CE1, CCEC1",
    ],
    [
      "PC9N06CE5.1",
      "RÚBRICA – CONOCIMIENTO DEL MEDIO NATURAL, SOCIAL Y CULTURAL – TERCER CICLO DE EDUCACIÓN PRIMARIA",
      "Conocimiento del Medio Natural, Social y cultural · 6º Primaria",
      "Identificar las características de los diferentes elementos o sistemas del medio natural, social y cultural, analizando su organización y propiedades y estableciendo relaciones entre los mismos, para reconocer el valor del patrimonio cultural y natural, conservarlo, mejorarlo y emprender acciones para su uso responsable.",
      "CCL3, STEM1, STEM2, STEM4, STEM5, CD1, CC4, CE1, CCEC1",
      "Identificar y analizar las características, la organización y las propiedades de los elementos del medio natural, social y cultural, partiendo de la biodiversidad del archipiélago canario, a través de la indagación, la búsqueda guiada de la información evaluando su fiabilidad y utilidad, y el pensamiento científico, utilizando las herramientas, los instrumentos y los procesos adecuados para transmitir y compartir los conocimientos en diferentes formatos.",
      "CCL3, STEM1, STEM2, STEM4, CD1, CCEC1",
    ],
  ];
  test.each(REAL)("%s passes as its official table is, whatever its title is", (code, title, subject, ...texts) => {
    const [competence, competenceCodes, definition, criterionCodes] = texts;
    const nodes = {
      [`crit:${code}`]: { id: "", definition, broader: "ce", materia_curso: "asig" },
      ce: { id: "", definition: competence },
      asig: { id: "", prefLabel: subject },
    };
    const [competenceNumber, criterionNumber] = [/CE(\d+)/.exec(code)![1], code.split("CE")[1]];
    const over = [
      ["COMPETENCIA ESPECÍFICA", "DESCRIPTORES OPERATIVOS"],
      [`${competenceNumber}. ${competence}`, competenceCodes],
      ["CRITERIO DE EVALUACIÓN", "DESCRIPTORES OPERATIVOS"],
      [`${criterionNumber} ${definition}`, criterionCodes],
    ];
    const cells = (all: readonly string[], span: string) =>
      `<tr>${all.map((text, n) => `<td${n ? "" : span}><p>${text}</p></td>`).join("")}</tr>`;
    const real = (more = "") =>
      over.map((row) => cells(row, ' colspan="3"')).join("") +
      cells(["INSUFICIENTE", "SUFICIENTE/BIEN", "NOTABLE", "SOBRESALIENTE"], "") +
      cells(officialOf(code), "") +
      more;
    const answer = (htmlView: string) => {
      const [found, ...rest] = results([idevice({ htmlView })], { codes: [code], nodes });
      expect(rest).toEqual([]);
      return [`${found!.status} ${found!.target}`, found!.message];
    };
    const merged = (text: string) => cells([text], ' colspan="4"');
    expect(answer(`<p>${title}</p><table>${real()}</table>`)[0]).toBe(`PASS crit:${code}`);
    expect(answer(`<table>${merged(title)}${real()}</table>`)[0]).toBe(`PASS crit:${code}`);
    for (const text of ["Puntualidad: se resta un punto por entregar tarde", "Se resta un punto si no participa"]) {
      const [status, message] = answer(`<p>${title}</p><table>${real(merged(text))}</table>`);
      expect(status).toBe(`REVIEW crit:${code}`);
      expect(message).toContain(`«${text}»`);
    }
  });

  const swapped = [officialOf(A)[1]!, officialOf(A)[0]!, ...officialOf(A).slice(2)];
  test.each<[string, Idevice]>([
    ["a level with the descriptor of another", rubric("Rúbrica", { x: swapped })],
    [
      "one word changed",
      rubric("Rúbrica", { x: officialOf(A).map((d) => d.replace("con facilidad", "con dificultad")) }),
    ],
    ["levels that are not the official ones", rubric("Rúbrica", { x: officialOf(A) }, ["A", "B", "C", "D"])],
    ["a level less", rubric("Rúbrica", { x: officialOf(A).slice(1) }, LEVELS.slice(1))],
    ["a row of its own", rubric("Rúbrica", { x: officialOf(A), y: MINE })],
    ["the official one of another criterion", rubric("Rúbrica", { x: officialOf(B) })],
    ["only a title that says so", rubric("Rúbrica LOMLOE Canarias", { x: MINE })],
  ])("%s is not", (_, tool) => {
    expect(only([tool])[0]).toBe(`REVIEW crit:${A}`);
  });
});

describe("a tool said to be official", () => {
  const mine = rubric("Rúbrica del paisaje", { Paisaje: MINE });
  test("and different is reviewed", () => {
    const [status, message] = only([LOMLOE_GUIDE, mine]);
    expect(status).toBe(`REVIEW crit:${A}`);
    expect(message).toBe("La rúbrica no coincide con la oficial del criterio. Título: «Rúbrica del paisaje».");
  });
  test("is not judged without the official one", () => {
    for (const given of [{ rubrics: null }, { codes: [OWN] }]) {
      const [status, message] = only([guide("Herramienta: rúbrica oficial."), mine], given);
      expect(status).toBe(`UNKNOWN crit:${given.codes?.[0] ?? A}`);
      expect(message).toContain("no se dispone de la oficial");
      expect(message).not.toContain("no coincide");
    }
  });
  test("only by who claims it", () => {
    for (const text of [
      "Herramienta: rúbrica LOMLOE Canarias del criterio",
      "Se usa la rúbrica oficial.",
      "No es un examen: es la rúbrica LOMLOE.",
      "La rúbrica del criterio es la oficial",
    ]) {
      expect([text, claimsOfficial(text)]).toEqual([text, true]);
    }
    for (const text of [
      "No es la rúbrica oficial.",
      "Rúbrica basada en la rúbrica oficial",
      "Una adaptación de la rúbrica LOMLOE",
      "Rúbrica LOMLOE adaptada al grupo",
      "Rúbrica propia. Currículo LOMLOE",
      "La rúbrica y el currículo LOMLOE",
      "Un ejemplo con descriptores sintéticos.",
      "Puedes consultar las rúbricas oficiales de la Consejería en su web.",
      "Rúbrica propia, distinta de la rúbrica LOMLOE.",
      "Esta rúbrica sustituye a la rúbrica oficial.",
      "La rúbrica está alineada con la LOMLOE.",
      "Lista que concreta la rúbrica oficial",
    ]) {
      expect([text, claimsOfficial(text)]).toEqual([text, false]);
    }
    expect(only([guide("No es la rúbrica oficial."), mine])[1]).toStartWith("Es una herramienta propia");
  });
  test("with the official text in another layout is not said to differ", () => {
    const [low, pass, good, best] = officialOf(A) as [string, string, string, string];
    for (const html of [
      table(["Criterio", ...LEVELS, "Peso"], ["6.1", low, pass, good, best, "20 %"]),
      `<p>Rúbrica</p>${table(["Nivel", "Descriptor"], ...LEVELS.map((level, n) => [level, officialOf(A)[n]!]))}`,
      table(["", "Insuficiente", "Suficiente", "Bien", "Notable", "Sobresaliente"], ["6.1", low, "a", "b", good, best]),
    ]) {
      for (const idevices of [[LOMLOE_GUIDE, idevice({ htmlView: html })], [idevice({ htmlView: html })]]) {
        const [status, message] = only(idevices);
        expect([html, status]).toEqual([html, `REVIEW crit:${A}`]);
        expect(message).toStartWith("Tiene descriptores de la rúbrica oficial, pero está dispuesta de otra forma");
        expect(message).not.toContain("no coincide");
      }
    }
    // With other text, it does differ, whatever its layout.
    const other = idevice({ htmlView: table(["", "Mejorable", "Bien", "Excelente"], ["Paisaje", ...MINE.slice(1)]) });
    expect(only([LOMLOE_GUIDE, other])[1]).toStartWith("La rúbrica no coincide con la oficial");
  });
  test("is the one that is, and not another beside it", () => {
    const official = rubric("Rúbrica del criterio", OFFICIAL_ROW);
    for (const text of [LOMLOE_GUIDE, guide("Herramienta: rúbrica LOMLOE Canarias.")]) {
      const [first, second] = results([text, official, mine]);
      expect([first!.status, second!.status]).toEqual(["PASS", "REVIEW"]);
      expect(second!.message).toStartWith("Es una herramienta propia");
    }
  });
});

describe("aspects that are not in the criterion", () => {
  test("are quoted from their row", () => {
    const [status, message] = only([
      rubric("Rúbrica", { Paisaje: MINE, "Puntualidad en la entrega": ["Tarde", "a", "b", "A tiempo"] }),
    ]);
    expect(status).toBe(`REVIEW crit:${A}`);
    expect(message).toBe(
      "La herramienta valora aspectos que no están en el criterio: «Puntualidad en la entrega». Título: «Rúbrica».",
    );
  });
  test("and a false official rubric are one result that says both", () => {
    const [, message] = only([LOMLOE_GUIDE, rubric("Rúbrica", { Paisaje: MINE, Limpieza: ["a", "b", "c", "d"] })]);
    expect(message).toContain("no coincide con la oficial");
    expect(message).toContain("«Limpieza»");
  });
  test("beside the official rows, take the PASS away", () => {
    expect(only([rubric("Rúbrica", { Puntualidad: officialOf(A) })])[0]).toStartWith("REVIEW");
  });
  test("are looked for in every cell, and not only in the rows", () => {
    const late = "Puntualidad: se resta un punto por entregar tarde";
    for (const html of [
      table(LEVELS, officialOf(A), [late]),
      table([late], LEVELS, officialOf(A)),
      table([late, "x"], ["", ...LEVELS], ["Paisaje", ...MINE]),
      table(["", ...LEVELS], ["Paisaje", ...MINE], [late]),
      table([late, ...LEVELS], ["Paisaje", ...MINE]),
      `<h3>Rúbrica del trabajo</h3>${table([late, "mal", "bien"], ["Paisaje", "c", "d"])}`,
    ]) {
      const [status, message] = only([idevice({ htmlView: html })]);
      expect([html, status]).toEqual([html, `REVIEW crit:${A}`]);
      expect(message).toContain(`«${late}»`);
    }
    const { categories, ...rest } = data("Rúbrica", OFFICIAL_ROW);
    const surplus = { ...rest, categories: [...categories, "Limpieza"] };
    expect(only([idevice({ type: "rubric", htmlView: payload(surplus) })])[1]).toContain("«Limpieza»");
  });
  test("orthography is unrelated only where the criterion does not mention it", () => {
    const tool = rubric("Rúbrica", { Texto: ["Tiene faltas de ortografía.", "Alguna.", "Pocas.", "Ninguna."] });
    expect(only([tool], { codes: [LANGUAGE] })[1]).toContain("No se han encontrado aspectos ajenos");
    expect(only([tool], { codes: [A] })[1]).toContain("«Tiene faltas de ortografía.»");
  });

  test.each<[Aspect, string[]]>([
    [
      "puntualidad",
      [
        "Puntualidad",
        "Entrega el trabajo a tiempo",
        "No entrega la tarea en el plazo fijado",
        "Fecha de entrega",
        "Puntual",
        "Es puntual",
        "Entrega tardía",
        "Respeta la fecha límite",
        "Llega tarde a clase",
        "Presenta el trabajo con retraso",
      ],
    ],
    [
      "limpieza",
      [
        "Orden y limpieza",
        "Limpieza del cuaderno",
        "Presenta con mucha limpieza.",
        "El cuaderno está limpio",
        "Trabajo aseado",
      ],
    ],
    ["letra", ["Buena letra", "La letra es muy clara", "Caligrafía", "Letra"]],
    [
      "presentacion",
      ["Presentación", "2. Presentación del trabajo (10 %)", "Cuida la presentación", "Orden, presentación"],
    ],
    [
      "comportamiento",
      ["Comportamiento", "Buen comportamiento en la salida", "Se comporta correctamente", "Comportamiento respetuoso"],
    ],
    [
      "actitud",
      [
        "Actitud",
        "Muestra una actitud positiva",
        "Actitud y trabajo en equipo",
        "Actitud ante el trabajo",
        "Actitud respetuosa",
        "Actitud positiva hacia la materia",
      ],
    ],
    ["asistencia", ["Asistencia", "Asiste a todas las clases", "Asistencia y participación", "Asiste regularmente"]],
    [
      "trabajo diario",
      [
        "Trabajo diario",
        "Entrega de tareas",
        "Tareas entregadas",
        "Entrega todas las tareas",
        "Hace los deberes",
        "Deberes",
      ],
    ],
    ["ortografia", ["Ortografía", "Escribe sin faltas", "Pone las tildes", "Comete faltas"]],
  ])("%s", (aspect, all) => {
    for (const text of all) expect([text, unrelatedAspect(text, new Set())]).toEqual([text, aspect]);
    for (const text of all) expect([text, unrelatedAspect(text, new Set([aspect]))]).toEqual([text, null]);
  });

  test("words that look like one are not", () => {
    for (const text of [
      "Presentación oral",
      "Hace una buena presentación oral de sus conclusiones",
      "Presentación digital",
      "Presentación de resultados",
      "Actitud crítica",
      "Actitud científica ante los datos",
      "Limpieza de playas",
      "Limpieza y conservación de la playa",
      "Participa en una campaña de limpieza de la costa",
      "Escribe una carta",
      "Analiza la letra de la canción",
      "Asistencia sanitaria",
      "Tarea",
      "Resuelve la tarea con autonomía",
      "Reparte las tareas del equipo",
      "Conoce sus derechos y deberes",
      "Describe el trabajo diario de los romanos",
      "Describe el comportamiento de los materiales",
      "Comete algún error puntual",
      "Llega a conclusiones a tiempo real",
      "No se valora la presentación",
      "La ortografía no se tiene en cuenta.",
      "Presenta los hechos en la fecha en que ocurrieron",
      "Presenta las tareas de la tarde",
      "Llega a tiempo a la pelota",
      "Asiste a un grupo de personas mayores",
      "Buen comportamiento térmico",
      "Trabaja con limpieza en el laboratorio",
      "Aplica con limpieza el color",
      "Presentación ordenada de los argumentos",
      "Buena presentación y defensa de sus conclusiones",
      "Presentación del trabajo oral",
      "Muestra una actitud positiva hacia la conservación del entorno",
      "Actitud respetuosa con el medio natural",
      "",
    ]) {
      expect([text, unrelatedAspect(text, new Set())]).toEqual([text, null]);
    }
    expect(unrelatedAspect("No se valora la presentación, pero sí la puntualidad", new Set())).toBe("puntualidad");
    expect(unrelatedAspect("No es puntual: no entrega a tiempo", new Set())).toBe("puntualidad");
  });

  test("a criterion includes them by its text or its official descriptors", () => {
    const includes = (text: string, descriptors?: string[]) => [...aspectsOf(text, descriptors)];
    expect(includes("Expresar con fluidez y corrección textos sencillos")).toEqual(["ortografia"]);
    expect(includes("Mediar con adecuación y con aceptable corrección una o más lenguas")).toEqual(["ortografia"]);
    expect(includes("Aplicar las normas gramaticales")).toEqual(["ortografia"]);
    expect(includes("Valorar la corrección matemática y medidas de corrección a largo plazo")).toEqual([]);
    // Writing a text is writing it correctly (#77), whether or not the criterion says so.
    for (const writing of [
      "Organizar y redactar de forma guiada textos propios, sencillos, breves y comprensibles",
      "Revisar los textos propios de manera guiada para mejorar las destrezas de producción oral y escrita",
      "Producir, de forma guiada, palabras y frases breves y sencillas en textos orales, escritos y multimodales",
      "Producir, de manera guiada, textos individuales o colectivos con intención literaria",
      "Crear textos orales, escritos y multimodales con intención literaria",
      "Aplicar estrategias elementales en la elaboración de textos comprensibles",
      "Producir y evaluar discursos argumentativos, orales y escritos",
      "Aplicar los étimos grecolatinos en la elaboración de textos escritos, orales o multimodales",
    ]) {
      expect([writing, includes(writing)]).toEqual([writing, ["ortografia"]]);
    }
    for (const other of [
      "Producir textos orales y multimodales, planificando las diferentes fases de creación del texto",
      "Producir discursos argumentativos orales",
      "Elaborar y expresar oralmente textos sencillos",
      "Leer textos escritos y multimodales de manera silenciosa o en voz alta",
      "Elaborar interpretaciones personales a partir de la lectura autónoma de textos",
      "Desarrollar producciones individuales o grupales, a partir de textos escritos, orales o multimodales",
      "Exponer de forma oral, escrita o multimodal las conclusiones",
      "Reconocer las producciones plásticas utilizando textos escritos",
    ]) {
      expect([other, includes(other)]).toEqual([other, []]);
    }
    expect(includes("Adoptar una actitud crítica en la presentación de proyectos")).toEqual([
      "presentacion",
      "actitud",
    ]);
    expect(includes("Analizar", ["Analiza con una actitud positiva y cuida la presentación."])).toEqual([
      "presentacion",
      "actitud",
    ]);
  });
});

describe("which tools", () => {
  const PUNCTUAL = { Puntualidad: MINE };
  const formative = { learnerVisible: true, teacherOnly: false };
  test.each<[string, Idevice[]]>([
    ["a self-assessment list that learners see", [checklist("¿Qué sé hacer?", ["Puntualidad"], formative)]],
    ["a rubric that learners see", [rubric("Rúbrica", PUNCTUAL, LEVELS, formative)]],
    ["peer assessment in teacher mode", [rubric("Rúbrica de coevaluación", PUNCTUAL)]],
    ["a table of self-assessment", [rubric("Rúbrica", PUNCTUAL, LEVELS, { blockName: "Autoevaluación" })]],
    ["a rubric on a page of self-assessment", [rubric("Rúbrica", PUNCTUAL, LEVELS, { pageName: "Autoevaluación" })]],
    [
      "a table under a heading of self-assessment",
      [
        idevice({
          htmlView: `<h3>Autoevaluación del alumnado</h3>${table(["", "Mejorable", "Bien"], ["Limpieza", "", ""])}`,
        }),
      ],
    ],
    [
      "a table with a caption, under a heading of peer assessment",
      [
        idevice({
          htmlView: `<h3>Coevaluación</h3>${table(["", "Sí", "No"], ["Limpieza", "", ""]).replace("<thead>", "<caption>Lista de cotejo</caption><thead>")}`,
        }),
      ],
    ],
  ])("%s is formative: not read, and the note says it", (_, idevices) => {
    const [status, message] = only(idevices);
    expect(status).toBe("NOT_APPLICABLE null");
    expect(message).toEndWith(SELF_OR_PEER_NOTE);
  });

  test("none, when it is only named, recommended or the template's", () => {
    for (const idevices of [
      [LOMLOE_GUIDE],
      [rubric("Rúbrica", PUNCTUAL, LEVELS, { blockName: "Recomendaciones para el profesorado" })],
      [checklist("Lista", ["Sé ... (aprendizaje 1 del bloque)."])],
      [rubric("Rúbrica", PUNCTUAL, LEVELS, { teacherOnly: false })],
    ]) {
      const [status, message] = only(idevices);
      expect(status).toBe("NOT_APPLICABLE null");
      expect(message).not.toContain("autoevaluación");
    }
  });

  test("a page of assessment that also names self-assessment may have the teacher's", () => {
    const tool = rubric("Rúbrica", PUNCTUAL, LEVELS, { pageName: "Evaluación y autoevaluación" });
    expect(only([tool])[1]).toContain("«Puntualidad»");
  });

  test("a teacher's checklist is one", () => {
    const list = checklist("Lista de cotejo", ["Relaciona los elementos", "Entrega a tiempo"]);
    expect(only([list])[1]).toContain("«Entrega a tiempo»");
    // A guide that names the LOMLOE rubric does not speak of the list.
    expect(only([LOMLOE_GUIDE, checklist("Lista de cotejo", ["Relaciona"])])[1]).toStartWith(
      "Es una herramienta propia",
    );
  });

  const inGuide = { teacherOnly: false, learnerVisible: true };
  test("and the tables of the guide that name levels or a tool", () => {
    for (const html of [
      table(["Aspecto", "Excelente", "Bueno", "Regular"], ["Limpieza", "a", "b", "c"]),
      `<h3>Lista de cotejo</h3>${table(["Indicador", "Sí", "No"], ["Limpieza", "", ""])}`,
      `<h3>Rúbrica del cuaderno</h3>${table(["Aspecto", "4", "3"], ["Limpieza", "a", "b"])}`,
      table(["Limpieza"], ["Relaciona"]).replace("<thead>", "<caption>Lista de cotejo</caption><thead>"),
    ]) {
      expect([html, only([idevice({ htmlView: html, ...inGuide })])[1]]).toEqual([
        html,
        expect.stringContaining("«Limpieza»"),
      ]);
    }
  });
  const FREQUENCY = ["Nunca", "A veces", "Casi siempre", "Siempre"];
  const quoted = (html: string) => only([idevice({ htmlView: html, ...inGuide })], { codes: [B] });
  test("a row whose descriptors are names of levels is a row, not another header", () => {
    const [status, message] = quoted(
      `<p>Rúbrica LOMLOE Canarias del criterio ${B}</p>${table(["", ...LEVELS], ["Puntualidad en la entrega", ...FREQUENCY])}`,
    );
    expect(status).toBe(`REVIEW crit:${B}`);
    expect(message).toContain("no coincide con la oficial");
    expect(message).toContain("«Puntualidad en la entrega»");
    for (const html of [
      table(["Aspecto", ...LEVELS], ["Conceptos", ...FREQUENCY], ["Limpieza", ...FREQUENCY], ["Letra", ...FREQUENCY]),
      `<p>Lista de cotejo</p>${table(["Indicador", "Sí", "No"], ["Conceptos", "Sí", "No"], ["Limpieza", "No", "Sí"], ["Letra", "Sí", "No"])}`,
      `<p>Rúbrica</p>${table(["Aspecto", "4", "3", "2", "1"], ["Limpieza", ...FREQUENCY], ["Letra", ...FREQUENCY])}`,
    ]) {
      expect([html, quoted(html)[1]]).toEqual([html, expect.stringContaining("«Limpieza», «Letra»")]);
    }
  });
  test("a header may be repeated, with the same levels or, under an empty corner, with others", () => {
    const official = table(LEVELS, [...officialOf(A)], LEVELS, [...officialOf(B)]);
    expect(only([idevice({ htmlView: official })], { codes: [A, B] })[0]).toBe("PASS null");
    const others = table(
      ["", ...LEVELS],
      [A, ...officialOf(A)],
      ["", ...reversed],
      [B, ...[...officialOf(B)].reverse()],
    );
    expect(only([idevice({ htmlView: others })], { codes: [A, B] })[0]).toBe("PASS null");
  });
  test("one with no rows left cannot be read: it is not absent", () => {
    for (const html of [table(["Aspecto", ...LEVELS]), `<p>Rúbrica</p>${table(["Aspecto", "Valor"])}`]) {
      expect([html, quoted(html)[0]]).toEqual([html, "UNKNOWN null"]);
    }
    const formative = `<p>Rúbrica de coevaluación</p>${table(["Aspecto", ...LEVELS])}`;
    expect(quoted(formative)[0]).toBe("NOT_APPLICABLE null");
  });
  test("but not the other tables, nor those of a page for learners or hidden", () => {
    const levels = table(["Aspecto", "Excelente", "Bueno"], ["Limpieza", "a", "b"]);
    for (const changes of [
      { htmlView: table(["Sesión", "Tarea"], ["1", "Limpieza"]), ...inGuide },
      { htmlView: table(["Recurso", "Enlace"], ["Limpieza", "a"]), ...inGuide },
      { htmlView: `<p>Rúbrica</p>${table(["Instrumento", "Herramienta"], ["Limpieza", "Rúbrica"])}`, ...inGuide },
      { htmlView: table(["Actividad", "Básico", "Medio", "Avanzado"], ["Limpieza", "a", "b", "c"]) },
      { htmlView: table(["Material", "Sí", "No"], ["Limpieza", "x", ""]) },
      { htmlView: levels, ...inGuide, pageName: "Los volcanes" },
      { htmlView: `<div style="display:none">${levels}</div>`, ...inGuide },
    ]) {
      expect(only([idevice(changes)])[0]).toBe("NOT_APPLICABLE null");
    }
  });

  test("each has its result, and where it is", () => {
    const at = (ideviceId: string) => ({ ideviceId, pageId: "p", pageName: "Evaluación", blockId: ideviceId });
    const found = results(
      [rubric(`Rúbrica de ${A}`, OFFICIAL_ROW, LEVELS, at("a")), rubric(`Rúbrica de ${B}`, PUNCTUAL, LEVELS, at("b"))],
      { codes: [A, B] },
    );
    expect(found.map(({ status, target, evidence }) => [status, target, evidence])).toEqual([
      [
        "PASS",
        `crit:${A}`,
        [{ page_id: "p", page_name: "Evaluación", block_id: "a", idevice_id: "a", type: "rubric" }],
      ],
      [
        "REVIEW",
        `crit:${B}`,
        [{ page_id: "p", page_name: "Evaluación", block_id: "b", idevice_id: "b", type: "rubric" }],
      ],
    ]);
  });

  test("more than a report can hold are not all read, and it says so", () => {
    const found = results(Array.from({ length: 150 }, () => rubric("Rúbrica", { x: MINE })));
    expect(found).toHaveLength(101);
    expect(found.filter(({ status }) => status === "UNKNOWN")).toHaveLength(1);
  });
});

describe("the criterion of a tool", () => {
  const actitud = { Actitud: ["a", "b", "c", "d"] };
  test("is the one it names, the one the guide says, or the only one", () => {
    const codes = [A, B];
    const targetOf = (idevices: Idevice[]) => only(idevices, { codes })[0];
    expect(targetOf([rubric(`Rúbrica de ${B}`, { x: MINE })])).toEndWith(` crit:${B}`);
    expect(targetOf([rubric("Rúbrica", { x: MINE }, LEVELS, { blockName: B })])).toEndWith(` crit:${B}`);
    expect(targetOf([rubric("Rúbrica", { [B]: MINE })])).toEndWith(` crit:${B}`);
    expect(targetOf([guide(`Herramienta: rúbrica (${B})`), rubric("Rúbrica", { x: MINE })])).toEndWith(` crit:${B}`);
    // Copied without saying whose it is: its descriptors say it.
    expect(targetOf([rubric("Rúbrica", OFFICIAL_ROW)])).toBe(`PASS crit:${A}`);
  });
  test("when nothing says it, is ambiguous: no mismatch, and only what none of them includes", () => {
    const given = { codes: [A, B] };
    const [status, message] = only([guide("Herramienta: rúbrica LOMLOE."), rubric("Rúbrica", { x: MINE })], given);
    expect(status).toBe("REVIEW null");
    expect(message).toContain(`No consta a qué criterio corresponde (${B}, ${A})`);
    expect(message).not.toContain("no coincide");
    // B speaks of attitude, and A does not.
    expect(only([rubric("Rúbrica", actitud)], given)[1]).not.toContain("«Actitud»");
    expect(only([rubric("Rúbrica", { Limpieza: MINE })], given)[1]).toContain("«Limpieza»");
    expect(only([rubric(`Rúbrica de ${A}`, actitud)], given)[1]).toContain("«Actitud»");
  });
  test("is not a declared one when it names another", () => {
    for (const idevices of [
      [LOMLOE_GUIDE, rubric(`Rúbrica de ${OWN}`, { x: MINE })],
      [guide(`Herramienta: rúbrica oficial (${OWN})`), rubric("Rúbrica", { x: MINE })],
    ]) {
      const [status, message] = only(idevices);
      expect(status).toBe(`REVIEW crit:${OWN}`);
      expect(message).toStartWith(`Corresponde a un criterio que el recurso no declara (${OWN}).`);
      expect(message).not.toContain("no coincide");
    }
    // With a code that is not in the curriculum there is no text to compare with.
    const unknown = only([rubric("Rúbrica de X01CE1.1", { x: MINE })]);
    expect(unknown[0]).toBe("REVIEW crit:X01CE1.1");
    expect(unknown[1]).toContain("No se conoce el texto del criterio");
    // The claim is about that one, and not about the tool of A.
    const claim = guide(`Se usa la rúbrica oficial de ${OWN}.`);
    expect(only([claim, rubric(`Rúbrica de ${A}`, { x: MINE })])[1]).toStartWith("Es una herramienta propia");
  });
  test("is not the one of a different tool of the guide", () => {
    const given = { codes: [A, B] };
    const maqueta = rubric("Rúbrica de la maqueta", { x: MINE });
    const cuaderno = guide(`Herramienta: rúbrica LOMLOE del criterio y rúbrica del cuaderno (${A})`);
    const [status, message] = only([cuaderno, maqueta], given);
    expect(status).toBe("REVIEW null");
    expect(message).toContain("No consta a qué criterio corresponde");
    const both = [cuaderno, guide(`Herramienta: rúbrica de la maqueta (${B})`), maqueta];
    expect(only(both, given)[0]).toBe(`REVIEW crit:${B}`);
  });
  test("may be several, each with its rows", () => {
    const both = rubric(`Rúbrica de ${A} y ${B}`, { [A]: officialOf(A), [B]: officialOf(B) });
    expect(only([both], { codes: [A, B] })[0]).toBe("PASS null");
  });
  test("whose text is not known is not said to leave an aspect out", () => {
    const given = { codes: ["X01CE1.1"] };
    expect(only([rubric("Rúbrica", { x: MINE })], given)[0]).toBe("UNKNOWN crit:X01CE1.1");
    const [status, message] = only([rubric("Rúbrica", { Limpieza: MINE })], given);
    expect(status).toBe("REVIEW crit:X01CE1.1");
    expect(message).not.toContain("no están en el criterio");
    expect(only([rubric("Rúbrica", { x: MINE })], { codes: [] })[0]).toBe("UNKNOWN null");
  });
});

test("outside Canarias its official rubrics say nothing, and unrelated aspects still count", () => {
  const general = { glossary: "general" };
  for (const rows of [OFFICIAL_ROW, { x: MINE }]) {
    const [status, message] = only([LOMLOE_GUIDE, rubric("Tabla", rows)], general);
    expect(status).toBe(`REVIEW crit:${A}`);
    expect(message).not.toContain("oficial");
  }
  expect(only([rubric("Tabla", { Limpieza: MINE })], general)[1]).toStartWith("La rúbrica o lista de cotejo valora");
});

test("an OA has it only with assessment", () => {
  const tool = rubric("Rúbrica", { Puntualidad: MINE });
  expect(only([tool], { resourceType: "oa" })[0]).toBe("NOT_APPLICABLE null");
  expect(only([tool], { resourceType: "oa", includesEvaluation: true })[0]).toBe(`REVIEW crit:${A}`);
});

test("the levels of a rubric are not a weighting, and a percentage of an instrument is", () => {
  const maqueta = rubric("Rúbrica de la maqueta", { Paisaje: MINE }, ["4", "3", "2", "1"]);
  const weighting = (text: string) =>
    report([guide(text), maqueta]).results.find(({ rule }) => rule === "SA-007")!.status;
  expect(weighting("Instrumento: maqueta")).toBe("PASS");
  expect(weighting("Instrumento: maqueta: 40 %")).toBe("REVIEW");
  const cells = "<table><tr><th>Maqueta</th><td>40 %</td></tr></table>";
  expect(weighting(`Instrumento: maqueta</p>${cells}<p>Fin`)).toBe("REVIEW");
  // The data of a game, which eXeLearning may save as they are: «Puntuación» is one of its messages.
  const data = { typeGame: "Relaciona", cardsGame: [{ eText: "La maqueta" }], msgs: { msgScore: "Puntuación" } };
  const game = `<div class="relaciona-DataGame js-hidden">${JSON.stringify(data)}</div>`;
  expect(weighting(`Instrumento: maqueta</p>${game}<p>Fin`)).toBe("PASS");
  // «1.º ESO» in the instructions of a rubric, which eXeLearning saves encoded: «1%BA».
  expect(weighting(`Instrumento: maqueta</p><p>${escape("<p>Rúbrica de la maqueta de 1º ESO</p>")}`)).toBe("PASS");
});

test("a rubric is not text of an activity: neither a reflection nor content", () => {
  const { htmlView } = rubric("¿Qué he aprendido?", { "¿Qué has aprendido hoy?": MINE });
  expect(decodedBlocks(htmlView, { includeTitle: true })).toEqual([]);
  const { results: all } = report([
    idevice({ type: "rubric", pageName: "P", learnerVisible: true, teacherOnly: false, htmlView }),
  ]);
  expect(all.find(({ rule }) => rule === "SA-008")!.status).toBe("REVIEW");
});

test("a rubric with an odd shape is read as far as it can be, and one that cannot be read is unknown", () => {
  const broken = (value: unknown) => only([idevice({ type: "rubric", htmlView: payload(value) })]);
  const table = {
    categories: [null, 5, {}, "Limpieza"],
    scores: [{}, null],
    descriptions: [null, 3, [null, 4, "x"], [{}]],
  };
  expect(broken({ table })[1]).toContain("«Limpieza»");
  for (const value of [
    {},
    [],
    null,
    { table: 5 },
    { table: { categories: {}, scores: [], descriptions: [] } },
    { categories: [], scores: [], descriptions: [] },
    { typeGame: "Rubric" },
  ]) {
    expect([value, broken(value)[0]]).toEqual([value, "UNKNOWN null"]);
  }
  expect(only([idevice({ type: "rubric" })])[0]).toBe("UNKNOWN null");
  expect(only([idevice({ type: "rubric", htmlView: "<table><tr><td>Limpieza</td><td>x</td></tr></table>" })])[0]).toBe(
    "UNKNOWN null",
  );
  // Only a rubric is saved without the key; and it has a limit.
  expect(gameData(escape('{"typeGame":"x","text":"a"}'))).toBeNull();
  const long = { ...data("T", {}), x: "a".repeat(1_000_000) };
  expect(gameData(escape(JSON.stringify(long)))).toBeNull();
  expect(gameData(escape(JSON.stringify({ ...long, x: "a".repeat(100_000) })))).not.toBeNull();
});

test("the tables of an HTML fragment, with what is over them", () => {
  const html =
    "<p>Uno</p><h2>Título</h2><table><caption>Pie</caption><tr><th>a<br>b</th><td></td></tr>" +
    "<tr><td><p>c</p><table><tr><td>d</td></tr></table></td></tr></table><table><td>e</table><table></table>";
  expect(tables(html)).toEqual([
    { heading: "Título", section: "Título", caption: "Pie", rows: [["a b", ""], ["c d"]] },
    { heading: "", section: "", caption: "", rows: [["e"]] },
  ]);
  expect(tables(null)).toEqual([]);
});

test("long untrusted texts take linear time", () => {
  const dashes = `a${"-".repeat(100_000)}a`;
  const words = "rubrica entrega cuida limpieza ".repeat(3000);
  const row = [dashes, words, dashes, words];
  const start = performance.now();
  results([guide(words), rubric("Rúbrica", { [dashes.slice(0, 20_000)]: row.map((text) => text.slice(0, 20_000)) })]);
  const cells = [LEVELS, row].map((all) => `<tr>${all.map((text) => `<td>${text}</td>`).join("")}</tr>`).join("");
  results([idevice({ htmlView: `<table>${cells}</table>` })]);
  expect(performance.now() - start).toBeLessThan(4000);
});

test("the guide is read once, and not for each tool", () => {
  const reads = (tools: number) => {
    let count = 0;
    const paragraph: [Idevice, string] = [idevice(), ""];
    Object.defineProperty(paragraph, 1, { get: () => (count++, "Se valora con una rúbrica.") });
    const idevices = Array.from({ length: tools }, () => rubric("Rúbrica", { x: MINE }));
    const context = { criteria: [A], nodes: curriculum.nodes, rubrics, glossary: "canarias", note: "" } as const;
    expect(checkTools({ sha256: "0", properties: {}, pages: [], idevices }, [paragraph], context)).toHaveLength(tools);
    return count;
  };
  expect([reads(1), reads(20)]).toEqual([1, 1]);
});

describe("the corpus", () => {
  let resource: Package;
  let pinned: Curriculum;
  beforeAll(async () => {
    const corpus = await loadCorpus();
    resource = await readPackage(await corpus.read("valid/oa-con-evaluacion.elpx"));
    pinned = await pinnedCurriculum();
  }, DOWNLOAD_TIMEOUT);
  test("a guide that says LOMLOE Canarias over a table of its own is reviewed", () => {
    const options = { resourceType: "oa", includesEvaluation: true };
    const answer = check(resource, pinned, options, rubrics);
    const [found, ...rest] = answer.results.filter(({ rule }) => rule === "SA-010");
    expect(rest).toEqual([]);
    expect([found!.status, found!.target]).toEqual(["REVIEW", `crit:${A}`]);
    expect(found!.message).toStartWith("La rúbrica no coincide con la oficial del criterio.");
    expect(found!.evidence.map(({ page_name, type }) => [page_name, type])).toEqual([["Evaluación", "rubric"]]);
    expect(reportErrors(answer)).toEqual([]);
    const without = check(resource, pinned, options).results.find(({ rule }) => rule === "SA-010")!;
    expect(without.status).toBe("UNKNOWN");
  });
});

describe("found in review", () => {
  const codes = [A, B];
  const both = rubric("Rúbrica", { [`${A}`]: officialOf(B), [`${B}`]: officialOf(A) });
  const own = "Comenta el paisaje.";
  const header = ["Aspecto", ...LEVELS];
  const cells = (texts: readonly string[]) => texts.map((text) => `<td>${text}</td>`).join("");

  test("a row that names a criterion is only compared with that one", () => {
    expect(only([both], { codes })[0]).toStartWith("REVIEW");
    const numbers = rubric("Rúbrica", { "Criterio 6.1": officialOf(B), "1.1. Analizar": officialOf(A) });
    expect(only([numbers], { codes })[0]).toStartWith("REVIEW");
    const right = rubric("Rúbrica", { "Criterio 6.1": officialOf(A), "1.1. Analizar": officialOf(B) });
    expect(only([right], { codes })[0]).toStartWith("PASS");
  });
  test("an aspect of the criterion of another row is unrelated", () => {
    const attitude = [...MINE.slice(1), "Muestra una actitud positiva en clase."];
    expect(only([rubric("Rúbrica", { [A]: attitude, [B]: MINE })], { codes })[1]).toContain("«Muestra una actitud");
    expect(only([rubric("Rúbrica", { [A]: MINE, [B]: attitude })], { codes })[1]).not.toContain("«Muestra una");
  });
  test("the heading counts with a line of instructions under it", () => {
    const under = (heading: string, head: readonly string[]) =>
      idevice({
        htmlView: `<h3>${heading}</h3><p>Marca lo que corresponda.</p>${table(head, ["Limpieza", own, own, own, own])}`,
      });
    expect(only([under("Autoevaluación", header)])[0]).toStartWith("NOT_APPLICABLE");
    const written = `<p>Autoevaluación</p>${table(header, ["Limpieza", own, own, own, own])}`;
    expect(only([idevice({ htmlView: written })])[0]).toStartWith("NOT_APPLICABLE");
    expect(only([under("Evaluación y autoevaluación", header)])[1]).toContain("«Limpieza»");
    expect(only([under("Rúbrica", ["", "4", "3", "2", "1"])])[1]).toContain("«Limpieza»");
    expect(only([under("Rúbrica LOMLOE Canarias", header)])[1]).toContain("no coincide");
  });
  test("an official rubric may have numbers over the names of its levels", () => {
    const html = table(["", "1", "2", "3", "4"], ["Criterio", ...LEVELS], ["6.1", ...officialOf(A)]);
    expect(only([idevice({ htmlView: html })])[0]).toStartWith("PASS");
  });
  test("a cell merged down is also of the next row", () => {
    const html = `<table><tr>${cells(["Criterio", "Indicador", ...LEVELS])}</tr><tr><td rowspan="2">Paisaje</td>${cells(["Uno", ...MINE])}</tr><tr>${cells(["Dos", ...MINE])}</tr></table>`;
    expect(tables(html)[0]!.rows.map((row) => row.slice(0, 3))).toEqual([
      ["Criterio", "Indicador", "Insuficiente"],
      ["Paisaje", "Uno", MINE[0]!],
      ["Paisaje", "Dos", MINE[0]!],
    ]);
  });
  test("another number or a weight beside the official descriptors is not the official rubric", () => {
    for (const [text, status] of [
      ["Criterio 1.1", "REVIEW"],
      ["40 %", "REVIEW"],
      ["Criterio 6.1", "PASS"],
      // As an official table has it.
      ["1.1 Valorar la importancia del paisaje como patrimonio natural", "PASS"],
    ] as const) {
      const html = table(header, [text], ["Criterio", ...officialOf(A)]);
      expect([text, only([idevice({ htmlView: html })])[0].split(" ")[0]]).toEqual([text, status]);
    }
  });
  test("a tool under a page of self-assessment is formative", () => {
    const page = (pageId: string, name: string, parentId: string | null) =>
      ({ pageId, name, parentId }) as unknown as Page;
    const pages = [page("p", "Autoevaluación", null), page("g", "Rúbrica", "p")];
    expect(only([rubric("Rúbrica", { Puntualidad: MINE }, LEVELS, { pageName: "Rúbrica" })], { pages })[0]).toStartWith(
      "NOT_APPLICABLE",
    );
  });
});
