"""Human-readable Markdown view of a report. It only formats the JSON report: it never checks anything itself."""

import html

SECTIONS = {
    "FAIL": "Para corregir",
    "REVIEW": "Para revisar",
    "UNKNOWN": "Sin datos suficientes",
    "SUGGESTION": "Sugerencias",
    "PASS": "Correctos",
    "NOT_APPLICABLE": "No aplicables",
}


def render(report):
    if "error" in report:
        error = report["error"]
        return f"# No se puede leer el paquete\n\n- Código: {error['code']}\n- Detalle: {_text(error['message'])}\n"

    scope = ", ".join(_text(s) for s in report["scope"]) or "sin declarar (no se comprueban la materia ni el curso)"
    curriculum = report["curriculum"]
    lines = [
        "# Informe de alineación curricular",
        "",
        f"- Paquete (SHA-256): {_text(report['package']['sha256'])}",
        f"- Currículo LOMLOE de Canarias {_text(curriculum['version'])} (SHA-256: {_text(curriculum['sha256'])})",
        f"- Alcance: {scope}",
    ]
    if "resourceType" in report:
        lines.append(f"- Tipología: {_type(report['resourceType'])}")
    lines += [
        "",
        "## Resumen",
        "",
        "| Estado | Resultados |",
        "| --- | --- |",
    ]
    by_status = {status: [r for r in report["results"] if r["status"] == status] for status in SECTIONS}
    lines += [f"| {title} | {len(by_status[status])} |" for status, title in SECTIONS.items()]
    lines += _where(report["results"])
    lines += _assessment(report.get("assessment", []), report.get("glossary") == "general")
    for status, title in SECTIONS.items():
        if by_status[status]:
            lines += ["", f"## {title}", ""] + [_result(r) for r in by_status[status]]
    if report["limitations"]:
        lines += ["", "## Limitaciones", ""] + [f"- {_text(text)}" for text in report["limitations"]]
    return "\n".join(lines) + "\n"


CONFIDENCE = {"high": "alta", "medium": "media", "low": "baja"}


def _type(kind):
    evaluation = ", incluye evaluación" if kind["includesEvaluation"] else ""
    if kind["declared"]:
        return f"{kind['declared'].upper()} (declarada{evaluation})"
    if not kind["detected"]:
        return "sin determinar (no se declaró y no se detecta)"
    reasons = "; ".join(_text(s["reason"]) for s in kind["signals"] if s["supports"] == kind["detected"])
    confidence = CONFIDENCE[kind["confidence"]]
    return f"{kind['detected'].upper()} (detectada, confianza {confidence}{evaluation}: {reasons})"


def _where(results):
    """Activities of an OA by page, from the evidence of OA-002: what is worked and where."""
    activities = next((r["evidence"] for r in results if r["rule"] == "OA-002" and r["status"] == "PASS"), [])
    pages = {}
    for activity in activities:
        pages.setdefault(activity["page_name"], []).append(activity["type"])
    if not pages:
        return []
    return ["", "## Qué se trabaja y dónde", ""] + [
        f"- {_text(page)}: {', '.join(_text(t) for t in types)}" for page, types in pages.items()
    ]


COLUMNS = {
    False: "| Criterio | Instrumento | Dónde se realiza | Técnica | Herramienta |",
    True: "| Criterio | Lo que produce el alumnado | Dónde se realiza | Cómo se recoge la información "
    "| Con qué se valora |",
}


def _assessment(rows, general=False):
    """One row per criterion: declared instrument, where it is done, technique and tool."""
    if not rows:
        return []
    fields = ("criterion", "instrument", "where", "technique", "tool")
    return [
        "",
        "## Evaluación",
        "",
        COLUMNS[general],
        "| --- | --- | --- | --- | --- |",
    ] + ["| " + " | ".join(_text(row[f]) if row[f] else "no consta" for f in fields) + " |" for row in rows]


def _result(result):
    line = f"- **{_text(result['rule'])}**"
    if result["target"]:
        line += f" {_text(result['target'])}"
    line += f": {_text(result['message'])}"
    if result["location"]:
        line += f" Página «{_text(result['location']['page_name'])}»."
    evidence = "; ".join(f"{_text(e['page_name'])} ({_text(e['type'])})" for e in result["evidence"])
    return line + (f"\n  - Evidencias: {evidence}" if evidence else "")


def _text(value):
    """Untrusted text (page names, codes) as inert Markdown: no HTML, links, images, emphasis or table breaks."""
    text = " ".join(str(value).split()).replace("\\", "\\\\").replace("`", "")
    text = html.escape(text, quote=False)
    for char in "*_[]|#":
        text = text.replace(char, "\\" + char)
    return text.replace("://", ":\\/\\/").replace("www.", "www\\.")
