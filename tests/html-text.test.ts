import { expect, test } from "bun:test";
import { plainText, textBlocks } from "../src/core/html-text.ts";

test("each paragraph, heading, cell or line is a unit, with its spaces collapsed", () => {
  expect(textBlocks("<h1>Uno</h1><p> dos \n <b>tres</b></p><table><tr><td>4<td>5</table>")).toEqual([
    "Uno",
    "dos tres",
    "4",
    "5",
  ]);
  expect(textBlocks("<svg><text>a<tspan>b</tspan></text></svg>")).toEqual(["a", "b"]);
  expect(textBlocks(null)).toEqual([]);
});

test("a line break is a space, or a limit when the caller asks", () => {
  expect(textBlocks("<p>a<br>b<br/>c</p>")).toEqual(["a b c"]);
  expect(textBlocks("<p>a<br>b<br/>c</p>", { splitBreaks: true })).toEqual(["a", "b", "c"]);
});

test("scripts, styles, templates and comments are not text, closed or not", () => {
  expect(
    plainText("a<script>if (1<2) x('</p>')</script>b<style>p{}</style><template><p>no</p></template><!-- no -->c"),
  ).toBe("ab c");
  expect(plainText("a<script>no <p>no")).toBe("a");
  expect(plainText("a<!-- no <p>no")).toBe("a");
});

test("references are decoded once, and what looks like a tag after it stays text", () => {
  expect(plainText("&aacute;&nbsp;&amp;lt; &lt;b&gt; &#241; &amp x")).toBe("á &lt; <b> ñ & x");
});

test("hidden elements are left out only when the caller asks", () => {
  const html =
    '<p>a</p><div style="color:red; DISPLAY : none"><p>b</p></div><p hidden>c</p><p aria-hidden="true">d</p><i style="visibility:hidden">e</i>f';
  expect(textBlocks(html)).toEqual(["a", "b", "c", "d", "ef"]);
  expect(textBlocks(html, { skipHidden: true })).toEqual(["a", "f"]);
});

test("a void element does not hide what follows, and closing an outer element closes what it holds", () => {
  expect(plainText("<img hidden>a", { skipHidden: true })).toBe("a");
  expect(plainText("<div><span hidden>no</div>sí", { skipHidden: true })).toBe("sí");
  expect(plainText("<div hidden>no</span></div>sí", { skipHidden: true })).toBe("sí");
});

test("a CDATA section is not text, and ends where it says", () => {
  expect(plainText("a<![CDATA[<script>no</script> > ]]>b<![CDATA[no]]>c")).toBe("abc");
  expect(plainText("a<![CDATA[no <p>no")).toBe("a");
  expect(plainText('<!--[CDATA[ no -->a<p title="<![CDATA[">b</p>')).toBe("a b");
});

test("a form field, a frame or plaintext hold no tags", () => {
  expect(plainText("<textarea><p>a &amp; b</p></textarea>c")).toBe("<p>a & b</p>c");
  expect(plainText("<iframe><p>a &amp; b</p></iframe>c")).toBe("<p>a &amp; b</p>c");
  expect(plainText("<plaintext>a</plaintext>")).toBe("a</plaintext>");
  expect(plainText("<title/>a<p>b</p>")).toBe("a b");
});

test("accepted differences with Python (docs/paridad.md): broken markup is read as a browser does", () => {
  expect(plainText("a&#x8;b")).toBe("a\bb"); // Python drops it
  expect(plainText('<p hidden="" style="a" style="display:none">a</p>', { skipHidden: true })).toBe("");
  expect(plainText('<p style="" style="display:none">a</p>', { skipHidden: true })).toBe("a"); // Python: the last one
  expect(plainText("a<!-->b-->")).toBe("ab-->"); // Python goes on to the next «-->»
});
