"""Safe, read-only ELPX reader.

The package is untrusted: it is read in memory (nothing is written to disk), entry count
and decompressed sizes are bounded, unsafe entry paths and entity declarations are
refused, and only the structure needed by the checks is extracted.
"""

import hashlib
import io
import posixpath
import zipfile
import zlib
from dataclasses import dataclass
from pathlib import Path
from xml.etree import ElementTree

MAX_PACKAGE_BYTES = 512 * 1024 * 1024
MAX_ENTRIES = 10_000
MAX_XML_BYTES = 64 * 1024 * 1024


class ElpxError(Exception):
    def __init__(self, code, message):
        super().__init__(f"{code}: {message}")
        self.code = code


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


@dataclass(frozen=True)
class Package:
    sha256: str
    idevices: list[Idevice]


def read_package(path):
    path = Path(path)
    if path.stat().st_size > MAX_PACKAGE_BYTES:
        raise ElpxError("PACKAGE_TOO_LARGE", f"{path.name} is larger than {MAX_PACKAGE_BYTES} bytes")
    data = path.read_bytes()
    return Package(
        sha256=hashlib.sha256(data).hexdigest(), idevices=_idevices(_parse(_content_xml(data, nested=False)))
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
    except (zipfile.BadZipFile, zlib.error, EOFError, NotImplementedError, RuntimeError) as error:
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
        return ElementTree.fromstring(xml)
    except ElementTree.ParseError as error:
        raise ElpxError("XML_MALFORMED", str(error)) from error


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


def _shown(properties):
    """Visibility of a block or an iDevice, as eXeLearning's exporter (IdeviceRenderer) decides it."""
    return not (
        properties.get("visibility") == "false"
        or properties.get("teacherOnly") == "true"
        or properties.get("visibilityType") == "teacher"
    )


def _visible_pages(navs):
    """Pages learners see: a hidden page hides its subpages, the first page is always shown (PageRenderer)."""
    parent = {_child_text(n, "odePageId"): _child_text(n, "odeParentPageId") or "" for n in navs}
    hidden = {
        _child_text(n, "odePageId")
        for n in navs
        if _properties(n, "odeNavStructureProperties").get("visibility") == "false"
    }
    roots = [n for n in navs if not _child_text(n, "odeParentPageId")]
    first = _child_text(min(roots, key=lambda n: _order(n)), "odePageId") if roots else None

    def visible(page_id, seen=()):
        if page_id == first:
            return True
        if page_id in hidden or page_id in seen or page_id not in parent:
            return False  # pages whose parent is missing (or a cycle) are dropped on import
        return not parent[page_id] or visible(parent[page_id], (*seen, page_id))

    return {page_id for page_id in parent if visible(page_id)}


def _order(nav):
    order = _child_text(nav, "odeNavStructureOrder") or ""
    return int(order) if order.isdigit() else float("inf")


def _idevices(root):
    navs = [e for e in root.iter() if _local(e.tag) == "odeNavStructure"]
    visible_pages = _visible_pages(navs)
    idevices = []
    for nav in navs:
        page_id = _child_text(nav, "odePageId")
        for block in (e for e in nav.iter() if _local(e.tag) == "odePagStructure"):
            block_shown = _shown(_properties(block, "odePagStructureProperties"))
            for component in (e for e in block.iter() if _local(e.tag) == "odeComponent"):
                idevices.append(
                    Idevice(
                        page_id=_child_text(component, "odePageId") or "",
                        page_name=_child_text(nav, "pageName") or "",
                        block_id=_child_text(component, "odeBlockId") or "",
                        idevice_id=_child_text(component, "odeIdeviceId") or "",
                        type=_child_text(component, "odeIdeviceTypeName") or "",
                        json_properties=_child_text(component, "jsonProperties"),
                        learner_visible=page_id in visible_pages
                        and block_shown
                        and _shown(_properties(component, "odeComponentsProperties")),
                        html_view=_child_text(component, "htmlView"),
                    )
                )
    return idevices
