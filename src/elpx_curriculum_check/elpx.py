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


def _idevices(root):
    elements = list(root.iter())
    pages = {
        _child_text(e, "odePageId"): _child_text(e, "pageName") or ""
        for e in elements
        if _local(e.tag) == "odeNavStructure"
    }
    return [
        Idevice(
            page_id=_child_text(e, "odePageId") or "",
            page_name=pages.get(_child_text(e, "odePageId"), ""),
            block_id=_child_text(e, "odeBlockId") or "",
            idevice_id=_child_text(e, "odeIdeviceId") or "",
            type=_child_text(e, "odeIdeviceTypeName") or "",
            json_properties=_child_text(e, "jsonProperties"),
        )
        for e in elements
        if _local(e.tag) == "odeComponent"
    ]
