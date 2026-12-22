"""Deterministic checks of the curriculum declarations of the lomloe iDevice."""

import re
import unicodedata
from html.parser import HTMLParser

from .elpx import load_json
from .html_text import plain_text, text_blocks

REPORT_VERSION = "0.6.0"
RULESET_VERSION = "0.18.0"
OA_RULES = ("OA-001", "OA-002", "OA-003", "OA-004", "OA-005")
SA_RULES = tuple(f"SA-{n:03d}" for n in range(1, 10))
# SA rules about assessment, which also apply to an OA that includes it. SA-006 (variety of
# instruments) is a requirement of an SA, not of an OA with assessment.
SA_ASSESSMENT = ("SA-003", "SA-004", "SA-005", "SA-007", "SA-009")
RULES = (
    *("DEC-003", "CUR-001", "CUR-004", "DEC-001", "DEC-002", "EVD-003", "CUR-002", "CUR-005", "TIP-001"),
    *(*OA_RULES, *SA_RULES, "TERM-001", "TPL-001", "CUR-006"),
)
# Rules about the whole resource, answered once and never per lomloe iDevice.
RESOURCE_RULES = ("CUR-005", "TIP-001", *OA_RULES, *SA_RULES, "TERM-001", "TPL-001", "CUR-006")
# A learning object works one or two criteria; three only as an exception. An orientation, not a norm.
OA_MAX_CRITERIA = 2
# Rules about the scope the user declares (--scope): checked once per resource, never inferred from the declarations.
SCOPE_RULES = ("CUR-002", "CUR-005")
NO_SCOPE = "No se ha declarado el alcance (--scope): no se infiere de las declaraciones."
DATASET = "ES-CN"
CODE_FIELD = {"criterio": "codigoCriterio", "saber": "nombre"}
PREFIX = {"criterio": "crit", "saber": "sb"}
SUMMARY_BADGES = {"lomloe-criterio-code-badge": "criterio", "lomloe-saber-link-badge": "saber"}
# eXeLearning iDevice types classified by their pedagogical role (not by assessment), documented in
# docs/arquitectura.md. Any other type is uninterpreted (`sin_interpretar`).
ACTIVIDAD = {
    # Assessment and tracking (except checklist, rubric and progress-report)
    *("adaptative-quiz", "form", "guess", "interactive-video", "quick-questions"),
    *("quick-questions-multiple-choice", "quick-questions-video", "select-media-files", "trueorfalse"),
    # Games
    *("az-quiz-game", "challenge", "crossword", "discover", "hidden-image", "padlock", "puzzle", "trivial"),
    "word-search",
    # Interactive activities (except beforeafter and flipcards)
    *("classify", "complete", "dragdrop", "identify", "relate", "scrambled-list", "sort"),
    # Science
    *("mathematicaloperations", "mathproblems"),
}
TOOL_OR_SELF = {"checklist", "rubric"}
SEGUIMIENTO = {"progress-report"}
INFORMATIVO = {
    # Information and presentation (except casestudy)
    *("digcompedu", "download-source-file", "example", "external-website", "file-attachment", "image-gallery"),
    *("lomloe", "magnifier", "map", "markdown-text", "slide", "text", "three-d-viewer", "three-sixty-viewer"),
    "udl-content",
    # Viewers and simulations, and a before/after slider
    *("3dmol", "periodic-table", "electrical-circuits", "beforeafter"),
}
LIMITATIONS = [
    "Se comprueban las declaraciones y si hay actividades interactivas visibles, "
    "no qué actividad trabaja cada criterio.",
    "DEC-001 compara el texto y los descriptores de los criterios; el texto copiado de los saberes no se compara.",
    "Solo hay currículo fijado para el dataset ES-CN.",
]


def activity_kind(idevice):
    """Classify an iDevice by its role and teacher-only visibility."""
    if idevice.type in ACTIVIDAD:
        return "actividad"
    if idevice.type in TOOL_OR_SELF:
        return "herramienta" if idevice.teacher_only else "autoevaluacion"
    if idevice.type in SEGUIMIENTO:
        return "seguimiento"
    return "informativo" if idevice.type in INFORMATIVO else "sin_interpretar"


def check(package, curriculum, scope=(), resource_type="auto", includes_evaluation=False, glossary=None):
    """scope: subject-course codes (SBIG01 or asig:SBIG01) the resource is meant for.
    resource_type: "oa", "sa" or "auto" (detected from the package); the declared type wins over the detected one.
    glossary: assessment vocabulary, "canarias" or "general"; by default Canarias unless the declarations use
    another curriculum dataset.
    """
    scope = [code if code.startswith("asig:") else f"asig:{code}" for code in scope]
    # Rules each lomloe iDevice answers; without a scope, CUR-002 is answered once for the resource.
    rules = tuple(r for r in RULES if r not in RESOURCE_RULES and (scope or r != "CUR-002"))
    declarations, results = [], []
    activities = _activities(package)
    lomloe = [i for i in package.idevices if i.type == "lomloe"]
    for idevice in lomloe:
        location = _location(idevice)
        declaration, found = _check_idevice(idevice, curriculum, activities, scope, rules)
        if declaration is not None:
            declarations.append({"location": location} | declaration)
        results += [r | {"location": location} for r in found]
    if not lomloe:
        results = [_result(rule, "NOT_APPLICABLE", None, "El recurso no incluye el iDevice lomloe.") for rule in rules]
    if scope:
        results += [_check_course(target, curriculum) for target in scope]
    else:
        results += [_result(rule, "NOT_APPLICABLE", None, NO_SCOPE) for rule in SCOPE_RULES]
    kind = _resource_type(package, curriculum, declarations, resource_type, includes_evaluation)
    results.append(_check_type(kind))
    # OA and SA rules only appear once the type is known. In an OA, OA-002 replaces EVD-003, and the SA rules about
    # assessment apply only if it includes assessment.
    effective, assessment = effective_type(kind), []
    texts = _texts(package)
    # Recommendations are teacher context: they never declare the SA's assessment, though they are read for
    # terminology and for warnings about a wrong practice.
    sa_texts = [pair for pair in texts if not is_teacher_advice(pair[0])]
    advice_texts = [pair for pair in texts if is_teacher_advice(pair[0])]
    criteria = _criteria(declarations, curriculum)[0]
    datasets = [d["dataset"] for d in declarations if d["dataset"] is not None]  # any JSON: not always hashable
    if glossary not in GLOSSARIES:
        glossary = "general" if datasets and DATASET not in datasets else "canarias"
    words = SA_MESSAGES[glossary]
    if effective == "oa":
        results = [r for r in results if r["rule"] != "EVD-003"]
        results += _check_oa(package, curriculum, declarations, kind, activities)
        evaluated = kind["includesEvaluation"] or "evaluacion" in _sections(package)
        applied = SA_ASSESSMENT if evaluated else ()
        not_required = "No se exige en un Objeto de Aprendizaje."
        results += [_result(rule, "NOT_APPLICABLE", None, not_required) for rule in SA_RULES if rule not in applied]
        if evaluated:
            found, assessment = _check_sa(package, sa_texts, criteria, activities, words, advice_texts)
            results += [r for r in found if r["rule"] in applied]
    elif effective == "sa":
        not_required = "No se exige en una Situación de Aprendizaje."
        results += [_result(rule, "NOT_APPLICABLE", None, not_required) for rule in OA_RULES]
        found, assessment = _check_sa(package, sa_texts, criteria, activities, words, advice_texts)
        results += found
    if glossary == "canarias":
        results.append(_check_terms(texts))
    else:
        results.append(_result("TERM-001", "NOT_APPLICABLE", None, "Solo se aplica con la terminología de Canarias."))
    results.append(_check_template(package))
    results.append(_check_cover(package, curriculum, declarations))
    return {
        "reportVersion": REPORT_VERSION,
        "rulesetVersion": RULESET_VERSION,
        "package": {"sha256": package.sha256},
        "curriculum": {"version": curriculum.version, "sha256": curriculum.sha256},
        "scope": scope,
        "resourceType": kind,
        "glossary": glossary,
        "declarations": declarations,
        "assessment": assessment,
        "results": results,
        "limitations": LIMITATIONS,
    }


# Page names of the official eXeLearning template («Plantillas y guía de estilo para publicar recursos»). OA and SA
# share it, so these names say only that the template was used: they are never type signals.
OA_TEMPLATE = ("justificacion", "que he aprendido")
OA_GUIDE = "guia didactica"
OA_GUIDE_SECTIONS = ("fundamentacion curricular", "enfoque metodologico", "recursos")
# Sections of an SA. The template also has «Guía didáctica > Evaluación», so «evaluacion» counts only with content
# of its own, not the template's guidance boxes.
SA_SECTIONS = ("evaluacion", "tecnicas", "herramientas", "instrumentos", "sesion", "sesiones", "temporalizacion")
TEMPLATE_HINT = re.compile(
    r"borrar antes de publicar|si la propuesta del rea lo requiere|ejemplo de redaccion|\(borrar\b"
    r"|eliminar o duplicar tantas veces como sea necesario|\bescribir aqui\b"
)
TEMPLATE_ADVICE = re.compile(r"\brecomendaciones para el profesorado\b")
# The template's example text and instructions inside «Recomendaciones para el profesorado», beyond the hints above.
# Whole units after normalization, never partial matches: a sentence of the author that starts like one is kept.
TEMPLATE_ADVICE_UNITS = frozenset(
    {
        "completar con propuestas o sugerencias para sacar el maximo partido al contenido de la caja que se "
        "presenta a continuacion",
        "se recomienda...",
        "si se lleva al aula, el alumnado podra...",
        "aqui tambien se incluyen las alternativas que necesiten la organizacion del docente, no en las cajas del "
        "alumnado",
        "hacerlo con el cuerpo, con papelitos, sin ordenador...",
        'esta caja visible solo en modo docente ("visible en la exportacion", "visible solo en modo docente" y '
        '"permite minimizar/mostrar contenido")',
        "colocarla justo antes del idevice al que se refiere o borrarla si no hace falta",
        "se recomienda dedicar unos minutos al final del recurso a crear una actividad de metacognicion, mediante "
        'el idevice "lista de comprobacion"',
        "no es una prueba ni recoge calificacion",
    }
)
# TPL-001. Phrases only the template's indications use: they count anywhere in the text.
TEMPLATE_NOTE = re.compile(
    r"borrar antes de publicar|si la propuesta del rea lo requiere|\(borrar\)"
    r"|eliminar o duplicar tantas veces como sea necesario|ejemplo de redaccion \(pulsa la papelera"
    r"|subtitulo que concreta o matiza la propuesta|\b(?:elimina|borra)r? este mensaje\b"
)
# TPL-001. Placeholders left unchanged: they count only as a whole paragraph, cover line or block title.
TEMPLATE_PLACEHOLDER = re.compile(
    r"titulo de la (?:caja de informacion|actividad)(?: \d+)?|area, materia o ambito|nivel/ciclo/curso y etapa"
    r"|escribir aqui (?:la justificacion del rea|la informacion para el (?:alumnado|profesorado)"
    r"|el enfoque metodologico del rea)\.?"
)
TYPE_LABEL = {"oa": "OA", "sa": "SA"}


def _resource_type(package, curriculum, declarations, declared, includes_evaluation):
    """Declared and detected type (OA or SA). Detection is a heuristic over names and declarations, never proof."""
    signals = _type_signals(package, curriculum, declarations)
    oa = [s for s in signals if s["supports"] == "oa"]
    sa = [s for s in signals if s["supports"] == "sa"]
    title = next((s for s in signals if s.get("title")), None)
    if title:
        detected, confidence, signals = title["supports"], "high", [title]
    elif len(oa) == len(sa):
        detected, confidence = None, None
    else:
        detected = "oa" if len(oa) > len(sa) else "sa"
        # ponytail: signal count, not weights; tune once the evaluation set has labelled OA and SA.
        gap = abs(len(oa) - len(sa))
        confidence = "medium" if gap >= 2 else "low"
    declared = declared if declared in TYPE_LABEL else None
    return {
        "declared": declared,
        "detected": detected,
        # Only an OA may or may not include assessment; an SA always does.
        "includesEvaluation": bool(includes_evaluation) and declared == "oa",
        "confidence": confidence,
        "signals": [{"supports": s["supports"], "reason": s["reason"]} for s in signals],
    }


def _type_signals(package, curriculum, declarations):
    signals = []
    match = re.match(r"(SA|OA)(?![A-Za-zÁÉÍÓÚáéíóúÑñÜü])", package.properties.get("pp_title", "").strip())
    if match:
        kind = match.group(1).lower()
        signals.append({"supports": kind, "reason": f"el título empieza por «{match.group(1)}»", "title": True})
    found = _sections(package)
    assessment = [found[k] for k in SA_SECTIONS if k in found]
    if OA_GUIDE in found and not assessment:
        signals.append({"supports": "oa", "reason": "su guía didáctica no tiene evaluación con contenido propio"})
    if assessment:
        quoted = ", ".join(f"«{n}»" for n in list(dict.fromkeys(assessment))[:3])
        signals.append({"supports": "sa", "reason": f"tiene apartados de evaluación o de secuencia ({quoted})"})
    criteria, subjects = _criteria(declarations, curriculum)
    if len(criteria) >= 3:
        signals.append({"supports": "sa", "reason": f"declara {len(criteria)} criterios"})
    elif criteria and len(subjects) < 2:
        count = "un solo criterio" if len(criteria) == 1 else "dos criterios"
        signals.append({"supports": "oa", "reason": f"declara {count}"})
    if len(subjects) >= 2:
        signals.append({"supports": "sa", "reason": f"declara criterios de {len(subjects)} materias"})
    if any(
        activity_kind(i) == "herramienta" and not _unwritten_checklist(i)
        for i in package.idevices
        if not is_teacher_advice(i)
    ):
        signals.append({"supports": "sa", "reason": "tiene una rúbrica o lista de cotejo solo para el profesorado"})
    return signals


def _own_evaluation(package):
    """An «Evaluación» section, page or block, with text of its own, beyond the template's guidance boxes."""
    for idevice in package.idevices:
        named = "evaluacion" in _sa_keys(idevice.page_name) | _sa_keys(idevice.block_name)
        if named and not is_teacher_advice(idevice) and own_text(idevice).strip():
            return True
    return False


# Instruments, tools and techniques, alone or coordinated: «Técnicas, herramientas e instrumentos de evaluación».
TRIAD = r"(?:tecnicas|herramientas|instrumentos)"
TRIAD_SECTION = re.compile(rf"{TRIAD}(?:(?:\s*,\s*|\s+[ye]\s+){TRIAD})*(?P<of> de evaluacion)?")
# An explicit list of what guides title their assessment section: «Evaluación de daños» in a story is not one.
EVALUATION_SECTION = re.compile(
    r"(?:criterios de |orientaciones y )?evaluacion"
    r"(?: final| de (?:los )?aprendizajes| del aprendizaje| de la situacion de aprendizaje| del alumnado"
    r"| y orientaciones)?"
)
# Sessions and timing may lead a title: «Sesión 1: el reto», «Temporalización y recursos».
SESSION_SECTION = re.compile(
    r"(?P<sesion>sesion \d)|(?:desarrollo de (?:las )?)?(?P<sesiones>sesiones)\b|temporalizacion\b"
)


def _sa_keys(name, in_guide=False):
    """SA section keys of a page or block name, which must be the whole name as the guide titles it: «Instrumentos
    herreños» or «Evaluación de daños» in a story are not. Instruments, tools or techniques alone count only in the
    guide, where they are its sections; elsewhere they need «de evaluación», and with it they are also «evaluacion»."""
    bare = " ".join(re.sub(r"^[\W\d_]+|[\W_]+$", "", _fold(name)).split())
    keys = set()
    triad = TRIAD_SECTION.fullmatch(bare)
    if triad and (in_guide or triad["of"]):
        keys.update(re.findall(TRIAD, bare))
    if EVALUATION_SECTION.fullmatch(bare) or (triad and triad["of"]):
        keys.add("evaluacion")
    session = SESSION_SECTION.match(bare)
    if session:
        keys.add("sesion" if session["sesion"] else "sesiones" if session["sesiones"] else "temporalizacion")
    return keys


def is_teacher_advice(idevice):
    """Whether the block is the template's «Recomendaciones para el profesorado»."""
    return bool(TEMPLATE_ADVICE.search(" ".join(_fold(idevice.block_name).split())))


def _advice_key(unit):
    """A text unit normalized for comparing it with the template's known units."""
    text = " ".join(_fold(unit).split()).replace("…", "...")
    text = re.sub(r"\s+\.\.\.", "...", text)
    text = text.translate(
        str.maketrans(
            {
                "\u00ab": '"',
                "\u00bb": '"',
                "\u201c": '"',
                "\u201d": '"',
                "\u2018": "'",
                "\u2019": "'",
            }
        )
    )
    text = text.replace("\u2013", "-").replace("\u2014", "-")
    if text.endswith(".") and not text.endswith("..."):
        text = text[:-1].rstrip()
    return text


def template_text(unit):
    """Whether a text unit is the template's own: an indication, a note to delete or a placeholder unchanged."""
    folded = " ".join(_fold(unit).split())
    return not folded or bool(
        TEMPLATE_HINT.search(folded) or TEMPLATE_PLACEHOLDER.fullmatch(folded) or TEMPLATE_NOTE.search(folded)
    )


def advice_template_text(unit):
    """Like template_text, also for the example text the template brings inside its teacher recommendations."""
    return template_text(unit) or _advice_key(unit) in TEMPLATE_ADVICE_UNITS


def advice_text(idevice):
    """The author's own units of a teacher-recommendations block, without the template's text."""
    if not is_teacher_advice(idevice):
        return []
    return [unit for unit in _plain_units(idevice.html_view) if not advice_template_text(unit)]


def own_text(idevice):
    """Plain text of the iDevice that is the author's: in teacher recommendations, only its own units."""
    if is_teacher_advice(idevice):
        return " ".join(advice_text(idevice))
    return "" if template_guidance(idevice) else _plain(idevice.html_view)


def own_units(idevice):
    """Text units of the iDevice that are the author's."""
    if is_teacher_advice(idevice):
        return advice_text(idevice)
    return [] if template_guidance(idevice) else _plain_units(idevice.html_view)


def template_guidance(idevice):
    """What the official template brings for its author to delete or to write, never content of the resource: its
    guidance boxes, its «Recomendaciones para el profesorado» while they keep the template's text, and its checklist
    with the statements unwritten."""
    if is_teacher_advice(idevice):
        return not advice_text(idevice)
    return bool(TEMPLATE_HINT.search(_fold(_plain(idevice.html_view)))) or _unwritten_checklist(idevice)


def _sections(package):
    """Template section keys found in page and block names, with the first name that matched each one."""
    guide = _guide_pages(package)

    def in_guide(page_id, page_name):
        return page_id in guide or bool(re.search(r"\bguia\b", _fold(page_name)))

    names = [(p.name, in_guide(p.page_id, p.name)) for p in package.pages]
    names = names or [(i.page_name, in_guide(i.page_id, i.page_name)) for i in package.idevices]
    names += [(i.block_name, in_guide(i.page_id, i.page_name)) for i in package.idevices]
    found = {}
    for name, guided in names:
        for key in (*OA_TEMPLATE, OA_GUIDE, *OA_GUIDE_SECTIONS):
            if re.search(rf"\b{key}\b", _fold(name)):
                found.setdefault(key, " ".join(name.split()))
        for key in sorted(_sa_keys(name, guided), key=SA_SECTIONS.index):
            found.setdefault(key, " ".join(name.split()))
    if "evaluacion" in found and not _own_evaluation(package):
        del found["evaluacion"]
    return found


def _criteria(declarations, curriculum):
    criteria = sorted({s["code"] for d in declarations for s in d["selections"] if s["type"] == "criterio"})
    subjects = {curriculum.nodes.get(f"crit:{c}", {}).get("materia_curso") for c in criteria} - {None}
    return criteria, subjects


def effective_type(kind):
    if kind["declared"]:
        return kind["declared"]
    return kind["detected"] if kind["confidence"] in ("high", "medium") else None


# Grades or pass marks shown to learners; matched on lowercase text without accents.
GRADES = re.compile(r"\bsobre (10|diez|100)\b|\bnota minima\b|\bpuntuacion minima\b|\bcalificacion")
# «sin calificación», «ni recoge calificación»: what is recommended in an OA, not a grade.
NO_GRADE = re.compile(r"\b(?:sin|no|ni)\b(?:\s+\w+){0,2}\s+calificacion\w*")
# As real justifications say each part: «se reconocerán patrones», «aplicando…», «para encontrar soluciones». They are
# searched on the folded text followed by the lowercase one, which keeps the accent that tells a future («trabajarás»)
# from «maneras» or «se considera».
JUSTIFICATION_PARTS = {
    "qué se aprenderá": re.compile(r"\baprender|\b(?!(?:ser|estar)án?\b)\w+(?:ará|erá|irá)[ns]?\b"),
    # ponytail: a list of names and nouns that end as a gerund; grow it with the false positives the corpus shows.
    "a través de qué": re.compile(
        r"\ba traves del?\b|\bmediante\b"
        # «a partir de la observación», not of a moment, an age or a course: «de ahora», «de los 8 años», «de 6.º».
        r"|\ba partir del? (?!(?:(?:los|las|el|la) )?(?:\d|primer|segund|tercer|cuart|quint|sext|ahora|hoy|manana"
        r"|entonces|aqui|est[eao]s?\b|es[ae]s?\b|curso|ciclo|nivel|trimestre|edad))"
        r"|\b(?!(?:fernando|armando|orlando|rolando|comando)\b)\w{3,}(?:ando|iendo)\b"
    ),
    "con qué finalidad": re.compile(
        r"\bfinalidad\b|\bcon el fin de\b|\bcon el objetivo de\b|\bproposito\b"
        r"|\bpara (?:que\b|(?!(?:primer|tercer|cualquier)\b)\w+[aei]r(?:se|lo|la|los|las|le|les)?\b)"
    ),
}


def _check_oa(package, curriculum, declarations, kind, activities):
    """OA-001 to OA-005: orientations for a learning object. Never a FAIL."""
    found = _sections(package)
    visible = [i for i in package.idevices if i.learner_visible and not template_guidance(i)]
    return [
        _check_oa_scope(*_criteria(declarations, curriculum)),
        _check_oa_activities(activities),
        _check_oa_grades(visible, kind["includesEvaluation"] or "evaluacion" in found),
        _check_oa_metacognition(package),
        # Visible or in teacher mode: the justification says what the OA is for, whoever reads it.
        _check_oa_justification(
            [
                i
                for i in package.idevices
                if (i.learner_visible or i.teacher_only)
                and re.search(r"\bjustificacion\b", _fold(i.page_name))
                and not template_guidance(i)
            ]
        ),
    ]


def _names(idevice, by_id):
    """Names of the iDevice's page and block, and of the pages above it."""
    yield from (idevice.page_name, idevice.block_name)
    page, seen = by_id.get(idevice.page_id), {idevice.page_id}
    while page and page.parent_id in by_id and page.parent_id not in seen:
        page = by_id[page.parent_id]
        seen.add(page.page_id)
        yield page.name


def _metacognition(package):
    """iDevices where learners can reflect on their own learning, with the same criteria for an OA and an SA."""
    by_id = {p.page_id: p for p in package.pages}
    guide = _guide_pages(package)

    evidence = []
    for idevice in package.idevices:
        # What learners see: not teacher-only, not the guide, not a template box nor a teacher recommendation.
        if idevice.type == "lomloe":
            continue
        if not idevice.learner_visible or idevice.teacher_only:
            continue
        if is_teacher_advice(idevice) or template_guidance(idevice):
            continue
        if idevice.page_id in guide or re.search(r"\bguia\b", _fold(idevice.page_name)):
            continue
        blocks = _readable_blocks(idevice)
        if not _has_content(idevice, blocks):
            continue
        folded = _fold(" ".join(blocks))
        learning_named = any(LEARNING_NAME.search(_fold(n)) for n in _names(idevice, by_id))
        # A page or block name is context, not proof: a quiz or a self-assessment named «Reflexión» still needs
        # text that invites reflection, and an expository text does not become an activity by its title.
        assessed = (
            activity_kind(idevice) in ("actividad", "autoevaluacion", "herramienta")
            or bool(SELF_OR_PEER.search(folded))
            or bool(KNOWLEDGE_ACTIVITY.search(folded))
        )
        instruction = any(SHORT_RESPONSE.fullmatch(_fold(block)) for block in blocks)
        if any(_reflects(block) for block in blocks) or (learning_named and not assessed and instruction):
            evidence.append(idevice)
    return evidence


def _has_content(idevice, blocks=None):
    """Text or an activity of its own: an empty box (<p>&nbsp;</p>) is not."""
    blocks = _readable_blocks(idevice) if blocks is None else blocks
    if any(block.strip() for block in blocks):
        return True
    return activity_kind(idevice) in ("actividad", "autoevaluacion")


def _check_oa_scope(criteria, subjects):
    if not criteria:
        return _result("OA-001", "NOT_APPLICABLE", None, "No hay criterios declarados.")
    if len(criteria) > OA_MAX_CRITERIA or len(subjects) > 1:
        message = f"Declara {len(criteria)} criterios de {len(subjects)} materias y cursos; un OA trabaja uno o dos."
        return _result("OA-001", "REVIEW", None, message)
    return _result("OA-001", "PASS", None, f"Declara {len(criteria)} criterios de una sola materia y curso.")


def _check_oa_activities(activities):
    if activities["actividad"]:
        message = "Hay actividades interactivas visibles; el prompt valora si cada criterio y saber tiene la suya."
        return _result("OA-002", "PASS", None, message, activities["actividad"])
    if activities["sin_interpretar"]:
        kinds = sorted({a["type"] for a in activities["sin_interpretar"]})
        return _result("OA-002", "UNKNOWN", None, f"No se interpretan los iDevices de tipo {kinds}.")
    return _result("OA-002", "REVIEW", None, "No hay ninguna actividad que trabaje lo declarado.")


def _check_oa_grades(visible, includes_evaluation):
    if includes_evaluation:
        message = "El OA incluye evaluación: se revisa con las reglas SA-003 a SA-005, SA-007 y SA-009."
        return _result("OA-003", "NOT_APPLICABLE", None, message)
    graded = [_location(i) | {"type": i.type} for i in visible if GRADES.search(NO_GRADE.sub("", _fold(own_text(i))))]
    if graded:
        message = "Hay notas o puntuaciones, pero no un apartado de evaluación."
        return _result("OA-003", "REVIEW", None, message, graded)
    return _result("OA-003", "PASS", None, "No se encuentran notas ni puntuaciones dirigidas al alumnado.")


def _metacognition_result(rule, package):
    """OA-004 and SA-008: the same visible moment of reflection satisfies both; its absence is a REVIEW."""
    evidence = [_location(i) | {"type": i.type} for i in _metacognition(package)]
    if evidence:
        return _result(rule, "PASS", None, "Hay un momento visible de reflexión sobre el propio aprendizaje.", evidence)
    message = (
        "No se identifica un momento visible de reflexión sobre el propio aprendizaje. Revísalo: una autoevaluación "
        "o una coevaluación solo cuentan si invitan a reflexionar sobre cómo se aprende."
    )
    return _result(rule, "REVIEW", None, message)


def _check_oa_metacognition(package):
    return _metacognition_result("OA-004", package)


def _check_oa_justification(idevices):
    if not idevices:
        return _result("OA-005", "REVIEW", None, "No se encuentra una página de justificación.")
    raw = " ".join(own_text(i) for i in idevices)
    text = f"{_fold(raw)}\n{unicodedata.normalize('NFC', raw).casefold()}"
    missing = [part for part, pattern in JUSTIFICATION_PARTS.items() if not pattern.search(text)]
    evidence = [_location(i) | {"type": i.type} for i in idevices]
    if missing:
        return _result("OA-005", "REVIEW", None, f"A la justificación le falta: {', '.join(missing)}.", evidence)
    return _result(
        "OA-005", "PASS", None, "La justificación dice qué se aprenderá, a través de qué y para qué.", evidence
    )


# Assessment vocabulary, matched on lowercase text without accents. Instruments are what learners produce; tools
# are what teachers use to value them; techniques are how teachers gather the information.
# Self and peer assessment inform learners and teachers, but only the teacher's assessment decides, so they are
# neither instruments nor tools for grading a criterion.
SELF_OR_PEER = re.compile(r"\b(?:auto|co)-?evalu")
# What denies it, right before it: «sin», «ni ninguna», «no hay», «no se incluyen actividades de». A «no» about
# something else («no hay examen: …», «sin embargo, …») does not.
NO_SELF_OR_PEER = re.compile(
    r"\b(?:sin|ni|no\s+(?:se\s+)?(?:hay|habra|hace|incluy|contempl|tien|contien|plante|propon|preve|exist|realiz|llev|us)\w*)"
    r"(?:\s+(?:ni|la|el|las|una?|ningun|ninguna|hacer|incluir|actividad|actividades|momentos?|de))*\s*$"
)
# Whether the criterion provides for them is left to a person: the rules never guess it (#72).
SELF_OR_PEER_NOTE = (
    " La autoevaluación y la coevaluación no cuentan para calificar, salvo que el criterio de evaluación lo contemple. "
    "Si es el caso, revísalo."
)
TOOLS = re.compile(r"\brubricas?\b|\blistas? de cotejo\b|\bescalas? de valoracion\b|\bdianas?\b")
TECHNIQUES = re.compile(
    r"\banalisis de (las )?producciones\b|\bobservacion sistematica\b|\bencuestas?\b|\bcuestionarios?\b"
    r"|\bentrevistas?\b"
)
# Section words, not everyday ones: «el producto de dos números» or «resuelve el problema» say nothing.
CONTEXT = re.compile(r"\bcontextualizacion\b|\bsituacion de partida\b|\bcontexto\s*:")
CHALLENGE = re.compile(r"\breto\b|\bpregunta guia\b|\bpregunta motriz\b|\bdesafio\b|\bproblema\s*:")
PRODUCT = re.compile(r"\bproducto final\b|\bproduccion final\b|\bproducto\s*:")
# A moment of reflection on the learning process.
# «Ha(n) aprendido» can address usted(es) or refer to a third party. An explicit subject
# such as «el protagonista» after the verb is not evidence about the learner.
LEARNED = (
    r"(?:(?:he|has|hemos|hab[eé]is) aprendido\b"
    r"|han? aprendido\b(?=$|[?!.:,;]|\s+(?:usted(?:es)?|hoy|en|durante|con|de|al|esta|este|y)\b))"
)
LEARNER = r"(?:me|te|nos|os|les?)"
STRATEGIES = (
    rf"\bestrategias\s+(?:que\s+)?(?:{LEARNER} (?:han ayudado|han servido|ayudaron)"
    r"|(?:he|has|hemos|hab[eé]is) (?:usado|utilizado|aplicado)\b[^.?!]{0,80}\baprend\w*"
    r"|(?:us|utiliz|aplic)(?:o|as|amos|[aá]is|aste|asteis|aron(?: ustedes)?) para aprender)\b"
)
# Remove only the knowledge check, leaving any reflection that follows it in the same paragraph.
KNOWLEDGE_PROMPT = re.compile(
    rf"\b(?:comprueba|comprueben|recuerda|recuerden|repasa|repasen|"
    rf"demuestra|demuestren|verifica|verifiquen)\s+qué\s+{LEARNED}"
)
# A question about the learning process, on text that keeps its accents: «qué» asks, «que» relates.
METACOGNITION_QUESTION = re.compile(
    rf"\bqué\s+{LEARNED}"
    rf"|\bqué\s+{STRATEGIES}"
    rf"|\bqué (?:es lo que )?(?:más )?{LEARNER} ha (?:costado (?:más )?|ayudado a )aprender\b"
    r"|\bqué\s+dificultades\b[^.]{0,120}\b(?:he|has|hemos|hab[eé]is)\b[^.]{0,60}\bsuper(?:ado|ó|ar)\w*"
    rf"|\bcómo\s+(?:lo\s+)?{LEARNED}"
    r"|\bqué\s+cambiarías en tu manera de aprender\b"
)
# What makes a verb's object a reflection on learning, not just a text about strategies or difficulties.
LEARNING_CONTEXT = (
    r"(?:\b(?:tu|mi|nuestro|vuestro)\s+(?:propio\s+)?(?:proceso de\s+)?aprendizaje\b"
    rf"|{STRATEGIES}"
    r"|\b(?:he|has|hemos|hab[eé]is)\b[^.]{0,60}\bsuper\w*\s+(?:mis|tus|nuestras|vuestras) dificultades\b"
    r")"
)
# An instruction that asks the learner to reflect, on folded text.
METACOGNITION_INSTRUCTION = re.compile(
    r"\b(?:reflexiona|reflexionar|piensa|piensan|piensen|pensar|escribe|escribir|identifica|identificar|"
    r"valora|valorar|analiza|analizar|compara|comparar|explica|explicar|describe|describir|justifica|justificar|"
    r"argumenta|argumentar|responde|responder|anota|anotar|completa|completar|señala|señalar|marca|marcar|"
    r"ordena|ordenar|clasifica|clasificar|relaciona|relacionar|dibuja|dibujar|crea|crear|elabora|elaborar|"
    r"propone|proponer|propón|enumera|enumerar|resume|resumir)\b"
    rf"[^.]{{0,120}}{LEARNING_CONTEXT}"
    r"|\b(?:reflexiona|reflexionar|piens\w*|pens\w*|escribe|escribir|identifica|identificar|valora|valorar|analiza|"
    rf"analizar|justifica|justificar)\w*[^.]{{0,120}}\b(?:lo aprendido|lo que {LEARNED})\b"
)
# A heading about the learner's own learning helps interpret an instruction below, never on its own.
LEARNING_NAME = re.compile(
    r"\b(?:que (?:he|has|hemos|han) aprendido|metacogni|(?:mi|tu|nuestro|vuestro) (?:proceso de )?aprendizaje"
    r"|diario de aprendizaje)"
)
# Only an open response can rely on the heading for its subject.
SHORT_RESPONSE = re.compile(
    r"(?:escribe|anota|enumera|resume) (?:una |dos |tres |\d+ |tus? )?(?:ideas?|reflexiones|reflexion|aprendizajes?)"
    r"(?: clave| principales)?[.!]?"
)
# An activity that asks for knowledge, not for a reflection on how it was learned.
KNOWLEDGE_ACTIVITY = re.compile(r"\b(?:cuestionario|test|examen|prueba|quiz|comprueba|recuerda|repasa)\b")
# A clause that denies or forbids a reflection is not positive evidence.
NEGATION = re.compile(r"\b(?:sin|ni|no(?!\s+obstante))\b")
NEGATED_TERM = re.compile(
    r"\b(?:explic|expliq|escrib|reflexion|piens|pens|respond|contest|dig|mencion|valora|analiz|incluy|hay|contien|tien|"
    r"promuev|fomenta|existe|es)\w*|\b(?:autoevaluacion|coevaluacion|metacognicion)\b"
)
WEIGHT = re.compile(r"\bpondera|\bpuntuacion\b|\d+\s*%")
# Where an instrument is done, from its own words: productions outside the resource.
OUTSIDE = re.compile(
    r"\bexposicion|\bmaqueta|\bcuaderno|\bmural|\boral\b|\bdebate|\bpresentacion|\bportafolio|\bporfolio"
    r"|\bcartel|\bdramatizacion|\bexperimento|\ben clase\b|\bfuera del recurso\b|\ben papel\b"
    r"|\bpropuesta de conservacion\b"
)
# «Instrumento de evaluación» or «Instrumento:» followed, within eight words of the same clause, by a tool:
# Canarias calls that a tool (TERM-001). «·», «;» and «.» end the clause, so a later «Herramienta: rúbrica» is fine.
TOOL_AS_INSTRUMENT = re.compile(
    r"\binstrumentos?(?: de evaluacion\b|\s*:)(?:[^\w·;.]+(?!herramienta|tecnica)\w+){0,8}?[^\w·;.]+"
    r"(rubrica|lista de cotejo|escala de valoracion|diana)\b"
)
ARTICLE = re.compile(r"^(?:el|la|los|las|un|una|unos|unas)\s+")


# JSON keys whose strings an iDevice shows as content, not metadata, configuration or interface text.
CONTENT_KEYS = frozenset(
    {
        "texttextarea",
        "datagame",
        "question",
        "questions",
        "questionsgame",
        "item",
        "items",
        "statement",
        "statements",
        "instruction",
        "instructions",
        "exegameinstructions",
        "feedback",
        "suggestion",
        "answer",
        "answers",
        "option",
        "options",
        "content",
        "html",
        "description",
        "criterion",
        "criteria",
        "descriptor",
        "descriptors",
        "rubric",
        "text",
    }
)
# Branches that hold configuration, metadata or interface text, even when a key inside is called «description».
NON_CONTENT_KEYS = frozenset(
    {"configuration", "config", "settings", "metadata", "meta", "msgs", "messages", "ideviceid", "fabric"}
)
# Structures that hold content below them: a list of questions, levels, answers, criteria or descriptors.
CONTENT_CONTAINERS = frozenset(
    {
        "questions",
        "questionsgame",
        "levels",
        "items",
        "statements",
        "answers",
        "options",
        "criteria",
        "rubric",
        "descriptors",
    }
)


def _is_content_key(name):
    """A key that names content an iDevice shows: the known ones, and padlock fields except its messages."""
    return name in CONTENT_KEYS or (name.startswith("candado") and "msg" not in name)


def json_content(data, key=""):
    """Strings under a key that names content an iDevice shows; metadata and unknown branches are left out."""
    if isinstance(data, str):
        if _is_content_key(key):
            yield data
    elif isinstance(data, dict):
        for name, value in data.items():
            name = str(name).casefold()
            if name in NON_CONTENT_KEYS:
                continue
            if _is_content_key(name) or name in CONTENT_CONTAINERS:
                yield from json_content(value, name)
    elif isinstance(data, list):
        for value in data:
            yield from json_content(value, key)


def _author_units(value, *, advice, skip_hidden=False):
    """Text units of a JSON or HTML value, without the template's text in a teacher recommendation."""
    units = text_blocks(value, skip_hidden=skip_hidden)
    return [unit for unit in units if not (advice and advice_template_text(unit))]


def decoded_blocks(markup, *, include_title=False):
    """Read payloads even in hidden containers, but only visible text inside each decoded activity."""
    decoded = []
    for line in text_blocks(markup):
        for token in line.split():
            if not ENCODED_BLOB.match(token):
                continue
            game = game_data(token)
            if not game:
                continue
            values = list(json_content(game))
            # The title provides context in the prompt but is not evidence of reflection.
            if include_title and isinstance(game.get("title"), str):
                values.insert(0, game["title"])
            for value in values:
                for part in text_blocks(value, skip_hidden=True):
                    if not unwritten_statement(part):
                        decoded.append(part)
    return decoded


def _readable_blocks(idevice):
    """Independent blocks of text the author wrote, from HTML, JSON properties and encoded games or checklists.

    They are kept apart so that a verb in one field and its object in another cannot make an artificial match."""
    advice = is_teacher_advice(idevice)
    blocks = _author_units(idevice.html_view, advice=advice, skip_hidden=True)
    # A game's payload often sits in a hidden element: decode what the HTML carries, hidden or not.
    blocks += decoded_blocks(idevice.html_view)
    try:
        data = load_json(idevice.json_properties or "null")
    except ValueError:
        data = None
    for value in json_content(data):
        units = _author_units(value, advice=advice, skip_hidden=True)
        blocks += units
        blocks += decoded_blocks(value)
    return blocks


def _clauses(text):
    """Sentences of a text, split also before a contrast («pero», «sino», «aunque»)."""
    return re.split(r"(?<=[.;?!])\s+|\s+(?=(?:pero|sino|aunque)\b)", text)


def _without_negations(text):
    """Drop the clauses that deny or forbid a reflection, keeping a positive clause after a contrast."""
    kept = []
    for piece in _clauses(text):
        folded = _fold(piece)
        # A difficulty may itself be negated («lo que no has entendido»).
        negation = NEGATION.search(folded)
        if negation and NEGATED_TERM.search(folded, negation.end()):
            continue
        kept.append(piece)
    return " ".join(kept)


def _reflects(text):
    """Whether a plain text invites reflection on the learning process, rather than merely mentioning it."""
    text = _without_negations(" ".join((text or "").split()))
    nfc = KNOWLEDGE_PROMPT.sub("", unicodedata.normalize("NFC", text).casefold())
    folded = _fold(nfc)
    return bool(METACOGNITION_QUESTION.search(nfc) or METACOGNITION_INSTRUCTION.search(folded))


def _label(name):
    """«Instrumento: …», «Técnica de evaluación: …»: the text after a label, up to a separator."""
    return re.compile(rf"\b{name}(?:\s+de\s+evaluaci[oó]n)?\s*:\s*([^·|;\n]+)", re.IGNORECASE)


INSTRUMENT_LABEL, TECHNIQUE_LABEL, TOOL_LABEL = _label("instrumentos?"), _label("t[eé]cnicas?"), _label("herramientas?")


def _texts(package):
    """(iDevice, paragraph) pairs that learners or teachers see, without the template's guidance boxes. A teacher
    recommendation contributes only its own units, split as advice_text does."""
    pairs = []
    for idevice in package.idevices:
        if not (idevice.learner_visible or idevice.teacher_only) or template_guidance(idevice):
            continue
        if is_teacher_advice(idevice):
            pairs += [(idevice, unit) for unit in advice_text(idevice)]
            continue
        for part in re.split(r"</(?:p|li|tr|h\d|div|td)>|<br\s*/?>", idevice.html_view or ""):
            text = " ".join(_plain(part).split())
            if text and not TEMPLATE_HINT.search(_fold(text)):
                pairs.append((idevice, text))
    return pairs


def _mentions_self_or_peer(text):
    """Whether a text mentions self or peer assessment without denying it. Each mention is read on its own: «sin
    autoevaluación, con coevaluación» has one."""
    for clause in _clauses(" ".join((text or "").split())):
        folded, start = _fold(clause), 0
        for match in SELF_OR_PEER.finditer(folded):
            # Only the words right before it: a bounded slice keeps a long untrusted text linear.
            if not NO_SELF_OR_PEER.search(folded[max(start, match.start() - 80) : match.start()]):
                return True
            start = match.end()
    return False


def _has_self_or_peer(package, texts):
    """Whether the resource has self or peer assessment: a checklist or rubric for learners, one of their blocks or
    pages (or a page above it) named so, or a text that mentions it without denying it.

    The lomloe iDevice is left out: the official text of a criterion is not something the resource does."""
    by_id = {p.page_id: p for p in package.pages}
    for idevice in package.idevices:
        if not idevice.learner_visible or idevice.type == "lomloe" or template_guidance(idevice):
            continue
        if idevice.type in TOOL_OR_SELF:
            return True
        if any(_mentions_self_or_peer(name) for name in _names(idevice, by_id)):
            return True
    return any(_mentions_self_or_peer(text) for idevice, text in texts if idevice.type != "lomloe")


def _declared_instruments(texts, criteria, pages):
    """Instruments declared with a label, each with the criteria it names, where it is done, technique and tool.

    One item per label: (codes, row, iDevice of the label, pages of the resource it names)."""
    declared = []
    for idevice, text in texts:
        technique, tool = (
            m.group(1).strip(" .") if (m := label.search(text)) else None for label in (TECHNIQUE_LABEL, TOOL_LABEL)
        )
        codes = [c for c in criteria if re.search(rf"{re.escape(c)}(?!\d)", text)]
        for match in INSTRUMENT_LABEL.finditer(text):
            instrument = match.group(1).strip(" .")
            if TOOLS.match(ARTICLE.sub("", _fold(instrument))):
                continue  # a tool called an instrument: TERM-001 says so
            places = _instrument_places(instrument, pages)
            where = ", ".join(dict.fromkeys(f"iDevice de la página «{p}»" if p in pages else p for p in places))
            where = where or "tarea descrita en un texto"
            row = {"instrument": instrument, "where": where, "technique": technique, "tool": tool}
            declared.append((codes, row, idevice, [p for p in dict.fromkeys(places) if p in pages]))
    return declared


DESCRIBED = re.compile(r"\b(?:descrit[ao]|mencionad[ao]|explicad[ao]|referid[ao]|citad[ao])\b")
# «de la página X»: a masked page name that the instrument calls a page.
CALLED_PAGE = re.compile(r"\bpagina\W*\0(\d+)\0")


def _instrument_places(instrument, pages):
    """Where each instrument of a label is done: a page named in its own words, outside, or a described task.

    A page counts only when named as a whole word; the longest name wins. Page names are masked first, so their
    own «y» or commas do not split them and their words do not read as outside the resource. An instrument
    outside the resource may share its topic with a page, so it keeps the page only when it calls it a page («de
    la página X») and does not say that the page describes or mentions it."""
    folded, named = _fold(instrument), []
    for name in sorted(pages, key=len, reverse=True):
        if not _fold(name).strip():
            continue  # a page without a name would match anywhere
        pattern = rf"(?<!\w){re.escape(_fold(name))}(?!\w)"
        if re.search(pattern, folded):
            folded = re.sub(pattern, f"\0{len(named)}\0", folded)
            named.append(name)
    places = []
    for part in re.split(r",|\by\b", folded):
        mine = [named[int(n)] for n in re.findall(r"\0(\d+)\0", part)]
        words = re.sub(r"\0\d+\0", " ", part)
        if OUTSIDE.search(words):
            places.append("fuera del recurso")
            if not DESCRIBED.search(words):
                places += [named[int(n)] for n in CALLED_PAGE.findall(part)]
        elif mine:
            places += mine
        elif part.strip():
            places.append("tarea descrita en un texto")
    return places


def _instrument_parts(instrument):
    """Each instrument of a label, without criterion codes or brackets: «Exposición oral (X01CE1.1), maqueta»."""
    text = re.sub(r"\([^)]*\)|\b[A-Z0-9]+CE\d+\.\d+\b", " ", instrument)
    return {" ".join(p.split()) for p in re.split(r",|\by\b", _fold(text)) if p.strip()}


def _assessment_rows(declared, criteria):
    """One row per criterion. Instruments that name no criterion cover them all, if none names one."""
    linked = any(codes for codes, _, _, _ in declared)
    rows = []
    for code in criteria:
        mine = [row for codes, row, _, _ in declared if code in codes or not linked]
        empty = {"instrument": None, "where": None, "technique": None, "tool": None}
        rows += [{"criterion": code} | row for row in mine] or [{"criterion": code} | empty]
    return rows


GLOSSARIES = ("canarias", "general")
# SA messages by vocabulary. Canarias names the triad (instrument, technique, tool); the general vocabulary names
# each element by its function, because elsewhere a rubric is often called an instrument.
SA_MESSAGES = {
    "canarias": {
        "declared": "Constan los instrumentos de evaluación.",
        "undeclared": "No consta qué instrumentos se usan.",
        "only_tool": " Hay una herramienta de evaluación, pero no consta el producto que valora.",
        "tool": "Hay herramienta de evaluación.",
        "no_tool": "No se encuentra ninguna herramienta de evaluación.",
        "technique": "Se indican las técnicas de evaluación.",
        "no_technique": "No se indican las técnicas de evaluación.",
        "varied": "Los instrumentos son variados.",
        "one": "Solo consta un instrumento.",
        "none": "No constan instrumentos.",
        "unweighted": "No se puntúan ni ponderan los instrumentos.",
        "weighted": "Se puntúa o pondera un instrumento.",
        "in_idevice": "Se usa un iDevice como instrumento de evaluación: ",
        "no_idevice": "Ningún iDevice se usa como instrumento de evaluación.",
    },
    "general": {
        "declared": "Consta lo que produce el alumnado para aportar evidencias.",
        "undeclared": "No consta qué produce el alumnado para aportar evidencias.",
        "only_tool": " Hay una rúbrica o lista de cotejo, pero no consta qué producción del alumnado valora.",
        "tool": "Consta con qué valora el profesorado el logro.",
        "no_tool": "No consta con qué valora el profesorado el logro (rúbrica, lista de cotejo, escala, diana).",
        "technique": "Consta cómo recoge la información el profesorado.",
        "no_technique": "No consta cómo recoge la información el profesorado.",
        "varied": "Las producciones del alumnado son variadas.",
        "one": "Solo consta un tipo de producción del alumnado.",
        "none": "No constan producciones del alumnado.",
        "unweighted": "No se puntúan ni ponderan las producciones del alumnado.",
        "weighted": "Se puntúa o pondera una producción del alumnado.",
        "in_idevice": "Una actividad del recurso sirve para valorar el criterio: ",
        "no_idevice": "Ninguna actividad del recurso sirve para valorar el criterio.",
    },
}


def _check_sa(package, texts, criteria, activities, words=SA_MESSAGES["canarias"], advice_texts=()):
    """SA-001 to SA-009: orientations for a learning situation. Never a FAIL.

    ``texts`` is the SA's own content; ``advice_texts`` are the author's teacher recommendations. The latter never
    declare the assessment: they are read only for terminology and for warnings about a wrong practice.
    """
    # Pages where learners do activities, outside the guide and its subpages («Evaluación», «Recursos»).
    guide = _guide_pages(package)
    with_activities = {a["page_id"] for a in activities["actividad"]}
    pages = [p.name for p in package.pages if p.page_id in with_activities and p.page_id not in guide]
    declared = [
        d for d in _declared_instruments(texts, criteria, pages) if not SELF_OR_PEER.search(_fold(d[1]["instrument"]))
    ]
    advised = [
        d
        for d in _declared_instruments(advice_texts, criteria, pages)
        if not SELF_OR_PEER.search(_fold(d[1]["instrument"]))
    ]
    folded = _fold(" ".join(text for _, text in texts))
    advice_folded = _fold(" ".join(text for _, text in advice_texts))
    # Only the teacher's tools: rubrics and checklists in teacher-only mode, or named outside self or peer
    # assessment. A tool inside a teacher-recommendations block is context, not the SA's evaluation.
    tool_idevices = [
        i
        for i in package.idevices
        if i.type in TOOL_OR_SELF and i.teacher_only and not _unwritten_checklist(i) and not is_teacher_advice(i)
    ]
    # The words of a checklist or rubric say nothing more: if it is the teacher's, it already counts above, and
    # eXeLearning writes «Completa la lista de cotejo…» in every new checklist for learners.
    teacher_text = _fold(
        " ".join(text for i, text in texts if i.type not in TOOL_OR_SELF and not SELF_OR_PEER.search(_fold(text)))
    )

    def found(rule, ok, yes, no, target=None, evidence=()):
        return _result(rule, "PASS" if ok else "REVIEW", None if ok else target, yes if ok else no, evidence)

    def where(idevices):
        return [_location(i) | {"type": i.type} for i in dict.fromkeys(idevices)]

    instruments = {part for _, row, _, _ in declared for part in _instrument_parts(row["instrument"])}
    advice_instruments = {part for _, row, _, _ in advised for part in _instrument_parts(row["instrument"])}
    has_tool = bool(tool_idevices) or bool(TOOLS.search(teacher_text))
    advice_tool = bool(TOOLS.search(advice_folded))
    advice_technique = bool(TECHNIQUES.search(advice_folded)) or any(row["technique"] for _, row, _, _ in advised)
    self_note = SELF_OR_PEER_NOTE if _has_self_or_peer(package, texts) else ""
    pending = " Aparece en las recomendaciones para el profesorado: llévalo a la evaluación de la guía didáctica."
    # A weighting needs an instrument in the same paragraph: by that word or by a declared instrument's name. It is
    # a warning about a wrong practice, so a recommendation that describes one still counts.
    weighted = [
        i
        for i, text in (*texts, *advice_texts)
        if WEIGHT.search(_fold(text))
        and (
            re.search(r"\binstrumento", _fold(text)) or any(p in _fold(text) for p in instruments | advice_instruments)
        )
    ]
    results = [
        found(
            "SA-001",
            CONTEXT.search(folded) and CHALLENGE.search(folded),
            "Hay contextualización y reto o pregunta guía.",
            "No se encuentran la contextualización y el reto o pregunta guía.",
        ),
        found("SA-002", PRODUCT.search(folded), "Hay un producto final.", "No se identifica un producto final."),
        found(
            "SA-003",
            declared,
            words["declared"] + self_note,
            words["undeclared"]
            + (words["only_tool"] if has_tool else "")
            + (
                " Las recomendaciones para el profesorado nombran instrumentos: llévalos a la evaluación de la "
                "guía didáctica."
                if advised and not declared
                else ""
            )
            + self_note,
            "herramienta" if has_tool else None,
            where(i for _, _, i, _ in declared),
        ),
        found("SA-004", has_tool, words["tool"], words["no_tool"] + (pending if advice_tool else "")),
        found(
            "SA-005",
            TECHNIQUES.search(folded) or any(row["technique"] for _, row, _, _ in declared),
            words["technique"],
            words["no_technique"] + (pending if advice_technique else ""),
        ),
        (
            found("SA-006", len(instruments) > 1, words["varied"] + self_note, words["one"] + self_note)
            if instruments
            else _result("SA-006", "NOT_APPLICABLE", None, words["none"] + self_note)
        ),
        found(
            "SA-007",
            not weighted,
            words["unweighted"],
            words["weighted"],
            evidence=() if not weighted else where(weighted),
        ),
        # One visible reflection on the learning process is enough: the same check as OA-004.
        _metacognition_result("SA-008", package),
    ]
    # Activities are usually formative: one used as an instrument decides the grade, so the teacher confirms it.
    # A recommendation that names one is a warning too, though it declares nothing in the report.
    all_declared = [*declared, *advised]
    in_idevices = [(named, idevice) for _, _, idevice, named in all_declared if named]
    if not all_declared:
        results.append(_result("SA-009", "NOT_APPLICABLE", None, words["none"]))
    elif in_idevices:
        named = dict.fromkeys(f"«{p}»" for pages_named, _ in in_idevices for p in pages_named)
        message = words["in_idevice"] + ", ".join(named) + "."
        results.append(_result("SA-009", "REVIEW", None, message, where(i for _, i in in_idevices)))
    else:
        results.append(_result("SA-009", "PASS", None, words["no_idevice"]))
    return results, _assessment_rows(declared, criteria)


def _guide_pages(package):
    """Ids of the guide's page and its subpages («Evaluación», «Recursos»): about the resource, not for learners."""

    def named(page):
        return bool(re.search(r"\bguia\b", _fold(page.name)))

    by_id = {p.page_id: p for p in package.pages}
    known = {}  # what is known of each page, so that a chain of thousands is climbed once, and without recursion

    def in_guide(page_id):
        path = []
        while page_id in by_id and page_id not in known:
            page = by_id[page_id]
            path.append(page_id)
            known[page_id] = named(page)  # also what ends a cycle
            if not known[page_id]:
                page_id = page.parent_id
        found = known.get(page_id, False)
        known.update(dict.fromkeys(path, found))
        return found

    return {p.page_id for p in package.pages if named(p) or in_guide(p.parent_id)}


def _check_terms(texts):
    """TERM-001: a rubric, checklist, rating scale or target is a tool, not an instrument (Canarias vocabulary)."""
    for idevice, text in texts:
        if TOOL_AS_INSTRUMENT.search(_fold(text)):
            quote = text if len(text) <= 160 else text[:160].rsplit(" ", 1)[0] + " […]"
            message = (
                f"«{quote}»: los instrumentos son productos del alumnado; la rúbrica, la lista de cotejo, "
                "la escala de valoración y la diana son herramientas del profesorado."
            )
            return _result("TERM-001", "REVIEW", None, message, [_location(idevice) | {"type": idevice.type}])
    return _result("TERM-001", "PASS", None, "No se llama instrumento a una herramienta de evaluación.")


def _plain(markup):
    """Visible text of an HTML fragment, without scripts, styles, templates or comments."""
    return plain_text(markup)


# Two %XX escapes in a row: an encoded payload, not a short text such as "%" or "%15".
ENCODED_BLOB = re.compile(r"(%[0-9A-Fa-f]{2}){2}")
MAX_GAME_CHARS = 60_000
# The template's «Lista de comprobación» as it comes: statements to write, «Sé ... (aprendizaje 1 del bloque).», and
# one it brings written, «Sé explicar cómo lo he conseguido.». On folded text, spaces collapsed.
UNWRITTEN_STATEMENT = re.compile(r"se (?:\.{3}|…) \(aprendizaje \d+ del bloque\)\.?")
TEMPLATE_STATEMENT = re.compile(rf"{UNWRITTEN_STATEMENT.pattern}|se explicar como lo he conseguido\.?")


def _game_text(encoded):
    """What eXeLearning's decrypt() gives: JavaScript's unescape(), then each UTF-16 code unit XOR 146."""
    if len(encoded) > MAX_GAME_CHARS:
        return ""
    units = re.sub(r"%u([0-9A-Fa-f]{4})|%([0-9A-Fa-f]{2})", lambda m: chr(int(m[1] or m[2], 16)), encoded)
    text = "".join(chr(ord(unit) ^ 146) for unit in units)
    # Code units, not characters: the two halves of «🙂» are joined here, and a loose half is replaced.
    return text.encode("utf-16-le", "surrogatepass").decode("utf-16-le", "replace")


def game_data(encoded):
    """Data of a game or checklist, which eXeLearning saves encoded in the HTML. None when it is not one. Padlock games
    («candado») have no typeGame: their keys say what they are."""
    try:
        obj = load_json(_game_text(encoded))
    except ValueError:
        return None
    if not isinstance(obj, dict):
        return None
    return obj if "typeGame" in obj or any(str(key).startswith("candado") for key in obj) else None


def unwritten_statement(text):
    """A statement of the template's checklist left to write: an HTML fragment or plain text."""
    return bool(UNWRITTEN_STATEMENT.fullmatch(_bare(text)))


def _list(value):
    return value if isinstance(value, list) else []


def _bare(text):
    return " ".join(_fold(_plain(text)).split())


def _unwritten_checklist(idevice):
    """The template's checklist as it comes: a self-assessment once one of its statements is the author's."""
    if idevice.type != "checklist":
        return False
    statements = [
        level["item"]
        for token in _plain(idevice.html_view).split()
        if ENCODED_BLOB.match(token)
        for level in _list((game_data(token) or {}).get("levels"))
        if isinstance(level, dict) and isinstance(level.get("item"), str) and level["item"].strip()
    ]
    return bool(statements) and all(TEMPLATE_STATEMENT.fullmatch(_bare(s)) for s in statements)


def _check_type(kind):
    """TIP-001: the resource type is declared, or detected with medium or high confidence."""
    if kind["declared"]:
        return _result("TIP-001", "PASS", None, f"Tipología declarada: {TYPE_LABEL[kind['declared']]}.")
    if kind["confidence"] in ("high", "medium"):
        label = TYPE_LABEL[kind["detected"]]
        confidence = "alta" if kind["confidence"] == "high" else "media"
        return _result("TIP-001", "PASS", None, f"Tipología detectada: {label} (confianza {confidence}).")
    return _result(
        "TIP-001",
        "UNKNOWN",
        None,
        "La tipología no está declarada ni se detecta con confianza suficiente; no se aplican reglas OA- ni SA-.",
    )


def _fold(text):
    """Lowercase without accents or question marks, for matching page and block names."""
    text = unicodedata.normalize("NFD", text or "").casefold()
    return "".join(c for c in text if not unicodedata.combining(c) and c not in "¿?")


def _location(idevice):
    return {
        "page_id": idevice.page_id,
        "page_name": idevice.page_name,
        "block_id": idevice.block_id,
        "idevice_id": idevice.idevice_id,
    }


def _check_template(package):
    """TPL-001: the template's indications are for whoever prepares the resource and must go before publishing. Its
    «Recomendaciones para el profesorado» stay, in teacher mode. A hidden iDevice is never published: it passes."""
    indications, advice, shown = [], [], []
    for idevice in package.idevices:
        if not (idevice.learner_visible or idevice.teacher_only):
            continue
        title, units = " ".join(_fold(idevice.block_name).split()), _units(idevice.html_view)
        if TEMPLATE_NOTE.search(" ".join(units)):
            indications.append(idevice)
        elif any(TEMPLATE_PLACEHOLDER.fullmatch(u) for u in (title, *units)) or _unwritten_checklist(idevice):
            # In the teacher recommendations only the placeholder goes: the box stays.
            (advice if TEMPLATE_ADVICE.search(title) else indications).append(idevice)
        if TEMPLATE_ADVICE.search(title) and idevice.learner_visible:
            shown.append(idevice)
    if not indications and not advice and not shown:
        return _result("TPL-001", "PASS", None, "No quedan indicaciones de la plantilla.")
    parts = []
    if indications:
        parts.append(f"Quedan indicaciones de la plantilla sin borrar en {_pages(indications)}.")
    if advice:
        parts.append(
            f"En las «Recomendaciones para el profesorado» de {_pages(advice)} queda el texto de la plantilla: "
            "sustitúyelo por la recomendación; la caja se queda."
        )
    if shown:
        parts.append(
            f"Las «Recomendaciones para el profesorado» de {_pages(shown)} las ve el alumnado: pásalas a modo docente."
        )
    evidence = [_location(i) | {"type": i.type} for i in dict.fromkeys((*indications, *advice, *shown))]
    return _result("TPL-001", "REVIEW", None, " ".join(parts), evidence)


def _plain_units(markup):
    """Plain text of each paragraph, heading, cell or SVG line, with each side of a line break apart."""
    return text_blocks(markup, split_breaks=True)


def _units(markup):
    """Folded text of each paragraph, heading, cell or SVG line of an HTML fragment, spaces collapsed."""
    return [" ".join(_fold(unit).split()) for unit in _plain_units(markup)]


# Words that do not tell one area from another: «Lengua Castellana y Literatura» → Lengua, Castellana. Matched on the
# label as written, so the designator of «Matemáticas A» is kept.
AREA_STOPWORDS = {"de", "del", "la", "las", "el", "los", "y", "e", "en", "a"}
# «EP», «E.P.», «EI», «E.S.O.», «Bach.»: the stage as covers write it. ESO is matched on the unfolded text, in capitals,
# so that «por eso» is not the stage.
STAGES = {
    "INF": r"\be\.?\s?i\b\.?|infantil",
    "PRI": r"\be\.?\s?p\b\.?|primaria",
    "ESO": r"secundaria",
    "BAC": r"bachillerato|\bbach\b",
}
ESO = re.compile(r"\bE\.?\s?S\.?\s?O\b")
# «6.º», «6º», «6°», «3.er», «1.ª»: the suffix goes right after the number, so «3 o 4 sesiones» is no course.
ORDINAL = r"\.?(?:[º°ª]|(?:o|er|a)\b)"
ORDINAL_WORDS = {1: "primer|primero", 2: "segundo", 3: "tercer|tercero", 4: "cuarto", 5: "quinto", 6: "sexto"}
# An ordinal followed by these words is not the course: «3.er ciclo», «2.º trimestre», «1.ª sesión».
NOT_COURSE = r"(?!\s*(?:ciclo|trimestre|sesion|evaluacion)\b)"
# The cover's fields of the template. Alone on a line they are unfilled; before a value, only a label.
COVER_FIELDS = re.compile(r"area, materia o ambito|nivel/ciclo/curso y etapa")


def _ordinal(number):
    """«6.º», «6º» or «sexto»."""
    return rf"(?:\b{number}{ORDINAL}|\b(?:{ORDINAL_WORDS.get(number, '$^')})\b)"


def _check_cover(package, curriculum, declarations):
    """CUR-006: the template's cover («Portada») names the areas and the course the lomloe iDevice declares. In
    Primaria and Infantil it may give the cycle instead: the 3rd cycle of Primaria is 5th and 6th."""
    subjects = sorted(_criteria(declarations, curriculum)[1])
    # The template's instructions box on the cover lists every cycle and course: not what the cover says. A hidden
    # iDevice is not published.
    cover = [
        i
        for i in package.idevices
        if re.search(r"\bportada\b", _fold(i.page_name)) and i.learner_visible and not template_guidance(i)
    ]
    other = sorted({str(d["dataset"]) for d in declarations if d["dataset"] != DATASET})
    if not subjects and not other:
        return _result("CUR-006", "NOT_APPLICABLE", None, "No hay criterios declarados con los que comparar.")
    if not cover:
        return _result("CUR-006", "NOT_APPLICABLE", None, "El recurso no tiene la portada de la plantilla oficial.")
    if not subjects:
        message = f"No hay currículo fijado para el dataset {', '.join(other)}."
        return _result("CUR-006", "UNKNOWN", None, message)
    units = [" ".join(_fold(u).split()) for i in cover for u in own_units(i)]
    if any(COVER_FIELDS.fullmatch(u) for u in units):
        return _result("CUR-006", "NOT_APPLICABLE", None, "La portada conserva los textos de la plantilla (TPL-001).")
    if not units:
        return _result("CUR-006", "UNKNOWN", None, "No se puede leer el texto de la portada.")
    unknown = [s for s in subjects if s not in curriculum.nodes]
    if unknown:
        return _result("CUR-006", "UNKNOWN", None, f"No están en el currículo: {', '.join(unknown)}.")
    raw = " ".join(own_text(i) for i in cover)
    text = COVER_FIELDS.sub(" ", " ".join(units))
    missing = [s for s in subjects if not _on_cover(text, raw, curriculum, s)]
    evidence = [_location(i) | {"type": i.type} for i in cover]
    if not missing:
        return _result("CUR-006", "PASS", None, "La portada indica el área y el curso declarados.", evidence)
    labels = ", ".join(curriculum.nodes[s].get("prefLabel", s) for s in missing)
    message = f"La portada no coincide con la fundamentación curricular, que marca {labels}."
    return _result("CUR-006", "REVIEW", None, message, evidence)


def _area_words(name):
    """Words of an area's label that the cover must say: the language of «Lengua extranjera (Inglés)», else the first
    two significant words without the Roman numeral of the course («Matemáticas I»)."""
    name = re.sub(r"\s*\([^()]*\)$", "", name)
    language = re.search(r"\(([^()]*)\)$", name)
    if language:
        return [_fold(language[1])]
    words = [w for w in re.findall(r"\w+", name) if w not in AREA_STOPWORDS and not re.fullmatch(r"[IVX]+", w)]
    return [_fold(w) for w in words[:2]]


def _on_cover(text, raw, curriculum, subject):
    # ponytail: the area's first two significant words, «Conocimiento del Medio» for its long name, or its official
    # acronym; an initialism of the long name (CMNSC) is not recognised.
    node = curriculum.nodes[subject]
    materia = curriculum.nodes.get(node.get("materia"), {})
    words = _area_words(materia.get("prefLabel", ""))
    # A one-letter designator goes right after its word: «Matemáticas A», not any «a» on the cover.
    patterns = [rf"\b{a} {b}\b" if len(b) == 1 else rf"\b{b}\b" for a, b in zip(["", *words[:-1]], words, strict=True)]
    area = all(re.search(p, text) for p in patterns) if words else False
    # The acronym is the Materia's notation («PC9N»), also without the stage letter («C9N»): a whole word in capitals.
    acronym = materia.get("notation", "")
    area = area or bool(acronym and re.search(rf"(?<![\w.]){acronym[:1]}?{re.escape(acronym[1:])}(?![\w.])", raw))
    course = curriculum.nodes.get(node.get("curso"), {}).get("notation", "")
    stage, number = node.get("etapa", "").removeprefix("etapa:"), int(course[1:] or 0)
    if not (re.search(STAGES.get(stage, r"$^"), text) or (stage == "ESO" and ESO.search(raw))):
        return False
    said = re.search(_ordinal(number) + NOT_COURSE, text)
    # Primaria has three two-year cycles; Infantil, two of three years (0-3 and 3-6), and its courses go by age: the
    # 4th is the class of 3-year-olds.
    cycle = {"PRI": (number + 1) // 2, "INF": 1 if number <= 3 else 2}.get(stage)
    if cycle:
        said = said or re.search(rf"{_ordinal(cycle)}\s*ciclo\b", text)
    if stage == "INF":
        said = said or re.search(rf"\b{number - 1}\s*anos?\b", text)
    return area and bool(said)


def _pages(idevices):
    names = [f"«{name}»" for name in {i.page_id: i.page_name for i in idevices}.values()]
    return names[0] if len(names) == 1 else f"{', '.join(names[:-1])} y {names[-1]}"


def _result(rule, status, target, message, evidence=()):
    return {
        "rule": rule,
        "status": status,
        "target": target,
        "message": message,
        "location": None,
        "evidence": list(evidence),
    }


def _activities(package):
    """iDevices of the whole resource grouped by activity_kind."""
    groups = {
        "actividad": [],
        "autoevaluacion": [],
        "herramienta": [],
        "seguimiento": [],
        "informativo": [],
        "sin_interpretar": [],
    }
    for idevice in package.idevices:
        if is_teacher_advice(idevice):
            continue
        kind = activity_kind(idevice)
        if _unwritten_checklist(idevice):
            continue
        if idevice.learner_visible or (idevice.teacher_only and kind == "herramienta"):
            groups[kind].append(_location(idevice) | {"type": idevice.type})
    return groups


def _check_activities(target, activities):
    """EVD-003: some interactive activity learners can see. Absence is never a FAIL."""
    if activities["actividad"]:
        return _result(
            "EVD-003",
            "PASS",
            target,
            "El recurso tiene actividades interactivas visibles; no se comprueba cuál trabaja este criterio.",
            activities["actividad"],
        )
    if activities["sin_interpretar"]:
        kinds = sorted({a["type"] for a in activities["sin_interpretar"]})
        return _result("EVD-003", "UNKNOWN", target, f"No se interpretan los iDevices de tipo {kinds}.")
    return _result(
        "EVD-003",
        "REVIEW",
        target,
        "No hay actividades interactivas visibles; puede haber tareas dentro de los textos.",
    )


def _check_idevice(idevice, curriculum, activities, scope, rules):
    try:
        props = load_json(idevice.json_properties or "")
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
        return {"dataset": dataset, "selections": []}, [_result(rule, "UNKNOWN", None, message) for rule in rules]

    results, selections = [], []
    for n, selection in enumerate(props["lomloeSelections"]):
        kind = selection.get("type") if isinstance(selection, dict) else None
        code = selection.get(CODE_FIELD[kind]) if isinstance(kind, str) and kind in CODE_FIELD else None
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
        results += _check_selection(kind, target, selection, curriculum, scope)
        if kind == "criterio":
            results.append(_check_activities(target, activities))

    if not selections and not results:
        results = [
            _result(rule, "NOT_APPLICABLE", None, "La declaración está vacía.") for rule in rules if rule != "DEC-002"
        ]
    results.append(_check_summary(props.get("lomloeSummaryHtml"), selections))
    return {"dataset": dataset, "selections": selections}, results


def _check_selection(kind, target, selection, curriculum, scope):
    node = curriculum.nodes.get(target)
    if node is None:
        return [_result("CUR-001", "FAIL", target, "El código no existe en la versión fijada del currículo.")]
    results = [_result("CUR-001", "PASS", target, "El código existe en la versión fijada del currículo.")]
    if scope:
        owner = node.get("materia_curso")
        if owner in scope:
            results.append(_result("CUR-002", "PASS", target, f"Pertenece a {owner}, dentro del alcance."))
        else:
            message = (
                f"Pertenece a {owner}, fuera del alcance {scope}. "
                "Si el recurso es interdisciplinar, declara también esa materia."
            )
            results.append(_result("CUR-002", "FAIL", target, message))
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
        # A copy of unexpected shape (not a list of strings) is no copy of the descriptors: it never matches.
        declared = selection.get("competenciasClave") or []
        valid = isinstance(declared, list) and all(isinstance(c, str) for c in declared)
        copied = set(declared) if valid else None
        same_descriptors = copied == set(node.get("descriptores") or [])
        if same_text and same_descriptors:
            results.append(_result("DEC-001", "PASS", target, "Texto y descriptores coinciden con los oficiales."))
        elif same_text and copied and copied <= KEY_COMPETENCES:
            message = (
                "La copia guarda las competencias clave en lugar de los descriptores operativos: "
                "vuelve a marcar el criterio. Es deriva del dataset, no error pedagógico."
            )
            results.append(_result("DEC-001", "FAIL", target, message))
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


# The eight key competences (Real Decreto 217/2022, anexo I); descriptors add a number (CCL1, STEM2…).
KEY_COMPETENCES = {"CCL", "CP", "STEM", "CD", "CPSAA", "CC", "CE", "CCEC"}


def _check_course(target, curriculum):
    """CUR-005: the declared subject is taught in the declared course (Anexo 5 of Decreto 30/2023)."""
    if target in curriculum.nodes:
        return _result("CUR-005", "PASS", target, "La materia se imparte en ese curso.")
    notation = target.removeprefix("asig:")
    subject, course = curriculum.nodes.get(f"materia:{notation[:-2]}"), f"curso:{notation[:1]}{notation[-2:]}"
    if subject and course in curriculum.nodes:
        message = f"{subject.get('prefLabel')} no se imparte en {course}; se imparte en {subject.get('cursos')}."
        return _result("CUR-005", "FAIL", target, message)
    return _result("CUR-005", "FAIL", target, "No es una materia y curso de la versión fijada del currículo.")


def _check_summary(html, selections):
    shown = _SummaryCodes.parse(html if isinstance(html, str) else "")
    declared = {(s["type"], s["code"], s.get("partial", False)) for s in selections}
    if shown == declared:
        return _result("DEC-002", "PASS", "lomloeSummaryHtml", "El resumen coincide con las selecciones.")
    extra = sorted(c for _, c, _ in shown - declared)
    missing = sorted(c for _, c, _ in declared - shown)
    return _result(
        "DEC-002",
        "FAIL",
        "lomloeSummaryHtml",
        "El resumen no coincide con las selecciones (mandan las selecciones). "
        f"Solo en el resumen: {extra}; solo en las selecciones: {missing}.",
    )


def _norm(text):
    return " ".join(unicodedata.normalize("NFC", text if isinstance(text, str) else "").split())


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
