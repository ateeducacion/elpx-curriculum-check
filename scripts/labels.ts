/**
 * The evaluation set: how each mutation of evaluation/mutations.json changes a package that was read, and what the
 * checker gets right in the resources that teachers labelled (evaluation/resources.json).
 *
 *     bun scripts/labels.ts FOLDER
 *
 * FOLDER has their .elpx files, found by SHA-256: those that cannot be shared are never in the repository.
 */
import { join } from "node:path";
import type { Curriculum } from "../src/core/curriculum.ts";
import { type Idevice, LIMITS, type Package, readPackage, sha256 } from "../src/core/elpx.ts";
import { ElpxError } from "../src/core/errors.ts";
import { check, type Options } from "../src/core/rules/index.ts";
import { effectiveType, sections, TYPE_LABEL } from "../src/core/rules/type.ts";
import { pinnedCurriculum } from "../tests/corpus.ts";
import { labelErrors } from "./schemas.ts";

export interface Finding {
  rule: string;
  target: string | null;
  status: string;
}
export interface Mutation {
  /** Values of the declaration's JSON, and texts in one of its fields. */
  set?: { path: (string | number)[]; value: unknown }[];
  replace?: { field: string; old: string; new: string }[];
  /** iDevice types that go, or that learners stop seeing. */
  drop?: string[];
  hide?: string[];
  edit?: { page: string; old: string; new: string }[];
  add?: { page: string; html: string; teacher?: boolean }[];
}
export interface Label {
  id: string;
  split: "tuning" | "evaluation";
  source: { base: string; sha256: string; scope: string[] };
  scope?: string[];
  options?: Pick<Options, "resourceType" | "includesEvaluation" | "glossary">;
  mutation: Mutation;
  expected: Finding[];
  fixed?: Finding[];
}

export const TYPOLOGY = { oa: "OA sin evaluación", oa_with_evaluation: "OA con evaluación", sa: "SA" } as const;
export type Typology = keyof typeof TYPOLOGY;
export type Worked = "yes" | "partial" | "no";
/** What the teaching guide declares to assess a criterion; null when it does not say. */
export type Instrument = Record<"instrument" | "technique" | "tool", string | null>;
export interface WorkedAnswer {
  reviewer: string;
  worked: Worked;
  instruments?: Instrument[];
}
/** The answers of the two reviewers and, if they differ, that of who decides. */
export interface Agreed<Answer> {
  agreement: "unanimous" | "adjudicated";
  answers: Answer[];
  decision?: Answer;
}
export interface Criterion extends Agreed<WorkedAnswer> {
  code: string;
  worked: Worked;
  evidence?: { page_id?: string; idevice_id: string }[];
}
export interface ResourceLabel {
  id: string;
  split: "tuning" | "evaluation";
  source: {
    kind: "resource";
    sha256: string;
    license: string;
    redistributable: boolean;
    url?: string;
    /** Made up, for the tests: it never counts as teachers' data. */
    synthetic?: boolean;
  };
  scope?: string[];
  options?: Label["options"];
  resource_type: { value: Typology } & Agreed<{ reviewer: string; value: Typology }>;
  criteria: Criterion[];
  expected?: Finding[];
  reviewers: string[];
  notes?: string;
}

/** Edits a text where eXeLearning saves it: the HTML and its copy in jsonProperties, which the rules also read. */
function editText(idevice: Idevice, old: string, changed: string): Idevice {
  const replace = (text: string) => text.replaceAll(old, () => changed);
  const properties = idevice.jsonProperties;
  return {
    ...idevice,
    htmlView: replace(idevice.htmlView ?? ""),
    jsonProperties:
      properties &&
      JSON.stringify(
        JSON.parse(properties, (_, value: unknown) => (typeof value === "string" ? replace(value) : value)),
      ),
  };
}

type Json = Record<string | number, unknown>;

function editDeclaration(idevice: Idevice, { set = [], replace = [] }: Mutation): Idevice {
  const properties = JSON.parse(idevice.jsonProperties ?? "") as Json;
  for (const { path, value } of set) {
    const parent = path.slice(0, -1).reduce((target, key) => target[key] as Json, properties);
    parent[path.at(-1)!] = value;
  }
  for (const { field, old, new: changed } of replace) {
    properties[field] = String(properties[field]).replaceAll(old, () => changed);
  }
  return { ...idevice, jsonProperties: JSON.stringify(properties) };
}

/** The package as the mutation leaves it; the one given does not change. */
export function mutate(pkg: Package, mutation: Mutation): Package {
  const { drop = [], hide = [], edit = [], add = [] } = mutation;
  const idevices = pkg.idevices
    .filter(({ type }) => !drop.includes(type))
    .map((idevice) => (hide.includes(idevice.type) ? { ...idevice, learnerVisible: false } : idevice))
    .map((idevice) =>
      idevice.type === "lomloe" && (mutation.set || mutation.replace) ? editDeclaration(idevice, mutation) : idevice,
    );
  for (const { page, old, new: changed } of edit) {
    const found = idevices.filter(({ pageName, htmlView }) => pageName === page && htmlView?.includes(old));
    const [idevice] = found;
    if (!idevice || found.length > 1 || idevice.htmlView!.split(old).length !== 2) {
      throw new Error(`The text must appear once in «${page}»: ${old}`);
    }
    idevices[idevices.indexOf(idevice)] = editText(idevice, old, changed);
  }
  for (const [n, { page, html, teacher = false }] of add.entries()) {
    idevices.push({
      pageId: pkg.idevices.findLast(({ pageName }) => pageName === page)?.pageId ?? `added-page-${n}`,
      pageName: page,
      blockId: `added-${n}`,
      ideviceId: `added-${n}`,
      type: "text",
      jsonProperties: null,
      learnerVisible: !teacher,
      htmlView: html,
      blockName: "",
      teacherOnly: teacher,
    });
  }
  return { ...pkg, idevices };
}

/**
 * Observed agreement and Cohen's kappa for `worked`, before any decision. Kappa is of two given people, so each pair has
 * its own; it is null when chance alone would make them agree always.
 */
export function agreement(labels: readonly ResourceLabel[]) {
  const answers = labels.flatMap(({ criteria }) =>
    criteria.map((criterion) =>
      criterion.answers.toSorted((a, b) => Number(a.reviewer.slice(1)) - Number(b.reviewer.slice(1))),
    ),
  );
  const pairs = Object.groupBy(answers, (both) => both.map(({ reviewer }) => reviewer).join(" y "));
  return Object.entries(pairs).map(([pair, items = []]) => {
    const count = (who: 0 | 1, value: Worked) => items.filter((both) => both[who]!.worked === value).length;
    const same = items.filter(([a, b]) => a!.worked === b!.worked).length;
    const observed = same / items.length;
    const values = ["yes", "partial", "no"] as const;
    const chance = values.reduce((sum, value) => sum + count(0, value) * count(1, value), 0) / items.length ** 2;
    return { pair, criteria: items.length, same, kappa: chance === 1 ? null : (observed - chance) / (1 - chance) };
  });
}

const findingKey = ({ rule, target, status }: Finding) => `${rule} ${target ?? "(recurso)"} ${status}`;

/** What the checker says of a resource, next to what its label says. */
function compare(label: ResourceLabel, pkg: Package, curriculum: Curriculum) {
  const { value } = label.resource_type;
  const scope = label.scope ?? [];
  const { resourceType: found } = check(pkg, curriculum, { ...label.options, scope, resourceType: "auto" });
  const detected = effectiveType(found);
  const kind = value === "sa" ? "sa" : "oa";
  // The report does not say it when the type is detected: the rules read it from the sections.
  const evaluated = sections(pkg).has("evaluacion");
  const unsure = found.detected ? `; parece ${TYPE_LABEL[found.detected]}, con confianza baja` : "";
  const shown = detected
    ? `se detecta ${detected === "sa" ? TYPOLOGY.sa : TYPOLOGY[evaluated ? "oa_with_evaluation" : "oa"]}`
    : `no se detecta${unsure}`;
  // The rules are measured with the type teachers gave, so that a wrong detection does not count twice. But the rules
  // assess an OA with a section about it whatever is declared: if teachers see none, they are not compared.
  const comparable = !(value === "oa" && evaluated);
  const declared = { resourceType: kind, includesEvaluation: value === "oa_with_evaluation" };
  const { results } = check(pkg, curriculum, { ...label.options, ...declared, scope });
  const actual = new Set(results.map(findingKey));
  const reported = results.filter(({ status }) => status !== "PASS" && status !== "NOT_APPLICABLE").map(findingKey);
  const expected = comparable ? label.expected?.map(findingKey) : undefined;
  return {
    comparable,
    line: `${label.id}: ${TYPOLOGY[value]}; ${shown}.`,
    detected: detected !== null,
    typeHit: detected === kind,
    // Only an OA may or may not include assessment.
    evaluationHit: kind === "oa" && detected === "oa" ? evaluated === (value === "oa_with_evaluation") : null,
    hits: expected?.filter((each) => actual.has(each)) ?? [],
    missing: expected?.filter((each) => !actual.has(each)) ?? [],
    extra: expected ? [...new Set(reported)].filter((each) => !expected.includes(each)) : [],
  };
}

type Packages = ReadonlyMap<string, Package | ElpxError>;

function measureSplit(title: string, labels: readonly ResourceLabel[], packages: Packages, curriculum: Curriculum) {
  const measured = labels.flatMap((label) => {
    const pkg = packages.get(label.source.sha256);
    return pkg && !(pkg instanceof ElpxError) ? [{ label, ...compare(label, pkg, curriculum) }] : [];
  });
  if (!measured.length) return [];
  const evaluations = measured.flatMap(({ evaluationHit }) => evaluationHit ?? []);
  const compared = measured.filter(({ label, comparable }) => comparable && label.expected);
  const unlike = measured.filter(({ comparable }) => !comparable).map(({ label }) => label.id);
  const rest = measured.filter(({ label, comparable }) => comparable && !label.expected).map(({ label }) => label.id);
  const total = (key: "hits" | "missing" | "extra") => compared.reduce((sum, each) => sum + each[key].length, 0);
  return [
    `## ${title}`,
    ...measured.map(({ line }) => `- ${line}`),
    `- OA o SA: acierta ${measured.filter(({ typeHit }) => typeHit).length} de ${measured.length}; no detecta ${measured.filter(({ detected }) => !detected).length}.`,
    evaluations.length
      ? `- Evaluación incluida, en los OA detectados como OA: acierta ${evaluations.filter(Boolean).length} de ${evaluations.length}.`
      : "- Evaluación incluida: no hay ningún OA detectado como OA en el que medirla.",
    ...(compared.length
      ? [
          `- Reglas (recursos comparados: ${compared.length}): ${total("hits")} resultados esperados salen, ${total("missing")} faltan y ${total("extra")} salen sin esperarse.`,
        ]
      : []),
    ...compared.flatMap(({ label, missing, extra }) => [
      ...missing.map((each) => `  - ${label.id}: falta ${each}`),
      ...extra.map((each) => `  - ${label.id}: sobra ${each}`),
    ]),
    ...(unlike.length
      ? [
          `- El revisor ve un apartado de evaluación y los docentes no, así que sus reglas no se comparan: ${unlike.join(", ")}.`,
        ]
      : []),
    ...(rest.length ? [`- Sin resultados esperados, así que no se comparan: ${rest.join(", ")}.`] : []),
  ];
}

const decimals = (value: number) => value.toLocaleString("es", { maximumFractionDigits: 2 });

function measure(labels: readonly ResourceLabel[], packages: Packages, curriculum: Curriculum): string[] {
  const unmeasured = labels.flatMap(({ id, source }) => {
    const pkg = packages.get(source.sha256);
    if (!pkg) return [`- ${id}: ningún .elpx de la carpeta tiene su SHA-256.`];
    return pkg instanceof ElpxError ? [`- ${id}: no se puede leer (${pkg.message}).`] : [];
  });
  const { evaluation = [], tuning = [] } = Object.groupBy(labels, ({ split }) => split);
  return [
    `Recursos: ${labels.length}.`,
    ...(unmeasured.length ? ["## Sin medir", ...unmeasured] : []),
    "## Acuerdo entre revisores (¿lo trabaja?)",
    ...agreement(labels).map(({ pair, criteria, same, kappa }) => {
      const value = kappa === null ? "no se puede calcular: todas las respuestas son iguales" : decimals(kappa);
      return `- ${pair}: coinciden en ${same} de ${criteria} criterios; kappa de Cohen: ${value}.`;
    }),
    ...measureSplit("Reservados para evaluar", evaluation, packages, curriculum),
    ...measureSplit("De ajuste (no miden el acierto: se han podido usar para ajustar)", tuning, packages, curriculum),
  ];
}

/** Packages of the folder with one of those SHA-256, or why they cannot be read. */
async function readFolder(folder: string, wanted: ReadonlySet<string>): Promise<Packages> {
  const packages = new Map<string, Package | ElpxError>();
  for await (const name of new Bun.Glob("**/*.{elpx,ELPX}").scan(folder)) {
    const file = Bun.file(join(folder, name));
    if (file.size > LIMITS.packageBytes) continue; // the reader would refuse it
    const bytes = await file.bytes();
    const hash = await sha256(bytes);
    if (!wanted.has(hash)) continue;
    const read = await readPackage(bytes).catch((error: unknown) => {
      if (error instanceof ElpxError) return error;
      throw error;
    });
    packages.set(hash, read);
  }
  return packages;
}

export const RESOURCES = join(import.meta.dir, "../evaluation/resources.json");

/** What is wrong with the labels: what the schema says, and the contradictions it cannot express. */
export function labelProblems(labels: unknown): string[] {
  const errors = labelErrors(labels);
  if (errors.length) return errors;
  const all = labels as (Label | ResourceLabel)[];
  const resources = all.filter((label): label is ResourceLabel => "criteria" in label);
  const repeated = (values: string[]) => [...new Set(values.filter((each, n) => values.indexOf(each) !== n))];
  const problems = [
    ...repeated(all.map(({ id }) => id)).map((id) => `${id}: el id está repetido.`),
    ...repeated(resources.map(({ source }) => source.sha256)).map((hash) => {
      const same = resources.filter(({ source }) => source.sha256 === hash).map(({ id }) => id);
      return `${same.join(" y ")}: son el mismo .elpx.`;
    }),
  ];
  for (const { id, resource_type: type, criteria, reviewers } of resources) {
    problems.push(...repeated(criteria.map(({ code }) => code)).map((code) => `${id}: ${code} está repetido.`));
    for (const { code, answers } of criteria) {
      for (const { reviewer, worked, instruments = [] } of answers) {
        const own = type.answers.find((each) => each.reviewer === reviewer)?.value;
        const wrong = (message: string) => problems.push(`${id}: ${code}: ${reviewer} ${message}`);
        if (own === "oa" && instruments.length) wrong("anota instrumentos en un OA sin evaluación.");
        if (own && own !== "oa" && worked !== "no" && !instruments.length)
          wrong("no anota los instrumentos de la guía.");
      }
    }
    const decided = [
      { ...type, name: "tipología" },
      ...criteria.map(({ code, worked, answers, decision }) => ({
        ...{ name: code, value: worked, answers: answers.map(valueOf), decision: decision && valueOf(decision) },
      })),
    ];
    for (const { name, value, answers, decision } of decided) {
      const people = [...answers, ...(decision ? [decision] : [])].map(({ reviewer }) => reviewer);
      const wrong = (message: string) => problems.push(`${id}: ${name}: ${message}`);
      if (repeated(people).length) wrong("una misma persona responde dos veces.");
      if (!people.every((each) => reviewers.includes(each))) wrong("responde alguien que no está en reviewers.");
      // The schema asks for a decision in what is adjudicated, and only there.
      if ((answers[0]!.value === answers[1]!.value) === Boolean(decision)) {
        wrong("agreement no corresponde a las dos respuestas.");
      }
      if (value !== (decision ?? answers[0]!).value) wrong("el valor final no es el acordado ni el decidido.");
    }
  }
  return problems;
}
const valueOf = ({ reviewer, worked }: WorkedAnswer) => ({ reviewer, value: worked });

/** The labels of the file; none when it does not exist yet. */
export async function readLabels(path: string): Promise<ResourceLabel[]> {
  const file = Bun.file(path);
  const labels: unknown = (await file.exists()) ? await file.json() : [];
  const errors = labelProblems(labels);
  if (errors.length) throw new Error(`${path} no es válido: ${errors.join("; ")}`);
  return labels as ResourceLabel[];
}

/** Text for a terminal, which would obey the control characters of a package or a sheet. */
export const printable = (lines: string[]) => lines.map((line) => line.replace(/\p{Cc}/gu, " ")).join("\n");

/** The exit code. */
export async function main(args: string[], write: (text: string) => void, path = RESOURCES): Promise<number> {
  const print = (...lines: string[]) => write(printable(lines));
  const [folder, ...others] = args;
  if (!folder || others.length) {
    print("Uso: bun scripts/labels.ts CARPETA");
    return 2;
  }
  try {
    const labels = await readLabels(path);
    const [teachers, synthetic] = [false, true].map((made) =>
      labels.filter(({ source }) => (source.synthetic ?? false) === made),
    ) as [ResourceLabel[], ResourceLabel[]];
    if (!teachers.length) print("Todavía no hay recursos etiquetados por docentes: no hay nada que medir.");
    if (!labels.length) return 0;
    const packages = await readFolder(folder, new Set(labels.map(({ source }) => source.sha256)));
    const curriculum = await pinnedCurriculum();
    if (teachers.length) print("# Recursos etiquetados por docentes", ...measure(teachers, packages, curriculum));
    if (synthetic.length) {
      print("# Recursos sintéticos: no son datos docentes", ...measure(synthetic, packages, curriculum));
    }
    return 0;
  } catch (error) {
    print(`Error: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2), console.log);
