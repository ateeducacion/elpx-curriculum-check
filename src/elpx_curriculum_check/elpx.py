"""Safe, read-only ELPX reader.

The package is untrusted: it is read in memory (nothing is written to disk), entry count
and decompressed sizes are bounded, unsafe entry paths and entity declarations are
refused, and only the structure needed by the checks is extracted. The JSON it carries
is read with load_json, which bounds its nesting.
"""

import hashlib
import io
import json
import posixpath
import re
import zipfile
import zlib
from dataclasses import dataclass, field
from pathlib import Path
from xml.etree import ElementTree

MAX_PACKAGE_BYTES = 512 * 1024 * 1024
MAX_ENTRIES = 10_000
MAX_XML_BYTES = 64 * 1024 * 1024
# Real resources nest their JSON 7 levels at most.
MAX_JSON_DEPTH = 64
# A string that never closes runs to the end: retried from each later quote, it took quadratic time.
JSON_STRING = re.compile(r'"(?:[^"\\]|\\.?)*+"?', re.DOTALL)
NOT_A_BRACKET = re.compile(r"[^\[\]{}]+")

try:
    from compression.zstd import ZstdError
except ImportError:  # Python < 3.14: no Zstandard in zipfile
    ZstdError = zlib.error

# What zipfile raises for a corrupt archive besides BadZipFile: a broken stream (zlib.error, OSError from bz2 and
# lzma, ZstdError), a truncated one (EOFError), an unsupported method (NotImplementedError), an encrypted entry
# (RuntimeError), a name flagged UTF-8 that is not or a negative seek (ValueError), a zip64 offset past 2**63
# (OverflowError).
ZIP_ERRORS = (
    zipfile.BadZipFile,
    zlib.error,
    EOFError,
    NotImplementedError,
    RuntimeError,
    ValueError,
    OSError,
    OverflowError,
    ZstdError,
)


class ElpxError(Exception):
    def __init__(self, code, message):
        super().__init__(f"{code}: {message}")
        self.code = code


def load_json(text):
    """JSON from a package. ValueError when it is not JSON or nests deeper than MAX_JSON_DEPTH: json.loads recurses,
    and so does whoever walks what it returns, so a few KB of «[[[[…» ended in RecursionError, or took the
    interpreter down in the browser. The depth is measured on the text, before anything recurses."""
    # Only the brackets outside strings, all of one kind: whether each closes its own kind is for json.loads to say.
    brackets = NOT_A_BRACKET.sub("", JSON_STRING.sub("", text)).replace("{", "[").replace("}", "]")
    # Each pass removes the innermost pairs: what is left after MAX_JSON_DEPTH passes is deeper, or never closes.
    for _ in range(MAX_JSON_DEPTH):
        brackets, before = brackets.replace("[]", ""), len(brackets)
        if len(brackets) in (0, before):
            break
    if brackets:
        raise ValueError(f"JSON nested deeper than {MAX_JSON_DEPTH} levels, or with unbalanced brackets")
    return json.loads(text)


@dataclass(frozen=True)
class Page:
    page_id: str
    name: str
    parent_id: str
    order: int | None
    learner_visible: bool


@dataclass(frozen=True)
class Idevice:
    page_id: str
    page_name: str
    block_id: str
    idevice_id: str
    type: str
    json_properties: str | None
    learner_visible: bool
    html_view: str | None = None
    block_name: str = ""
    teacher_only: bool = False


@dataclass(frozen=True)
class Package:
    sha256: str
    idevices: list[Idevice]
    properties: dict[str, str] = field(default_factory=dict)
    pages: list[Page] = field(default_factory=list)


def read_package(path):
    path = Path(path)
    if path.stat().st_size > MAX_PACKAGE_BYTES:
        raise ElpxError("PACKAGE_TOO_LARGE", f"{path.name} is larger than {MAX_PACKAGE_BYTES} bytes")
    data = path.read_bytes()
    root = _parse(_content_xml(data, nested=False))
    properties, pages, idevices = _extract(root)
    return Package(
        sha256=hashlib.sha256(data).hexdigest(),
        idevices=idevices,
        properties=properties,
        pages=pages,
    )


def _content_xml(data, nested):
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            names = [info.filename for info in archive.infolist()]
            if len(names) > MAX_ENTRIES:
                raise ElpxError("PACKAGE_TOO_LARGE", f"more than {MAX_ENTRIES} entries")
            unsafe = [name for name in names if _unsafe(name)]
            if unsafe:
                raise ElpxError("UNSAFE_PATH", f"entry outside the package: {unsafe[0]!r}")

            if names.count("content.xml") > 1:  # which one is the project depends on the reader
                raise ElpxError("DUPLICATE_ENTRY", "more than one content.xml in the package")
            if "content.xml" in names:
                return _read(archive, "content.xml", MAX_XML_BYTES)
            # A package downloaded as a folder ("Download ZIP"): one top-level directory.
            wrapped = [n for n in names if n.count("/") == 1 and n.endswith("/content.xml")]
            if len(wrapped) == 1 and all(n.startswith(wrapped[0].split("/")[0] + "/") for n in names):
                return _read(archive, wrapped[0], MAX_XML_BYTES)
            # A ZIP holding one .elpx: open the inner package, one level only.
            inner = [n for n in names if n.lower().endswith(".elpx")]
            if not nested and len(inner) == 1:
                return _content_xml(_read(archive, inner[0], MAX_PACKAGE_BYTES), nested=True)
            if not nested and len(inner) > 1:
                raise ElpxError("NESTED_PACKAGE_AMBIGUOUS", f"{len(inner)} nested packages")
            raise ElpxError("CONTENT_XML_MISSING", "no content.xml in the package")
    except ZIP_ERRORS as error:
        raise ElpxError("ZIP_INVALID", str(error)) from error


def _unsafe(name):
    return name.startswith(("/", "\\")) or ".." in posixpath.normpath(name.replace("\\", "/")).split("/") or ":" in name


def _read(archive, name, limit):
    with archive.open(name) as entry:
        data = entry.read(limit + 1)
    if len(data) > limit:
        raise ElpxError("PACKAGE_TOO_LARGE", f"{name} expands beyond {limit} bytes")
    return data


def _parse(xml):
    try:
        text = xml.decode("utf-8")
    except UnicodeDecodeError as error:
        raise ElpxError("XML_MALFORMED", "content.xml is not UTF-8") from error
    if "\x00" in text:
        raise ElpxError("XML_MALFORMED", "content.xml contains NUL characters")
    if "<!ENTITY" in text:
        raise ElpxError("XML_ENTITY", "content.xml declares entities")
    try:
        root = ElementTree.fromstring(xml)
    # An encoding the parser does not know (LookupError) or will not read (ValueError: shift_jis, utf-7…).
    except (ElementTree.ParseError, LookupError, ValueError) as error:
        raise ElpxError("XML_MALFORMED", str(error)) from error
    if _local(root.tag) != "ode":
        raise ElpxError("MISSING_ROOT", "the root of content.xml is not <ode>")
    return root


def _local(tag):
    return tag.rsplit("}", 1)[-1]


def _child_text(element, name):
    for child in element:
        if _local(child.tag) == name:
            return child.text
    return None


def _properties(element, container):
    """{key: value} of an *Properties child, e.g. odeComponentsProperties."""
    for child in element:
        if _local(child.tag) == container:
            return {_child_text(item, "key"): _child_text(item, "value") for item in child}
    return {}


def _teacher_only(properties):
    """Whether a block or an iDevice is explicitly restricted to teacher mode."""
    return properties.get("teacherOnly") == "true" or properties.get("visibilityType") == "teacher"


def _shown(properties):
    """Visibility of a block or an iDevice, as eXeLearning's exporter (IdeviceRenderer) decides it."""
    return not (properties.get("visibility") == "false" or _teacher_only(properties))


def _visible_pages(navs):
    """Pages learners see: a hidden page hides its subpages, the first page is always shown (PageRenderer)."""
    parent = {_child_text(n, "odePageId"): _child_text(n, "odeParentPageId") or "" for n in navs}
    hidden = {
        _child_text(n, "odePageId")
        for n in navs
        if _properties(n, "odeNavStructureProperties").get("visibility") == "false"
    }
    roots = [n for n in navs if not _child_text(n, "odeParentPageId")]
    first = _child_text(min(roots, key=_sort_order), "odePageId") if roots else None

    def visible(page_id):
        seen = set()  # a loop, not recursion: a chain of thousands of pages would exhaust the stack
        while page_id != first:
            if page_id in hidden or page_id in seen or page_id not in parent:
                return False  # pages whose parent is missing (or a cycle) are dropped on import
            seen.add(page_id)
            page_id = parent[page_id]
            if not page_id:
                return True
        return True

    return {page_id for page_id in parent if visible(page_id)}


def _order(nav):
    """The page's order, or None. Not isdigit(), which accepts «²»; int() refuses it, and thousands of digits too."""
    order = _child_text(nav, "odeNavStructureOrder") or ""
    return int(order) if order.isdecimal() and len(order) <= 15 else None


def _sort_order(nav):
    order = _order(nav)
    return float("inf") if order is None else order


def _extract(root):
    properties = {k: v or "" for k, v in _properties(root, "odeProperties").items() if k}
    navs = [e for e in root.iter() if _local(e.tag) == "odeNavStructure"]
    visible_pages = _visible_pages(navs)
    pages = []
    idevices = []
    for nav in navs:
        page_id = _child_text(nav, "odePageId") or ""
        page_name = _child_text(nav, "pageName") or ""
        pages.append(
            Page(
                page_id=page_id,
                name=page_name,
                parent_id=_child_text(nav, "odeParentPageId") or "",
                order=_order(nav),
                learner_visible=page_id in visible_pages,
            )
        )
        for block in (e for e in nav.iter() if _local(e.tag) == "odePagStructure"):
            block_props = _properties(block, "odePagStructureProperties")
            block_shown = _shown(block_props)
            block_teacher = _teacher_only(block_props)
            block_name = _child_text(block, "blockName") or ""
            for component in (e for e in block.iter() if _local(e.tag) == "odeComponent"):
                comp_props = _properties(component, "odeComponentsProperties")
                idevices.append(
                    Idevice(
                        page_id=_child_text(component, "odePageId") or "",
                        page_name=page_name,
                        block_id=_child_text(component, "odeBlockId") or "",
                        idevice_id=_child_text(component, "odeIdeviceId") or "",
                        type=_child_text(component, "odeIdeviceTypeName") or "",
                        json_properties=_child_text(component, "jsonProperties"),
                        learner_visible=page_id in visible_pages and block_shown and _shown(comp_props),
                        html_view=_child_text(component, "htmlView"),
                        block_name=block_name,
                        teacher_only=block_teacher or _teacher_only(comp_props),
                    )
                )
    return properties, pages, idevices
