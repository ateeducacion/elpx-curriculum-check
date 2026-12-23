/**
 * The labels of the resources that teachers reviewed, from the sheets they filled in (evaluation/plantilla-etiquetado.csv):
 *
 *     bun scripts/annotations.ts FOLDER SHEET.csv [SHEET.csv…]
 *
 * FOLDER has the .elpx files and recursos.json, with what teachers do not decide (see docs/evaluacion.md). It writes
 * evaluation/resources.json. A resource with something pending is not written, and with an error none is.
 */
import { basename, join } from "node:path";
import type { Curriculum } from "../src/core/curriculum.ts";
import { type Idevice, LIMITS, type Package, readPackage } from "../src/core/elpx.ts";
import { ElpxError } from "../src/core/errors.ts";
import { collapse, compareCodePoints, fold } from "../src/core/py.ts";
import { pinnedCurriculum } from "../tests/corpus.ts";
import {
  type Agreed,
  type Criterion,
  type Instrument,
  labelProblems,
  printable,
  readLabels,
  type ResourceLabel,
  RESOURCES,
  TYPOLOGY,
  type Typology,
  type Worked,
  type WorkedAnswer,
} from "./labels.ts";

export const COLUMNS = [
  "Recurso",
  "Licencia",
  "Tipología",
  "Criterio",
  "Revisor",
  "¿Lo trabaja?",
  "Página",
  "Actividad",
  "Instrumento",
  "Técnica",
  "Herramienta",
  "Comentarios",
] as const;
export type Row = Record<(typeof COLUMNS)[number], string> & { at: string };

/** An item of recursos.json: the maintainers' part of a label, and which file and rows it is. */
export type ResourceFile = Pick<ResourceLabel, "id" | "split" | "options" | "expected" | "notes"> &
  Omit<ResourceLabel["source"], "kind" | "sha256"> & {
    name: string;
    file: string;
    scope: string[];
    reviewers: string[];
  };

export const MAX_SHEET = 1024 * 1024;
const MAX_TEXT = 200;
const WORKED = { yes: "Sí", partial: "Parcialmente", no: "No" } as const;

const key = (text: string) => collapse(fold(text));
/** The key of a table whose text is that one, whatever its case and accents. */
const choose = <K extends string>(table: Record<K, string>, text: string) =>
  (Object.keys(table) as K[]).find((each) => key(table[each]) === key(text));

function parseCsv(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let at = 0; at < text.length; at++) {
    const character = text[at]!;
    if (quoted) {
      if (character !== '"') cell += character;
      else if (text[at + 1] === '"') cell += text[at++];
      else quoted = false;
    } else if (character === '"' && !cell) quoted = true;
    else if (character === delimiter || character === "\n") {
      row.push(cell);
      cell = "";
      if (character === "\n") {
        rows.push(row);
        row = [];
      }
    } else cell += character;
  }
  if (quoted) throw new Error("hay unas comillas sin cerrar");
  return [...rows, [...row, cell]];
}

/** Excel saves its plain CSV in the encoding of Windows. */
function decode(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** The rows with something in them. Spreadsheets choose the delimiter, so the header tells which one it is. */
export function readSheet(name: string, bytes: Uint8Array): Row[] {
  if (bytes.length > MAX_SHEET) throw new Error(`${name}: ocupa más de 1 MB.`);
  const text = decode(bytes).replaceAll("\r\n", "\n");
  const header = text.split("\n", 1)[0]!;
  const columnsOf = (delimiter: string) => header.split(delimiter).map((cell) => key(cell.replaceAll('"', "")));
  const delimiter = [";", ",", "\t"].find((each) => {
    const found = columnsOf(each).filter(Boolean);
    return found.length === COLUMNS.length && COLUMNS.every((column) => found.includes(key(column)));
  });
  if (!delimiter) {
    throw new Error(
      `${name}: no tiene las columnas de la plantilla. Guárdala como «CSV UTF-8», sin cambiar la cabecera.`,
    );
  }
  const columns = columnsOf(delimiter);
  let lines: string[][];
  try {
    lines = parseCsv(text, delimiter);
  } catch (error) {
    throw new Error(`${name}: ${(error as Error).message}.`, { cause: error });
  }
  return lines.flatMap((line, n) => {
    const cells = line.map(collapse);
    if (!n || !cells.some(Boolean)) return [];
    const at = `${name}, fila ${n + 1}`;
    if (cells.some((cell, column) => cell && !columns[column]))
      throw new Error(`${at}: tiene más celdas que columnas.`);
    const values = COLUMNS.map((column) => [column, cells[columns.indexOf(key(column))] ?? ""]);
    return [{ at, ...(Object.fromEntries(values) as Omit<Row, "at">) }];
  });
}

/**
 * The iDevice a teacher names, or why there is not exactly one. A block's title is all they see, and a block often has
 * several iDevices: «Título (2)» is the second with that title in the page, and «#2» the second of the page («(2)» too,
 * though a spreadsheet may take it for a number). What learners do not see has no number: only its id names it.
 */
function locate({ idevices }: Package, page: string, activity: string): Idevice | string {
  const byPageId = idevices.filter(({ pageId }) => pageId === page);
  // «?» has an empty key, as what has no name.
  const named = (name: string, given: string) => key(given) !== "" && key(name) === key(given);
  const inPage = byPageId.length ? byPageId : idevices.filter(({ pageName }) => named(pageName, page));
  if (!inPage.length) return `no hay ninguna página «${page}» con actividades en el .elpx.`;
  const byId = inPage.find(({ ideviceId }) => ideviceId === activity);
  if (byId) return byId;
  const pages = Object.values(Object.groupBy(inPage, ({ pageId }) => pageId)).map((all = []) =>
    all.filter(({ learnerVisible }) => learnerVisible),
  );
  const titled = (visible: Idevice[], title: string) => visible.filter(({ blockName }) => named(blockName, title));
  /** The iDevice with that turn and, if several blocks have the title, those of the block with that turn. */
  const inTurn = (visible: Idevice[], title: string, turn: number) => {
    const same = titled(visible, title);
    const blocks = [...new Set(same.map(({ blockId }) => blockId))];
    return same.filter((each, n) => n === turn - 1 || (blocks.length > 1 && each.blockId === blocks[turn - 1]));
  };
  const [, hash, brackets] = /^(?:#(\d+)|\((\d+)\))$/.exec(activity) ?? [];
  const [, title, turn] = /^(.+?) ?\((\d+)\)$/.exec(activity) ?? [];
  // A title may read like a number of another: both are candidates.
  const found = pages.flatMap((visible) => {
    const numbered = title
      ? inTurn(visible, title, Number(turn))
      : visible.filter((_, n) => n === Number(hash ?? brackets) - 1);
    return [...new Set([...titled(visible, activity), ...numbered])];
  });
  if (found.length === 1) return found[0]!;
  const nameOf = (idevice: Idevice) => {
    const { blockName, ideviceId, type, pageId, learnerVisible } = idevice;
    const visible = pages.find((all) => all.includes(idevice)) ?? [];
    const same = titled(visible, blockName);
    const untitled = learnerVisible ? `#${visible.indexOf(idevice) + 1}` : "sin título";
    const name = key(blockName) ? `${blockName}${same.length > 1 ? ` (${same.indexOf(idevice) + 1})` : ""}` : untitled;
    const where = pages.length > 1 ? `, página ${pageId}` : "";
    return `«${name}» (${learnerVisible ? "" : "oculta, "}${type}, ${ideviceId}${where})`;
  };
  const hidden = inPage.filter(({ learnerVisible }) => !learnerVisible);
  const names = (found.length ? found : [...pages.flat(), ...hidden]).slice(0, 30).map(nameOf).join(", ");
  return found.length
    ? `en la página «${page}» puede haber varias actividades «${activity}»; escribe el identificador de la que es: ${names}.`
    : `en la página «${page}» no hay ninguna actividad visible «${activity}»; tiene: ${names}.`;
}

type Evidence = NonNullable<Criterion["evidence"]>[number];
interface Notes {
  worked: Set<Worked>;
  /** They wrote a page or an activity, found or not. */
  located: boolean;
  evidence: Map<string, Evidence>;
  instruments: Map<string, Instrument>;
}
interface Review {
  types: Set<Typology>;
  criteria: Map<string, Notes>;
}

/** What a row says of the assessment, null if nothing, or what is wrong with it. */
function instrumentOf(row: Row): Instrument | string | null {
  const texts = [row.Instrumento, row.Técnica, row.Herramienta];
  if (!texts.some(Boolean)) return null;
  if (!texts.every(Boolean)) {
    return "rellena instrumento, técnica y herramienta; si la guía no declara alguno, escribe «no consta».";
  }
  // Nothing here runs it, but the text may end in a spreadsheet again.
  const formula = texts.find((text) => /^[=+\-@]/.test(text));
  if (formula) return `«${formula.slice(0, 40)}» parece una fórmula: escribe el texto sin el primer signo.`;
  if (texts.some((text) => text.length > MAX_TEXT)) return `cada texto puede tener ${MAX_TEXT} caracteres como mucho.`;
  const [instrument, technique, tool] = texts.map((text) => (key(text) === "no consta" ? null : text));
  return { instrument: instrument!, technique: technique!, tool: tool! };
}

/** What each person wrote about a resource, by pseudonym. */
function readReviews(rows: Row[], license: string, pkg: Package, { nodes }: Curriculum, errors: string[]) {
  const reviews = new Map<string, Review>();
  const compact = (text: string) => key(text).replace(/[^a-z0-9]/g, "");
  for (const row of rows) {
    const wrong = (message: string) => errors.push(`${row.at}: ${message}`);
    const reviewer = row.Revisor.toUpperCase();
    if (!/^R\d+$/.test(reviewer)) {
      wrong("«Revisor» tiene que ser un seudónimo como R1, nunca un nombre.");
      continue;
    }
    if (row.Licencia && compact(row.Licencia) !== compact(license)) {
      wrong(`la licencia «${row.Licencia}» no coincide con la de recursos.json (${license}).`);
    }
    const review: Review = reviews.get(reviewer) ?? { types: new Set(), criteria: new Map() };
    reviews.set(reviewer, review);
    const type = choose(TYPOLOGY, row.Tipología);
    if (type) review.types.add(type);
    else if (row.Tipología) wrong("«Tipología» tiene que ser OA sin evaluación, OA con evaluación o SA.");

    const code = row.Criterio.toUpperCase();
    if (!code) {
      const cells = [row["¿Lo trabaja?"], row.Página, row.Actividad, row.Instrumento, row.Técnica, row.Herramienta];
      if (cells.some(Boolean)) wrong("falta el criterio.");
      continue;
    }
    if (!nodes[`crit:${code}`]) {
      wrong(`el criterio «${row.Criterio}» no existe en el currículo fijado.`);
      continue;
    }
    const notes: Notes = review.criteria.get(code) ?? {
      ...{ worked: new Set(), located: false, evidence: new Map(), instruments: new Map() },
    };
    review.criteria.set(code, notes);
    const worked = choose(WORKED, row["¿Lo trabaja?"]);
    if (worked) notes.worked.add(worked);
    else if (row["¿Lo trabaja?"]) wrong("«¿Lo trabaja?» tiene que ser Sí, Parcialmente o No.");
    notes.located ||= Boolean(row.Página || row.Actividad);
    if (row.Página && row.Actividad) {
      const idevice = locate(pkg, row.Página, row.Actividad);
      if (typeof idevice === "string") wrong(idevice);
      else notes.evidence.set(idevice.ideviceId, { page_id: idevice.pageId, idevice_id: idevice.ideviceId });
    } else if (row.Página || row.Actividad) {
      wrong(
        "escribe la página y la actividad, o ninguna de las dos si no se puede señalar (y entonces, «Parcialmente»).",
      );
    }
    const instrument = instrumentOf(row);
    if (typeof instrument === "string") wrong(instrument);
    else if (instrument) notes.instruments.set(JSON.stringify(instrument), instrument);
  }
  return reviews;
}

interface Problems {
  errors: string[];
  pending: string[];
}

/** The answers of the two reviewers and, if they differ, of who decides; null while one is missing. */
function agree<Answer extends { reviewer: string }>(
  subject: string,
  [first, second]: (Answer | undefined)[],
  others: Answer[],
  say: (answer: Answer) => string,
  { errors, pending }: Problems,
): (Agreed<Answer> & { final: Answer }) | null {
  if (!first || !second) return null; // said once for all the criteria
  const [decision, ...more] = others;
  const answers = [first, second];
  const who = `${first.reviewer} y ${second.reviewer}`;
  if (say(first) === say(second)) {
    if (!decision) return { agreement: "unanimous", answers, final: first };
    errors.push(`${subject}: ${decision.reviewer} decide, pero ${who} coinciden.`);
  } else if (more.length) {
    errors.push(`${subject}: deciden varias personas (${others.map(({ reviewer }) => reviewer).join(", ")}).`);
  } else if (!decision) {
    const said = answers.map((answer) => `${answer.reviewer} dice ${say(answer)}`).join(" y ");
    pending.push(`${subject}: ${said}; falta que decida una tercera persona.`);
  } else return { agreement: "adjudicated", answers, decision, final: decision };
  return null;
}

/** The label of a resource, or null and why not. */
function labelOf(
  item: ResourceFile,
  rows: Row[],
  pkg: Package,
  curriculum: Curriculum,
  problems: Problems,
): ResourceLabel | null {
  const { name, file: _, license, redistributable, url, synthetic, reviewers, ...rest } = item;
  const { errors, pending } = problems;
  const before = errors.length + pending.length;
  const reviews = readReviews(rows, license, pkg, curriculum, errors);
  const people = [...new Set([...reviewers, ...[...reviews.keys()].sort()])];

  const types = new Map<string, { reviewer: string; value: Typology }>();
  for (const reviewer of people) {
    const [value, another] = reviews.get(reviewer)?.types ?? [];
    if (another) errors.push(`${name}: ${reviewer} da tipologías distintas.`);
    else if (value) types.set(reviewer, { reviewer, value });
    else if (reviewers.includes(reviewer)) pending.push(`${name}: falta la tipología de ${reviewer}.`);
  }

  const inScope = Object.values(curriculum.nodes).filter(
    ({ id, materia_curso: owner }) => id.startsWith("crit:") && item.scope.some((code) => owner === `asig:${code}`),
  );
  const labelled = [...reviews.values()].flatMap(({ criteria }) => [...criteria.keys()]);
  const codes = [...new Set([...inScope.map(({ id }) => id.slice("crit:".length)), ...labelled])].sort(
    compareCodePoints,
  );
  const answers = new Map<string, WorkedAnswer>();
  const answerOf = (reviewer: string, code: string) => answers.get(`${reviewer} ${code}`);
  const others = people.filter((reviewer) => !reviewers.includes(reviewer));
  const missing: string[] = [];
  for (const reviewer of people) {
    const [unanswered, undeclared]: [string[], string[]] = [[], []];
    const type = types.get(reviewer)?.value;
    for (const code of codes) {
      const notes = reviews.get(reviewer)?.criteria.get(code);
      const [worked, another] = notes?.worked ?? [];
      if (!notes || !worked) {
        if (notes || reviewers.includes(reviewer)) unanswered.push(code);
        continue;
      }
      const instruments = [...notes.instruments.values()];
      const says = `${name}: ${code}: ${reviewer} dice`;
      if (another) errors.push(`${name}: ${reviewer} da respuestas distintas en ${code}.`);
      else if (worked === "yes" && !notes.located) {
        errors.push(`${says} Sí sin señalar ninguna actividad: indícala o cambia la respuesta a «Parcialmente».`);
      } else if (worked === "no" && notes.located) errors.push(`${says} No, pero señala una actividad.`);
      if (type === "oa" && instruments.length) {
        errors.push(`${says} OA sin evaluación, pero anota un instrumento, una técnica o una herramienta.`);
      } else if (type && type !== "oa" && worked !== "no" && !instruments.length && reviewers.includes(reviewer)) {
        undeclared.push(code);
      }
      answers.set(`${reviewer} ${code}`, { reviewer, worked, ...(instruments.length ? { instruments } : {}) });
    }
    if (unanswered.length) missing.push(`${name}: ${reviewer} no ha respondido en ${unanswered.join(", ")}.`);
    if (undeclared.length) {
      missing.push(
        `${name}: ${reviewer} no ha anotado el instrumento, la técnica y la herramienta en ${undeclared.join(", ")} (o «no consta»).`,
      );
    }
  }

  const decided = <Answer>(find: (reviewer: string) => Answer | undefined) =>
    others.flatMap((each) => find(each) ?? []);
  const typeOf = (reviewer: string) => types.get(reviewer);
  const type = agree(
    `${name}: tipología`,
    reviewers.map(typeOf),
    decided(typeOf),
    ({ value }) => TYPOLOGY[value],
    problems,
  );
  pending.push(...missing);
  const criteria = codes.flatMap((code): Criterion[] => {
    const find = (reviewer: string) => answerOf(reviewer, code);
    const found = agree(
      `${name}: ${code}`,
      reviewers.map(find),
      decided(find),
      ({ worked }) => WORKED[worked],
      problems,
    );
    if (!found) return [];
    const { final, ...agreed } = found;
    // The activities of whoever gave the final answer.
    const supporters = [...agreed.answers, ...decided(find)].filter(({ worked }) => worked === final.worked);
    const evidence = new Map(
      supporters.flatMap(({ reviewer }) => [...reviews.get(reviewer)!.criteria.get(code)!.evidence]),
    );
    return [
      {
        ...{ code: `crit:${code}`, worked: final.worked, ...agreed },
        ...(evidence.size ? { evidence: [...evidence.values()] } : {}),
      },
    ];
  });
  if (!type || errors.length + pending.length > before) return null;
  const { final, ...agreed } = type;
  return {
    ...rest,
    source: {
      ...{ kind: "resource", sha256: pkg.sha256, license, redistributable },
      ...(url === undefined ? {} : { url }),
      ...(synthetic === undefined ? {} : { synthetic }),
    },
    resource_type: { value: final.value, ...agreed },
    criteria,
    reviewers: people,
  };
}

/** The labels of the complete resources, what is wrong and what is pending. With an error there is no label. */
export function convert(
  items: readonly ResourceFile[],
  rows: readonly Row[],
  packages: ReadonlyMap<string, Package | ElpxError>,
  curriculum: Curriculum,
) {
  const problems: Problems = { errors: [], pending: [] };
  const { errors, pending } = problems;
  const labels: ResourceLabel[] = [];
  const names = new Set<string>();
  const ids = new Set<string>();
  const packagesOf = new Map<string, string>();
  for (const item of items) {
    const { name, file, id, scope, reviewers } = item;
    const wrong = (message: string) => errors.push(`recursos.json, ${name ?? id}: ${message}`);
    if (typeof name !== "string" || typeof file !== "string") {
      wrong("falta name o file.");
      continue;
    }
    if (names.has(key(name)) || ids.has(id)) wrong("está repetido.");
    names.add(key(name));
    ids.add(id);
    if (!Array.isArray(reviewers) || reviewers.length !== 2 || new Set(reviewers).size !== 2) {
      wrong("reviewers tiene que tener dos revisores distintos.");
      continue;
    }
    if (!Array.isArray(scope) || !scope.length || !scope.every((code) => curriculum.nodes[`asig:${code}`])) {
      wrong("scope tiene que tener materias y cursos del currículo fijado, como SBIG01.");
      continue;
    }
    const pkg = packages.get(file);
    if (!pkg || pkg instanceof ElpxError) {
      wrong(`no se puede leer ${file}${pkg ? `: ${pkg.message}` : ""}.`);
      continue;
    }
    const same = packagesOf.get(pkg.sha256);
    if (same) {
      wrong(`${file} es el mismo .elpx que el de ${same}.`);
      continue;
    }
    packagesOf.set(pkg.sha256, id);
    const own = rows.filter(({ Recurso }) => key(Recurso) === key(name));
    if (!own.length) {
      pending.push(`${name}: no hay ninguna fila.`);
      continue;
    }
    const label = labelOf(item, own, pkg, curriculum, problems);
    if (!label) continue;
    for (const error of labelProblems([label])) wrong(error);
    labels.push(label);
  }
  for (const { at, Recurso } of rows) {
    if (!names.has(key(Recurso))) errors.push(`${at}: el recurso «${Recurso}» no está en recursos.json.`);
  }
  return { labels: errors.length ? [] : labels, errors, pending };
}

async function readFile(path: string): Promise<Package | ElpxError | null> {
  const file = Bun.file(path);
  if (!(await file.exists()) || file.size > LIMITS.packageBytes) return null;
  return readPackage(await file.bytes()).catch((error: unknown) => {
    if (error instanceof ElpxError) return error;
    throw error;
  });
}

/** The exit code. */
export async function main(args: string[], write: (text: string) => void, path = RESOURCES): Promise<number> {
  const print = (lines: string[]) => write(printable(lines));
  const [folder, ...sheets] = args;
  if (!folder || !sheets.length) {
    print(["Uso: bun scripts/annotations.ts CARPETA HOJA.csv [HOJA.csv…]"]);
    return 2;
  }
  try {
    const items = (await Bun.file(join(folder, "recursos.json")).json()) as ResourceFile[];
    if (!Array.isArray(items)) throw new Error("recursos.json tiene que ser una lista.");
    const rows: Row[] = [];
    for (const sheet of sheets) {
      const file = Bun.file(sheet);
      // One byte more than allowed is enough to refuse it.
      rows.push(...readSheet(basename(sheet), await file.slice(0, MAX_SHEET + 1).bytes()));
    }
    const packages = new Map<string, Package | ElpxError>();
    for (const { file } of items) {
      const pkg = typeof file === "string" ? await readFile(join(folder, file)) : null;
      if (pkg) packages.set(file, pkg);
    }
    const { labels, errors, pending } = convert(items, rows, packages, await pinnedCurriculum());
    const existing = await readLabels(path);
    for (const label of labels) {
      const { id, split } = label;
      const old = existing.find((each) => each.id === id);
      if (!old) continue;
      if (old.split !== split) errors.push(`${id}: ya está en ${old.split}: el split no se cambia.`);
      const [had, has] = [old, label].map((each) => ({ ...each, ...each.source })) as [object, object];
      const lost = (["expected", "notes", "options", "url"] as const).filter((each) => each in had && !(each in has));
      if (lost.length) {
        errors.push(`${id}: resources.json tiene ${lost.join(", ")} y recursos.json no: cópialo antes de repetir.`);
      }
    }
    const kept = existing.filter(({ id }) => !labels.some((label) => label.id === id));
    const all = [...kept, ...labels];
    errors.push(...labelProblems(all));
    if (errors.length) print(["## Errores", ...errors.map((each) => `- ${each}`)]);
    if (pending.length) print(["## Pendiente", ...pending.map((each) => `- ${each}`)]);
    if (errors.length || !labels.length) {
      print(["No se ha escrito ningún recurso."]);
      return errors.length ? 1 : 0;
    }
    await Bun.write(path, `${JSON.stringify(all, null, 2)}\n`);
    print([`Escrito: ${labels.map(({ id }) => id).join(", ")}.`]);
    return 0;
  } catch (error) {
    print([`Error: ${error instanceof Error ? error.message : String(error)}`]);
    return 1;
  }
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2), console.log);
