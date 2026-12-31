import { beforeAll, describe, expect, test } from "bun:test";
import { crc32, deflateRawSync } from "node:zlib";
import { LIMITS, readPackage, type Limits } from "../src/core/elpx.ts";
import { ElpxError } from "../src/core/errors.ts";
import { type Corpus, DOWNLOAD_TIMEOUT, loadCorpus } from "./corpus.ts";
import { type Entry, zip } from "./zip.ts";

const CONTENT = `<?xml version="1.0" encoding="UTF-8"?>
<ode xmlns="http://www.intef.es/xsd/ode" version="2.0"><odeNavStructures/></ode>`;
const content = (xml: string | Uint8Array) => zip([{ name: "content.xml", data: xml }]);
const withPages = (...pages: string[]) =>
  CONTENT.replace("<odeNavStructures/>", () => `<odeNavStructures>${pages.join("")}</odeNavStructures>`);

/** The code of the refusal, or "read". */
async function code(bytes: Uint8Array<ArrayBuffer>, limits: Partial<Limits> = {}): Promise<string> {
  try {
    await readPackage(bytes, { ...LIMITS, ...limits });
    return "read";
  } catch (error) {
    if (error instanceof ElpxError) return error.code;
    throw error;
  }
}
const message = (bytes: Uint8Array<ArrayBuffer>) =>
  readPackage(bytes).then(
    () => "read",
    (error: Error) => error.message,
  );

type Properties = Record<string, string>;
function page(
  id: string,
  {
    parent = "",
    order = "1",
    page = {},
    block = {},
    idevice = {},
  }: { parent?: string; order?: string; page?: Properties; block?: Properties; idevice?: Properties } = {},
): string {
  const props = (tag: string, values: Properties) =>
    Object.entries(values)
      .map(([k, v]) => `<${tag}><key>${k}</key><value>${v}</value></${tag}>`)
      .join("");
  return (
    `<odeNavStructure><odePageId>${id}</odePageId><odeParentPageId>${parent}</odeParentPageId>` +
    `<pageName>${id}</pageName><odeNavStructureOrder>${order}</odeNavStructureOrder>` +
    `<odeNavStructureProperties>${props("odeNavStructureProperty", page)}</odeNavStructureProperties>` +
    `<odePagStructures><odePagStructure><odePageId>${id}</odePageId><odeBlockId>b-${id}</odeBlockId>` +
    `<odePagStructureProperties>${props("odePagStructureProperty", block)}</odePagStructureProperties>` +
    `<odeComponents><odeComponent><odePageId>${id}</odePageId><odeBlockId>b-${id}</odeBlockId>` +
    `<odeIdeviceId>i-${id}</odeIdeviceId><odeIdeviceTypeName>text</odeIdeviceTypeName>` +
    `<odeComponentsProperties>${props("odeComponentsProperty", idevice)}</odeComponentsProperties>` +
    "</odeComponent></odeComponents></odePagStructure></odePagStructures></odeNavStructure>"
  );
}
const visible = async (...pages: string[]) =>
  (await readPackage(content(withPages(...pages)))).idevices.filter((i) => i.learnerVisible).map((i) => i.ideviceId);

describe("ZIP", () => {
  test("a stored or deflated content.xml is read, also after other bytes and with a comment", async () => {
    for (const method of [0, 8]) expect(await code(zip([{ name: "content.xml", data: CONTENT, method }]))).toBe("read");
    expect(await code(zip([{ name: "content.xml", data: CONTENT }], { prefix: "#!/bin/sh\n", comment: "hola" }))).toBe(
      "read",
    );
  });

  test("a wrapping folder and one nested package are opened, one level only", async () => {
    expect(await code(zip([{ name: "curso/content.xml", data: CONTENT }, { name: "curso/a.txt" }]))).toBe("read");
    expect(await code(zip([{ name: "curso/content.xml", data: CONTENT }, { name: "a.txt" }]))).toBe(
      "CONTENT_XML_MISSING",
    );
    const inner: Entry = { name: "x.ELPX", data: content(CONTENT) };
    expect(await code(zip([inner]))).toBe("read");
    expect(await code(zip([inner, { ...inner, name: "y.elpx" }]))).toBe("NESTED_PACKAGE_AMBIGUOUS");
    expect(await code(zip([{ name: "z.elpx", data: zip([inner]) }]))).toBe("CONTENT_XML_MISSING");
  });

  test("what macOS adds to the ZIPs it makes is not a second folder nor a second package", async () => {
    const folder = [{ name: "curso/content.xml", data: CONTENT }, { name: "curso/a.txt" }];
    expect(await code(zip([...folder, { name: "__MACOSX/" }, { name: "__MACOSX/curso/._a.txt" }]))).toBe("read");
    const inner: Entry = { name: "x.elpx", data: content(CONTENT) };
    expect(await code(zip([inner, { name: "__MACOSX/._x.elpx" }]))).toBe("read");
    expect(await code(zip([inner, { name: "._x.elpx" }]))).toBe("read");
  });

  test("a path outside the package is refused, and quoted as Python does", async () => {
    for (const name of ["../a", "/a", "\\a", "a/../../b", "a\\..\\..\\b", "c:\\x"]) {
      expect(await code(zip([{ name: "content.xml", data: CONTENT }, { name }]))).toBe("UNSAFE_PATH");
    }
    expect(await code(zip([{ name: "content.xml", data: CONTENT }, { name: "a/../b" }, { name: "..a" }]))).toBe("read");
    expect(await message(zip([{ name: "../it's \n" }]))).toBe(`UNSAFE_PATH: entry outside the package: "../it's \\n"`);
    expect(await message(zip([{ name: "\\á" }]))).toBe("UNSAFE_PATH: entry outside the package: '\\\\á'");
  });

  test("two content.xml are ambiguous", async () => {
    const one: Entry = { name: "content.xml", data: CONTENT };
    expect(await code(zip([one, one]))).toBe("DUPLICATE_ENTRY");
    // A name ends at its first NUL.
    expect(await code(zip([one, { ...one, name: "content.xml\0.txt" }]))).toBe("DUPLICATE_ENTRY");
  });

  test("the limits: size of the package, entries and what an entry expands to", async () => {
    const entries = [{ name: "content.xml", data: CONTENT }, { name: "a" }, { name: "b" }, { name: "c" }];
    expect(await code(zip(entries), { entries: 3 })).toBe("PACKAGE_TOO_LARGE");
    expect(await code(zip(entries), { entries: 4 })).toBe("read");
    expect(await code(content(CONTENT), { packageBytes: 100 })).toBe("PACKAGE_TOO_LARGE");
    const bomb = CONTENT.replace("<odeNav", `${" ".repeat(100_000)}<odeNav`);
    expect(await code(content(bomb), { xmlBytes: 1000 })).toBe("PACKAGE_TOO_LARGE");
    expect(await code(content(CONTENT), { xmlBytes: CONTENT.length })).toBe("read");
    expect(await code(content(CONTENT), { xmlBytes: CONTENT.length - 1 })).toBe("PACKAGE_TOO_LARGE");
  });

  test("an entry that expands beyond the size it declares is refused without expanding it", async () => {
    const bomb = zip([{ name: "content.xml", data: "\0".repeat(200_000_000), size: 100 }]);
    const before = process.memoryUsage().rss;
    expect(await code(bomb)).toBe("ZIP_INVALID");
    expect(process.memoryUsage().rss - before).toBeLessThan(150_000_000);
  });

  test("a damaged archive is invalid, whatever part lies", async () => {
    const good: Entry = { name: "content.xml", data: CONTENT };
    const lies: Record<string, Uint8Array<ArrayBuffer>> = {
      empty: new Uint8Array(),
      "not a ZIP": new TextEncoder().encode("hola ".repeat(50)),
      CRC: zip([{ ...good, crc: 1 }]),
      encrypted: zip([{ ...good, flags: 0x801 }]),
      "strong encryption": zip([{ ...good, flags: 0x840 }]),
      "patched data": zip([{ ...good, flags: 0x820 }]),
      BZip2: zip([{ ...good, method: 12 }]),
      "another local name": zip([{ ...good, localName: "content.xmi" }]),
      "an offset beyond the end": zip([{ ...good, offset: 1_000_000 }]),
      "a name that is not UTF-8": zip([{ name: new Uint8Array([0xc3, 0x28]) }]),
      "a corrupt extra field": zip([{ ...good, extra: new Uint8Array([1, 0, 50, 0]) }]),
      "a zip64 field without its value": zip([{ ...good, offset: 0xffffffff, extra: new Uint8Array([1, 0, 0, 0]) }]),
      "a huge zip64 offset": zip([
        { ...good, offset: 0xffffffff, extra: new Uint8Array([1, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 128]) },
      ]),
      truncated: content(CONTENT).slice(0, -30),
      "a corrupt stream": content(CONTENT.repeat(20)).map((byte, n) => (n > 60 && n < 80 ? 0xff : byte)),
    };
    for (const [lie, bytes] of Object.entries(lies)) expect([lie, await code(bytes)]).toEqual([lie, "ZIP_INVALID"]);
    // The directory's offset, past the end of the file.
    const directory = content(CONTENT);
    new DataView(directory.buffer).setUint32(directory.length - 6, 2 ** 22, true);
    expect(await code(directory)).toBe("ZIP_INVALID");
  });

  test("a zip64 directory is followed, and refused when it lies", async () => {
    const entries = [{ name: "content.xml", data: CONTENT }];
    expect(await code(zip(entries, { zip64: {} }))).toBe("read");
    expect(await code(zip(entries, { zip64: {}, prefix: "hola" }))).toBe("read");
    for (const zip64 of [{ locator: 1e6 }, { locator: 3 }, { disks: 2 }, { offset: 1 }, { recordSize: 60 }]) {
      expect([zip64, await code(zip(entries, { zip64 }))]).toEqual([zip64, "ZIP_INVALID"]);
    }
  });

  test("the version needed is one byte: the next one is of another field", async () => {
    expect(await code(zip([{ name: "content.xml", data: CONTENT, version: 63 | (3 << 8) }]))).toBe("read");
    expect(await code(zip([{ name: "content.xml", data: CONTENT, version: 64 }]))).toBe("ZIP_INVALID");
  });

  test("the name in Unicode replaces the old one when its checksum is right", async () => {
    const path = (name: string, crc: number) => {
      const extra = Buffer.alloc(9 + name.length);
      extra.writeUInt16LE(0x7075, 0);
      extra.writeUInt16LE(5 + name.length, 2);
      extra[4] = 1;
      extra.writeUInt32LE(crc, 5);
      extra.write(name, 9);
      return new Uint8Array(extra);
    };
    const data = CONTENT;
    expect(await code(zip([{ name: "x", data, extra: path("content.xml", crc32("x")) }]))).toBe("read");
    expect(await code(zip([{ name: "x", data, extra: path("content.xml", 1) }]))).toBe("CONTENT_XML_MISSING");
    expect(await code(zip([{ name: "x", data, extra: path("content.xml", 1).subarray(0, 4) }]))).toBe("ZIP_INVALID");
  });

  test("entries that overlap are refused", async () => {
    const first: Entry = { name: "content.xml", data: CONTENT, method: 0 };
    const archive = zip([first, { name: "b", offset: 40 }]);
    expect(await code(archive)).toBe("ZIP_INVALID");
  });

  test("a zip64 offset that is true is followed", async () => {
    const extra = new Uint8Array([1, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(await code(zip([{ name: "content.xml", data: CONTENT, offset: 0xffffffff, extra }]))).toBe("read");
  });

  test("a name without the UTF-8 mark is in the old encoding", async () => {
    const name = new Uint8Array([0x2e, 0x2e, 0x2f, 0xa4]); // ../ñ in CP437
    expect(await message(zip([{ name, flags: 0 }]))).toBe("UNSAFE_PATH: entry outside the package: '../ñ'");
  });
});

describe("XML", () => {
  test("a declaration of entities is refused before parsing", async () => {
    const xml = CONTENT.replace("<ode ", '<!DOCTYPE ode [<!ENTITY x SYSTEM "file:///etc/passwd">]><ode ');
    expect(await code(content(xml))).toBe("XML_ENTITY");
  });

  test("what is not well formed is malformed", async () => {
    const broken: Record<string, string | Uint8Array> = {
      "no root": "",
      "only text": "hola",
      "unclosed element": "<ode><a></ode>",
      "unfinished tag": "<ode",
      "unfinished root": "<ode>",
      "two roots": "<ode/><ode/>",
      "text after the root": "<ode/>x",
      "undefined entity": "<ode>&nbsp;</ode>",
      "another's closing tag": "<ode><a></b></ode>",
      "loose ampersand": "<ode>a & b</ode>",
      "reference to a forbidden character": "<ode>&#0;</ode>",
      "reference to a surrogate": "<ode>&#xD800;</ode>",
      "control character": "<ode>\u0001</ode>",
      "U+FFFF": "<ode>\uffff</ode>",
      NUL: CONTENT.replace("<ode ", "<ode\0 "),
      "end of CDATA in the text": "<ode>]]></ode>",
      "CDATA that does not close": "<ode><![CDATA[a</ode>",
      "comment that does not close": "<ode><!-- a</ode>",
      "two hyphens in a comment": "<ode><!-- a -- b --></ode>",
      "attribute twice": '<ode a="1" a="2"/>',
      "attribute without quotes": "<ode a=1/>",
      "attribute without value": "<ode a/>",
      "attributes together": '<ode a="1"b="2"/>',
      "tag in an attribute": '<ode a="<"/>',
      "unknown prefix": "<x:ode/>",
      "unknown prefix in an attribute": '<ode x:a="1"/>',
      "a declaration that is not at the start": ' <?xml version="1.0"?><ode/>',
      "a declaration without version": '<?xml encoding="UTF-8"?><ode/>',
      "an internal subset": "<!DOCTYPE ode [<!ELEMENT ode ANY>]><ode/>",
      "invalid UTF-8": new Uint8Array([...new TextEncoder().encode(CONTENT), 0xc3]),
      "not UTF-8": new Uint8Array([0x3c, 0x6f, 0x64, 0x65, 0x3e, 0xf3, 0x3c, 0x2f, 0x6f, 0x64, 0x65, 0x3e]),
    };
    for (const encoding of ["x-unknown", "shift_jis", "utf-7", "utf-16"]) {
      broken[encoding] = CONTENT.replace("UTF-8", encoding);
    }
    for (const [what, xml] of Object.entries(broken))
      expect([what, await code(content(xml))]).toEqual([what, "XML_MALFORMED"]);
  });

  test("what is well formed is read", async () => {
    const good = [
      '\ufeff<?xml version="1.0"?><ode/>',
      "<?xml version='1.0' encoding='utf-8' standalone='yes' ?>\n<!-- a --><?pi b?><ode/>\n<!-- c -->",
      '<!DOCTYPE ode SYSTEM "content.dtd"><ode/>',
      '<x:ode xmlns:x="u" x:a="1" xml:lang="es"><b xmlns:y="v"><y:c/></b></x:ode>',
      "<ode ><a\n/></ode >",
    ];
    for (const xml of good) expect([xml, await code(content(xml))]).toEqual([xml, "read"]);
  });

  test("the root must be <ode>", async () => {
    expect(await message(content("<html/>"))).toBe("MISSING_ROOT: the root of content.xml is not <ode>");
  });

  test("nesting does not exhaust the stack", async () => {
    const depth = 200_000;
    expect(await code(content(`<ode>${"<a>".repeat(depth)}${"</a>".repeat(depth)}</ode>`))).toBe("read");
  });

  test("the declaration may name UTF-8, ASCII or Latin-1, and the bytes are read as it says", async () => {
    const named = (encoding: string, name: string) =>
      readPackage(content(withPages(page("p").replace("<pageName>p", `<pageName>${name}`)).replace("UTF-8", encoding)));
    expect((await named("utf-8", "ñ")).pages[0]!.name).toBe("ñ");
    expect((await named("ISO-8859-1", "ñ")).pages[0]!.name).toBe("Ã±");
    expect((await named("US-ASCII", "n")).pages[0]!.name).toBe("n");
    await expect(named("US-ASCII", "ñ")).rejects.toThrow("XML_MALFORMED");
  });

  test("namespaces are checked", async () => {
    const wrong = ['xmlns:x=""', 'xmlns:xmlns="u"', 'xmlns:xml="u"', 'xmlns:x="u" xmlns:y="u" x:a="1" y:a="2"'];
    for (const attributes of wrong)
      expect([attributes, await code(content(`<ode ${attributes}/>`))]).toEqual([attributes, "XML_MALFORMED"]);
    expect(await code(content('<ode><a xmlns:x="u"/><x:b/></ode>'))).toBe("XML_MALFORMED");
    expect(await code(content('<ode><a xmlns:x="u"></a><x:b/></ode>'))).toBe("XML_MALFORMED");
  });

  test("a text is what comes before the first child, decoded, with its line ends as line feeds", async () => {
    const name = "a &lt;b&gt; &#241;&#xF1; <![CDATA[&amp; <c>]]><!-- no -->\r\nd\re&#13;<x>no</x> no";
    const { pages } = await readPackage(
      content(withPages(page("p").replace("<pageName>p", () => `<pageName>${name}`))),
    );
    expect(pages[0]!.name).toBe("a <b> ññ &amp; <c>\nd\ne\r");
  });
});

describe("the project", () => {
  test("properties, pages, blocks and who sees them", async () => {
    const xml = withPages(
      page("guia", { block: { teacherOnly: "true" } }),
      page("fund", {
        parent: "guia",
        order: "2",
        block: { visibility: "false" },
        idevice: { visibilityType: "teacher" },
      }),
      page("vista", { order: "", idevice: { visibility: "true" } }),
    ).replace(
      "<odeNavStructures>",
      "<odeProperties><odeProperty><key>pp_title</key><value>Mi OA</value></odeProperty><odeProperty><key>pp_description</key><value/></odeProperty><odeProperty><key/><value>x</value></odeProperty></odeProperties><odeNavStructures>",
    );
    const read = await readPackage(content(xml));
    expect(read.properties).toEqual({ pp_title: "Mi OA", pp_description: "" });
    expect(read.pages).toEqual([
      { pageId: "guia", name: "guia", parentId: "", order: 1, learnerVisible: true },
      { pageId: "fund", name: "fund", parentId: "guia", order: 2, learnerVisible: true },
      { pageId: "vista", name: "vista", parentId: "", order: null, learnerVisible: true },
    ]);
    expect(read.idevices.map((i) => [i.ideviceId, i.learnerVisible, i.teacherOnly])).toEqual([
      ["i-guia", false, true],
      ["i-fund", false, true],
      ["i-vista", true, false],
    ]);
    expect(read.idevices[0]).toMatchObject({
      jsonProperties: null,
      htmlView: null,
      blockName: "",
      type: "text",
      blockId: "b-guia",
    });
  });

  test("a hidden page hides its subpages, but never the first page", async () => {
    const hidden = { visibility: "false" };
    expect(
      await visible(
        page("first", { page: hidden }),
        page("parent", { order: "2", page: hidden }),
        page("child", { parent: "parent" }),
        page("other", { order: "3" }),
      ),
    ).toEqual(["i-first", "i-other"]);
  });

  test("pages whose parents form a cycle, or do not exist, are dropped", async () => {
    expect(await visible(page("first"), page("a", { parent: "b" }), page("b", { parent: "a" }))).toEqual(["i-first"]);
    expect(await visible(page("first"), page("self", { parent: "self" }), page("lost", { parent: "x" }))).toEqual([
      "i-first",
    ]);
  });

  test("a chain of thousands of pages is followed without recursion", async () => {
    const pages = Array.from({ length: 3000 }, (_, n) =>
      page(`p${n}`, { parent: n ? `p${n - 1}` : "", order: `${n + 1}` }),
    );
    expect(await visible(...pages)).toHaveLength(3000);
  });

  test("an order that is not a plain number is no order", async () => {
    const { pages } = await readPackage(
      content(withPages(...["²", "-1", "9".repeat(5000), "٣"].map((order) => page("p", { order })))),
    );
    expect(pages.map((p) => p.order)).toEqual([null, null, null, 3]);
  });
});

describe("the corpus", () => {
  const FATAL = [
    "ZIP_INVALID",
    "UNSAFE_PATH",
    "CONTENT_XML_MISSING",
    "XML_MALFORMED",
    "NESTED_PACKAGE_AMBIGUOUS",
    "DUPLICATE_ENTRY",
    "MISSING_ROOT",
  ];
  const REFUSED_AS: Record<string, string> = {
    "edge/legacy-elp": "CONTENT_XML_MISSING",
    "invalid/password-protected": "ZIP_INVALID",
    "invalid/encoding-mismatch": "XML_MALFORMED",
    "invalid/external-entity": "XML_ENTITY",
  };
  let corpus: Corpus;
  beforeAll(async () => {
    corpus = await loadCorpus();
  }, DOWNLOAD_TIMEOUT);

  test("each case is read, or refused with the code it expects", async () => {
    for (const { id, file, sha256, expected } of corpus.cases) {
      const bytes = await corpus.read(file);
      const refused = REFUSED_AS[id] ? [REFUSED_AS[id]] : expected.errors.filter((error) => FATAL.includes(error));
      if (refused.length) expect([id, refused]).toEqual([id, expect.arrayContaining([await code(bytes)])]);
      else {
        const read = await readPackage(bytes);
        expect([id, read.idevices.length, read.sha256]).toEqual([id, expected.idevices, sha256]);
      }
    }
  });
});

describe("differences with Python that docs/paridad.md accepts", () => {
  const property = (key: string, value: string) =>
    `<odeProperty><key>${key}</key><value>${value}</value></odeProperty>`;
  const properties = (...all: string[]) => `<ode><odeProperties>${all.join("")}</odeProperties></ode>`;

  test("XML that Python reads and is refused here", async () => {
    for (const xml of [
      '\ufeff<?xml version="1.0" encoding="iso-8859-1"?><ode/>',
      '<!DOCTYPE ode SYSTEM "content.dtd"><ode a="&nbsp;"/>',
      '<?xml version=""?><ode/>',
    ]) {
      expect([xml, await code(content(xml))]).toEqual([xml, "XML_MALFORMED"]);
    }
  });

  test("XML that Python refuses and is read here", async () => {
    for (const xml of [
      "<ode><ĳ/></ode>",
      '<ode xmlns:a="http://www.w3.org/2000/xmlns/"/>',
      '<ode xmlns:a="x}y"/>',
      '<!DOCTYPE ode PUBLIC "é" "b"><ode/>',
    ]) {
      expect([xml, await code(content(xml))]).toEqual([xml, "read"]);
    }
  });

  test("an encoding declared after a thousand characters is not looked for", async () => {
    const far = `<?xml version="1.0"${" ".repeat(990)}encoding="iso-8859-1"?>${properties(property("a", "é"))}`;
    expect((await readPackage(content(far))).properties).toEqual({ a: "é" });
  });

  test("properties named with a number come first", async () => {
    const { properties: read } = await readPackage(content(properties(property("b", "1"), property("10", "2"))));
    expect(Object.keys(read)).toEqual(["10", "b"]);
  });

  test("bytes after the compressed data are refused, and an end record inside the comment is not one", async () => {
    const packed = Buffer.concat([deflateRawSync("<ode/>"), Buffer.from("junk")]);
    const stored = { name: "content.xml", data: packed, method: 0, crc: crc32("<ode/>"), size: 6 };
    const bytes = Buffer.from(zip([stored]));
    bytes.writeUInt16LE(8, 8);
    bytes.writeUInt16LE(8, bytes.indexOf("PK\x01\x02") + 10);
    expect(await code(new Uint8Array(bytes))).toBe("ZIP_INVALID");
    expect(await code(zip([{ name: "content.xml", data: "<ode/>" }], { comment: "aPK\x05\x06b" }))).toBe("read");
  });
});
