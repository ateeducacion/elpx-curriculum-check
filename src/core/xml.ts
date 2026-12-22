/* eslint-disable no-misleading-character-class, no-control-regex -- they are the characters XML allows and forbids */
/**
 * A strict XML 1.0 parser with namespaces for content.xml. It checks that the document is well formed and keeps only
 * what the reader uses: local names and the text before the first child. No DTD, no entities but the five of XML, and
 * no recursion, so nesting cannot exhaust the stack.
 */
import { ElpxError } from "./errors.ts";

export interface Element {
  /** Without its prefix. */
  readonly name: string;
  readonly children: Element[];
  /** What comes before the first child, or null when there is nothing. */
  text: string | null;
}

const START =
  "A-Z_a-z\\u00C0-\\u00D6\\u00D8-\\u00F6\\u00F8-\\u02FF\\u0370-\\u037D\\u037F-\\u1FFF\\u200C\\u200D\\u2070-\\u218F" +
  "\\u2C00-\\u2FEF\\u3001-\\uD7FF\\uF900-\\uFDCF\\uFDF0-\\uFFFD";
const PART = `[${START}][${START}\\-.0-9\\u00B7\\u0300-\\u036F\\u203F\\u2040]*`;
const NAME = `(?:(${PART}):)?(${PART})`;
const S = "[ \\t\\n]";
const QUOTED = `(?:"[^"]*"|'[^']*')`;

const DECLARATION = new RegExp(
  `<\\?xml${S}+version${S}*=${S}*(["'])[\\w.\\-]+\\1` +
    `(?:${S}+encoding${S}*=${S}*(["'])([A-Za-z][\\w.\\-]*)\\2)?` +
    `(?:${S}+standalone${S}*=${S}*(["'])(?:yes|no)\\4)?${S}*\\?>`,
  "y",
);
const DOCTYPE = new RegExp(`<!DOCTYPE${S}+${NAME}(?:${S}+(?:SYSTEM|PUBLIC${S}+${QUOTED})${S}+${QUOTED})?${S}*>`, "y");
const INSTRUCTION = new RegExp(`<\\?(?!xml[ \\t\\n?])${PART}(?:${S}[^]*?)?\\?>`, "iy");
const SPACES = new RegExp(`${S}*`, "y");
const OPEN = new RegExp(`<${NAME}`, "y");
const ATTRIBUTE = new RegExp(`${S}+${NAME}${S}*=${S}*(?:"([^<"]*)"|'([^<']*)')`, "y");
const OPEN_END = new RegExp(`${S}*(/?)>`, "y");
const CLOSE = new RegExp(`</((?:${PART}:)?${PART})${S}*>`, "y");
const REFERENCE = /&(?:#([0-9]+)|#x([0-9a-fA-F]+)|(lt|gt|amp|quot|apos));|&/g;
const FORBIDDEN = /[\0-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/;
const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
const XML_NAMESPACE = "http://www.w3.org/XML/1998/namespace";

/** The encodings the declaration may name. The bytes are UTF-8 anyway: read as Latin-1, they give what they say. */
function decode(bytes: Uint8Array, text: string): string {
  DECLARATION.lastIndex = 0;
  const encoding = DECLARATION.exec(
    text
      .replace(/^\ufeff/, "")
      .slice(0, 1000)
      .replace(/\r\n?/g, "\n"),
  )?.[3]?.toLowerCase();
  if (encoding === undefined || encoding === "utf-8") return text;
  if (encoding === "us-ascii" && bytes.every((byte) => byte < 0x80)) return text;
  if (encoding === "iso-8859-1") {
    const pieces: string[] = [];
    for (let at = 0; at < bytes.length; at += 8192) pieces.push(String.fromCharCode(...bytes.subarray(at, at + 8192)));
    return pieces.join("");
  }
  throw new ElpxError("XML_MALFORMED", `encoding ${encoding} is not supported`);
}

/** The root element of the document whose bytes and UTF-8 text are given. */
export function parseXml(bytes: Uint8Array, utf8: string): Element {
  const source = decode(bytes, utf8)
    .replace(/^\ufeff/, "")
    .replace(/\r\n?/g, "\n");
  let at = 0;

  function fail(detail: string): never {
    throw new ElpxError("XML_MALFORMED", `${detail}: line ${source.slice(0, at).split("\n").length}`);
  }
  /** Moves past the pattern if it is here. */
  function match(pattern: RegExp): RegExpExecArray | null {
    pattern.lastIndex = at;
    const found = pattern.exec(source);
    if (found) at = pattern.lastIndex;
    return found;
  }
  function unescape(text: string): string {
    if (!text.includes("&")) return text;
    return text.replace(REFERENCE, (_, decimal?: string, hexadecimal?: string, name?: string) => {
      if (name) return ENTITIES[name]!;
      const point = decimal ? Number.parseInt(decimal, 10) : Number.parseInt(hexadecimal ?? "", 16);
      const valid = point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point < 0xe000);
      const character = valid ? String.fromCodePoint(point) : "\0";
      return FORBIDDEN.test(character) ? fail("undefined entity or invalid character reference") : character;
    });
  }
  /** Passes a comment or a processing instruction, if there is one here. */
  function passed(): boolean {
    if (source.startsWith("<!--", at)) {
      const end = source.indexOf("--", at + 4);
      if (end < 0 || source[end + 2] !== ">") fail("wrong comment");
      at = end + 3;
      return true;
    }
    if (!source.startsWith("<?", at)) return false;
    return match(INSTRUCTION) !== null || fail("wrong processing instruction");
  }
  function between(): void {
    do match(SPACES);
    while (passed());
  }

  // The prefixes in force, each with the namespaces it has had: the last one counts.
  const namespaces = new Map<string, string[]>([["xml", [XML_NAMESPACE]]]);
  const namespace = (prefix: string) => namespaces.get(prefix)?.at(-1) ?? fail(`unbound prefix ${prefix}`);

  /** The attributes only matter for being well formed. Returns the prefixes they declare. */
  function attributes(): string[] {
    const declared: string[] = [];
    const seen = new Set<string>();
    const prefixed: [string, string][] = [];
    for (let found = match(ATTRIBUTE); found; found = match(ATTRIBUTE)) {
      const [, prefix, name = "", double, single] = found;
      const value = unescape(double ?? single ?? "");
      const full = prefix ? `${prefix}:${name}` : name;
      if (seen.has(full)) fail(`duplicate attribute ${full}`);
      seen.add(full);
      if (prefix === "xmlns") {
        if (!value || name === "xmlns" || (name === "xml") !== (value === XML_NAMESPACE)) fail("wrong namespace");
        if (!namespaces.has(name)) namespaces.set(name, []);
        namespaces.get(name)!.push(value);
        declared.push(name);
      } else if (prefix) prefixed.push([prefix, name]);
    }
    for (const [prefix, name] of prefixed) {
      const expanded = `{${namespace(prefix)}}${name}`;
      if (seen.has(expanded)) fail(`duplicate attribute ${name}`);
      seen.add(expanded);
    }
    return declared;
  }

  const forbidden = source.search(FORBIDDEN);
  if (forbidden >= 0) {
    at = forbidden;
    fail("invalid character");
  }
  match(DECLARATION);
  between();
  if (match(DOCTYPE)) between();

  const open: { element: Element; tag: string; declared: string[]; text: string }[] = [];
  let root: Element | null = null;
  do {
    const parent = open.at(-1);
    const tag = match(OPEN);
    if (tag) {
      const [, prefix, name = ""] = tag;
      const element: Element = { name, children: [], text: null };
      const declared = attributes();
      if (prefix) namespace(prefix);
      const end = match(OPEN_END) ?? fail("wrong tag");
      if (parent) {
        if (!parent.element.children.length) parent.element.text = parent.text || null;
        parent.element.children.push(element);
      } else root = element;
      if (end[1]) for (const each of declared) namespaces.get(each)!.pop();
      else open.push({ element, tag: tag[0].slice(1), declared, text: "" });
      continue;
    }
    if (!parent) fail("no root element");
    if (source.startsWith("</", at)) {
      if (match(CLOSE)?.[1] !== parent.tag) fail("mismatched tag");
      if (!parent.element.children.length) parent.element.text = parent.text || null;
      for (const each of parent.declared) namespaces.get(each)!.pop();
      open.pop();
      continue;
    }
    if (passed()) continue;
    let text: string;
    if (source.startsWith("<![CDATA[", at)) {
      const end = source.indexOf("]]>", at);
      if (end < 0) fail("unclosed CDATA section");
      text = source.slice(at + 9, end);
      at = end + 3;
    } else {
      const end = source.indexOf("<", at);
      if (end < 0) fail("unclosed element");
      if (end === at) fail("wrong markup");
      const raw = source.slice(at, end);
      if (raw.includes("]]>")) fail("]]> in the text");
      text = unescape(raw);
      at = end;
    }
    if (!parent.element.children.length) parent.text += text;
  } while (open.length);
  between();
  if (at < source.length) fail("content after the root element");
  return root!;
}

/** The element and all it holds, in document order. */
export function* walk(element: Element): Generator<Element> {
  const pending = [element];
  for (let next = pending.pop(); next; next = pending.pop()) {
    yield next;
    for (let n = next.children.length - 1; n >= 0; n--) pending.push(next.children[n]!);
  }
}
