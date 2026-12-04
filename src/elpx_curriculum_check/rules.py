"""Deterministic checks of the curriculum declarations of the lomloe iDevice."""

import json
import unicodedata
from html.parser import HTMLParser

REPORT_VERSION = "0.1.0"
RULESET_VERSION = "0.1.0"
RULES = ("DEC-003", "CUR-001", "CUR-004", "DEC-001", "DEC-002")
DATASET = "ES-CN"
CODE_FIELD = {"criterio": "codigoCriterio", "saber": "nombre"}
PREFIX = {"criterio": "crit", "saber": "sb"}
SUMMARY_BADGES = {"lomloe-criterio-code-badge": "criterio", "lomloe-saber-link-badge": "saber"}
LIMITATIONS = [
    "Solo se comprueban las declaraciones del iDevice lomloe; no se analiza si las actividades trabajan los criterios.",
    "DEC-001 compara el texto y los descriptores de los criterios; el texto copiado de los saberes no se compara.",
    "Solo hay currículo fijado para el dataset ES-CN.",
]


def check(package, curriculum):
    declarations, results = [], []
    lomloe = [i for i in package.idevices if i.type == "lomloe"]
    for idevice in lomloe:
        location = {
            "page_id": idevice.page_id,
            "page_name": idevice.page_name,
            "block_id": idevice.block_id,
            "idevice_id": idevice.idevice_id,
        }
        declaration, found = _check_idevice(idevice, curriculum)
        if declaration is not None:
            declarations.append({"location": location} | declaration)
        results += [r | {"location": location} for r in found]
    if not lomloe:
        results = [_result(rule, "NOT_APPLICABLE", None, "El recurso no incluye el iDevice lomloe.") for rule in RULES]
    return {
        "reportVersion": REPORT_VERSION,
        "rulesetVersion": RULESET_VERSION,
        "package": {"sha256": package.sha256},
        "curriculum": {"version": curriculum.version, "sha256": curriculum.sha256},
        "declarations": declarations,
        "results": results,
        "limitations": LIMITATIONS,
    }


def _result(rule, status, target, message):
    return {"rule": rule, "status": status, "target": target, "message": message, "location": None}


def _check_idevice(idevice, curriculum):
    try:
        props = json.loads(idevice.json_properties or "")
    except ValueError:
        props = None
    if not isinstance(props, dict) or not isinstance(props.get("lomloeSelections"), list):
        return None, [
            _result(
                "DEC-003", "FAIL", "jsonProperties", "jsonProperties no contiene una lista lomloeSelections legible."
            )
        ]

    dataset = props.get("lomloeDataset")
    if dataset != DATASET:
        message = f"No hay currículo fijado para el dataset {dataset!r}."
        return {"dataset": dataset, "selections": []}, [_result(rule, "UNKNOWN", None, message) for rule in RULES]

    results, selections = [], []
    for n, selection in enumerate(props["lomloeSelections"]):
        kind = selection.get("type") if isinstance(selection, dict) else None
        code = selection.get(CODE_FIELD.get(kind, "")) if kind else None
        if not isinstance(code, str) or not code:
            results.append(
                _result(
                    "DEC-003",
                    "FAIL",
                    f"lomloeSelections[{n}]",
                    "Selección sin tipo conocido (criterio o saber) o sin código; no se evalúa.",
                )
            )
            continue
        target = f"{PREFIX[kind]}:{code}"
        results.append(_result("DEC-003", "PASS", target, "Selección bien formada."))
        selections.append(
            {"type": kind, "code": code} | ({"partial": selection.get("partial") is True} if kind == "criterio" else {})
        )
        results += _check_selection(kind, target, selection, curriculum)

    if not selections and not results:
        results = [
            _result(rule, "NOT_APPLICABLE", None, "La declaración está vacía.") for rule in RULES if rule != "DEC-002"
        ]
    results.append(_check_summary(props.get("lomloeSummaryHtml"), selections))
    return {"dataset": dataset, "selections": selections}, results


def _check_selection(kind, target, selection, curriculum):
    node = curriculum.nodes.get(target)
    if node is None:
        return [_result("CUR-001", "FAIL", target, "El código no existe en la versión fijada del currículo.")]
    results = [_result("CUR-001", "PASS", target, "El código existe en la versión fijada del currículo.")]
    if node.get("obsoleto"):
        replacement = node.get("sustituido_por")
        message = (
            f"Elemento retirado; lo sustituye {replacement}." if replacement else "Elemento retirado sin sustituto."
        )
        results.append(_result("CUR-004", "REVIEW", target, message))
    else:
        results.append(_result("CUR-004", "PASS", target, "Elemento vigente."))
    if kind == "criterio":
        same_text = _norm(selection.get("descripcionCriterio")) == _norm(node.get("definition"))
        same_descriptors = set(selection.get("competenciasClave") or []) == set(node.get("descriptores") or [])
        if same_text and same_descriptors:
            results.append(_result("DEC-001", "PASS", target, "Texto y descriptores coinciden con los oficiales."))
        else:
            differs = " y ".join(
                w for w, same in (("el texto", same_text), ("los descriptores", same_descriptors)) if not same
            )
            results.append(
                _result(
                    "DEC-001",
                    "FAIL",
                    target,
                    f"La copia difiere de la versión fijada en {differs}: deriva del dataset, no error pedagógico.",
                )
            )
    return results


def _check_summary(html, selections):
    shown = _SummaryCodes.parse(html or "")
    declared = {(s["type"], s["code"], s.get("partial", False)) for s in selections}
    if shown == declared:
        return _result("DEC-002", "PASS", "lomloeSummaryHtml", "El resumen coincide con las selecciones.")
    extra = sorted(c for _, c, _ in shown - declared)
    missing = sorted(c for _, c, _ in declared - shown)
    return _result(
        "DEC-002",
        "FAIL",
        "lomloeSummaryHtml",
        f"El resumen no coincide con las selecciones (mandan las selecciones). Solo en el resumen: {extra}; solo en las selecciones: {missing}.",
    )


def _norm(text):
    return " ".join(unicodedata.normalize("NFC", text or "").split())


class _SummaryCodes(HTMLParser):
    """Codes shown in lomloeSummaryHtml, as the editor renders them (badge spans)."""

    @classmethod
    def parse(cls, html):
        parser = cls()
        parser.feed(html)
        parser.close()
        parser._flush()
        return {(kind, code, kind == "criterio" and code in parser.partial) for kind, code in parser.codes}

    def __init__(self):
        super().__init__()
        self.codes, self.partial = set(), set()
        self.kind, self.text, self.last_criterio = None, "", None

    def handle_starttag(self, tag, attrs):
        classes = (dict(attrs).get("class") or "").split()
        if "lomloe-partial-indicator" in classes and self.last_criterio:
            self.partial.add(self.last_criterio)
        kind = next((SUMMARY_BADGES[c] for c in classes if c in SUMMARY_BADGES), None)
        if kind:
            self._flush()
            self.kind, self.text = kind, ""

    def handle_endtag(self, tag):
        if tag == "span":
            self._flush()

    def handle_data(self, data):
        if self.kind:
            self.text += data

    def _flush(self):
        code = self.text.strip()
        if self.kind and code:
            self.codes.add((self.kind, code))
            if self.kind == "criterio":
                self.last_criterio = code
        self.kind, self.text = None, ""
