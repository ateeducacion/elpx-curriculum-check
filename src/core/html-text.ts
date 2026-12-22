/**
 * Text of an HTML fragment that a reader can see, shared by the rules and the prompt.
 *
 * Scripts, styles, templates and comments are never text. Hidden elements can be left out when the caller asks: the
 * encoded data of a game often lives in a hidden element, so callers that need it read the raw HTML too.
 */
import { type Token, Tokenizer, TokenizerMode } from "parse5";
import { collapse, rx } from "./py.ts";

const SKIP = new Set(["script", "style", "template"]);
/** Elements that start a new unit of text: paragraphs, headings, list items, table cells, sections and SVG lines. */
const BLOCKS = new Set("p div li tr h1 h2 h3 h4 h5 h6 td th section blockquote figcaption text tspan".split(" "));
const VOID = new Set("br img hr input meta link source track wbr area base col embed param".split(" "));
const RAW = new Set(["script", "style", "xmp", "iframe", "noembed", "noframes"]);
const RAW_WITH_REFERENCES = new Set(["textarea", "title"]);
const HIDDEN_STYLE = rx("display\\s*:\\s*none|visibility\\s*:\\s*hidden", "i");

export interface TagHandler {
  start?: (tag: string, attributes: ReadonlyMap<string, string>, selfClosing: boolean) => void;
  end?: (tag: string) => void;
  text?: (text: string) => void;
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

export interface TextOptions {
  skipHidden?: boolean;
  /** Keeps each side of a <br> apart, for callers that classify line by line. */
  splitBreaks?: boolean;
}

/** Visible text of an HTML fragment, one string per paragraph, heading, cell or line. */
export function textBlocks(
  markup: string | null,
  { skipHidden = false, splitBreaks = false }: TextOptions = {},
): string[] {
  const blocks: string[] = [];
  let block = "";
  let skipping = 0;
  let hidden = 0;
  const open: { tag: string; hides: boolean }[] = [];
  function next() {
    blocks.push(block);
    block = "";
  }
  scanHtml(markup ?? "", {
    start(tag, attributes, selfClosing) {
      if (tag === "br") {
        block += " ";
        if (splitBreaks) next();
        return;
      }
      if (BLOCKS.has(tag)) next();
      if (selfClosing) return;
      if (SKIP.has(tag)) skipping++;
      if (VOID.has(tag)) return;
      const hides =
        skipHidden &&
        (attributes.has("hidden") ||
          attributes.get("aria-hidden") === "true" ||
          HIDDEN_STYLE.test(attributes.get("style") ?? ""));
      open.push({ tag, hides });
      if (hides) hidden++;
    },
    end(tag) {
      if (SKIP.has(tag)) skipping = Math.max(skipping - 1, 0);
      else if (BLOCKS.has(tag)) next();
      // The nearest open element with this tag, and the unclosed ones it holds.
      const index = open.findLastIndex((element) => element.tag === tag);
      if (index >= 0) for (const { hides } of open.splice(index)) if (hides) hidden--;
    },
    text(text) {
      if (!skipping && !hidden) block += text;
    },
  });
  next();
  return blocks.map(collapse).filter(Boolean);
}

/** Visible text of an HTML fragment as one string. */
export function plainText(markup: string | null, options: TextOptions = {}): string {
  return textBlocks(markup, options).join(" ");
}
