/**
 * Text of an HTML fragment that a reader can see, shared by the rules and the prompt.
 *
 * Scripts, styles, templates, comments and the data of a game are never text. Hidden elements can be left out when the
 * caller asks.
 */
import { type Token, Tokenizer, TokenizerMode } from "parse5";
import { collapse, rx, slice } from "./py.ts";

const SKIP = new Set(["script", "style", "template"]);
/** Elements that start a new unit of text: paragraphs, headings, list items, table cells, sections and SVG lines. */
const BLOCKS = new Set("p div li tr h1 h2 h3 h4 h5 h6 td th section blockquote figcaption text tspan".split(" "));
/** What ends a paragraph, besides <br>. */
const PARAGRAPHS = new Set("p li tr h1 h2 h3 h4 h5 h6 div td".split(" "));
const VOID = new Set("br img hr input meta link source track wbr area base col embed param".split(" "));
const RAW = new Set(["script", "style", "xmp", "iframe", "noembed", "noframes"]);
const RAW_WITH_REFERENCES = new Set(["textarea", "title"]);
const HIDDEN_STYLE = rx("display\\s*:\\s*none|visibility\\s*:\\s*hidden", "i");

export interface TagHandler {
  start?: (tag: string, attributes: ReadonlyMap<string, string>, selfClosing: boolean) => void;
  end?: (tag: string) => void;
  text?: (text: string) => void;
}

interface VisibleHandler {
  start: (tag: string, attributes: ReadonlyMap<string, string>) => void;
  end: (tag: string) => void;
  text: (text: string) => void;
}

/** Goes through the tags and text of a fragment without building a tree. */
export function scanHtml(markup: string, handler: TagHandler): void {
  for (let rest: string | null = markup; rest !== null;) rest = scanToCdata(rest, handler);
}

/**
 * Goes through the fragment as far as a CDATA section, and returns what follows it, or null at the end. For HTML it is
 * a comment that ends at its first «>»; Python, where the rules were written, ends it at its «]]>».
 */
function scanToCdata(markup: string, handler: TagHandler): string | null {
  let rest: string | null = null;
  const text = ({ chars }: Token.CharacterToken) => handler.text?.(chars);
  const tokenizer = new Tokenizer(
    { sourceCodeLocationInfo: true },
    {
      onStartTag({ tagName, attrs, selfClosing }) {
        handler.start?.(tagName, new Map(attrs.map(({ name, value }) => [name, value])), selfClosing);
        if (selfClosing) return;
        // Without a tree, it is for us to say that what follows is not markup.
        if (RAW.has(tagName)) tokenizer.state = TokenizerMode.RAWTEXT;
        else if (RAW_WITH_REFERENCES.has(tagName)) tokenizer.state = TokenizerMode.RCDATA;
        else if (tagName === "plaintext") tokenizer.state = TokenizerMode.PLAINTEXT;
      },
      onEndTag: ({ tagName }) => handler.end?.(tagName),
      onCharacter: text,
      onWhitespaceCharacter: text,
      onNullCharacter: text,
      onComment({ location }) {
        const start = location!.startOffset;
        if (!markup.startsWith("<![CDATA[", start)) return;
        const end = markup.indexOf("]]>", start);
        rest = end < 0 ? "" : markup.slice(end + 3);
        tokenizer.pause();
      },
      onDoctype() {},
      onEof() {},
    },
  );
  tokenizer.write(markup, true);
  return rest;
}

/** The element where eXeLearning saves the data of a game: «quext-DataGame», «relaciona-DataGame»... */
const isGameData = (attributes: ReadonlyMap<string, string>) => /-DataGame(?!\S)/.test(attributes.get("class") ?? "");

/** The data of each game of an HTML fragment, as eXeLearning reads them: the text of their element. */
export function gameTexts(markup: string | null): string[] {
  const found: string[] = [];
  let depth = 0;
  let element = "";
  const add = (text: string) => void (found[found.length - 1] += text);
  scanHtml(markup ?? "", {
    start(tag, attributes, selfClosing) {
      if (depth) {
        if (tag === element && !selfClosing) depth++;
        // The data may hold HTML: the words of two paragraphs stay apart.
        if (BLOCKS.has(tag) || tag === "br") add(" ");
      } else if (!selfClosing && isGameData(attributes)) {
        element = tag;
        depth = 1;
        found.push("");
      }
    },
    end(tag) {
      if (depth && tag === element) depth--;
    },
    text(text) {
      if (depth) add(text);
    },
  });
  return found;
}

export interface TextOptions {
  skipHidden?: boolean;
  /** One string per paragraph instead: what goes before the end of one, or before a <br>. */
  byParagraph?: boolean;
  /** Keeps each side of a <br> apart, for callers that classify line by line. */
  splitBreaks?: boolean;
}

/** Goes through what a reader can see: every tag, and the text outside scripts and hidden elements. */
function scanVisible(markup: string | null, skipHidden: boolean, handler: VisibleHandler): void {
  let skipping = 0;
  let hidden = 0;
  const open: { tag: string; hides: boolean }[] = [];
  scanHtml(markup ?? "", {
    start(tag, attributes, selfClosing) {
      handler.start(tag, attributes);
      if (selfClosing) return;
      if (SKIP.has(tag)) skipping++;
      if (VOID.has(tag)) return;
      const hides =
        isGameData(attributes) ||
        (skipHidden &&
          (attributes.has("hidden") ||
            attributes.get("aria-hidden") === "true" ||
            HIDDEN_STYLE.test(attributes.get("style") ?? "")));
      open.push({ tag, hides });
      if (hides) hidden++;
    },
    end(tag) {
      if (SKIP.has(tag)) skipping = Math.max(skipping - 1, 0);
      handler.end(tag);
      // The nearest open element with this tag, and the unclosed ones it holds.
      const index = open.findLastIndex((element) => element.tag === tag);
      if (index >= 0) for (const { hides } of open.splice(index)) if (hides) hidden--;
    },
    text(text) {
      if (!skipping && !hidden) handler.text(text);
    },
  });
}

/** Visible text of an HTML fragment, one string per paragraph, heading, cell or line. */
export function textBlocks(
  markup: string | null,
  { skipHidden = false, splitBreaks = false, byParagraph = false }: TextOptions = {},
): string[] {
  const blocks: string[] = [];
  let block = "";
  function next() {
    blocks.push(block);
    block = "";
  }
  scanVisible(markup, skipHidden, {
    start(tag) {
      if (tag === "br" || BLOCKS.has(tag)) block += " ";
      if (tag === "br" ? splitBreaks || byParagraph : BLOCKS.has(tag) && !byParagraph) next();
    },
    end(tag) {
      if (BLOCKS.has(tag)) block += " ";
      if ((byParagraph ? PARAGRAPHS : BLOCKS).has(tag)) next();
    },
    text(text) {
      block += text;
    },
  });
  next();
  return blocks.map(collapse).filter(Boolean);
}

export interface Table {
  /** The last text before it: often its title. */
  heading: string;
  /** The last real heading (h1 to h6) before it, if there is no other table between them. */
  section: string;
  caption: string;
  /** As written: an empty cell counts, and one merged across is one. The first ones, merged down, are in each row. */
  rows: string[][];
}

/** Only the first columns name the rows, and with a short text: a long one must not be copied to thousands of them. */
const MERGED_COLUMNS = 3;
const MERGED_LENGTH = 200;

/** The tables of an HTML fragment that a reader can see. One inside another is text of its cell. */
export function tables(markup: string | null): Table[] {
  const found: Table[] = [];
  let table: Table | null = null;
  let depth = 0;
  let text = "";
  let heading = "";
  let section = "";
  /** The cells merged down, by column: their text, and the first row without them. */
  let merged: { text: string; until: number }[] = [];
  let span = 1;
  /** Where the text goes when its cell, its caption or, outside a table, its paragraph ends. */
  let into: "cell" | "caption" | null = null;
  function flush() {
    const all = collapse(text);
    text = "";
    if (table && into === "cell") {
      const row = table.rows.at(-1) ?? table.rows[table.rows.push([]) - 1]!;
      const n = table.rows.length - 1;
      for (let above = merged[row.length]; above && above.until > n; above = merged[row.length]) row.push(above.text);
      if (span > 1 && row.length < MERGED_COLUMNS)
        merged[row.length] = { text: slice(all, MERGED_LENGTH), until: n + span };
      row.push(all);
    } else if (table && into === "caption") table.caption = all;
    else if (!table && all) heading = all;
    into = null;
  }
  scanVisible(markup, true, {
    start(tag, attributes) {
      if (tag === "table" && depth++ === 0) {
        flush();
        table = { heading, section, caption: "", rows: [] };
        heading = section = "";
        merged = [];
      } else if (depth === 1 && ["tr", "td", "th", "caption"].includes(tag)) {
        flush();
        if (tag === "tr") table?.rows.push([]);
        else into = tag === "caption" ? "caption" : "cell";
        span = Number(attributes.get("rowspan")) || 1;
      } else if (!depth && BLOCKS.has(tag)) flush();
      else text += BLOCKS.has(tag) || tag === "br" ? " " : "";
    },
    end(tag) {
      if (tag === "table" && depth && --depth === 0) {
        flush();
        if (table?.rows.some((row) => row.some(Boolean))) found.push(table);
        table = null;
      } else if (depth === 1 ? ["td", "th", "caption"].includes(tag) : !depth && BLOCKS.has(tag)) {
        flush();
        if (/^h[1-6]$/.test(tag)) section = heading;
      }
    },
    text(more) {
      text += more;
    },
  });
  return found;
}

/** Visible text of an HTML fragment as one string. */
export function plainText(markup: string | null, options: TextOptions = {}): string {
  return textBlocks(markup, options).join(" ");
}
