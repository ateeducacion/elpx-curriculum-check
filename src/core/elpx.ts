/**
 * Safe, read-only ELPX reader.
 *
 * The package is untrusted: entry count and expanded sizes are bounded, unsafe entry paths and entity declarations are
 * refused, and only the structure needed by the checks is extracted. Its JSON is read with loadJson.
 */
import { ElpxError } from "./errors.ts";
import { decimal } from "./py.ts";
import { type Element, parseXml, walk } from "./xml.ts";
import { type Entry, listEntries, readEntry } from "./zip.ts";

export interface Limits {
  packageBytes: number;
  entries: number;
  xmlBytes: number;
}
export const LIMITS: Readonly<Limits> = {
  packageBytes: 512 * 1024 * 1024,
  entries: 10_000,
  xmlBytes: 64 * 1024 * 1024,
};

export interface Page {
  pageId: string;
  name: string;
  parentId: string;
  order: number | null;
  learnerVisible: boolean;
}

export interface Idevice {
  pageId: string;
  pageName: string;
  blockId: string;
  ideviceId: string;
  type: string;
  jsonProperties: string | null;
  learnerVisible: boolean;
  htmlView: string | null;
  blockName: string;
  teacherOnly: boolean;
}

export interface Package {
  sha256: string;
  idevices: Idevice[];
  properties: Record<string, string>;
  pages: Page[];
}

/** Throws ElpxError for a package it refuses. */
export async function readPackage(bytes: Uint8Array<ArrayBuffer>, limits: Readonly<Limits> = LIMITS): Promise<Package> {
  if (bytes.length > limits.packageBytes) {
    throw new ElpxError("PACKAGE_TOO_LARGE", `the package is larger than ${limits.packageBytes} bytes`);
  }
  const root = parse(await contentXml(bytes, limits, false));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const sha256 = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return { sha256, ...extract(root) };
}

async function contentXml(
  bytes: Uint8Array<ArrayBuffer>,
  limits: Limits,
  nested: boolean,
): Promise<Uint8Array<ArrayBuffer>> {
  const entries = listEntries(bytes, limits.entries);
  const unsafe = entries.find(({ name }) => isUnsafe(name));
  if (unsafe) throw new ElpxError("UNSAFE_PATH", `entry outside the package: ${quote(unsafe.name)}`);

  const [content, another] = entries.filter(({ name }) => name === "content.xml");
  // Which one is the project depends on the reader.
  if (another) throw new ElpxError("DUPLICATE_ENTRY", "more than one content.xml in the package");
  if (content) return readEntry(bytes, content, limits.xmlBytes);
  // A package downloaded as a folder ("Download ZIP"): one top-level directory.
  const [wrapped, ...others] = entries.filter(({ name }) => /^[^/]*\/content\.xml$/.test(name));
  if (wrapped && !others.length) {
    const folder = wrapped.name.slice(0, wrapped.name.indexOf("/") + 1);
    if (entries.every(({ name }) => name.startsWith(folder))) return readEntry(bytes, wrapped, limits.xmlBytes);
  }
  // A ZIP holding one .elpx: open the inner package, one level only.
  const inner: Entry[] = nested ? [] : entries.filter(({ name }) => name.toLowerCase().endsWith(".elpx"));
  if (inner.length > 1) throw new ElpxError("NESTED_PACKAGE_AMBIGUOUS", `${inner.length} nested packages`);
  if (inner[0]) return contentXml(await readEntry(bytes, inner[0], limits.packageBytes), limits, true);
  throw new ElpxError("CONTENT_XML_MISSING", "no content.xml in the package");
}

function isUnsafe(name: string): boolean {
  if (/^[/\\]|:/.test(name)) return true;
  let depth = 0;
  for (const part of name.split(/[/\\]/)) {
    if (part === "..") depth--;
    else if (part && part !== ".") depth++;
    if (depth < 0) return true;
  }
  return false;
}

const ESCAPES: Record<string, string> = { "\\": "\\\\", "\n": "\\n", "\r": "\\r", "\t": "\\t" };

/** The name between quotes with what cannot be printed escaped, as Python's repr. */
function quote(name: string): string {
  const mark = name.includes("'") && !name.includes('"') ? '"' : "'";
  const body = name.replace(/[\\\p{C}\p{Z}]|'/gu, (character) => {
    if (character === " ") return character;
    if (character === "'") return mark === "'" ? "\\'" : character;
    const known = ESCAPES[character];
    if (known) return known;
    const code = character.codePointAt(0)!.toString(16);
    if (code.length <= 2) return `\\x${code.padStart(2, "0")}`;
    return code.length <= 4 ? `\\u${code.padStart(4, "0")}` : `\\U${code.padStart(8, "0")}`;
  });
  return mark + body + mark;
}

function parse(xml: Uint8Array): Element {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(xml);
  } catch {
    throw new ElpxError("XML_MALFORMED", "content.xml is not UTF-8");
  }
  if (text.includes("\0")) throw new ElpxError("XML_MALFORMED", "content.xml contains NUL characters");
  if (text.includes("<!ENTITY")) throw new ElpxError("XML_ENTITY", "content.xml declares entities");
  const root = parseXml(xml, text);
  if (root.name !== "ode") throw new ElpxError("MISSING_ROOT", "the root of content.xml is not <ode>");
  return root;
}

function childText(element: Element, name: string): string | null {
  return element.children.find((child) => child.name === name)?.text ?? null;
}

type Properties = Map<string | null, string | null>;

/** The keys and values of an *Properties child, e.g. odeComponentsProperties. */
function propertiesOf(element: Element, container: string): Properties {
  const items = element.children.find((child) => child.name === container)?.children ?? [];
  return new Map(items.map((item) => [childText(item, "key"), childText(item, "value")]));
}

/** Whether a block or an iDevice is explicitly restricted to teacher mode. */
function isTeacherOnly(properties: Properties): boolean {
  return properties.get("teacherOnly") === "true" || properties.get("visibilityType") === "teacher";
}

/** Visibility of a block or an iDevice, as eXeLearning's exporter (IdeviceRenderer) decides it. */
function isShown(properties: Properties): boolean {
  return properties.get("visibility") !== "false" && !isTeacherOnly(properties);
}

function orderOf(nav: Element): number | null {
  return decimal(childText(nav, "odeNavStructureOrder") ?? "");
}

/** Pages learners see: a hidden page hides its subpages, the first page is always shown (PageRenderer). */
function visiblePages(navs: Element[]): Set<string | null> {
  const parents = new Map<string | null, string>();
  const hidden = new Set<string | null>();
  let first: { id: string | null; order: number } | null = null;
  for (const nav of navs) {
    const id = childText(nav, "odePageId");
    const parent = childText(nav, "odeParentPageId") ?? "";
    parents.set(id, parent);
    if (propertiesOf(nav, "odeNavStructureProperties").get("visibility") === "false") hidden.add(id);
    const order = orderOf(nav) ?? Infinity;
    if (!parent && (!first || order < first.order)) first = { id, order };
  }

  function isVisible(id: string | null): boolean {
    const seen = new Set<string | null>(); // a loop, not recursion: thousands of pages in a chain exhaust the stack
    for (let page = id; page !== first?.id;) {
      const parent = parents.get(page);
      // Pages whose parent is missing (or a cycle) are dropped on import.
      if (hidden.has(page) || seen.has(page) || parent === undefined) return false;
      if (!parent) return true;
      seen.add(page);
      page = parent;
    }
    return true;
  }

  return new Set([...parents.keys()].filter(isVisible));
}

function extract(root: Element): Omit<Package, "sha256"> {
  const properties = Object.fromEntries(
    [...propertiesOf(root, "odeProperties")].flatMap(([key, value]) => (key ? [[key, value ?? ""]] : [])),
  ) as Record<string, string>;
  const navs = [...walk(root)].filter(({ name }) => name === "odeNavStructure");
  const visible = visiblePages(navs);
  const pages: Page[] = [];
  const idevices: Idevice[] = [];
  for (const nav of navs) {
    const pageId = childText(nav, "odePageId") ?? "";
    const pageName = childText(nav, "pageName") ?? "";
    const pageShown = visible.has(pageId);
    pages.push({
      pageId,
      name: pageName,
      parentId: childText(nav, "odeParentPageId") ?? "",
      order: orderOf(nav),
      learnerVisible: pageShown,
    });
    for (const block of walk(nav)) {
      if (block.name !== "odePagStructure") continue;
      const blockProperties = propertiesOf(block, "odePagStructureProperties");
      const blockName = childText(block, "blockName") ?? "";
      for (const component of walk(block)) {
        if (component.name !== "odeComponent") continue;
        const own = propertiesOf(component, "odeComponentsProperties");
        idevices.push({
          pageId: childText(component, "odePageId") ?? "",
          pageName,
          blockId: childText(component, "odeBlockId") ?? "",
          ideviceId: childText(component, "odeIdeviceId") ?? "",
          type: childText(component, "odeIdeviceTypeName") ?? "",
          jsonProperties: childText(component, "jsonProperties"),
          learnerVisible: pageShown && isShown(blockProperties) && isShown(own),
          htmlView: childText(component, "htmlView"),
          blockName,
          teacherOnly: isTeacherOnly(blockProperties) || isTeacherOnly(own),
        });
      }
    }
  }
  return { idevices, properties, pages };
}
