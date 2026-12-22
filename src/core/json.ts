/** Real resources nest their JSON 7 levels at most. */
export const MAX_JSON_DEPTH = 64;

/**
 * JSON from a package. SyntaxError when it is not JSON or nests deeper than the limit, which is measured before
 * anything recurses: whoever walks the result recurses too.
 */
export function loadJson(text: string): unknown {
  let depth = 0;
  let inString = false;
  for (let at = 0; at < text.length; at++) {
    const character = text[at];
    if (inString) {
      if (character === "\\") at++;
      else if (character === '"') inString = false;
    } else if (character === '"') inString = true;
    else if (character === "[" || character === "{") {
      if (++depth > MAX_JSON_DEPTH) throw new SyntaxError(`JSON nested deeper than ${MAX_JSON_DEPTH} levels`);
    } else if (character === "]" || character === "}") depth--;
  }
  return JSON.parse(text) as unknown;
}
