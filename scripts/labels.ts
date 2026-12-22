/** The mutations of evaluation/mutations.json: how each changes a package that was read. */
import type { Idevice, Package } from "../src/core/elpx.ts";
import type { Options } from "../src/core/rules/index.ts";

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
