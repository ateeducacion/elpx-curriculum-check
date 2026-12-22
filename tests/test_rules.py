import json
import time
from dataclasses import replace

import pytest

from elpx_curriculum_check.curriculum import Curriculum, load_curriculum
from elpx_curriculum_check.elpx import Idevice, Package, Page, read_package
from elpx_curriculum_check.rules import (
    OA_RULES,
    RULES,
    SA_RULES,
    SELF_OR_PEER_NOTE,
    _mentions_self_or_peer,
    advice_text,
    check,
    is_teacher_advice,
    template_guidance,
)

# FAIL results (rule, target) that each lomloe case of the corpus must produce, and nothing else.
EXPECTED_FAILS = {
    "valid/lomloe-es-cn": set(),
    "valid/lomloe-interdisciplinary": set(),
    "valid/lomloe-teacher-only": set(),
    "valid/lomloe-with-quiz": set(),
    "edge/lomloe-empty": set(),
    "edge/lomloe-unknown-code": {("CUR-001", "sb:BLAM02SBII.1.")},
    "edge/lomloe-stale-text": {("DEC-001", "crit:B6RO01CE3.3")},
    "edge/lomloe-summary-mismatch": {("DEC-002", "lomloeSummaryHtml")},
    "edge/lomloe-malformed-selections": {("DEC-003", "lomloeSelections[0]"), ("DEC-003", "lomloeSelections[1]")},
}


@pytest.fixture(scope="module")
def curriculum(curriculum_path):
    return load_curriculum(curriculum_path)


def fails(report):
    return {(r["rule"], r["target"]) for r in report["results"] if r["status"] == "FAIL"}


@pytest.mark.parametrize("case", sorted(EXPECTED_FAILS))
def test_lomloe_cases_fail_exactly_the_expected_rules(corpus, curriculum, case):
    root, _ = corpus
    report = check(read_package(root / f"{case}.elpx"), curriculum)
    assert fails(report) == EXPECTED_FAILS[case]
    assert len(report["declarations"]) == 1


def test_valid_declarations_resolve_every_code(corpus, curriculum):
    root, _ = corpus
    report = check(read_package(root / "valid/lomloe-es-cn.elpx"), curriculum)
    passed = {(r["rule"], r["target"]) for r in report["results"] if r["status"] == "PASS"}
    assert {("CUR-001", "crit:SBIG01CE1.1"), ("CUR-001", "sb:SBIG01SBI.1"), ("DEC-001", "crit:SBIG01CE1.1")} <= passed


def test_resources_without_a_declaration_are_not_applicable(corpus, curriculum):
    root, index = corpus
    for case in index["cases"]:
        if "idevice:lomloe" in case["tags"] or not case["expected"]["valid"]:
            continue
        if {"all-idevices", "legacy"} & set(case["tags"]):  # one has a declaration too; the other is not read
            continue
        report = check(read_package(root / case["file"]), curriculum)
        assert report["declarations"] == [], case["id"]
        about_declarations = [r for r in report["results"] if r["rule"] not in ("TIP-001", "TERM-001", "TPL-001")]
        assert {r["status"] for r in about_declarations} == {"NOT_APPLICABLE"}, case["id"]
        assert {r["rule"] for r in report["results"]} == set(RULES) - set(OA_RULES) - set(SA_RULES), case["id"]


def test_pairs_change_the_declaration(corpus, curriculum):
    root, _ = corpus

    def selections(name):
        return check(read_package(root / name), curriculum)["declarations"][0]["selections"]

    base = selections("valid/lomloe-es-cn.elpx")
    partial = selections("pairs/lomloe-partial-changed.elpx")
    removed = selections("pairs/lomloe-criterion-removed.elpx")
    assert {"type": "criterio", "code": "SBIG01CE1.1", "partial": False} in base
    assert {"type": "criterio", "code": "SBIG01CE1.1", "partial": True} in partial
    assert [s for s in removed if s["type"] == "criterio"] == []
    assert len(removed) == len(base) - 1


def test_report_pins_the_package_and_the_curriculum(corpus, curriculum):
    root, index = corpus
    case = next(c for c in index["cases"] if c["id"] == "valid/lomloe-es-cn")
    report = check(read_package(root / case["file"]), curriculum)
    assert report["package"]["sha256"] == case["sha256"]
    assert report["curriculum"] == {"version": "1.1.5", "sha256": curriculum.sha256}
    assert report["curriculum"]["sha256"] == "7ee3b1330a3e3feb52b3ec02c3a169a60ba82f9372efb76358687c2a7176aa27"
    location = report["results"][0]["location"]
    assert location["idevice_id"]
    assert location["page_id"]
    assert location["block_id"]


# Synthetic inputs for what the corpus does not cover.

CRITERION = {
    "id": "crit:X01CE1.1",
    "tipo": "CriterioEvaluacion",
    "notation": "X01CE1.1",
    "definition": "Old.",
    "descriptores": [],
}


def lomloe_package(properties, *others):
    """A package with one lomloe iDevice and, after it, the (type, learner_visible) iDevices given."""
    raw = properties if isinstance(properties, str) else json.dumps(properties)
    idevices = [Idevice("p", "Page", "b", "i", "lomloe", raw, True)]
    idevices += [Idevice("p", "Page", "b", f"i{n}", kind, None, shown) for n, (kind, shown) in enumerate(others)]
    return Package(sha256="0" * 64, idevices=idevices)


def declaring(code, dataset="ES-CN"):
    selection = {
        "type": "criterio",
        "codigoCriterio": code,
        "descripcionCriterio": "Old.",
        "competenciasClave": [],
        "partial": False,
    }
    return {"lomloeDataset": dataset, "lomloeSelections": [selection], "lomloeSummaryHtml": ""}


def statuses(report, rule):
    return [r["status"] for r in report["results"] if r["rule"] == rule]


def test_a_retired_criterion_asks_for_review_and_names_its_replacement():
    curriculum = Curriculum(
        "test",
        "0" * 64,
        {
            "crit:X01CE1.1": CRITERION | {"obsoleto": True, "sustituido_por": "crit:X01CE1.2"},
        },
    )
    report = check(lomloe_package(declaring("X01CE1.1")), curriculum)
    [result] = [r for r in report["results"] if r["rule"] == "CUR-004"]
    assert result["status"] == "REVIEW"
    assert "crit:X01CE1.2" in result["message"]


def test_a_current_criterion_passes_the_retirement_check():
    curriculum = Curriculum("test", "0" * 64, {"crit:X01CE1.1": CRITERION})
    assert statuses(check(lomloe_package(declaring("X01CE1.1")), curriculum), "CUR-004") == ["PASS"]


def test_a_dataset_without_a_pinned_curriculum_is_unknown():
    curriculum = Curriculum("test", "0" * 64, {"crit:X01CE1.1": CRITERION})
    report = check(lomloe_package(declaring("X01CE1.1", dataset="ES-AN")), curriculum)
    assert {r["status"] for r in report["results"] if r["location"]} == {"UNKNOWN"}
    assert {(r["rule"], r["status"]) for r in report["results"] if not r["location"]} == {
        ("CUR-002", "NOT_APPLICABLE"),
        ("CUR-005", "NOT_APPLICABLE"),
        ("TIP-001", "UNKNOWN"),
        ("TERM-001", "NOT_APPLICABLE"),
        ("TPL-001", "PASS"),
        ("CUR-006", "NOT_APPLICABLE"),
    }


def test_json_properties_that_are_not_json_fail_the_format_rule():
    report = check(lomloe_package("{not json"), Curriculum("test", "0" * 64, {}))
    assert fails(report) == {("DEC-003", "jsonProperties")}


def test_copied_descriptors_that_differ_from_the_official_ones_fail():
    curriculum = Curriculum("test", "0" * 64, {"crit:X01CE1.1": CRITERION | {"descriptores": ["CCL1", "STEM4"]}})
    properties = declaring("X01CE1.1")
    properties["lomloeSelections"][0]["competenciasClave"] = ["CCL1"]
    [result] = [r for r in check(lomloe_package(properties), curriculum)["results"] if r["rule"] == "DEC-001"]
    assert result["status"] == "FAIL"
    assert "descriptores" in result["message"]


def test_a_copy_with_only_key_competences_says_so():
    """eXeLearning once saved the key competences (CCL, STEM…) instead of the descriptors (#29)."""
    descriptors = ["CCL1", "STEM1", "STEM2", "CD3", "CPSAA3", "CE1", "CCEC4"]
    curriculum = Curriculum("test", "0" * 64, {"crit:X01CE1.1": CRITERION | {"descriptores": descriptors}})
    properties = declaring("X01CE1.1")
    properties["lomloeSelections"][0]["competenciasClave"] = ["CCL", "STEM", "CD", "CPSAA", "CE", "CCEC"]
    [result] = [r for r in check(lomloe_package(properties), curriculum)["results"] if r["rule"] == "DEC-001"]
    assert result["status"] == "FAIL"
    assert "competencias clave en lugar de los descriptores operativos" in result["message"]
    assert "vuelve a marcar el criterio" in result["message"]


def evd003(report):
    return [
        (r["status"], r["target"], [e["idevice_id"] for e in r["evidence"]])
        for r in report["results"]
        if r["rule"] == "EVD-003"
    ]


def test_a_visible_evaluable_activity_is_evidence_for_each_declared_criterion():
    curriculum = Curriculum("test", "0" * 64, {"crit:X01CE1.1": CRITERION})
    package = lomloe_package(declaring("X01CE1.1"), ("trueorfalse", True), ("quick-questions", False), ("text", True))
    assert evd003(check(package, curriculum)) == [("PASS", "crit:X01CE1.1", ["i0"])]


def test_without_evaluable_activities_a_person_reviews_the_texts():
    curriculum = Curriculum("test", "0" * 64, {"crit:X01CE1.1": CRITERION})
    package = lomloe_package(declaring("X01CE1.1"), ("text", True), ("trueorfalse", False))
    assert evd003(check(package, curriculum)) == [("REVIEW", "crit:X01CE1.1", [])]


def test_an_idevice_that_is_not_interpreted_makes_the_evidence_unknown():
    curriculum = Curriculum("test", "0" * 64, {"crit:X01CE1.1": CRITERION})
    package = lomloe_package(declaring("X01CE1.1"), ("text", True), ("future-widget", True))
    [(status, _, _)] = evd003(check(package, curriculum))
    assert status == "UNKNOWN"


def test_the_corpus_declarations_beside_a_text_need_review(corpus, curriculum):
    root, _ = corpus
    report = check(read_package(root / "valid/lomloe-es-cn.elpx"), curriculum)
    assert evd003(report) == [("REVIEW", "crit:SBIG01CE1.1", [])]


def test_an_unknown_idevice_type_in_the_corpus_is_not_interpreted():
    from elpx_curriculum_check.rules import activity_kind

    def dev(kind, *, teacher_only=False):
        return Idevice("p", "Page", "b", "i", kind, None, not teacher_only, teacher_only=teacher_only)

    assert activity_kind(dev("future-widget")) == "sin_interpretar"
    assert activity_kind(dev("trueorfalse")) == "actividad"
    assert activity_kind(dev("checklist")) == "autoevaluacion"
    assert activity_kind(dev("rubric", teacher_only=True)) == "herramienta"
    assert activity_kind(dev("progress-report")) == "seguimiento"
    assert activity_kind(dev("lomloe")) == "informativo"


def test_a_quiz_on_a_sibling_page_is_evidence_for_the_declaration(corpus, curriculum):
    root, _ = corpus
    report = check(read_package(root / "valid/lomloe-with-quiz.elpx"), curriculum)
    [result] = [r for r in report["results"] if r["rule"] == "EVD-003"]
    assert (result["status"], result["target"]) == ("PASS", "crit:SBIG01CE1.1")
    assert [(e["page_name"], e["type"]) for e in result["evidence"]] == [("Comprueba lo aprendido", "trueorfalse")]


# CUR-002 and CUR-005: the scope is declared by the user (--scope), never inferred from the declarations.


def results(report, rule):
    return [(r["status"], r["target"]) for r in report["results"] if r["rule"] == rule]


def test_without_a_scope_course_and_subject_rules_are_not_applicable(corpus, curriculum):
    root, _ = corpus
    report = check(read_package(root / "valid/lomloe-interdisciplinary.elpx"), curriculum)
    assert report["scope"] == []
    assert statuses(report, "CUR-002") == ["NOT_APPLICABLE"]
    assert statuses(report, "CUR-005") == ["NOT_APPLICABLE"]


def test_a_criterion_of_another_subject_is_outside_the_scope(corpus, curriculum):
    root, _ = corpus
    report = check(read_package(root / "valid/lomloe-interdisciplinary.elpx"), curriculum, scope=["SBIG01"])
    assert report["scope"] == ["asig:SBIG01"]
    assert fails(report) == {("CUR-002", "crit:SMAT01CE1.1")}
    [message] = [r["message"] for r in report["results"] if r["rule"] == "CUR-002" and r["status"] == "FAIL"]
    assert "asig:SMAT01" in message


def test_an_interdisciplinary_resource_passes_when_it_declares_every_subject(corpus, curriculum):
    root, _ = corpus
    package = read_package(root / "valid/lomloe-interdisciplinary.elpx")
    report = check(package, curriculum, scope=["asig:SBIG01", "SMAT01"])
    assert fails(report) == set()
    assert results(report, "CUR-002") == [("PASS", "crit:SBIG01CE1.1"), ("PASS", "crit:SMAT01CE1.1")]
    assert results(report, "CUR-005") == [("PASS", "asig:SBIG01"), ("PASS", "asig:SMAT01")]


def test_a_subject_is_not_taught_in_every_course(corpus, curriculum):
    root, _ = corpus
    report = check(read_package(root / "valid/lomloe-es-cn.elpx"), curriculum, scope=["SBIG02"])
    [result] = [r for r in report["results"] if r["rule"] == "CUR-005"]
    assert (result["status"], result["target"]) == ("FAIL", "asig:SBIG02")
    assert "curso:S01" in result["message"]
    assert "curso:S03" in result["message"]
    assert results(report, "CUR-002") == [
        ("FAIL", "crit:SBIG01CE1.1"),
        ("FAIL", "sb:SBIG01SBI.1"),
        ("FAIL", "sb:SBIG01SBI.2"),
    ]


def test_an_unknown_subject_fails_the_course_rule(curriculum):
    report = check(lomloe_package(declaring("SBIG01CE1.1")), curriculum, scope=["XXXX01"])
    assert results(report, "CUR-005") == [("FAIL", "asig:XXXX01")]


def test_a_code_missing_from_the_curriculum_is_not_judged_against_the_scope(corpus, curriculum):
    root, _ = corpus
    report = check(read_package(root / "edge/lomloe-unknown-code.elpx"), curriculum, scope=["BLAM02"])
    assert results(report, "CUR-002") == []


def test_the_scope_is_checked_even_without_a_declaration(corpus, curriculum):
    root, _ = corpus
    report = check(read_package(root / "valid/seeded-small.elpx"), curriculum, scope=["SBIG01"])
    assert results(report, "CUR-005") == [("PASS", "asig:SBIG01")]
    assert statuses(report, "CUR-002") == ["NOT_APPLICABLE"]


def test_evd003_cites_only_actividad_idevices_and_excludes_checklists():
    curriculum = Curriculum("test", "0" * 64, {"crit:X01CE1.1": CRITERION})
    package = lomloe_package(
        declaring("X01CE1.1"),
        ("complete", True),
        ("sort", True),
        ("classify", True),
        ("complete", True),
        ("sort", True),
        ("checklist", True),
        ("checklist", True),
        ("checklist", True),
        ("checklist", True),
    )
    assert evd003(check(package, curriculum)) == [("PASS", "crit:X01CE1.1", ["i0", "i1", "i2", "i3", "i4"])]


def test_only_visible_rubric_or_teacher_tool_gives_review_in_evd003():
    curriculum = Curriculum("test", "0" * 64, {"crit:X01CE1.1": CRITERION})
    visible_rubric = lomloe_package(declaring("X01CE1.1"), ("rubric", True))
    assert evd003(check(visible_rubric, curriculum)) == [("REVIEW", "crit:X01CE1.1", [])]

    teacher_rubric = Package(
        sha256="0" * 64,
        idevices=[
            Idevice("p", "Page", "b", "i", "lomloe", json.dumps(declaring("X01CE1.1")), True),
            Idevice("p", "Page", "b", "i0", "rubric", None, False, teacher_only=True),
        ],
    )
    assert evd003(check(teacher_rubric, curriculum)) == [("REVIEW", "crit:X01CE1.1", [])]


# Resource type (OA or SA), #34.


def oa_package(*criteria, extra_pages=(), title="Mi propuesta", teacher_rubric=False):
    """An OA built from the template: Justificación, Guía didáctica and its sections, ¿Qué he aprendido?"""
    selections = [
        {"type": "criterio", "codigoCriterio": c, "descripcionCriterio": "Old.", "competenciasClave": []}
        for c in criteria
    ]
    props = {"lomloeDataset": "ES-CN", "lomloeSelections": selections, "lomloeSummaryHtml": ""}
    names = ["Justificación", "Guía didáctica", "Fundamentación curricular", "Enfoque metodológico", "Recursos"]
    names += ["¿Qué he aprendido?", *extra_pages]
    pages = [Page(f"p{n}", name, "", n, True) for n, name in enumerate(names)]
    idevices = [Idevice("p2", "Fundamentación curricular", "b", "i", "lomloe", json.dumps(props), True)]
    if teacher_rubric:
        idevices.append(Idevice("p1", "Guía didáctica", "b", "r", "rubric", None, False, teacher_only=True))
    return Package("0" * 64, idevices, {"pp_title": title}, pages)


def two_subjects():
    nodes = {
        f"crit:{code}": CRITERION | {"id": f"crit:{code}", "notation": code, "materia_curso": subject}
        for code, subject in (("X01CE1.1", "asig:X01"), ("X01CE1.2", "asig:X01"), ("Y01CE1.1", "asig:Y01"))
    }
    return Curriculum("test", "0" * 64, nodes)


def test_an_oa_with_one_criterion_and_a_guide_without_assessment_is_detected_as_oa():
    report = check(oa_package("X01CE1.1"), two_subjects())
    kind = report["resourceType"]
    assert (kind["declared"], kind["detected"], kind["confidence"]) == (None, "oa", "medium")
    assert [s["reason"] for s in kind["signals"]] == [
        "su guía didáctica no tiene evaluación con contenido propio",
        "declara un solo criterio",
    ]
    assert statuses(report, "TIP-001") == ["PASS"]


def test_the_declared_type_wins_over_the_detected_one():
    report = check(oa_package("X01CE1.1"), two_subjects(), resource_type="sa", includes_evaluation=True)
    kind = report["resourceType"]
    assert (kind["declared"], kind["detected"], kind["includesEvaluation"]) == ("sa", "oa", False)
    assert statuses(report, "TIP-001") == ["PASS"]


def test_a_title_starting_with_sa_or_oa_is_enough():
    assert check(oa_package("X01CE1.1", title="SA 3: El agua"), two_subjects())["resourceType"]["detected"] == "sa"
    plain = check(Package("0" * 64, [], {"pp_title": "OA - Fracciones"}), two_subjects())["resourceType"]
    assert (plain["detected"], plain["confidence"]) == ("oa", "high")
    assert check(Package("0" * 64, [], {"pp_title": "Sacapuntas"}), two_subjects())["resourceType"]["detected"] is None
    for title, kind in (("SA1: El agua", "sa"), ("OA2. Fracciones", "oa"), ("Sábado", None)):
        assert check(Package("0" * 64, [], {"pp_title": title}), two_subjects())["resourceType"]["detected"] == kind


def test_assessment_pages_many_criteria_two_subjects_and_teacher_tools_point_to_sa():
    package = oa_package(
        "X01CE1.1", "X01CE1.2", "Y01CE1.1", extra_pages=("Evaluación", "Temporalización"), teacher_rubric=True
    )
    kind = check(package, two_subjects())["resourceType"]
    reasons = [s["reason"] for s in kind["signals"] if s["supports"] == "sa"]
    assert kind["detected"] == "sa"
    assert "declara 3 criterios" in reasons
    assert "declara criterios de 2 materias" in reasons
    assert "tiene una rúbrica o lista de cotejo solo para el profesorado" in reasons
    assert any("«Temporalización»" in r for r in reasons)


def test_self_assessment_is_not_an_assessment_page():
    kind = check(oa_package("X01CE1.1", extra_pages=("Autoevaluación",)), two_subjects())["resourceType"]
    assert kind["detected"] == "oa"


def test_without_a_declared_or_confident_type_tip001_is_unknown():
    report = check(Package("0" * 64, []), two_subjects())
    assert report["resourceType"] == {
        "declared": None,
        "detected": None,
        "includesEvaluation": False,
        "confidence": None,
        "signals": [],
    }
    assert statuses(report, "TIP-001") == ["UNKNOWN"]


def test_the_shared_template_names_are_not_signals_of_an_oa():
    """OA and SA use the same official template: its page names say nothing about the type (#44 review)."""
    kind = check(oa_package("X01CE1.1", "X01CE1.2", "Y01CE1.1"), two_subjects())["resourceType"]
    assert [s["supports"] for s in kind["signals"]] == ["oa", "sa", "sa"]
    assert kind["detected"] == "sa"


def template_evaluation(text):
    """An OA that keeps the template's «Guía didáctica > Evaluación» page with the given text."""
    package = oa_package("X01CE1.1", extra_pages=("Evaluación",))
    page = next(p for p in package.pages if p.name == "Evaluación")
    box = Idevice(page.page_id, "Evaluación", "b", "e", "text", None, True, text)
    return Package(package.sha256, [*package.idevices, box], package.properties, package.pages)


def test_the_template_evaluation_page_counts_only_with_its_own_content():
    hint = "<p>Si la propuesta del REA lo requiere, indica los instrumentos (borrar antes de publicar).</p>"
    assert check(template_evaluation(hint), two_subjects())["resourceType"]["detected"] == "oa"
    own = "<p>Instrumento: exposición oral. Técnica: observación sistemática.</p>"
    kind = check(template_evaluation(own), two_subjects())["resourceType"]
    assert "sa" in [s["supports"] for s in kind["signals"]]


def test_advice_text_is_empty_outside_teacher_recommendations():
    box = Idevice("p", "Page", "b", "i", "text", None, True, "<p>Técnica: observación sistemática.</p>")
    assert advice_text(box) == []


def test_template_guidance_is_not_own_content():
    """«Ejemplo de redacción» boxes and the template's text in «Recomendaciones para el profesorado» are guidance."""
    example = "<p>Ejemplo de redacción: en este REA se evaluará con una rúbrica.</p>"
    assert check(template_evaluation(example), two_subjects())["resourceType"]["detected"] == "oa"
    package = template_evaluation("<p>Instrumento: exposición oral.</p>")
    *rest, box = package.idevices
    advice = Idevice(
        box.page_id,
        box.page_name,
        "b",
        "e",
        "text",
        None,
        True,
        "<p>Escribir aquí la información para el profesorado.</p>",
        "Recomendaciones para el profesorado",
    )
    package = Package(package.sha256, [*rest, advice], package.properties, package.pages)
    assert check(package, two_subjects())["resourceType"]["detected"] == "oa"


def test_teacher_recommendations_do_not_make_an_evaluation_section_of_their_own():
    package = oa_package("X01CE1.1", extra_pages=("Evaluación",))
    advice = Idevice(
        "p5",
        "Evaluación",
        "b",
        "e",
        "text",
        None,
        False,
        "<p>Técnica: observación sistemática.</p>",
        "Recomendaciones para el profesorado",
        teacher_only=True,
    )
    package = Package(package.sha256, [*package.idevices, advice], package.properties, package.pages)
    assert check(package, two_subjects())["resourceType"]["detected"] == "oa"


def test_includes_evaluation_only_applies_to_a_declared_oa():
    package = oa_package("X01CE1.1")
    assert (
        check(package, two_subjects(), resource_type="sa", includes_evaluation=True)["resourceType"][
            "includesEvaluation"
        ]
        is False
    )
    assert (
        check(package, two_subjects(), resource_type="auto", includes_evaluation=True)["resourceType"][
            "includesEvaluation"
        ]
        is False
    )
    assert (
        check(package, two_subjects(), resource_type="oa", includes_evaluation=True)["resourceType"][
            "includesEvaluation"
        ]
        is True
    )


# Rules for a learning object (OA), #35.

JUSTIFICATION = (
    "<p>Se aprenderá a reconocer los volcanes de Canarias a través de imágenes y mapas, "
    "con la finalidad de valorar el paisaje de las islas.</p>"
)


def full_oa(*criteria, justification=JUSTIFICATION, activities=("complete",), learned=True, texts=()):
    """A complete OA: justification, guide with the lomloe iDevice, activities and «¿Qué he aprendido?»."""
    base = oa_package(*criteria)
    names = ["Justificación", "Guía didáctica", "Fundamentación curricular", "Volcanes"]
    names += ["¿Qué he aprendido?"] if learned else []
    pages = [Page(f"p{n}", name, "", n, True) for n, name in enumerate(names)]
    idevices = [
        Idevice("p0", "Justificación", "b0", "j", "text", None, True, justification),
        base.idevices[0],
        *(Idevice("p3", "Volcanes", "b3", f"a{n}", kind, None, True) for n, kind in enumerate(activities)),
        *(Idevice("p3", "Volcanes", "b3", f"t{n}", "text", None, True, html) for n, html in enumerate(texts)),
    ]
    if learned:
        idevices.append(
            Idevice("p4", "¿Qué he aprendido?", "b4", "l", "text", None, True, "<p>Escribe tres ideas.</p>")
        )
    return Package("0" * 64, idevices, {"pp_title": "Volcanes"}, pages)


def oa_results(report):
    return {
        r["rule"]: (r["status"], [e["idevice_id"] for e in r["evidence"]])
        for r in report["results"]
        if r["rule"].startswith("OA-")
    }


def test_a_complete_oa_without_assessment_passes_every_oa_rule():
    report = check(full_oa("X01CE1.1"), two_subjects(), resource_type="oa")
    assert {rule: status for rule, (status, _) in oa_results(report).items()} == {
        "OA-001": "PASS",
        "OA-002": "PASS",
        "OA-003": "PASS",
        "OA-004": "PASS",
        "OA-005": "PASS",
    }
    assert oa_results(report)["OA-002"] == ("PASS", ["a0"])
    assert statuses(report, "EVD-003") == []


def test_more_than_two_criteria_or_two_subjects_ask_for_review_in_oa001():
    many = check(full_oa("X01CE1.1", "X01CE1.2", "Y01CE1.1"), two_subjects(), resource_type="oa")
    assert statuses(many, "OA-001") == ["REVIEW"]
    mixed = check(full_oa("X01CE1.1", "Y01CE1.1"), two_subjects(), resource_type="oa")
    assert statuses(mixed, "OA-001") == ["REVIEW"]


def test_an_oa_without_activities_or_with_uninterpreted_ones():
    none = check(full_oa("X01CE1.1", activities=()), two_subjects(), resource_type="oa")
    assert statuses(none, "OA-002") == ["REVIEW"]
    cards = check(full_oa("X01CE1.1", activities=("flipcards",)), two_subjects(), resource_type="oa")
    assert statuses(cards, "OA-002") == ["UNKNOWN"]


def test_grades_in_an_oa_without_assessment_ask_for_review():
    graded = full_oa("X01CE1.1", texts=("<p>Necesitas una <b>nota mínima</b> de 5 sobre 10.</p>",))
    assert oa_results(check(graded, two_subjects(), resource_type="oa"))["OA-003"] == ("REVIEW", ["t0"])
    declared = check(graded, two_subjects(), resource_type="oa", includes_evaluation=True)
    assert statuses(declared, "OA-003") == ["NOT_APPLICABLE"]


def test_metacognition_is_a_learned_page_or_a_visible_reflection():
    without = check(full_oa("X01CE1.1", learned=False), two_subjects(), resource_type="oa")
    # Metacognition is required in the project's framework: its absence is a REVIEW (#73).
    assert statuses(without, "OA-004") == ["REVIEW"]
    checklist = full_oa("X01CE1.1", learned=False, activities=("complete", "checklist"))
    assert statuses(check(checklist, two_subjects(), resource_type="oa"), "OA-004") == ["REVIEW"]


def test_the_justification_needs_what_how_and_why():
    partial = full_oa("X01CE1.1", justification="<p>Se aprenderá a reconocer volcanes a través de mapas.</p>")
    assert statuses(check(partial, two_subjects(), resource_type="oa"), "OA-005") == ["REVIEW"]
    missing = oa_package("X01CE1.1")
    assert statuses(check(missing, two_subjects(), resource_type="oa"), "OA-005") == ["REVIEW"]


def test_oa_rules_are_not_applicable_to_an_sa_and_absent_without_a_type():
    sa = check(full_oa("X01CE1.1"), two_subjects(), resource_type="sa")
    assert {status for status, _ in oa_results(sa).values()} == {"NOT_APPLICABLE"}
    assert statuses(sa, "EVD-003") == ["PASS"]
    unknown = check(Package("0" * 64, []), two_subjects())
    assert oa_results(unknown) == {}


# The official template's guidance boxes, left in by the author (#45 review).


def test_the_template_example_does_not_pass_the_justification():
    example = (
        "<p>Ejemplo de redacción (pulsa la papelera cuando lo hayas leído): En este REA se aprenderá a reconocer "
        "volcanes a través de mapas con la finalidad de comprender el relieve.</p>"
    )
    package = full_oa("X01CE1.1", justification="<p>Escribir aquí la justificación del REA.</p>")
    box = Idevice("p0", "Justificación", "b0", "x", "text", None, True, example)
    package = Package(package.sha256, [*package.idevices, box], package.properties, package.pages)
    assert statuses(check(package, two_subjects(), resource_type="oa"), "OA-005") == ["REVIEW"]


def test_a_negated_grade_or_the_teacher_recommendations_are_not_a_grade():
    for text in ("<p>No es una prueba ni recoge calificación.</p>", "<p>Actividad sin calificación.</p>"):
        report = check(full_oa("X01CE1.1", texts=(text,)), two_subjects(), resource_type="oa")
        assert statuses(report, "OA-003") == ["PASS"], text
    package = full_oa("X01CE1.1")
    advice = Idevice(
        "p3",
        "Volcanes",
        "b9",
        "r",
        "text",
        None,
        False,
        "<p>Calificación sobre 10.</p>",
        "Recomendaciones para el profesorado",
        teacher_only=True,
    )
    package = Package(package.sha256, [*package.idevices, advice], package.properties, package.pages)
    assert statuses(check(package, two_subjects(), resource_type="oa"), "OA-003") == ["PASS"]


def test_the_template_evaluation_page_does_not_make_an_oa_include_assessment():
    package = full_oa("X01CE1.1", texts=("<p>Nota mínima: 5.</p>",))
    pages = [*package.pages, Page("p9", "Evaluación", "", 9, True)]
    hint = "<p>Si la propuesta del REA lo requiere, indica los instrumentos (borrar antes de publicar).</p>"
    box = Idevice("p9", "Evaluación", "b", "e", "text", None, True, hint)
    package = Package(package.sha256, [*package.idevices, box], package.properties, pages)
    assert statuses(check(package, two_subjects(), resource_type="oa"), "OA-003") == ["REVIEW"]


# Rules for a learning situation (SA) and the assessment vocabulary (TERM-001), #36.

GUIDE = (
    "<p>Contextualización: el alumnado vive en una isla volcánica. Reto: ¿podemos predecir una erupción?</p>"
    "<p>Producto final: un mapa de riesgos de la isla.</p>"
    "<p>X01CE1.1 · Instrumento: exposición oral · Técnica: observación sistemática · Herramienta: rúbrica</p>"
    "<p>X01CE1.2 · Instrumento: maqueta del volcán · Técnica: análisis de producciones · "
    "Herramienta: lista de cotejo</p>"
    "<p>Al final, autoevaluación: reflexiona sobre qué estrategias te han ayudado a aprender.</p>"
)


def sa_package(guide=GUIDE, *, criteria=("X01CE1.1", "X01CE1.2"), activities=(), teacher=None, rubric=False):
    """An SA with its guide (a text iDevice on «Guía didáctica»), optional teacher-only text and activities."""
    base = oa_package(*criteria)
    idevices = [base.idevices[0], Idevice("p1", "Guía didáctica", "b1", "g", "text", None, True, guide)]
    idevices += [Idevice("p5", "Actividades", "b5", f"a{n}", kind, None, True) for n, kind in enumerate(activities)]
    if teacher:
        idevices.append(Idevice("p1", "Guía didáctica", "b1", "d", "text", None, False, teacher, teacher_only=True))
    if rubric:
        idevices.append(Idevice("p1", "Guía didáctica", "b1", "r", "rubric", None, False, teacher_only=True))
    names = ("Justificación", "Guía didáctica", "Fundamentación curricular", "Enfoque metodológico", "Recursos")
    pages = [Page(f"p{n}", name, "", n, True) for n, name in enumerate((*names, "Actividades"))]
    return Package("0" * 64, idevices, {"pp_title": "Volcanes"}, pages)


def sa(report):
    return {r["rule"]: r for r in report["results"] if r["rule"].startswith(("SA-", "TERM-"))}


def test_a_complete_sa_passes_every_sa_rule():
    package = sa_package()
    reflection = Idevice(
        "p5", "Actividades", "b6", "m", "text", None, True, "<p>¿Qué estrategias te han ayudado a aprender?</p>"
    )
    package = Package(package.sha256, [*package.idevices, reflection], package.properties, package.pages)
    report = check(package, two_subjects(), resource_type="sa")
    assert {rule: r["status"] for rule, r in sa(report).items()} == {
        **{f"SA-{n:03d}": "PASS" for n in range(1, 10)},
        "TERM-001": "PASS",
    }
    assert report["assessment"] == [
        {
            "criterion": "X01CE1.1",
            "instrument": "exposición oral",
            "where": "fuera del recurso",
            "technique": "observación sistemática",
            "tool": "rúbrica",
        },
        {
            "criterion": "X01CE1.2",
            "instrument": "maqueta del volcán",
            "where": "fuera del recurso",
            "technique": "análisis de producciones",
            "tool": "lista de cotejo",
        },
    ]


def test_instruments_only_outside_the_resource_pass_sa003():
    guide = "<p>Instrumentos: exposición oral y maqueta, en clase.</p>"
    report = check(sa_package(guide), two_subjects(), resource_type="sa")
    assert sa(report)["SA-003"]["status"] == "PASS"
    assert [row["instrument"] for row in report["assessment"]] == ["exposición oral y maqueta, en clase"] * 2


def test_activities_without_declared_instruments_ask_for_review_in_sa003():
    report = check(
        sa_package("<p>Trabajamos los volcanes.</p>", activities=("quiz",)), two_subjects(), resource_type="sa"
    )
    assert (sa(report)["SA-003"]["status"], sa(report)["SA-003"]["target"]) == ("REVIEW", None)
    assert [row["instrument"] for row in report["assessment"]] == [None, None]
    only_tool = check(sa_package("<p>Trabajamos los volcanes.</p>", rubric=True), two_subjects(), resource_type="sa")
    assert (sa(only_tool)["SA-003"]["status"], sa(only_tool)["SA-003"]["target"]) == ("REVIEW", "herramienta")


def test_tools_and_techniques_are_also_read_in_teacher_only_content():
    package = sa_package(
        "<p>Instrumento: cuaderno.</p>", teacher="<p>Observación sistemática con escala de valoración.</p>"
    )
    rules = sa(check(package, two_subjects(), resource_type="sa"))
    assert (rules["SA-004"]["status"], rules["SA-005"]["status"]) == ("PASS", "PASS")
    bare = sa(check(sa_package("<p>Instrumento: cuaderno.</p>"), two_subjects(), resource_type="sa"))
    assert (bare["SA-004"]["status"], bare["SA-005"]["status"]) == ("REVIEW", "REVIEW")


def test_one_kind_of_instrument_is_not_diverse():
    rules = sa(check(sa_package("<p>Instrumento: cuaderno.</p>"), two_subjects(), resource_type="sa"))
    assert rules["SA-006"]["status"] == "REVIEW"


def test_weighting_an_instrument_asks_for_review():
    guide = GUIDE + "<p>Ponderación: exposición oral 30 %, maqueta 70 %.</p>"
    rules = sa(check(sa_package(guide), two_subjects(), resource_type="sa"))
    assert (rules["SA-007"]["status"], [e["idevice_id"] for e in rules["SA-007"]["evidence"]]) == ("REVIEW", ["g"])


def test_a_bare_sa_asks_for_context_product_and_self_assessment():
    rules = sa(check(sa_package("<p>Instrumento: cuaderno.</p>"), two_subjects(), resource_type="sa"))
    assert (rules["SA-001"]["status"], rules["SA-002"]["status"]) == ("REVIEW", "REVIEW")
    # Self-assessment, peer assessment and metacognition are advisable, not required (#47 review).
    assert rules["SA-008"]["status"] == "REVIEW"


def test_calling_a_tool_an_instrument_asks_for_review_with_the_quote():
    rules = sa(
        check(sa_package("<p>Instrumento de evaluación: rúbrica del criterio.</p>"), two_subjects(), resource_type="sa")
    )
    assert rules["TERM-001"]["status"] == "REVIEW"
    assert "«Instrumento de evaluación: rúbrica" in rules["TERM-001"]["message"]


def test_the_template_guidance_boxes_are_not_declarations():
    box = "<p>Instrucciones (borrar antes de publicar): indica técnicas, herramientas e instrumentos: rúbrica.</p>"
    rules = sa(check(sa_package(box), two_subjects(), resource_type="sa"))
    assert {rule: rules[rule]["status"] for rule in ("SA-003", "SA-004", "SA-005", "TERM-001")} == {
        "SA-003": "REVIEW",
        "SA-004": "REVIEW",
        "SA-005": "REVIEW",
        "TERM-001": "PASS",
    }


def test_sa_rules_are_not_applicable_to_an_oa_unless_it_includes_assessment():
    plain = sa(check(full_oa("X01CE1.1"), two_subjects(), resource_type="oa"))
    assert {r["status"] for rule, r in plain.items() if rule.startswith("SA-")} == {"NOT_APPLICABLE"}
    evaluated = sa(check(sa_package(), two_subjects(), resource_type="oa", includes_evaluation=True))
    assert evaluated["SA-003"]["status"] == "PASS"
    assert evaluated["SA-001"]["status"] == "NOT_APPLICABLE"


def test_the_variety_of_instruments_is_not_required_in_an_oa_with_assessment():
    evaluated = sa(check(sa_package(), two_subjects(), resource_type="oa", includes_evaluation=True))
    assert evaluated["SA-006"]["status"] == "NOT_APPLICABLE"


def test_sa_006_is_not_applicable_to_a_detected_oa_with_an_assessment_section():
    package = oa_package("X01CE1.1", extra_pages=("Evaluación",), title="OA: volcanes")
    page = next(p for p in package.pages if p.name == "Evaluación")
    box = Idevice(
        page.page_id,
        "Evaluación",
        "b",
        "e",
        "text",
        None,
        True,
        "<p>Instrumento: cuaderno · Técnica: análisis de producciones.</p>",
    )
    package = Package(package.sha256, [*package.idevices, box], package.properties, package.pages)
    report = check(package, two_subjects())
    assert (report["resourceType"]["detected"], report["resourceType"]["declared"]) == ("oa", None)
    assert statuses(report, "SA-006") == ["NOT_APPLICABLE"]
    assert statuses(report, "SA-003") == ["PASS"]


def test_sa_rules_never_fail():
    for package in (sa_package(), sa_package("<p></p>"), sa_package("<p>Instrumento de evaluación: diana</p>")):
        assert "FAIL" not in {r["status"] for r in sa(check(package, two_subjects(), resource_type="sa")).values()}


def test_sa_rules_do_not_read_template_guidance():
    """Template text in «Recomendaciones para el profesorado» and «Ejemplo de redacción» boxes is not a declaration."""
    advice = Idevice(
        "p5",
        "Actividades",
        "b9",
        "r",
        "text",
        None,
        True,
        "<p>Escribir aquí la información para el profesorado.</p>",
        "Recomendaciones para el profesorado",
    )
    example = Idevice(
        "p1",
        "Guía didáctica",
        "b1",
        "x",
        "text",
        None,
        True,
        "<p>Ejemplo de redacción:</p><p>Instrumento: maqueta.</p><p>Herramienta: rúbrica.</p>",
    )
    package = sa_package("<p>Contextualización: una isla.</p>")
    package = Package(package.sha256, [*package.idevices, advice, example], package.properties, package.pages)
    results = sa(check(package, two_subjects(), resource_type="sa"))
    assert [results[r]["status"] for r in ("SA-003", "SA-004", "SA-005")] == ["REVIEW"] * 3


CUSTOM_ADVICE = "<p>Técnica: observación sistemática. Herramienta: rúbrica.</p>"
TEMPLATE_ADVICE_BOX = (
    "<p>Instrucciones o recomendaciones con carácter general (borrar antes de publicar)</p>"
    "<p>Se recomienda ...</p>"
    "<p>Colocarla justo antes del iDevice al que se refiere o borrarla si no hace falta.</p>"
)
BARE_SA = "<p>Contextualización: una isla. Reto: ¿habrá erupción? Producto final: un mapa.</p>"
ADVICE_NAME = "Recomendaciones para el profesorado"


def with_recommendations(
    package,
    html,
    *,
    visible=False,
    hidden=False,
    kind="text",
    block_name=ADVICE_NAME,
    page_id="p5",
    page_name="Actividades",
):
    """Add a teacher-recommendations iDevice: in teacher mode unless `visible` or `hidden`."""
    advice = Idevice(
        page_id,
        page_name,
        "b9",
        "r",
        kind,
        None,
        visible,
        html,
        block_name,
        teacher_only=not visible and not hidden,
    )
    return Package(package.sha256, [*package.idevices, advice], package.properties, package.pages)


def test_teacher_recommendations_do_not_satisfy_sa_rules():
    """They complement the guide's assessment, they do not replace it (review of #71)."""
    package = with_recommendations(sa_package(BARE_SA), CUSTOM_ADVICE)
    report = check(package, two_subjects(), resource_type="sa")
    results = sa(report)
    assert [results[r]["status"] for r in ("SA-003", "SA-004", "SA-005")] == ["REVIEW"] * 3
    assert all(
        row["instrument"] is None and row["technique"] is None and row["tool"] is None for row in report["assessment"]
    )
    assert "recomendaciones" in results["SA-004"]["message"].lower()
    assert "recomendaciones" in results["SA-005"]["message"].lower()


def test_the_same_assessment_declared_in_the_guide_does_satisfy_sa_rules():
    results = sa(check(sa_package(GUIDE), two_subjects(), resource_type="sa"))
    assert (results["SA-003"]["status"], results["SA-004"]["status"], results["SA-005"]["status"]) == (
        "PASS",
        "PASS",
        "PASS",
    )


def test_teacher_recommendations_do_not_duplicate_the_guide_assessment():
    guide = BARE_SA + "<p>Instrumento: cuaderno.</p>"
    advice = "<p>Instrumento: maqueta. Técnica: observación sistemática. Herramienta: rúbrica.</p>"
    report = check(with_recommendations(sa_package(guide), advice), two_subjects(), resource_type="sa")
    results = sa(report)
    assert (results["SA-003"]["status"], results["SA-004"]["status"], results["SA-005"]["status"]) == (
        "PASS",
        "REVIEW",
        "REVIEW",
    )
    assert results["SA-006"]["status"] == "REVIEW"
    assert {row["instrument"] for row in report["assessment"]} == {"cuaderno"}


def test_the_template_text_inside_teacher_recommendations_is_still_guidance():
    package = with_recommendations(sa_package(BARE_SA), "<p>Escribir aquí la información para el profesorado.</p>")
    results = sa(check(package, two_subjects(), resource_type="sa"))
    assert (results["SA-004"]["status"], results["SA-005"]["status"]) == ("REVIEW", "REVIEW")
    assert results["TERM-001"]["status"] == "PASS"


def test_the_template_example_text_inside_teacher_recommendations_is_guidance():
    advice = Idevice(
        "p5",
        "Actividades",
        "b9",
        "r",
        "text",
        None,
        False,
        TEMPLATE_ADVICE_BOX,
        ADVICE_NAME,
        teacher_only=True,
    )
    assert advice_text(advice) == []
    assert template_guidance(advice)
    mixed = replace(advice, html_view=TEMPLATE_ADVICE_BOX + CUSTOM_ADVICE)
    assert advice_text(mixed) == ["Técnica: observación sistemática. Herramienta: rúbrica."]


def test_teacher_recommendations_mixing_template_and_own_text_keep_only_the_own_text():
    html = (
        "<p>Escribir aquí la información para el profesorado.</p>"
        "<p>Técnica: observación sistemática. Herramienta: rúbrica.</p>"
    )
    package = with_recommendations(sa_package(BARE_SA), html)
    report = check(package, two_subjects(), resource_type="sa")
    results = sa(report)
    assert (results["SA-004"]["status"], results["SA-005"]["status"]) == ("REVIEW", "REVIEW")
    assert (tpl(report)["status"], "la caja se queda" in tpl(report)["message"]) == ("REVIEW", True)


def test_teacher_recommendations_do_not_satisfy_the_assessment_rules_of_an_oa_with_evaluation():
    package = full_oa("X01CE1.1")
    package = with_recommendations(package, "<p>Instrumento: cuaderno.</p>")
    report = check(package, two_subjects(), resource_type="oa", includes_evaluation=True)
    assert statuses(report, "SA-003") == ["REVIEW"]
    assert all(row["instrument"] is None for row in report["assessment"])


def test_visible_teacher_recommendations_with_own_text_still_ask_to_move_them():
    package = with_recommendations(sa_package(BARE_SA), CUSTOM_ADVICE, visible=True)
    result = tpl(check(package, two_subjects(), resource_type="sa"))
    assert result["status"] == "REVIEW"
    assert "pásalas a modo docente" in result["message"]


def test_teacher_recommendations_with_own_text_are_read_for_terminology():
    package = with_recommendations(sa_package(BARE_SA), "<p>Instrumento: rúbrica del criterio.</p>")
    results = sa(check(package, two_subjects(), resource_type="sa"))
    assert results["TERM-001"]["status"] == "REVIEW"
    assert "«Instrumento: rúbrica" in results["TERM-001"]["message"]
    general = check(package, two_subjects(), resource_type="sa", glossary="general")
    assert statuses(general, "TERM-001") == ["NOT_APPLICABLE"]


def test_the_template_text_inside_a_mixed_advice_block_is_not_read_for_terminology():
    html = "<p>Instrumento: rúbrica (borrar antes de publicar)</p><p>Recomendación propia.</p>"
    package = with_recommendations(sa_package(BARE_SA), html)
    assert sa(check(package, two_subjects(), resource_type="sa"))["TERM-001"]["status"] == "PASS"


def test_hidden_teacher_recommendations_are_not_analyzed():
    package = with_recommendations(sa_package(BARE_SA), "<p>Instrumento: rúbrica.</p>", hidden=True)
    report = check(package, two_subjects(), resource_type="sa")
    assert statuses(report, "TERM-001") == ["PASS"]
    assert tpl(report)["status"] == "PASS"


@pytest.mark.parametrize("kind", ["rubric", "checklist"])
def test_a_tool_inside_teacher_recommendations_is_not_a_tool_for_sa004(kind):
    package = with_recommendations(sa_package("<p>Instrumento: cuaderno.</p>"), "", kind=kind)
    assert sa(check(package, two_subjects(), resource_type="sa"))["SA-004"]["status"] == "REVIEW"


@pytest.mark.parametrize("kind", ["rubric", "checklist"])
def test_a_tool_inside_teacher_recommendations_is_not_a_typology_signal(kind):
    package = with_recommendations(oa_package("X01CE1.1"), "", kind=kind)
    kind = check(package, two_subjects())["resourceType"]
    assert not any("rúbrica o lista de cotejo" in signal["reason"] for signal in kind["signals"])


def test_teacher_recommendations_are_not_what_learners_see():
    package = full_oa("X01CE1.1")
    package = with_recommendations(package, "<p>Calificación sobre 10.</p>")
    assert statuses(check(package, two_subjects(), resource_type="oa"), "OA-003") == ["PASS"]


def test_visible_teacher_recommendations_are_what_learners_see():
    package = full_oa("X01CE1.1")
    package = with_recommendations(package, "<p>Calificación sobre 10.</p>", visible=True)
    assert statuses(check(package, two_subjects(), resource_type="oa"), "OA-003") == ["REVIEW"]


def test_a_mixed_advice_block_does_not_show_the_template_grade_to_oa003():
    package = full_oa("X01CE1.1")
    html = "<p>Calificación (borrar antes de publicar)</p><p>Recomendación propia.</p>"
    package = with_recommendations(package, html, visible=True)
    assert statuses(check(package, two_subjects(), resource_type="oa"), "OA-003") == ["PASS"]


def test_a_mixed_advice_block_does_not_make_the_template_metacognition_visible():
    package = full_oa("X01CE1.1", learned=False, activities=())
    template = (
        "<p>Se recomienda dedicar unos minutos al final del recurso a crear una actividad de metacognición, "
        "mediante el iDevice «Lista de comprobación».</p>"
    )
    package = with_recommendations(package, template + "<p>Recomendación propia.</p>", visible=True)
    assert statuses(check(package, two_subjects(), resource_type="oa"), "OA-004") == ["REVIEW"]


def test_a_rubric_inside_visible_teacher_recommendations_is_not_a_metacognition_moment():
    package = full_oa("X01CE1.1", learned=False, activities=())
    package = with_recommendations(package, "", kind="rubric", visible=True)
    assert statuses(check(package, two_subjects(), resource_type="oa"), "OA-004") == ["REVIEW"]


def test_a_mixed_advice_block_does_not_pass_the_justification():
    package = full_oa("X01CE1.1", justification="<p>Texto propio.</p>")
    template = (
        "<p>Ejemplo de redacción: se aprenderá a reconocer volcanes a través de mapas con la finalidad de "
        "comprender el relieve.</p>"
    )
    package = with_recommendations(
        package, template + "<p>Recomendación propia.</p>", page_id="p0", page_name="Justificación"
    )
    assert statuses(check(package, two_subjects(), resource_type="oa"), "OA-005") == ["REVIEW"]


@pytest.mark.parametrize("wrap", ["p", "div", "section", "blockquote", "li", "td"])
def test_advice_units_are_read_in_any_block_structure(wrap):
    html = (
        f"<{wrap}>Escribir aquí la información para el profesorado.</{wrap}>"
        f"<{wrap}>Técnica: observación sistemática.</{wrap}>"
    )
    advice = Idevice("p5", "Actividades", "b9", "r", "text", None, False, html, ADVICE_NAME, teacher_only=True)
    assert advice_text(advice) == ["Técnica: observación sistemática."]


def test_advice_units_are_read_in_tables_and_after_line_breaks():
    table = (
        "<table><tr><td>Escribir aquí la información para el profesorado.</td></tr>"
        "<tr><td>Técnica: observación sistemática.</td></tr></table>"
    )
    table_box = Idevice("p5", "Actividades", "b9", "r", "text", None, False, table, ADVICE_NAME, teacher_only=True)
    assert advice_text(table_box) == ["Técnica: observación sistemática."]
    for br in ("<br>", "<br/>"):
        breaks = f"<p>Escribir aquí la información para el profesorado.{br}Técnica: observación sistemática.</p>"
        break_box = Idevice("p5", "Actividades", "b9", "r", "text", None, False, breaks, ADVICE_NAME, teacher_only=True)
        assert advice_text(break_box) == ["Técnica: observación sistemática."]


def test_advice_classification_ignores_formatting_entities_and_spaces():
    html = (
        "<p>Escribir <strong>aquí</strong>&nbsp; la   información\n para el profesorado.</p>"
        "<p>Técnica: <em>observación</em> sistemática.</p>"
    )
    advice = Idevice("p5", "Actividades", "b9", "r", "text", None, False, html, ADVICE_NAME, teacher_only=True)
    assert advice_text(advice) == ["Técnica: observación sistemática."]


@pytest.mark.parametrize(
    "text",
    [
        "Se recomienda dedicar unos minutos a observar sistemáticamente el trabajo del alumnado y utilizar una "
        "rúbrica adaptada a cada grupo.",
        "Para trabajar la expresión corporal, se propone hacerlo con el cuerpo mediante una actividad de "
        "representación.",
        "No es una prueba ni recoge calificación, pero permite identificar dificultades individuales y adaptar las "
        "siguientes actividades.",
    ],
)
def test_author_recommendations_that_start_like_the_template_are_kept(text):
    advice = Idevice("p5", "Actividades", "b9", "r", "text", None, False, f"<p>{text}</p>", ADVICE_NAME, True)
    assert advice_text(advice) == [text]


def test_the_template_example_units_are_matched_as_whole_units():
    for text in (
        "Se recomienda…",
        "Esta caja visible solo en modo docente (“Visible en la exportación”, “Visible solo en modo docente” y "
        "“Permite minimizar/mostrar contenido”).",
        "Colocarla justo antes del iDevice al que se refiere o borrarla si no hace falta .",
        "No es una prueba ni recoge calificación.",
    ):
        advice = Idevice("p5", "Actividades", "b9", "r", "text", None, False, f"<p>{text}</p>", ADVICE_NAME, True)
        assert advice_text(advice) == [], text


@pytest.mark.parametrize(
    "html",
    [
        "<p>Se recomienda ... Usa una rúbrica adaptada a cada grupo.</p>",
        "<p>Se recomienda dedicar unos minutos al final del recurso a crear una actividad de metacognición con una "
        "rúbrica.</p>",
    ],
)
def test_partially_modified_template_units_keep_the_author_text(html):
    """When a unit cannot be split reliably, the author's text is kept rather than dropped silently."""
    advice = Idevice("p5", "Actividades", "b9", "r", "text", None, False, html, ADVICE_NAME, True)
    [unit] = advice_text(advice)
    assert "rúbrica" in unit


def test_recommendation_block_names_with_extra_spaces_are_recognized():
    name = "  Recomendaciones\n para   el profesorado "
    advice = Idevice("p5", "Actividades", "b9", "r", "text", None, True, "<p>Sugerencia propia.</p>", name)
    assert is_teacher_advice(advice)
    package = with_recommendations(sa_package(BARE_SA), "<p>Sugerencia propia.</p>", visible=True, block_name=name)
    result = tpl(check(package, two_subjects(), resource_type="sa"))
    assert (result["status"], "pásalas a modo docente" in result["message"]) == ("REVIEW", True)


def test_a_weighting_described_in_teacher_recommendations_still_asks_for_review():
    guide = BARE_SA + "<p>Instrumento: cuaderno.</p>"
    package = with_recommendations(sa_package(guide), "<p>Ponderación: cuaderno 30 %.</p>")
    assert sa(check(package, two_subjects(), resource_type="sa"))["SA-007"]["status"] == "REVIEW"


def test_an_idevice_named_as_instrument_in_teacher_recommendations_still_asks_for_review():
    package = with_recommendations(
        sa_package("<p>Instrumento: cuaderno.</p>", activities=("complete",)),
        "<p>Instrumento: Actividades del bloque.</p>",
    )
    result = sa(check(package, two_subjects(), resource_type="sa"))["SA-009"]
    assert result["status"] == "REVIEW"
    assert "«Actividades»" in result["message"]


# Only the teacher's assessment of the learners decides; self and peer assessment only inform (#47 review).


def test_a_rubric_visible_to_learners_is_not_an_assessment_tool():
    package = sa_package("<p>Instrumento: cuaderno.</p>")
    rubric = Idevice("p5", "Actividades", "b5", "r", "rubric", None, True)
    package = Package(package.sha256, [*package.idevices, rubric], package.properties, package.pages)
    assert sa(check(package, two_subjects(), resource_type="sa"))["SA-004"]["status"] == "REVIEW"
    teacher = sa(check(sa_package("<p>Instrumento: cuaderno.</p>", rubric=True), two_subjects(), resource_type="sa"))
    assert teacher["SA-004"]["status"] == "PASS"


def test_a_tool_named_only_for_self_assessment_does_not_count():
    package = sa_package("<p>Instrumento: cuaderno.</p><p>Al final, autoevaluación con una diana.</p>")
    assert sa(check(package, two_subjects(), resource_type="sa"))["SA-004"]["status"] == "REVIEW"


@pytest.mark.parametrize(
    ("kind", "text"),
    [
        # eXeLearning puts this instruction in every new checklist.
        ("checklist", "Completa la lista de cotejo marcando las casillas de las actividades terminadas."),
        ("rubric", "Revisa tu trabajo con esta rúbrica."),
    ],
    ids=["checklist", "rubric"],
)
@pytest.mark.parametrize(
    ("as_text", "target", "status"),
    [(False, None, "REVIEW"), (True, "herramienta", "PASS")],
    ids=["learner-tool", "plain-text"],
)
def test_tool_mentions_in_learner_idevices_and_plain_text(kind, text, as_text, target, status):
    base = sa_package("<p>Guía.</p>")
    idevice = Idevice("p5", "Actividades", "b9", "c", "text" if as_text else kind, None, True, f"<p>{text}</p>")
    package = replace(base, idevices=[*base.idevices, idevice])
    rules = sa(check(package, two_subjects(), resource_type="sa"))
    assert rules["SA-003"]["status"] == "REVIEW"
    assert rules["SA-003"]["target"] == target
    assert rules["SA-004"]["status"] == status


def test_self_and_peer_assessment_are_not_instruments():
    guide = "<p>Instrumento: autoevaluación.</p><p>Instrumento: coevaluación de la exposición.</p>"
    rules = sa(check(sa_package(guide), two_subjects(), resource_type="sa"))
    assert rules["SA-003"]["status"] == "REVIEW"
    assert rules["SA-006"]["status"] == "NOT_APPLICABLE"
    mixed = sa(check(sa_package(guide + "<p>Instrumento: maqueta.</p>"), two_subjects(), resource_type="sa"))
    assert (mixed["SA-003"]["status"], mixed["SA-006"]["status"]) == ("PASS", "REVIEW")


def self_notes(package, **options):
    """Which of SA-003 and SA-006 end with the note about self and peer assessment, and their statuses."""
    rules = sa(check(package, two_subjects(), **({"resource_type": "sa"} | options)))
    found = {rule: rules[rule] for rule in ("SA-003", "SA-006")}
    others = [r for rule, r in rules.items() if rule not in found]
    assert not [r["rule"] for r in others if SELF_OR_PEER_NOTE.strip() in r["message"]]
    return {rule: r["message"].endswith(SELF_OR_PEER_NOTE) for rule, r in found.items()}, [
        r["status"] for r in found.values()
    ]


@pytest.mark.parametrize(
    ("guide", "expected"),
    [
        ("<p>Instrumento: autoevaluación.</p>", ["REVIEW", "NOT_APPLICABLE"]),
        ("<p>Instrumento: maqueta.</p><p>Al final habrá una coevaluación.</p>", ["PASS", "REVIEW"]),
        ("<p>Instrumentos: maqueta, exposición oral.</p><p>Autoevaluación con una diana.</p>", ["PASS", "PASS"]),
        # The negation is about something else, or only about one of the two.
        ("<p>Instrumento: maqueta.</p><p>La autoevaluación no tiene nota.</p>", ["PASS", "REVIEW"]),
        ("<p>Instrumento: maqueta.</p><p>No hay coevaluación, pero sí autoevaluación.</p>", ["PASS", "REVIEW"]),
    ],
)
def test_self_or_peer_assessment_is_noted_without_changing_the_status(guide, expected):
    """#72: the note never depends on what the criterion says; a person decides."""
    assert self_notes(sa_package(guide)) == ({"SA-003": True, "SA-006": True}, expected)


@pytest.mark.parametrize(
    "guide",
    [
        "<p>Instrumento: maqueta.</p>",
        "<p>Instrumento: maqueta.</p><p>Sin autoevaluación.</p>",
        "<p>Instrumento: maqueta.</p><p>Esta propuesta no incluye autoevaluación ni coevaluación.</p>",
    ],
)
def test_without_self_or_peer_assessment_there_is_no_note(guide):
    assert self_notes(sa_package(guide)) == ({"SA-003": False, "SA-006": False}, ["PASS", "REVIEW"])


@pytest.mark.parametrize(
    ("kind", "visible", "block", "html", "noted"),
    [
        # A checklist or rubric for learners is a self-assessment, whatever it is called.
        ("checklist", True, "Volcanes", "<p>Marca lo que ya sabes hacer.</p>", True),
        ("rubric", True, "Volcanes", "<p>Niveles.</p>", True),
        ("rubric", False, "Volcanes", "<p>Niveles.</p>", False),
        # A block may say so only in its title.
        ("form", True, "Autoevaluación", "<p>Responde.</p>", True),
        ("form", True, "Volcanes", "<p>Responde.</p>", False),
        # The official text of a criterion is not something the resource does.
        ("lomloe", True, "Volcanes", "<p>Participar en la coevaluación del trabajo.</p>", False),
    ],
)
def test_what_counts_as_self_or_peer_assessment(kind, visible, block, html, noted):
    base = sa_package("<p>Instrumento: maqueta.</p>")
    idevice = Idevice("p5", "Actividades", "b9", "c", kind, None, visible, html, block, teacher_only=not visible)
    package = replace(base, idevices=[*base.idevices, idevice])
    if kind == "lomloe":
        package = replace(base, idevices=[replace(i, html_view=html) if i.type == kind else i for i in base.idevices])
        assert any(i.html_view == html for i in package.idevices)
    assert self_notes(package)[0] == {"SA-003": noted, "SA-006": noted}


@pytest.mark.parametrize(
    "text",
    [
        # A «no» or «sin» about something else.
        "Sin embargo, al final habrá una autoevaluación.",
        "No hay examen: se hace una coevaluación.",
        "Sin nota numérica, el alumnado hace una autoevaluación.",
        "No se califican la autoevaluación ni la coevaluación.",
        "No hay nota en la autoevaluación.",
        "No solo hay autoevaluación.",
        # One is denied and the other is not.
        "No hay autoevaluación, solo coevaluación.",
        "Sin autoevaluación, con coevaluación.",
        # A question or an exclamation ends the clause.
        "¿Hay algo que no? Autoevaluación.",
        "¡Sin! Coevaluación.",
        # Verbs and hyphens.
        "El alumnado se autoevalúa al terminar.",
        "Haz la auto-evaluación.",
    ],
)
def test_self_or_peer_assessment_is_found_in_a_text(text):
    guide = f"<p>Instrumento: maqueta.</p><p>{text}</p>"
    assert self_notes(sa_package(guide)) == ({"SA-003": True, "SA-006": True}, ["PASS", "REVIEW"])


@pytest.mark.parametrize(
    "text",
    [
        "No hay ni autoevaluación ni coevaluación.",
        "La propuesta no contempla la autoevaluación.",
        "No se incluyen actividades de coevaluación.",
        "Se trabaja sin ninguna autoevaluación.",
    ],
)
def test_a_denied_self_or_peer_assessment_is_not_noted(text):
    guide = f"<p>Instrumento: maqueta.</p><p>{text}</p>"
    assert self_notes(sa_package(guide))[0] == {"SA-003": False, "SA-006": False}


def test_a_hyphenated_self_assessment_is_not_an_instrument():
    assert self_notes(sa_package("<p>Instrumento: auto-evaluación.</p>"))[1] == ["REVIEW", "NOT_APPLICABLE"]


def test_a_block_that_tells_learners_to_assess_themselves_is_noted():
    base = sa_package("<p>Instrumento: maqueta.</p>")
    form = Idevice("p5", "Actividades", "b9", "c", "form", None, True, "<p>Responde.</p>", "Autoevalúate")
    assert self_notes(replace(base, idevices=[*base.idevices, form]))[0] == {"SA-003": True, "SA-006": True}


def test_a_subpage_of_a_self_assessment_page_is_noted():
    package = with_page(sa_package("<p>Instrumento: maqueta.</p>"), Page("p8", "Autoevaluación", "", 8, True))
    package = with_page(
        package,
        Page("p9", "Ficha 1", "p8", 9, True),
        Idevice("p9", "Ficha 1", "b9", "q", "form", None, True, "<p>Responde.</p>"),
    )
    assert self_notes(package)[0] == {"SA-003": True, "SA-006": True}


def test_a_question_with_a_denial_does_not_hide_the_reflection_after_it():
    package = metacognition_package("<p>¿No sabes por dónde empezar? Reflexiona sobre tu aprendizaje.</p>")
    for resource, rule in REFLECTION_RULES:
        assert metacognition_result(package, resource, rule)["status"] == "PASS", resource


def test_a_long_run_of_spaces_does_not_slow_the_search_for_self_assessment():
    """Page and block names are untrusted and have no limit of their own: quadratic, this takes about 20 s."""
    start = time.perf_counter()
    assert not _mentions_self_or_peer("Volcanes" + " " * 100_000 + "x")
    assert not _mentions_self_or_peer("ni " * 100_000 + "autoevaluación")
    assert time.perf_counter() - start < 2


def test_a_page_named_for_self_assessment_is_noted():
    package = with_page(
        sa_package("<p>Instrumento: maqueta.</p>"),
        Page("p8", "Autoevaluación", "", 8, True),
        Idevice("p8", "Autoevaluación", "b8", "q", "form", None, True, "<p>Responde.</p>"),
    )
    assert self_notes(package)[0] == {"SA-003": True, "SA-006": True}


def test_the_template_checklist_left_unwritten_is_not_noted(encode_game):
    base = sa_package("<p>Instrumento: maqueta.</p>")
    for statement, noted in (("Sé ... (aprendizaje 1 del bloque).", False), ("Sé situar un volcán.", True)):
        package = replace(base, idevices=[*base.idevices, template_checklist(encode_game, statement)])
        assert self_notes(package)[0] == {"SA-003": noted, "SA-006": noted}


def test_an_oa_with_assessment_notes_self_assessment_only_in_sa003():
    guide = "<p>Instrumento: maqueta.</p><p>Al final, autoevaluación.</p>"
    notes, statuses_found = self_notes(sa_package(guide), resource_type="oa", includes_evaluation=True)
    assert (notes, statuses_found) == ({"SA-003": True, "SA-006": False}, ["PASS", "NOT_APPLICABLE"])


# Findings of the stack's code review.


def test_term001_accepts_the_canarian_triad_written_as_the_advice_says():
    for text in (
        "<p>Instrumentos de evaluación: maqueta · Técnica: análisis de producciones · Herramienta: rúbrica</p>",
        "<p>Instrumento de evaluación: exposición oral. Herramienta: rúbrica.</p>",
    ):
        assert sa(check(sa_package(text), two_subjects(), resource_type="sa"))["TERM-001"]["status"] == "PASS", text


def test_term001_catches_a_bare_instrument_label_with_a_tool():
    for text in ("<p>Instrumento: rúbrica.</p>", "<p>Instrumento: la rúbrica del proyecto.</p>"):
        rules = sa(check(sa_package(text), two_subjects(), resource_type="sa"))
        assert (rules["TERM-001"]["status"], rules["SA-003"]["status"]) == ("REVIEW", "REVIEW"), text


def test_an_instrument_is_placed_on_a_page_only_when_the_text_names_it():
    package = sa_package("<p>Instrumento de evaluación: cuestionario en línea.</p>")
    pages = [*package.pages, Page("p8", "Evaluación", "", 8, True), Page("p9", "Reto", "", 9, True)]
    package = Package(package.sha256, package.idevices, package.properties, pages)
    report = check(package, two_subjects(), resource_type="sa")
    assert {row["where"] for row in report["assessment"]} == {"tarea descrita en un texto"}


def test_instrument_variety_counts_each_instrument_once():
    listed = sa(check(sa_package("<p>Instrumentos: exposición oral, maqueta</p>"), two_subjects(), resource_type="sa"))
    assert listed["SA-006"]["status"] == "PASS"
    same = "<p>Instrumento: Exposición oral (X01CE1.1)</p><p>Instrumento: Exposición oral (X01CE1.2)</p>"
    assert sa(check(sa_package(same), two_subjects(), resource_type="sa"))["SA-006"]["status"] == "REVIEW"


def test_a_percentage_that_weights_no_instrument_is_not_a_weighting():
    for text in ("<p>Nota: el 70 % del agua dulce está en los glaciares.</p>", "<p>Criterio | Puntuación</p>"):
        rules = sa(check(sa_package(GUIDE + text), two_subjects(), resource_type="sa"))
        assert rules["SA-007"]["status"] == "PASS", text


def test_everyday_words_are_not_a_context_a_challenge_or_a_product():
    text = "<p>Calcula el producto de dos números y resuelve el problema según el contexto.</p>"
    rules = sa(check(sa_package(text), two_subjects(), resource_type="sa"))
    assert (rules["SA-001"]["status"], rules["SA-002"]["status"]) == ("REVIEW", "REVIEW")


def test_more_template_boxes_are_guidance_not_content():
    """«Eliminar o duplicar…», «Ejemplo (borrar)» and unfilled «Escribir aquí…» template boxes (#47 review)."""
    for box in (
        "<p>Eliminar o duplicar tantas veces como sea necesario, siguiendo las instrucciones de «Producto final del "
        "bloque 1».</p>",
        "<p>Ejemplo (borrar): el producto final es un mural sobre el reto.</p>",
        "<p>Escribir aquí el producto final y el reto.</p>",
    ):
        rules = sa(check(sa_package(box), two_subjects(), resource_type="sa"))
        assert (rules["SA-001"]["status"], rules["SA-002"]["status"]) == ("REVIEW", "REVIEW"), box


def test_every_template_box_marked_to_delete_is_guidance():
    """The official template's «Ejemplo de Primaria (borrar)» and similar headings (#47 review)."""
    for text in ("Ejemplo de Educación Infantil (borrar)", "Ejemplo de Primaria (borrar)", "Ejemplo de ESO (borrar)"):
        assert template_guidance(Idevice("p", "Fundamentación curricular", "b", "t", "text", None, False, text)), text


# The assessment vocabulary: Canarias or a general one, #38.


def test_the_canarian_vocabulary_is_the_default_with_the_canarian_curriculum():
    assert check(sa_package(), two_subjects(), resource_type="sa")["glossary"] == "canarias"
    assert check(Package("0" * 64, []), two_subjects())["glossary"] == "canarias"
    other = lomloe_package(declaring("X01CE1.1", dataset="ES-AN"))
    assert check(other, two_subjects())["glossary"] == "general"


def test_with_the_general_vocabulary_no_message_labels_instruments_or_tools():
    package = sa_package("<p>Instrumento de evaluación: rúbrica del criterio.</p>", rubric=True)
    report = check(package, two_subjects(), resource_type="sa", glossary="general")
    assert report["glossary"] == "general"
    assert statuses(report, "TERM-001") == ["NOT_APPLICABLE"]
    messages = " ".join(r["message"] for r in report["results"] if r["rule"] != "TERM-001").lower()
    assert "herramienta" not in messages
    assert "instrumento" not in messages


def test_a_declaration_without_dataset_keeps_the_canarian_vocabulary():
    """A missing lomloeDataset is not another curriculum (code review)."""
    properties = declaring("X01CE1.1")
    del properties["lomloeDataset"]
    assert check(lomloe_package(properties), two_subjects())["glossary"] == "canarias"


# TPL-001: template leftovers (#53).


def template_leftovers(*idevices):
    package = full_oa("X01CE1.1")
    return Package(package.sha256, [*package.idevices, *idevices], package.properties, package.pages)


def tpl(report):
    return next(r for r in report["results"] if r["rule"] == "TPL-001")


def test_a_clean_resource_passes_tpl001():
    assert tpl(check(full_oa("X01CE1.1"), two_subjects()))["status"] == "PASS"


def test_template_indications_left_in_ask_for_review_with_their_pages():
    teacher = {"teacher_only": True}
    leftovers = (
        Idevice(
            "p7",
            "Portada",
            "b7",
            "c",
            "text",
            None,
            False,
            "<p>Instrucciones (borrar antes de publicar)</p>",
            **teacher,
        ),
        Idevice(
            "p8",
            "Enfoque metodológico",
            "b8",
            "e",
            "text",
            None,
            False,
            "<p>Escribir aquí el enfoque metodológico del REA.</p>",
            **teacher,
        ),
        Idevice(
            "p9", "Actividades", "b9", "t", "text", None, True, "<p>Texto.</p>", block_name="Título de la actividad"
        ),
        Idevice("p7", "Portada", "b0", "s", "slide", None, True, "<p>Área, materia o ámbito</p>"),
    )
    result = tpl(check(template_leftovers(*leftovers), two_subjects()))
    assert result["status"] == "REVIEW"
    assert {e["idevice_id"] for e in result["evidence"]} == {"c", "e", "t", "s"}
    assert "«Portada», «Enfoque metodológico» y «Actividades»" in result["message"]


# The official template's cover: a Fabric.js SVG whose lines are <tspan>s.
COVER = (
    '<svg><text><tspan x="0">Título</tspan><tspan x="0">del OA</tspan></text>'
    '<text><tspan x="0">Subtítulo que concreta</tspan><tspan x="0">o matiza la propuesta</tspan></text>'
    '<text><tspan x="0">{area}</tspan><tspan x="0">{level}</tspan><tspan x="0">N.º sesiones</tspan></text></svg>'
)


def tpl_status(html, block_name="Texto", **flags):
    flags = flags or {"learner_visible": True}
    idevice = Idevice(
        "p9",
        "Actividades",
        "b9",
        "x",
        "text",
        None,
        flags.pop("learner_visible", False),
        html,
        block_name=block_name,
        **flags,
    )
    return tpl(check(template_leftovers(idevice), two_subjects()))["status"]


def test_each_template_placeholder_left_in_asks_for_review():
    """Every placeholder of the official template, as it comes in the .elpx (#56 review)."""
    for html in (
        COVER.format(area="Área, materia o ámbito", level="Matemáticas"),
        COVER.format(area="Matemáticas", level="Nivel/Ciclo/Curso y Etapa "),
        COVER.format(area="Biología", level="3.er ciclo EP"),
        "<p><strong>Ejemplo de redacción (pulsa la papelera cuando lo hayas leído)</strong></p><p>«En este REA…»</p>",
        "<p>Escribir aquí la información para el alumnado.</p>",
        "<p>Ejemplo (borrar)</p>",
        "<h2>Título de la caja de información</h2><p>Texto.</p>",
        "<h2> Título de la actividad 2 </h2>",
    ):
        assert tpl_status(html) == "REVIEW", html
    for block_name in ("Título de la caja de información", "Título de la actividad ", "Título de la actividad 1"):
        assert tpl_status("<p>Texto.</p>", block_name) == "REVIEW", block_name


def test_the_reminder_to_delete_the_message_is_a_leftover():
    """«Créditos y descarga» of the official template, visible to learners (#56 review)."""
    for html in (
        "<p>Revisa la información en los diferentes campos atendiendo al contenido que se haya incorporado. "
        "(Recuerda eliminar este mensaje al finalizar el diseño del REA).</p>",
        "<p>Borra este mensaje antes de publicar.</p>",
    ):
        assert tpl_status(html) == "REVIEW", html
    for html in ("<p>Elimina el mensaje de error y vuelve a intentarlo.</p>", "<p>Este mensaje es para ti.</p>"):
        assert tpl_status(html) == "PASS", html


def test_a_placeholder_left_in_the_teacher_recommendations_says_the_box_stays():
    """The placeholder goes, the recommendation stays (#56 review)."""
    box = Idevice(
        "p9",
        "Actividades",
        "b9",
        "r",
        "text",
        None,
        False,
        "<p>Escribir aquí la información para el profesorado.</p>",
        block_name="Recomendaciones para el profesorado",
        teacher_only=True,
    )
    result = tpl(check(template_leftovers(box), two_subjects()))
    assert result["status"] == "REVIEW"
    assert "«Recomendaciones para el profesorado» de «Actividades»" in result["message"]
    assert "la caja se queda" in result["message"]
    assert "sin borrar" not in result["message"]


def test_prose_that_mentions_the_placeholders_is_not_a_leftover():
    """Only a whole paragraph, cover line or block title is a placeholder; the cover filled in passes (#56 review)."""
    filled = (
        '<svg><text><tspan x="0">Volcanes de Canarias</tspan></text>'
        '<text><tspan x="0">Área, materia o ámbito: Biología</tspan><tspan x="0">3.er ciclo EP</tspan></text></svg>'
    )
    for html in (
        "<p>Trabaja un criterio de cada área, materia o ámbito del currículo.</p>",
        "<h2>Ejemplo de redacción de una noticia</h2><p>Lee el texto.</p>",
        "<p>Escribir aquí tu respuesta.</p>",
        "<p>Pon el título de la actividad en tu cuaderno.</p>",
        filled,
    ):
        assert tpl_status(html) == "PASS", html
    assert tpl_status("<p>Texto.</p>", "Título de la actividad: el volcán") == "PASS"


def test_hidden_template_boxes_are_not_published_so_they_pass():
    """Neither visible nor in teacher mode: the box never reaches the published resource (#56 review)."""
    note = "<p>Instrucciones (borrar antes de publicar)</p>"
    assert tpl_status(note, learner_visible=False) == "PASS"
    assert tpl_status(note, teacher_only=True) == "REVIEW"


def test_the_same_page_name_on_two_pages_names_both():
    """Pages are told apart by id, not by name (#56 review)."""
    leftovers = [
        Idevice(
            page, "Actividades", "b", page, "text", None, True, "<p>Escribir aquí la información para el alumnado.</p>"
        )
        for page in ("p8", "p9")
    ]
    assert "«Actividades» y «Actividades»" in tpl(check(template_leftovers(*leftovers), two_subjects()))["message"]


def test_teacher_recommendations_stay_in_teacher_mode_but_not_for_learners():
    advice = {"block_name": "Recomendaciones para el profesorado"}
    hidden = Idevice(
        "p8", "Actividades", "b8", "h", "text", None, False, "<p>Sugerencias.</p>", teacher_only=True, **advice
    )
    assert tpl(check(template_leftovers(hidden), two_subjects()))["status"] == "PASS"
    shown = Idevice("p8", "Actividades", "b8", "v", "text", None, True, "<p>Sugerencias.</p>", **advice)
    result = tpl(check(template_leftovers(shown), two_subjects()))
    assert (result["status"], "pásalas a modo docente" in result["message"]) == ("REVIEW", True)
    assert "sin borrar" not in result["message"]


def test_a_mentoring_note_inside_teacher_recommendations_is_an_indication():
    note = "<p>Indicación para la mentoría (borrar antes de publicar)</p>"
    advice = {"block_name": "Recomendaciones para el profesorado"}
    box = Idevice("p8", "Actividades", "b8", "m", "text", None, False, note, teacher_only=True, **advice)
    result = tpl(check(template_leftovers(box), two_subjects()))
    assert result["status"] == "REVIEW"
    assert "modo docente" not in result["message"]


def test_shown_teacher_recommendations_with_a_note_inside_report_both():
    """The note must go and the recommendations must move to teacher mode: both are said (#56 review)."""
    note = "<p>Indicación para la mentoría (borrar antes de publicar)</p><p>Sugerencias.</p>"
    box = Idevice(
        "p8", "Actividades", "b8", "m", "text", None, True, note, block_name="Recomendaciones para el profesorado"
    )
    result = tpl(check(template_leftovers(box), two_subjects()))
    assert "sin borrar" in result["message"]
    assert "pásalas a modo docente" in result["message"]
    assert [e["idevice_id"] for e in result["evidence"]] == ["m"]


# CUR-006: the cover says the same area and course as the declaration (#54).


def with_cover(cover, *criteria):
    """An OA declaring the given criteria, with the template's cover page («Portada») saying `cover`."""
    package = oa_package(*criteria)
    html = None if cover is None else f"<p>Título</p>{cover}"
    slide = Idevice("p9", "Portada", "b9", "s", "slide", None, True, html)
    return Package(package.sha256, [slide, *package.idevices], package.properties, package.pages)


def cover_rule(report):
    return next(r for r in report["results"] if r["rule"] == "CUR-006")


def test_a_mixed_advice_block_does_not_fill_the_cover_with_template_fields(curriculum):
    package = with_cover("<p>Biología</p>", "PC9N06CE5.2")
    advice = Idevice(
        "p9",
        "Portada",
        "b8",
        "r",
        "text",
        None,
        True,
        "<p>Área, materia o ámbito</p><p>Texto propio.</p>",
        ADVICE_NAME,
    )
    package = Package(package.sha256, [*package.idevices, advice], package.properties, package.pages)
    result = cover_rule(check(package, curriculum))
    assert "conserva los textos de la plantilla" not in result["message"]


def test_the_cover_names_the_area_and_the_cycle(curriculum):
    for cover in (
        "<p>3.er ciclo EP</p><p>Conocimiento del Medio</p>",
        "<p>6.º de Primaria · Conocimiento del Medio</p>",
    ):
        assert cover_rule(check(with_cover(cover, "PC9N06CE5.2"), curriculum))["status"] == "PASS", cover


def test_a_cover_with_another_area_or_course_asks_for_review(curriculum):
    for cover in ("<p>3.er ciclo EP · Matemáticas</p>", "<p>2.º ciclo EP · Conocimiento del Medio</p>"):
        result = cover_rule(check(with_cover(cover, "PC9N06CE5.2"), curriculum))
        assert result["status"] == "REVIEW", cover
        assert "Conocimiento del Medio Natural, Social y cultural · 6º Primaria" in result["message"]


def test_every_area_of_an_interdisciplinary_proposal_is_on_the_cover(curriculum):
    both = ("PC9N06CE5.2", "PLCL06CE3.1")
    alone = "<p>3.er ciclo EP · Conocimiento del Medio</p>"
    assert cover_rule(check(with_cover(alone, *both), curriculum))["status"] == "REVIEW"
    together = "<p>3.er ciclo EP · Conocimiento del Medio y Lengua Castellana y Literatura</p>"
    assert cover_rule(check(with_cover(together, *both), curriculum))["status"] == "PASS"


def test_the_cover_is_compared_only_when_it_can_be(curriculum):
    template = "<p>Área, materia o ámbito</p><p>Nivel/Ciclo/Curso y Etapa</p>"
    assert cover_rule(check(with_cover(template, "PC9N06CE5.2"), curriculum))["status"] == "NOT_APPLICABLE"
    assert cover_rule(check(oa_package("PC9N06CE5.2"), curriculum))["status"] == "NOT_APPLICABLE"
    assert cover_rule(check(with_cover(None, "PC9N06CE5.2"), curriculum))["status"] == "UNKNOWN"
    assert cover_rule(check(with_cover("<p>Matemáticas</p>"), curriculum))["status"] == "NOT_APPLICABLE"


def test_the_cover_names_the_stage_and_an_eso_course(curriculum):
    assert cover_rule(check(with_cover("<p>1.º ESO · Biología y Geología</p>", "SBIG01CE1.1"), curriculum))[
        "status"
    ] == ("PASS")
    wrong_stage = with_cover("<p>6.º ESO · Conocimiento del Medio</p>", "PC9N06CE5.2")
    assert cover_rule(check(wrong_stage, curriculum))["status"] == "REVIEW"


def test_an_unfilled_subtitle_does_not_stop_the_comparison(curriculum):
    cover = "<p>Subtítulo que concreta o matiza la propuesta</p><p>3.er ciclo EP · Matemáticas</p>"
    assert cover_rule(check(with_cover(cover, "PC9N06CE5.2"), curriculum))["status"] == "REVIEW"


def test_the_instructions_box_on_the_cover_is_not_the_cover(curriculum):
    box = "<p>Instrucciones (borrar antes de publicar): 1.er/2.º/3.er ciclo EP · Área, materia o ámbito</p>"
    package = with_cover("<p>3.er ciclo EP · Matemáticas</p>", "PC9N06CE5.2")
    guide = Idevice("p9", "Portada", "b8", "g", "text", None, False, box)
    package = Package(package.sha256, [guide, *package.idevices], package.properties, package.pages)
    assert cover_rule(check(package, curriculum))["status"] == "REVIEW"


def test_the_cover_of_an_infantil_or_a_dotted_ep_proposal(curriculum):
    """Real covers from the Ecoescuela mediateca: «2º ciclo de EI» and «1º ciclo de E.P.»."""
    infantil = with_cover("<p>Descubrimiento y exploración del entorno</p><p>2º ciclo de EI</p>", "IDE306CE1.2")
    assert cover_rule(check(infantil, curriculum))["status"] == "PASS"
    first_cycle = with_cover("<p>Matemáticas</p><p>1º ciclo de E.P.</p>", "PMAT02CE1.1")
    assert cover_rule(check(first_cycle, curriculum))["status"] == "PASS"
    in_words = with_cover("<p>Descubrimiento y exploración del entorno</p><p>Segundo ciclo de EI</p>", "IDE306CE1.2")
    assert cover_rule(check(in_words, curriculum))["status"] == "PASS"
    wrong_cycle = with_cover("<p>Descubrimiento y exploración del entorno</p><p>1.er ciclo de EI</p>", "IDE306CE1.2")
    assert cover_rule(check(wrong_cycle, curriculum))["status"] == "REVIEW"


def cover_status(cover, *criteria, curriculum):
    return cover_rule(check(with_cover(cover, *criteria), curriculum))["status"]


@pytest.mark.parametrize(
    ("cover", "criterion", "status"),
    [
        # A cycle's ordinal is not the course: 3rd cycle of Primaria is 5th and 6th, not 3rd (#57 review).
        ("<p>3.er ciclo EP · Conocimiento del Medio</p>", "PC9N03CE1.1", "REVIEW"),
        ("<p>Tercer ciclo EP · Conocimiento del Medio</p>", "PC9N03CE1.1", "REVIEW"),
        ("<p>2.º ciclo de EI · Descubrimiento y exploración del entorno</p>", "IDE302CE1.1", "REVIEW"),
        ("<p>3.º de Primaria · Conocimiento del Medio</p>", "PC9N03CE1.1", "PASS"),
        # «3 o 4 sesiones», «3.er trimestre»: numbers that are not the course.
        ("<p>1.º ESO · Biología y Geología · 3 o 4 sesiones</p>", "SBIG03CE1.1", "REVIEW"),
        ("<p>1.º ESO · Biología y Geología · De 3 a 5 sesiones</p>", "SBIG03CE1.1", "REVIEW"),
        ("<p>1.º ESO · Biología y Geología · 3.er trimestre</p>", "SBIG03CE1.1", "REVIEW"),
        ("<p>3.º ESO · Biología y Geología · 3 o 4 sesiones</p>", "SBIG03CE1.1", "PASS"),
        # The degree sign some covers use for «º».
        ("<p>6° de Primaria · Conocimiento del Medio</p>", "PC9N06CE1.1", "PASS"),
        ("<p>5° de Primaria · Conocimiento del Medio</p>", "PC9N06CE1.1", "REVIEW"),
        # A foreign language is named by the language alone, and must be that one.
        ("<p>Inglés · 1.º ESO</p>", "SLNT01CE1.1", "PASS"),
        ("<p>Lengua extranjera (Francés) · 1.º ESO</p>", "SLNT01CE1.1", "REVIEW"),
        ("<p>Francés · 1.º ESO</p>", "SSGN01CE1.1", "PASS"),
        # «Matemáticas A» and «Matemáticas B» are different subjects.
        ("<p>Matemáticas A · 4.º ESO</p>", "SMMA04CE1.1", "PASS"),
        ("<p>Matemáticas B · 4.º ESO</p>", "SMMA04CE1.1", "REVIEW"),
        # The Roman numeral of a Bachillerato subject is its course, checked apart.
        ("<p>Matemáticas · 1.º Bachillerato</p>", "BMTI01CE1.1", "PASS"),
        ("<p>Matemáticas · 2.º Bachillerato</p>", "BMTI01CE1.1", "REVIEW"),
        # Infantil by age: the 4th course is the class of 3-year-olds.
        ("<p>Educación Infantil 3 años · Descubrimiento y exploración del entorno</p>", "IDE304CE1.1", "PASS"),
        ("<p>Educación Infantil 4 años · Descubrimiento y exploración del entorno</p>", "IDE304CE1.1", "REVIEW"),
        # Dotted and short stage names.
        ("<p>1.º E.S.O. · Biología y Geología</p>", "SBIG01CE1.1", "PASS"),
        ("<p>1.º Bach. · Matemáticas</p>", "BMTI01CE1.1", "PASS"),
        ("<p>1.º BACH · Matemáticas</p>", "BMTI01CE1.1", "PASS"),
        # «por eso» is not the stage.
        ("<p>1.º · Biología y Geología, por eso</p>", "SBIG01CE1.1", "REVIEW"),
        ("<p>1.º · Biología y Geología · Eso es</p>", "SBIG01CE1.1", "REVIEW"),
        # The template's labels kept with their values filled in.
        (
            "<p>Área, materia o ámbito: Conocimiento del Medio</p><p>Nivel/Ciclo/Curso y Etapa: 3.º de Primaria</p>",
            "PC9N03CE1.1",
            "PASS",
        ),
        (
            "<p>Área, materia o ámbito: Matemáticas</p><p>Nivel/Ciclo/Curso y Etapa: 3.º de Primaria</p>",
            "PC9N03CE1.1",
            "REVIEW",
        ),
        (
            "<p>Área, materia o ámbito</p><p>3.º de Primaria · Conocimiento del Medio</p>",
            "PC9N03CE1.1",
            "NOT_APPLICABLE",
        ),
    ],
)
def test_what_the_cover_says(curriculum, cover, criterion, status):
    assert cover_status(cover, criterion, curriculum=curriculum) == status


def test_a_hidden_idevice_on_the_cover_does_not_give_the_course(curriculum):
    package = with_cover("<p>Biología y Geología · ESO</p>", "SBIG01CE1.1")
    note = Idevice("p9", "Portada", "b8", "n", "text", None, False, "<p>1.º ESO</p>")
    hidden = Package(package.sha256, [note, *package.idevices], package.properties, package.pages)
    assert cover_rule(check(hidden, curriculum))["status"] == "REVIEW"
    shown = Package(
        package.sha256, [replace(note, learner_visible=True), *package.idevices], package.properties, package.pages
    )
    assert cover_rule(check(shown, curriculum))["status"] == "PASS"


def test_the_cover_page_is_found_by_word(curriculum):
    package = with_cover("<p>3.º de Primaria · Conocimiento del Medio</p>", "PC9N03CE1.1")
    for name, status in (("1. Portada ", "PASS"), ("Contraportada", "NOT_APPLICABLE")):
        renamed = [replace(i, page_name=name) if i.page_name == "Portada" else i for i in package.idevices]
        result = cover_rule(check(Package(package.sha256, renamed, package.properties, package.pages), curriculum))
        assert result["status"] == status, name


def test_a_subject_missing_from_the_curriculum_is_unknown():
    result = cover_rule(check(with_cover("<p>1.º ESO · Matemáticas</p>", "X01CE1.1"), two_subjects()))
    assert result["status"] == "UNKNOWN"
    assert "asig:X01" in result["message"]


def test_a_declaration_of_another_dataset_is_unknown(curriculum):
    package = with_cover("<p>1.º ESO · Biología y Geología</p>", "SBIG01CE1.1")
    lomloe = [
        replace(i, json_properties=i.json_properties.replace('"ES-CN"', '"ES-AN"')) if i.type == "lomloe" else i
        for i in package.idevices
    ]
    result = cover_rule(check(Package(package.sha256, lomloe, package.properties, package.pages), curriculum))
    assert result["status"] == "UNKNOWN"
    assert "ES-AN" in result["message"]


# SA-009: an iDevice used as an assessment instrument (#39, proposed by the reviewer).


def test_an_idevice_used_as_an_instrument_asks_for_review():
    guide = (
        "<p>Instrumento de evaluación: cuestionario de «Actividades» (X01CE1.1). Técnica: análisis de producciones.</p>"
    )
    rules = sa(check(sa_package(guide, activities=("form",)), two_subjects(), resource_type="sa"))
    assert rules["SA-009"]["status"] == "REVIEW"
    assert "«Actividades»" in rules["SA-009"]["message"]


def test_instruments_outside_the_resource_need_no_review():
    rules = sa(check(sa_package(), two_subjects(), resource_type="sa"))
    assert rules["SA-009"]["status"] == "PASS"
    plain = sa(check(full_oa("X01CE1.1"), two_subjects(), resource_type="oa"))
    assert plain["SA-009"]["status"] == "NOT_APPLICABLE"


def oa_004(package):
    return next(r for r in check(package, two_subjects(), resource_type="oa")["results"] if r["rule"] == "OA-004")


@pytest.mark.parametrize(
    "html",
    [
        "<p>Metacognición: piensa en cómo has aprendido en este bloque.</p>",
        "<p>Para un momento y piensa en lo que has aprendido. ¿Qué te ha costado más?</p>",
        # Spaces and tags between the words do not hide the question (#59 review).
        "<p>¿Qué he&nbsp;aprendido?</p>",
        "<p><strong>¿Qué he</strong> aprendido?</p>",
        "<p>¿Qué he\naprendido?</p>",
        # Any person of the verb, as a question or with a reflective verb (#59 review).
        "<p>¿Qué hemos aprendido?</p>",
        "<p>¿Qué has aprendido hoy?</p>",
        "<p>Piensen en lo que han aprendido.</p>",
        "<p>Reflexiona sobre lo que has aprendido.</p>",
        "<p>Autoevaluación: ¿qué estrategias has usado durante el aprendizaje?</p>",
    ],
)
def test_metacognition_need_not_be_called_que_he_aprendido(html):
    """A reflection under another name still counts: the template's page title is an example (teacher review)."""
    result = oa_004(full_oa("X01CE1.1", learned=False, texts=(html,)))
    assert result["status"] == "PASS"
    # The iDevice that reflects is the evidence, as in OA-002 and OA-005 (#59 review).
    assert [e["idevice_id"] for e in result["evidence"]] == ["t0"]


def test_an_oa_without_any_reflection_asks_for_review():
    report = check(full_oa("X01CE1.1", learned=False), two_subjects(), resource_type="oa")
    assert statuses(report, "OA-004") == ["REVIEW"]


@pytest.mark.parametrize(
    "justification",
    [
        # Justifications of OAs in the Ecoescuela mediateca (CC BY-SA 4.0) that say all three parts their own way.
        "<p>Se aprenderá a interpretar los parámetros de una recta, mediante el cálculo, para encontrar soluciones a "
        "problemas de la vida cotidiana.</p>",
        "<p>Se aprenderá a identificar los componentes de un automatismo, aplicando las cuatro habilidades del "
        "pensamiento computacional, para terminar diseñando los algoritmos de una vivienda inteligente.</p>",
        "<p>Se desarrollará el pensamiento computacional a través del trabajo de un algoritmo, con el fin de "
        "clasificar a los seres vivos.</p>",
        "<p>Se reconocerán patrones y se crearán algoritmos mediante la identificación de formas geométricas, con el "
        "fin de desarrollar el pensamiento computacional.</p>",
        "<p>Se aprenderá a relacionar elementos del territorio a través de retos para iniciarse en la "
        "programación.</p>",
        "<p>En este objeto de aprendizaje trabajarás el lenguaje de la probabilidad mediante la programación de un "
        "dado digital para identificar sucesos seguros, posibles e imposibles.</p>",
        # A future without «se» (#60 review).
        "<p>El alumnado identificará los volcanes mediante mapas para valorar el paisaje.</p>",
        # «a partir de» an activity or a resource is a means (#60 second review).
        "<p>Se aprenderá a reconocer volcanes a partir de la observación del entorno para valorar el paisaje.</p>",
        "<p>Se aprenderá a reconocer volcanes a partir del análisis de mapas para valorar el paisaje.</p>",
    ],
)
def test_the_justification_parts_as_real_resources_write_them(justification):
    report = check(full_oa("X01CE1.1", justification=justification), two_subjects(), resource_type="oa")
    assert statuses(report, "OA-005") == ["PASS"]


@pytest.mark.parametrize(
    "justification",
    [
        # Words that only look like a future once accents are gone (#60 review).
        "<p>De muchas maneras y en las primeras fronteras, mediante mapas, para valorar el paisaje.</p>",
        "<p>Se considera el paisaje y se espera mucho, mediante mapas, para valorar las islas.</p>",
        # «para» before an ordinal or «cualquier» is no purpose (#60 review).
        "<p>Se aprenderá a reconocer volcanes mediante mapas, para primer ciclo.</p>",
        "<p>Se aprenderá a reconocer volcanes mediante mapas, para tercer curso o para cualquier grupo.</p>",
        # Names and nouns ending as a gerund, or «a partir de» a course, are no means (#60 review).
        "<p>Se aprenderá con Fernando, Armando y Orlando para valorar el paisaje.</p>",
        "<p>Se aprenderá un comando a partir de 6.º curso para valorar el paisaje.</p>",
        "<p>Se aprenderá un comando a partir de ahora para valorar el paisaje.</p>",
        "<p>Se aprenderá un comando a partir de los 8 años para valorar el paisaje.</p>",
        "<p>Se aprenderá un comando a partir del tercer curso para valorar el paisaje.</p>",
        "<p>Se aprenderá un comando a partir de este trimestre para valorar el paisaje.</p>",
    ],
)
def test_words_that_only_look_like_a_justification_part_ask_for_review(justification):
    report = check(full_oa("X01CE1.1", justification=justification), two_subjects(), resource_type="oa")
    assert statuses(report, "OA-005") == ["REVIEW"]


def oa_005(package):
    return next(r for r in check(package, two_subjects(), resource_type="oa")["results"] if r["rule"] == "OA-005")


def test_a_justification_in_teacher_mode_is_still_the_justification():
    package = full_oa("X01CE1.1")
    teacher = [
        replace(i, learner_visible=False, teacher_only=True) if i.idevice_id == "j" else i for i in package.idevices
    ]
    assert oa_005(Package(package.sha256, teacher, package.properties, package.pages))["status"] == "PASS"


def test_a_hidden_or_empty_justification_is_not_the_justification():
    """A hidden draft is not published; an empty one is there but says nothing (#60 review)."""
    package = full_oa("X01CE1.1")
    hidden = [replace(i, learner_visible=False) if i.idevice_id == "j" else i for i in package.idevices]
    result = oa_005(Package(package.sha256, hidden, package.properties, package.pages))
    assert (result["status"], result["message"]) == ("REVIEW", "No se encuentra una página de justificación.")
    empty = [replace(i, html_view=None) if i.idevice_id == "j" else i for i in package.idevices]
    result = oa_005(Package(package.sha256, empty, package.properties, package.pages))
    assert result["status"] == "REVIEW"
    assert result["message"].startswith("A la justificación le falta")


def test_a_justification_that_only_describes_still_asks_for_review():
    report = check(full_oa("X01CE1.1", justification="<p>Este recurso trata de los volcanes.</p>"), two_subjects())
    assert statuses(report, "OA-005") == ["REVIEW"]


def with_reflection_page(title, html="<p>¿Qué has aprendido?</p>"):
    package = full_oa("X01CE1.1", learned=False)
    return with_page(package, Page("p9", title, "", 9, True), Idevice("p9", title, "b9", "r", "text", None, True, html))


@pytest.mark.parametrize(
    "title",
    [
        # Titles of OAs in the Ecoescuela mediateca.
        "Reflexionamos sobre lo aprendido",
        "¡Reflexionamos!",
        "Reflexiona sobre lo aprendido",
        # Any form of the word, as a whole name (#60 review).
        "Reflexiones",
        "Momento de reflexión",
        "3. Reflexión final",
        # With a possessive in front: «Mi reflexión final» heads a block of a real SA.
        "Mi reflexión",
        "Mi reflexión final",
        "Mis reflexiones",
        "Nuestra reflexión",
        "Nuestras reflexiones",
        "Tu reflexión",
        "Vuestra reflexión",
    ],
)
def test_a_reflection_page_counts_as_metacognition_whatever_its_title(title):
    assert oa_004(with_reflection_page(title))["status"] == "PASS"
    sa_008 = sa(check(with_reflection_page(title), two_subjects(), resource_type="sa"))["SA-008"]
    assert sa_008["status"] == "PASS"


@pytest.mark.parametrize(
    "html",
    ["<p>Reflexiona sobre tu aprendizaje.</p>", "<p>Vamos a reflexionar sobre lo aprendido.</p>"],
)
def test_a_reflection_on_ones_own_learning_counts(html):
    assert oa_004(full_oa("X01CE1.1", learned=False, texts=(html,)))["status"] == "PASS"


@pytest.mark.parametrize(
    ("title", "html"),
    [
        # «Reflexión» alone is often light, symmetry or an exercise, not metacognition (#60 review).
        ("Volcanes", "<p>La reflexión de la luz en el agua.</p>"),
        ("Volcanes", "<p>Reflexiona y responde: ¿por qué entra en erupción?</p>"),
        ("Reflexión de la luz", "<p>Los espejos.</p>"),
        ("La reflexión de la luz", "<p>Los espejos.</p>"),
        ("Mi reflexión de la luz", "<p>Los espejos.</p>"),
        ("La reflexión", "<p>Los espejos.</p>"),
    ],
)
def test_reflection_about_something_else_is_not_metacognition(title, html):
    assert oa_004(with_reflection_page(title, html))["status"] == "REVIEW"
    sa_008 = sa(check(with_reflection_page(title, html), two_subjects(), resource_type="sa"))["SA-008"]
    assert sa_008["status"] == "REVIEW"


def assessment_signal(package):
    return any(
        "apartados de evaluación" in s["reason"] for s in check(package, two_subjects())["resourceType"]["signals"]
    )


def with_text_page(title, parent=""):
    """The OA with one more page, with text of its own, under the given parent."""
    package = oa_package("X01CE1.1")
    page = Page("p9", title, parent, 9, True)
    return with_page(package, page, Idevice("p9", title, "b9", "x", "text", None, True, "<p>Texto propio.</p>"))


@pytest.mark.parametrize(
    "title",
    [
        "Instrumentos herreños",
        "Los instrumentos de la Carraqueña",
        "Evaluación de daños y aprendizajes",
        # Instruments, tools or techniques alone are only sections in the guide; a session has its number (#60 review).
        "Instrumentos",
        "Herramientas",
        "Sesión de fotos",
    ],
)
def test_pages_that_only_mention_instruments_or_evaluation_are_not_sa_sections(title):
    """«Instrumentos herreños» (musical ones) or «Evaluación de daños» in a story are not assessment sections."""
    assert not assessment_signal(with_text_page(title))


def test_a_name_holding_a_section_word_is_no_section_even_in_the_guide():
    assert not assessment_signal(with_text_page("Instrumentos herreños", "p1"))


@pytest.mark.parametrize(
    ("title", "parent"),
    [
        ("Instrumentos de evaluación", ""),
        ("2. Temporalización", ""),
        ("Sesión 1: el reto", ""),
        ("Técnicas", "p1"),
        # Coordinated keys and complements, as guides title them (#60 review).
        ("Técnicas e instrumentos de evaluación", ""),
        ("Técnicas, herramientas e instrumentos de evaluación", ""),
        ("Evaluación del aprendizaje", ""),
        ("Criterios de evaluación", ""),
        ("Desarrollo de las sesiones", ""),
        # Double or non-breaking spaces do not hide the name (#60 review).
        ("Instrumentos  de\xa0evaluación", ""),
    ],
)
def test_assessment_sections_as_guides_title_them(title, parent):
    assert assessment_signal(with_text_page(title, parent))


def oa_with_evaluation(package):
    """Whether an OA counts as including assessment: OA-003 then gives way to the SA assessment rules."""
    return statuses(check(package, two_subjects(), resource_type="oa"), "OA-003") == ["NOT_APPLICABLE"]


@pytest.mark.parametrize(
    ("title", "parent"),
    [
        # Assessment sections of real guides, which main counted and #60 had stopped counting.
        ("Evaluación de los aprendizajes", ""),
        ("Evaluación de aprendizajes", ""),
        ("Evaluación del aprendizaje", ""),
        ("Evaluación de la situación de aprendizaje", ""),
        ("Evaluación del alumnado", ""),
        ("Orientaciones y evaluación", "p1"),
        ("Evaluación y orientaciones", "p1"),
        ("Evaluación", "p1"),
        # The triad «de evaluación» is an assessment section too.
        ("Instrumentos de evaluación", ""),
        ("Técnicas e instrumentos de evaluación", ""),
    ],
)
def test_an_oa_with_an_assessment_section_includes_assessment(title, parent):
    assert oa_with_evaluation(with_text_page(title, parent))


@pytest.mark.parametrize(
    "title",
    [
        "Evaluación de daños",
        "Evaluación de riesgos",
        "Evaluación de daños y aprendizajes",
        "Instrumentos herreños",
        "Instrumentos",
        "Técnicas",
        "Orientaciones",
        "Orientaciones y recursos",
    ],
)
def test_an_oa_with_pages_that_only_mention_evaluation_does_not_include_assessment(title):
    assert not oa_with_evaluation(with_text_page(title))


def test_an_assessment_section_without_text_of_its_own_does_not_include_assessment():
    for title in ("Evaluación de los aprendizajes", "Instrumentos de evaluación"):
        assert not oa_with_evaluation(with_page(oa_package("X01CE1.1"), Page("p8", title, "", 8, True)))


def test_a_triad_section_is_quoted_once_in_the_type_signal():
    signals = check(with_text_page("Instrumentos de evaluación"), two_subjects())["resourceType"]["signals"]
    reason = next(s["reason"] for s in signals if "apartados de evaluación" in s["reason"])
    assert reason.count("Instrumentos de evaluación") == 1


def test_a_story_page_does_not_make_the_template_evaluation_page_own_assessment():
    """Only an «Evaluación» section with text of its own counts, not any page with the word (#60 review)."""
    package = with_text_page("Evaluación de daños")
    package = with_page(package, Page("p8", "Evaluación", "p1", 8, True))
    assert not assessment_signal(package)
    assert assessment_signal(with_text_page("Evaluación", "p1"))


@pytest.mark.parametrize(
    "html",
    [
        # Checking or recalling what was learned is a test or a reminder, not a reflection (#59 review).
        "<p>Comprueba lo que has aprendido.</p>",
        "<p>Recuerda lo que has aprendido en la unidad anterior.</p>",
        "<p>Repasa los contenidos que has aprendido.</p>",
        # A self or peer assessment that is said to be missing, or that has no reflection (#59 review).
        "<p>Esta propuesta no incluye autoevaluación ni coevaluación.</p>",
        "<p>Sin autoevaluación.</p>",
        "<p>No hay coevaluación, pero sí autoevaluación.</p>",
        # The template's guidance is not the resource's content.
        "<p>Incluye una autoevaluación (borrar antes de publicar).</p>",
    ],
)
def test_words_that_are_no_reflection_are_not_metacognition(html):
    package = full_oa("X01CE1.1", learned=False, texts=(html,))
    assert oa_004(package)["status"] == "REVIEW"
    sa_008 = sa(check(sa_package(f"<p>Contexto: volcanes.</p>{html}"), two_subjects(), resource_type="sa"))
    assert sa_008["SA-008"]["status"] == "REVIEW"


def test_a_reflection_counts_only_where_learners_see_it():
    """A hidden or teacher-only page, or the guide describing its approach, is no moment of reflection (#59 review)."""
    package = full_oa("X01CE1.1", learned=False)
    hidden = with_page(
        package,
        Page("p8", "¿Qué he aprendido?", "", 8, False),
        Idevice("p8", "¿Qué he aprendido?", "b8", "h", "text", None, False, "<p>Tres ideas.</p>"),
    )
    teacher = with_page(
        package,
        Page("p8", "Actividades", "", 8, True),
        Idevice("p8", "Actividades", "b8", "d", "text", None, False, "<p>Autoevaluación.</p>", teacher_only=True),
    )
    empty = with_page(package, Page("p8", "¿Qué he aprendido?", "", 8, True))
    method = "<p>Enfoque metodológico: se fomenta la metacognición.</p>"
    guide = with_page(
        package,
        Page("p8", "Enfoque metodológico", "p1", 8, True),
        Idevice("p8", "Enfoque metodológico", "b8", "m", "text", None, True, method),
        Idevice("p1", "Guía didáctica", "b1", "n", "text", None, True, method),
    )
    for variant in (hidden, teacher, empty, guide):
        assert oa_004(variant)["status"] == "REVIEW"


def test_a_block_named_for_reflection_counts():
    block = Idevice("p3", "Volcanes", "b9", "r", "text", None, True, "<p>Escribe tres ideas.</p>", "Metacognición")
    result = oa_004(with_page(full_oa("X01CE1.1", learned=False), Page("p9", "Otra", "", 9, True), block))
    assert (result["status"], [e["idevice_id"] for e in result["evidence"]]) == ("PASS", ["r"])


def test_a_page_without_the_package_page_list_still_counts():
    """Some packages list no pages: the iDevice's own page name is used."""
    package = full_oa("X01CE1.1")
    assert oa_004(Package(package.sha256, package.idevices, package.properties, []))["status"] == "PASS"


def with_page(package, page, *idevices):
    """The package with one more page and its iDevices."""
    return Package(package.sha256, [*package.idevices, *idevices], package.properties, [*package.pages, page])


def sa_009(package, **options):
    return sa(check(package, two_subjects(), resource_type="sa", **options))["SA-009"]


@pytest.mark.parametrize(
    "guide",
    [
        # Only the instrument's own words name the page, not the technique or the criterion (#58 review).
        "<p>Técnica: análisis de producciones de Actividades · Instrumento: informe escrito</p>",
        "<p>Criterio de evaluación X01CE1.1 · Instrumento: informe escrito</p>",
        # A subpage of the guide is not where learners do the instrument, even with an activity.
        "<p>Instrumento: informe escrito de la Evaluación</p>",
        # A page without activities: the instrument is done elsewhere.
        "<p>Instrumento: informe escrito del Producto final</p>",
    ],
)
def test_a_page_is_an_instrument_only_when_the_instrument_names_a_page_with_activities(guide):
    package = sa_package(guide, activities=("form",))
    package = with_page(
        package,
        Page("p6", "Evaluación", "p1", 6, True),
        Idevice("p6", "Evaluación", "b6", "e", "form", None, True),
    )
    package = with_page(
        package,
        Page("p7", "Producto final", "", 7, True),
        Idevice("p7", "Producto final", "b7", "f", "text", None, True, "<p>Haz un informe.</p>"),
    )
    assert sa_009(package)["status"] == "PASS"


@pytest.mark.parametrize(
    "guide",
    [
        # Each instrument of the label is classified apart: the oral presentation does not hide the quiz.
        "<p>Instrumentos: exposición oral y cuestionario de Actividades</p>",
        # Every label of a paragraph counts, not just the first one.
        "<p>Instrumento: exposición oral · Instrumento: cuestionario de Actividades</p>",
        # An empty item of the list is no instrument.
        "<p>Instrumentos: exposición oral, , cuestionario de Actividades</p>",
    ],
)
def test_every_instrument_of_a_paragraph_is_checked(guide):
    result = sa_009(sa_package(guide, activities=("form",)))
    assert result["status"] == "REVIEW"
    assert result["message"].endswith(": «Actividades».")


def test_two_labels_in_a_paragraph_give_two_rows():
    guide = "<p>Instrumento: exposición oral · Instrumento: cuestionario de Actividades</p>"
    rows = check(sa_package(guide, activities=("form",)), two_subjects(), resource_type="sa")["assessment"]
    assert [(r["instrument"], r["where"]) for r in rows if r["criterion"] == "X01CE1.1"] == [
        ("exposición oral", "fuera del recurso"),
        ("cuestionario de Actividades", "iDevice de la página «Actividades»"),
    ]


def test_an_instrument_with_parts_inside_and_outside_says_both():
    guide = "<p>Instrumentos: exposición oral y cuestionario de Actividades</p>"
    rows = check(sa_package(guide, activities=("form",)), two_subjects(), resource_type="sa")["assessment"]
    assert rows[0]["where"] == "fuera del recurso, iDevice de la página «Actividades»"


def test_a_conservation_proposal_is_an_instrument_outside_the_resource():
    guide = "<p>Instrumento: propuesta de conservación (X01CE1.1) · Técnica: análisis de producciones.</p>"
    rows = check(sa_package(guide), two_subjects(), resource_type="sa")["assessment"]
    assert rows[0]["instrument"] == "propuesta de conservación (X01CE1.1)"
    assert rows[0]["where"] == "fuera del recurso"


@pytest.mark.parametrize("instrument", ["propuesta del REA", "propuesta didáctica"])
def test_a_generic_proposal_is_not_an_instrument_outside_the_resource(instrument):
    rows = check(sa_package(f"<p>Instrumento: {instrument}</p>"), two_subjects(), resource_type="sa")["assessment"]
    assert rows[0]["where"] == "tarea descrita en un texto"


def test_a_conservation_proposal_named_with_a_page_keeps_both():
    guide = "<p>Instrumento: propuesta de conservación de la página «Actividades»</p>"
    rows = check(sa_package(guide, activities=("form",)), two_subjects(), resource_type="sa")["assessment"]
    assert rows[0]["where"] == "fuera del recurso, iDevice de la página «Actividades»"


def test_a_conservation_proposal_described_on_a_page_is_not_done_in_it():
    guide = "<p>Instrumento: propuesta de conservación descrita en la página «Actividades»</p>"
    rows = check(sa_package(guide, activities=("form",)), two_subjects(), resource_type="sa")["assessment"]
    assert rows[0]["where"] == "fuera del recurso"


def test_an_interactive_questionnaire_named_with_a_page_is_done_in_it():
    guide = "<p>Instrumento: cuestionario interactivo de la página «Actividades»</p>"
    rows = check(sa_package(guide, activities=("form",)), two_subjects(), resource_type="sa")["assessment"]
    assert rows[0]["where"] == "iDevice de la página «Actividades»"


@pytest.mark.parametrize(
    ("instrument", "page"),
    [
        # The page shares its name with the topic: the instrument is about it, not done in it.
        ("exposición oral sobre los volcanes", "Los volcanes"),
        ("mural sobre el agua", "El agua"),
        # A page without a name, or named with signs only, is never named by an instrument.
        ("exposición oral (X01CE1.1)", ""),
        ("exposición oral (X01CE1.1)", "¿?"),
    ],
)
def test_an_instrument_outside_the_resource_is_not_done_in_a_page_it_does_not_call_a_page(instrument, page):
    package = with_page(
        sa_package(f"<p>Instrumento: {instrument}</p>"),
        Page("p6", page, "", 6, True),
        Idevice("p6", page, "b6", "e", "form", None, True),
    )
    assert sa_009(package)["status"] == "PASS"
    rows = check(package, two_subjects(), resource_type="sa")["assessment"]
    assert rows[0]["where"] == "fuera del recurso"


@pytest.mark.parametrize("page", ["", "¿?"])
def test_a_page_without_a_name_is_not_where_a_described_task_is_done(page):
    package = with_page(
        sa_package("<p>Instrumento: informe escrito (X01CE1.1)</p>"),
        Page("p6", page, "", 6, True),
        Idevice("p6", page, "b6", "e", "form", None, True),
    )
    assert sa_009(package)["status"] == "PASS"
    rows = check(package, two_subjects(), resource_type="sa")["assessment"]
    assert rows[0]["where"] == "tarea descrita en un texto"


@pytest.mark.parametrize(
    "instrument",
    [
        "cuestionario de la página «Actividades» explicado en la guía didáctica",
        "cuestionario de «Actividades» referido al criterio",
    ],
)
def test_a_questionnaire_explained_elsewhere_is_still_done_in_its_page(instrument):
    result = sa_009(sa_package(f"<p>Instrumento: {instrument}</p>", activities=("form",)))
    assert result["status"] == "REVIEW"
    assert result["message"].endswith(": «Actividades».")


def test_without_instruments_sa_009_does_not_apply():
    assert sa_009(sa_package("<p>Contexto: volcanes.</p>"))["status"] == "NOT_APPLICABLE"


def test_sa_009_applies_to_an_oa_that_includes_assessment():
    package = sa_package("<p>Instrumento: cuestionario de Actividades</p>", activities=("form",))
    evaluated = sa(check(package, two_subjects(), resource_type="oa", includes_evaluation=True))
    assert evaluated["SA-009"]["status"] == "REVIEW"
    assert "SA-009" in oa_003_message(check(package, two_subjects(), resource_type="oa", includes_evaluation=True))


def oa_003_message(report):
    return next(r["message"] for r in report["results"] if r["rule"] == "OA-003")


def test_pages_whose_parents_loop_are_not_in_the_guide():
    """An untrusted package can make two pages each other's parent: the walk up stops."""
    package = sa_package("<p>Instrumento: cuestionario de Bucle</p>")
    package = with_page(
        package, Page("p8", "Bucle", "p9", 8, True), Idevice("p8", "Bucle", "b8", "q", "form", None, True)
    )
    package = with_page(package, Page("p9", "Otra", "p8", 9, True))
    assert sa_009(package)["status"] == "REVIEW"


def test_sa_009_with_the_general_vocabulary_speaks_of_activities():
    guide = "<p>Instrumento: cuestionario de Actividades</p>"
    result = sa_009(sa_package(guide, activities=("form",)), glossary="general")
    assert result["message"] == "Una actividad del recurso sirve para valorar el criterio: «Actividades»."
    assert "instrumento" not in sa_009(sa_package(), glossary="general")["message"].lower()


def test_what_only_teachers_see_is_not_shown_to_learners():
    """A pass mark or a reflection in teacher mode is not what the OA shows its learners."""
    hidden = ("<p>Nota mínima: 5 sobre 10.</p>", "<p>¿Qué he aprendido hoy?</p>")
    package = full_oa("X01CE1.1", learned=False, texts=hidden)
    teacher = [replace(i, learner_visible=False) if i.idevice_id.startswith("t") else i for i in package.idevices]
    report = check(
        Package(package.sha256, teacher, package.properties, package.pages), two_subjects(), resource_type="oa"
    )
    assert statuses(report, "OA-003") == ["PASS"]
    assert statuses(report, "OA-004") == ["REVIEW"]


def test_a_hidden_reflection_page_is_no_metacognition():
    """A «Reflexionamos» page hidden from learners is not a moment of reflection they go through."""
    package = full_oa("X01CE1.1", learned=False)
    hidden = with_page(
        package,
        Page("p9", "Reflexionamos", "", 9, False),
        Idevice("p9", "Reflexionamos", "b9", "r", "text", None, False, "<p>Texto.</p>"),
    )
    assert oa_004(hidden)["status"] == "REVIEW"
    assert sa(check(hidden, two_subjects(), resource_type="sa"))["SA-008"]["status"] == "REVIEW"


def dec(properties, rule, descriptors=()):
    curriculum = Curriculum("test", "0" * 64, {"crit:X01CE1.1": CRITERION | {"descriptores": list(descriptors)}})
    return [r for r in check(lomloe_package(properties), curriculum)["results"] if r["rule"] == rule]


@pytest.mark.parametrize("description", [3, ["Old."], {"es": "Old."}])
def test_a_criterion_text_that_is_not_a_string_differs_from_the_official_one(description):
    """Found by scripts/fuzz.py: a number reached unicodedata.normalize and raised TypeError."""
    properties = declaring("X01CE1.1")
    properties["lomloeSelections"][0]["descripcionCriterio"] = description
    [result] = dec(properties, "DEC-001")
    assert result["status"] == "FAIL"
    assert "el texto" in result["message"]


@pytest.mark.parametrize("copied", [[["CCL1"]], [{"CCL1": True}], {"CCL1": True}, "CCL1", 7, ["CCL1", 1]])
def test_descriptors_of_an_unexpected_shape_differ_from_the_official_ones(copied):
    """Found by scripts/fuzz.py: a list inside the list was unhashable; a dict's keys passed for descriptors."""
    properties = declaring("X01CE1.1")
    properties["lomloeSelections"][0]["competenciasClave"] = copied
    [result] = dec(properties, "DEC-001", ["CCL1"])
    assert result["status"] == "FAIL"
    assert "los descriptores" in result["message"]


def test_descriptors_copied_as_a_list_of_strings_still_match():
    properties = declaring("X01CE1.1")
    properties["lomloeSelections"][0]["competenciasClave"] = ["CCL1"]
    assert [r["status"] for r in dec(properties, "DEC-001", ["CCL1"])] == ["PASS"]


@pytest.mark.parametrize("summary", [5, ["<span>"], {"html": ""}])
def test_a_summary_that_is_not_a_string_shows_no_codes(summary):
    """Found by scripts/fuzz.py: HTMLParser.feed raised TypeError on a number."""
    properties = declaring("X01CE1.1")
    properties["lomloeSummaryHtml"] = summary
    [result] = dec(properties, "DEC-002")
    assert result["status"] == "FAIL"
    assert "solo en las selecciones: ['X01CE1.1']" in result["message"]


# The template brings «¿Qué he aprendido?» with a checklist to write: it counts once it is written (#66).

UNWRITTEN = (
    "Sé ... (aprendizaje 1 del bloque).",
    "Sé ... (aprendizaje 2 del bloque).",
    "Sé explicar cómo lo he conseguido.",
)


def learned_page(*idevices):
    """An OA whose «¿Qué he aprendido?» page holds only these iDevices."""
    package = full_oa("X01CE1.1", learned=False)
    pages = [*package.pages, Page("p9", "¿Qué he aprendido?", "", 9, True)]
    return Package(package.sha256, [*package.idevices, *idevices], package.properties, pages)


def template_checklist(encode_game, *statements):
    """The «Lista de comprobación» of that page, as eXeLearning saves it: its statements encoded in the HTML."""
    data = {"typeGame": "Cotejo", "title": "¿Qué sé hacer ahora?", "levels": [{"item": s} for s in statements]}
    html = f'<div class="listacotejo-DataGame js-hidden">{encode_game(data)}</div><div>Navegador incompatible</div>'
    return Idevice("p9", "¿Qué he aprendido?", "b9", "c", "checklist", None, True, html, "¿Qué sé hacer ahora?")


REFLECTION_RULES = (("oa", "OA-004"), ("sa", "SA-008"))


def metacognition_package(
    html, *, kind="text", visible=True, teacher_only=False, page_name="Volcanes", block_name="Actividades", data=None
):
    base = full_oa("X01CE1.1", learned=False, activities=())
    box = Idevice("p3", page_name, "b9", "r", kind, data, visible, html, block_name, teacher_only)
    return Package(base.sha256, [*base.idevices, box], base.properties, base.pages)


def metacognition_result(package, kind, rule):
    return next(r for r in check(package, two_subjects(), resource_type=kind)["results"] if r["rule"] == rule)


@pytest.mark.parametrize(
    ("html", "kind", "data", "evidence", "status"),
    [
        # A reflection on the learning process.
        ("<p>¿Qué he aprendido?</p>", "text", None, ["r"], "PASS"),
        ("<p>¿Cómo lo he aprendido?</p>", "text", None, ["r"], "PASS"),
        ("<p>¿Qué dificultades he encontrado y cómo las he superado?</p>", "text", None, ["r"], "PASS"),
        ("<p>¿Qué estrategias me han ayudado a aprender?</p>", "text", None, ["r"], "PASS"),
        ("<p>Reflexiona sobre tu propio aprendizaje.</p>", "text", None, ["r"], "PASS"),
        ("<p>¿Qué cambiarías en tu manera de aprender?</p>", "text", None, ["r"], "PASS"),
        # Self and peer assessment only count with that reflection.
        ("<p>Autoevaluación: valora tu trabajo del 1 al 5.</p>", "rubric", None, [], "REVIEW"),
        ("<p>Autoevaluación: ¿qué estrategias has usado durante el aprendizaje?</p>", "rubric", None, ["r"], "PASS"),
        ("<p>Coevaluación: puntúa el producto de tu compañero.</p>", "text", None, [], "REVIEW"),
        (
            "<p>Coevaluación: reflexiona sobre cómo has aprendido mientras valorabas el trabajo de tu compañero.</p>",
            "text",
            None,
            ["r"],
            "PASS",
        ),
        # Checking knowledge is not reflecting on how one learns.
        ("<p>Comprueba lo que has aprendido.</p>", "text", None, [], "REVIEW"),
        ("<p>Repasa los contenidos que has aprendido.</p>", "text", None, [], "REVIEW"),
        ("<p>Cuestionario de repaso sobre los volcanes.</p>", "quick-questions", None, [], "REVIEW"),
        # A page name alone does not fill an empty box.
        ("<p>&nbsp;</p>", "text", None, [], "REVIEW"),
        # Negated or about something else.
        ("<p>No incluye metacognición.</p>", "text", None, [], "REVIEW"),
        ("<p>Reflexiona y responde: ¿por qué entra en erupción?</p>", "text", None, [], "REVIEW"),
        ("<p>La reflexión de la luz en el agua.</p>", "text", None, [], "REVIEW"),
        # A recommendation is teacher context, not an activity of the learners.
        ("<p>Metacognición: pide al alumnado que reflexione.</p>", "text", None, [], "REVIEW"),
    ],
)
def test_metacognition_is_detected_equally_in_an_oa_and_an_sa(html, kind, data, evidence, status):
    page, block, teacher = ("Volcanes", "Actividades", False)
    if "pide al alumnado" in html:
        page, block, teacher = ("Volcanes", ADVICE_NAME, True)
    package = metacognition_package(html, kind=kind, data=data, page_name=page, block_name=block, teacher_only=teacher)
    for resource, rule in REFLECTION_RULES:
        result = metacognition_result(package, resource, rule)
        assert result["status"] == status, (resource, html)
        assert [e["idevice_id"] for e in result["evidence"]] == evidence, (resource, html)


def test_a_hidden_metacognition_activity_is_no_evidence():
    package = metacognition_package("<p>¿Qué he aprendido?</p>", visible=False)
    for resource, rule in REFLECTION_RULES:
        assert metacognition_result(package, resource, rule)["status"] == "REVIEW"


def test_a_self_or_peer_assessment_on_a_reflection_page_is_not_enough():
    for html in (
        "<p>Autoevaluación: valora tu trabajo del 1 al 5.</p>",
        "<p>Coevaluación: puntúa el producto de tu compañero.</p>",
    ):
        package = metacognition_package(html, page_name="¿Qué he aprendido?")
        for resource, rule in REFLECTION_RULES:
            assert metacognition_result(package, resource, rule)["status"] == "REVIEW", html


@pytest.mark.parametrize(
    "html",
    [
        "<div>¿Qué he aprendido?</div>",
        "<section><blockquote>¿Qué estrategias me han ayudado a aprender?</blockquote></section>",
        "<table><tr><td>¿Cómo lo he aprendido?</td></tr></table>",
        "<ul><li>Reflexiona sobre tu propio aprendizaje.</li></ul>",
        "<p>¿Qué dificultades he encontrado<br>y cómo las he superado?</p>",
        "<p>¿Qué <strong>he</strong> aprendido?</p>",
        "<p>¿Qué&nbsp;he aprendido?</p>",
    ],
)
def test_metacognition_is_read_in_any_html_structure(html):
    package = metacognition_package(html)
    for resource, rule in REFLECTION_RULES:
        assert metacognition_result(package, resource, rule)["status"] == "PASS", html


def test_teacher_only_metacognition_is_no_evidence():
    package = metacognition_package("<p>¿Qué he aprendido?</p>", teacher_only=True)
    for resource, rule in REFLECTION_RULES:
        assert metacognition_result(package, resource, rule)["status"] == "REVIEW"


def test_a_visible_teacher_recommendation_is_not_metacognition():
    package = metacognition_package("<p>Reflexiona sobre tu propio aprendizaje.</p>", block_name=ADVICE_NAME)
    for resource, rule in REFLECTION_RULES:
        assert metacognition_result(package, resource, rule)["status"] == "REVIEW"


def test_an_activity_inside_teacher_recommendations_is_not_an_activity_of_the_resource():
    package = full_oa("X01CE1.1", activities=())
    package = with_recommendations(package, "", kind="complete", visible=True)
    assert statuses(check(package, two_subjects(), resource_type="oa"), "OA-002") == ["REVIEW"]


def test_broken_json_properties_do_not_hide_the_html_reflection():
    package = metacognition_package("<p>¿Qué he aprendido?</p>", data="{broken")
    for resource, rule in REFLECTION_RULES:
        assert metacognition_result(package, resource, rule)["status"] == "PASS"


def test_metacognition_stored_in_json_properties_counts():
    data = json.dumps({"questions": [{"question": "¿Qué estrategias te han ayudado a aprender?"}]})
    package = metacognition_package("", kind="quick-questions", data=data)
    for resource, rule in REFLECTION_RULES:
        result = metacognition_result(package, resource, rule)
        assert (result["status"], [e["idevice_id"] for e in result["evidence"]]) == ("PASS", ["r"])


def test_a_quiz_question_that_checks_knowledge_in_json_does_not_count():
    data = json.dumps({"questions": [{"question": "¿Qué sabes de los volcanes?"}]})
    package = metacognition_package("", kind="quick-questions", data=data)
    for resource, rule in REFLECTION_RULES:
        assert metacognition_result(package, resource, rule)["status"] == "REVIEW"


def test_metacognition_is_required_once_per_resource_not_once_per_block():
    package = metacognition_package(
        "<p>¿Qué he aprendido?</p>",
        page_name="Bloque 2",
    )
    many = Package(
        package.sha256,
        [
            *package.idevices,
            Idevice("p4", "Bloque 3", "b10", "x", "complete", None, True),
            Idevice("p5", "Bloque 4", "b11", "y", "complete", None, True),
        ],
        package.properties,
        package.pages,
    )
    for resource, rule in REFLECTION_RULES:
        results = [r for r in check(many, two_subjects(), resource_type=resource)["results"] if r["rule"] == rule]
        assert len(results) == 1
        assert results[0]["status"] == "PASS"


def test_a_reflection_activity_need_not_use_the_template_names():
    html = "<p>¿Qué estrategias me han ayudado a aprender?</p>"
    package = metacognition_package(html, page_name="Diario de aprendizaje", block_name="Cierre")
    for resource, rule in REFLECTION_RULES:
        assert metacognition_result(package, resource, rule)["status"] == "PASS"


@pytest.mark.parametrize(
    "html",
    [
        "La metacognición es un concepto estudiado en psicología.",
        "El proceso de aprendizaje consta de varias etapas.",
        "La autorregulación es importante en la educación.",
        "Utiliza los conceptos que has aprendido para resolver los ejercicios.",
        "No hay reflexión sobre el propio proceso de aprendizaje.",
        "¿Qué estrategias utilizó Napoleón?",
        "¿Qué dificultades afrontaron los primeros pobladores?",
        "Explica las estrategias de reproducción de los animales.",
        "Explica el aprendizaje de los animales.",
        "¿Qué ha aprendido el protagonista del cuento?",
        "¿Cómo han aprendido los animales a sobrevivir?",
        "¿Qué estrategias utilizan los delfines para aprender a cazar?",
        "Explica qué estrategias utilizan los delfines para aprender a cazar.",
        "Analiza lo que ha aprendido la protagonista.",
        "Describe cómo has superado el nivel del juego.",
        "Clasifica los conceptos que has aprendido.",
        "No escribas qué estrategias utilizaste.",
        "¿Qué estrategias utilizó Napoleón para superar las dificultades de la campaña?",
        "¿Qué dificultades superaron los primeros pobladores?",
        "Clasifica lo aprendido según el tipo de roca.",
        "No expliques cómo has aprendido.",
    ],
)
def test_a_mention_of_metacognition_is_not_an_activity(html):
    package = metacognition_package(f"<p>{html}</p>")
    for resource, rule in REFLECTION_RULES:
        assert metacognition_result(package, resource, rule)["status"] == "REVIEW", (resource, html)


def test_a_page_about_learning_does_not_turn_an_ordinary_drawing_into_metacognition():
    package = metacognition_package("<p>Dibuja un volcán.</p>", page_name="Aprendemos sobre volcanes")
    for resource, rule in REFLECTION_RULES:
        assert metacognition_result(package, resource, rule)["status"] == "REVIEW"


def test_a_page_title_about_animal_learning_does_not_contextualize_zoology():
    html = "<p>Clasifica los animales según su alimentación.</p>"
    package = metacognition_package(html, page_name="Estrategias de aprendizaje de los animales")
    for resource, rule in REFLECTION_RULES:
        assert metacognition_result(package, resource, rule)["status"] == "REVIEW"


@pytest.mark.parametrize(
    "html",
    [
        "¿Qué he aprendido?",
        "¿Cómo lo he aprendido?",
        "¿Cómo habéis aprendido?",
        "¿Qué han aprendido ustedes hoy?",
        "¿Cómo lo han aprendido?",
        "¿Qué estrategias me han ayudado?",
        "¿Qué estrategias te han ayudado?",
        "¿Qué estrategias utilizaste para aprender?",
        "¿Qué estrategias utilizaron ustedes para aprender?",
        "¿Qué estrategias usasteis para aprender?",
        "¿Qué es lo que más te ha costado aprender?",
        "¿Qué me ha ayudado a aprender?",
        "¿Qué les ha ayudado a aprender?",
        "¿Qué dificultades has encontrado y cómo las has superado?",
        "¿Qué dificultades habéis encontrado y cómo las habéis superado?",
        "Reflexiona sobre lo que no has entendido de tu aprendizaje.",
        "Reflexiona sobre tu propio aprendizaje.",
        "Escribe qué estrategias te han ayudado a aprender.",
        "Piensa en lo que has aprendido.",
        "Sé explicar qué estrategias he utilizado para superar mis dificultades.",
    ],
)
def test_a_question_or_an_instruction_about_learning_is_metacognition(html):
    package = metacognition_package(f"<p>{html}</p>")
    for resource, rule in REFLECTION_RULES:
        result = metacognition_result(package, resource, rule)
        assert (result["status"], [e["idevice_id"] for e in result["evidence"]]) == ("PASS", ["r"]), (resource, html)


@pytest.mark.parametrize(
    ("page", "block", "html"),
    [
        ("Reflexión final", "Actividades", "<p>Los volcanes se forman por el ascenso del magma.</p>"),
        ("Metacognición", "Actividades", '<p><img src="mapa.png" alt="Mapa de la isla"></p>'),
        ("¿Qué he aprendido?", "Actividades", "<p>Los volcanes son estructuras geológicas.</p>"),
    ],
)
def test_a_reflection_title_does_not_make_expository_text_metacognition(page, block, html):
    package = metacognition_package(html, page_name=page, block_name=block)
    for resource, rule in REFLECTION_RULES:
        assert metacognition_result(package, resource, rule)["status"] == "REVIEW", (resource, page)


@pytest.mark.parametrize(
    "instruction",
    [
        "Clasifica las rocas según su origen.",
        "Escribe las capitales de Europa.",
        "Escribe tres ideas sobre los volcanes.",
        "No explica cómo ha aprendido.",
    ],
)
def test_a_learning_heading_cannot_override_the_subject_of_an_instruction(instruction):
    package = metacognition_package(f"<p>{instruction}</p>", page_name="¿Qué he aprendido?")
    for resource, rule in REFLECTION_RULES:
        assert metacognition_result(package, resource, rule)["status"] == "REVIEW"


def test_an_informative_subpage_under_a_metacognitive_parent_is_not_enough():
    package = full_oa("X01CE1.1", learned=False)
    parent = Page("p9", "¿Qué he aprendido?", "", 9, True)
    child = Page("p10", "Datos", "p9", 10, True)
    box = Idevice("p10", "Datos", "b10", "m", "text", None, True, "<p>Los volcanes se forman por el magma.</p>")
    package = Package(package.sha256, [*package.idevices, box], package.properties, [*package.pages, parent, child])
    for resource, rule in REFLECTION_RULES:
        assert metacognition_result(package, resource, rule)["status"] == "REVIEW"


def test_text_that_is_not_rendered_is_not_metacognition():
    for html in (
        "<script>Reflexiona sobre tu propio aprendizaje.</script>",
        "<style>.x::after { content: 'Reflexiona sobre tu propio aprendizaje'; }</style>",
        "<template><p>Reflexiona sobre tu propio aprendizaje.</p></template>",
        "<!-- Reflexiona sobre tu propio aprendizaje. -->",
        "<div hidden><p>Reflexiona sobre tu propio aprendizaje.</p></div>",
        '<div style="display: none"><p>Reflexiona sobre tu propio aprendizaje.</p></div>',
    ):
        package = metacognition_package(html)
        for resource, rule in REFLECTION_RULES:
            assert metacognition_result(package, resource, rule)["status"] == "REVIEW", (resource, html)


@pytest.mark.parametrize(
    "html",
    [
        "<div hidden></br>Reflexiona sobre tu propio aprendizaje.</div>",
        "<div hidden><p>Reflexiona sobre tu propio aprendizaje.</p></div>",
        "<div hidden><div><p>Reflexiona sobre tu propio aprendizaje.</p></div></div>",
        "<p><div hidden>Reflexiona sobre tu propio aprendizaje.</p></div>",
    ],
)
def test_hidden_text_stays_hidden_with_unbalanced_tags(html):
    package = metacognition_package(html)
    for resource, rule in REFLECTION_RULES:
        assert metacognition_result(package, resource, rule)["status"] == "REVIEW", (resource, html)


@pytest.mark.parametrize(
    "html",
    [
        "<div hidden></div><p>Reflexiona sobre tu propio aprendizaje.</p>",
        "<div/><p>Reflexiona sobre tu propio aprendizaje.</p>",
        "<div hidden><p>Oculto</p></div><p>Reflexiona sobre tu propio aprendizaje.</p>",
        "<div hidden><p></div><p>Reflexiona sobre tu propio aprendizaje.</p>",
    ],
)
def test_visible_text_survives_malformed_hidden_elements(html):
    package = metacognition_package(html)
    for resource, rule in REFLECTION_RULES:
        result = metacognition_result(package, resource, rule)
        assert result["status"] == "PASS", (resource, html)
        assert [e["idevice_id"] for e in result["evidence"]] == ["r"]


def test_the_lomloe_idevice_is_not_an_activity():
    package = full_oa("X01CE1.1", learned=False, activities=())
    selection = {
        "type": "criterio",
        "codigoCriterio": "X01CE1.1",
        "descripcionCriterio": "Reflexiona sobre tu propio aprendizaje.",
    }
    data = json.dumps({"lomloeSelections": [selection], "lomloeDataset": "ES-CN"})
    box = Idevice("p0", "Fundamentación", "b0", "i", "lomloe", data, True, "<p>Reflexiona sobre tu aprendizaje.</p>")
    package = Package(package.sha256, [*package.idevices, box], package.properties, package.pages)
    for resource, rule in REFLECTION_RULES:
        assert metacognition_result(package, resource, rule)["status"] == "REVIEW"


@pytest.mark.parametrize(
    "data",
    [
        {"textInfoDurationTextInput": "Reflexiona sobre tu aprendizaje."},
        {"msgs": {"start": "Reflexiona sobre tu aprendizaje."}},
        {"unknownField": "Reflexiona sobre tu aprendizaje."},
        {"configuration": {"description": "Reflexiona sobre tu aprendizaje."}},
        {"metadata": {"question": "Reflexiona sobre tu aprendizaje."}},
        {"unknownField": {"description": "Reflexiona sobre tu aprendizaje."}},
    ],
)
def test_json_metadata_and_unknown_fields_are_not_metacognition(data):
    package = metacognition_package("", data=json.dumps(data))
    for resource, rule in REFLECTION_RULES:
        assert metacognition_result(package, resource, rule)["status"] == "REVIEW", data


def test_a_knowledge_check_or_a_negation_does_not_hide_another_reflection():
    for html in (
        "<p>Comprueba lo que has aprendido resolviendo estos ejercicios.</p><p>Después, reflexiona sobre tu "
        "propio aprendizaje e identifica las estrategias que te han ayudado.</p>",
        "<p>Comprueba lo que has aprendido y después reflexiona sobre tu propio aprendizaje.</p>",
        "<p>Comprueba qué has aprendido con este test y después reflexiona sobre tu aprendizaje.</p>",
        "<p>Comprueba qué has aprendido con este test. ¿Cómo lo has aprendido?</p>",
        "<p>Reflexiona sobre tu propio aprendizaje.</p><p>Comprueba lo que has aprendido.</p>",
        "<p>No hay reflexión sobre el proceso de aprendizaje.</p>"
        "<p>Escribe qué estrategias te han ayudado a aprender.</p>",
        "<p>No es una prueba ni recoge calificación, pero reflexiona sobre tu aprendizaje.</p>",
    ):
        package = metacognition_package(html)
        for resource, rule in REFLECTION_RULES:
            assert metacognition_result(package, resource, rule)["status"] == "PASS", (resource, html)


@pytest.mark.parametrize("kind", ["text", "quick-questions"])
def test_a_quiz_instruction_with_an_indirect_question_is_not_reflection(kind):
    package = metacognition_package("<p>Comprueba qué has aprendido con este test.</p>", kind=kind)
    for resource, rule in REFLECTION_RULES:
        assert metacognition_result(package, resource, rule)["status"] == "REVIEW"


def test_a_knowledge_check_without_reflection_is_not_metacognition():
    for html in (
        "<p>Comprueba lo que has aprendido.</p>",
        "<p>No hay reflexión sobre el propio proceso de aprendizaje.</p>",
        "<p>No incluye metacognición.</p>",
        "<p>No reflexiona sobre tu aprendizaje.</p>",
    ):
        package = metacognition_package(html)
        for resource, rule in REFLECTION_RULES:
            assert metacognition_result(package, resource, rule)["status"] == "REVIEW", (resource, html)


def test_the_template_checklist_left_unwritten_is_not_a_self_assessment(encode_game):
    """The empty official template gave PASS for the page and the checklist it brings."""
    unwritten_box = template_checklist(encode_game, *UNWRITTEN)
    assert template_guidance(unwritten_box)
    unwritten = learned_page(unwritten_box)
    written = learned_page(template_checklist(encode_game, "Sé situar los volcanes de Canarias en un mapa."))
    reflective = learned_page(
        template_checklist(encode_game, "Sé reflexionar sobre las estrategias que uso para aprender.")
    )
    for kind, rule in REFLECTION_RULES:
        assert statuses(check(unwritten, two_subjects(), resource_type=kind), rule) == ["REVIEW"], rule
        assert statuses(check(written, two_subjects(), resource_type=kind), rule) == ["REVIEW"], rule
        assert statuses(check(reflective, two_subjects(), resource_type=kind), rule) == ["PASS"], rule


def test_the_unwritten_checklist_is_a_template_leftover(encode_game):
    result = tpl(check(learned_page(template_checklist(encode_game, *UNWRITTEN)), two_subjects()))
    assert (result["status"], [e["idevice_id"] for e in result["evidence"]]) == ("REVIEW", ["c"])
    assert "«¿Qué he aprendido?»" in result["message"]
    written = learned_page(template_checklist(encode_game, "Sé situar los volcanes de Canarias en un mapa."))
    assert tpl(check(written, two_subjects()))["status"] == "PASS"


def test_a_reflection_page_counts_by_what_learners_find_in_it():
    """Its name alone says the template was used, not that anyone reflects."""
    box = "<p>Instrucciones o recomendaciones con carácter general (borrar antes de publicar)</p>"
    guidance = Idevice("p9", "¿Qué he aprendido?", "b9", "g", "text", None, True, box)
    hidden = Idevice("p9", "¿Qué he aprendido?", "b9", "h", "text", None, False, "<p>Piensa en ello.</p>")
    own = Idevice("p9", "¿Qué he aprendido?", "b9", "o", "text", None, True, "<p>Escribe tres ideas.</p>")
    for kind, rule in REFLECTION_RULES:
        for package in (learned_page(), learned_page(guidance), learned_page(hidden)):
            assert statuses(check(package, two_subjects(), resource_type=kind), rule) == ["REVIEW"], rule
        assert statuses(check(learned_page(own), two_subjects(), resource_type=kind), rule) == ["PASS"], rule


# JSON nested beyond any real resource made check() raise RecursionError (#69).


def test_json_properties_nested_too_deep_fail_the_format_rule_instead_of_raising():
    curriculum = Curriculum("test", "0" * 64, {})
    for depth in (100, 200_000):
        deep = '{"lomloeSelections":' + "[" * depth + "]" * depth + "}"
        assert fails(check(lomloe_package(deep), curriculum)) == {("DEC-003", "jsonProperties")}, depth


OWN = "Sé situar los volcanes de Canarias en un mapa."


@pytest.mark.parametrize(
    "statements",
    [
        # One statement of the author's is enough: the rest is a leftover TPL-001 does not need to judge.
        ("Sé ... (aprendizaje 1 del bloque).", OWN),
        # The author's own statement, even with the template's note kept.
        ("Sé situar los volcanes en un mapa (aprendizaje 1 del bloque).",),
    ],
)
def test_a_checklist_with_a_statement_of_the_authors_is_not_metacognition(encode_game, statements):
    package = learned_page(template_checklist(encode_game, *statements))
    for kind, rule in REFLECTION_RULES:
        assert statuses(check(package, two_subjects(), resource_type=kind), rule) == ["REVIEW"], rule
    assert tpl(check(package, two_subjects()))["status"] == "PASS"


@pytest.mark.parametrize(
    "statements",
    [
        # The one statement the template brings written is not the author's.
        ("Sé explicar cómo lo he conseguido.",),
        # The same placeholders, with the HTML and spaces the editor leaves.
        ("<p>Sé&nbsp;...  (aprendizaje 1 del bloque).</p>", "<span>Sé … (aprendizaje 2 del bloque)</span>"),
    ],
)
def test_a_checklist_with_only_the_templates_statements_is_unwritten(encode_game, statements):
    package = learned_page(template_checklist(encode_game, *statements))
    for kind, rule in REFLECTION_RULES:
        assert statuses(check(package, two_subjects(), resource_type=kind), rule) == ["REVIEW"], rule
    assert tpl(check(package, two_subjects()))["status"] == "REVIEW"


def test_a_checklist_whose_statements_cannot_be_read_is_no_evidence(encode_game):
    """Undecodable or of another shape: it cannot be shown to be a reflection, so it asks for review."""
    for html in ("<div>%E9%B0broken</div>", f"<div>{encode_game({'typeGame': 'Cotejo', 'levels': 'x'})}</div>"):
        idevice = Idevice("p9", "¿Qué he aprendido?", "b9", "c", "checklist", None, True, html)
        assert statuses(check(learned_page(idevice), two_subjects(), resource_type="oa"), "OA-004") == ["REVIEW"]


def test_an_empty_box_on_the_reflection_page_is_no_reflection():
    empty = Idevice("p9", "¿Qué he aprendido?", "b9", "e", "text", None, True, "<p>&nbsp;</p>")
    for kind, rule in REFLECTION_RULES:
        assert statuses(check(learned_page(empty), two_subjects(), resource_type=kind), rule) == ["REVIEW"], rule


def test_a_reflection_page_counts_by_what_its_subpages_hold():
    """A «¿Qué he aprendido?» page with no iDevices of its own, and its subpages below."""
    package = full_oa("X01CE1.1", learned=False)
    parent = Page("p9", "¿Qué he aprendido?", "", 9, True)

    def below(html):
        child = Page("p10", "Mis ideas", "p9", 10, True)
        idevice = Idevice("p10", "Mis ideas", "b10", "m", "text", None, True, html)
        return Package(
            package.sha256, [*package.idevices, idevice], package.properties, [*package.pages, parent, child]
        )

    for kind, rule in REFLECTION_RULES:
        assert statuses(check(below("<p>Escribe tres ideas.</p>"), two_subjects(), resource_type=kind), rule) == [
            "PASS"
        ]
        assert statuses(check(below("<p>&nbsp;</p>"), two_subjects(), resource_type=kind), rule) == ["REVIEW"]


def test_a_learning_named_block_with_an_instruction_counts_in_an_sa_as_in_an_oa():
    package = full_oa("X01CE1.1", learned=False)
    for visible, expected in ((True, "PASS"), (False, "REVIEW")):
        block = Idevice(
            "p3", "Volcanes", "b9", "r", "text", None, visible, "<p>Escribe tres ideas.</p>", "¿Qué he aprendido?"
        )
        reflecting = Package(package.sha256, [*package.idevices, block], package.properties, package.pages)
        for kind, rule in REFLECTION_RULES:
            assert statuses(check(reflecting, two_subjects(), resource_type=kind), rule) == [expected], rule


def test_a_generic_reflection_title_does_not_make_an_instruction_metacognition():
    package = full_oa("X01CE1.1", learned=False)
    block = Idevice("p3", "Volcanes", "b9", "r", "text", None, True, "<p>Escribe tres ideas.</p>", "Reflexión final")
    reflecting = Package(package.sha256, [*package.idevices, block], package.properties, package.pages)
    for kind, rule in REFLECTION_RULES:
        assert statuses(check(reflecting, two_subjects(), resource_type=kind), rule) == ["REVIEW"], rule


def test_the_unwritten_checklist_in_teacher_mode_is_no_teachers_tool(encode_game):
    for statements, expected in ((UNWRITTEN, "REVIEW"), ((OWN,), "PASS")):
        checklist = replace(template_checklist(encode_game, *statements), learner_visible=False, teacher_only=True)
        report = check(learned_page(checklist), two_subjects(), resource_type="sa")
        assert sa(report)["SA-004"]["status"] == expected
        reasons = [s["reason"] for s in report["resourceType"]["signals"]]
        assert any("lista de cotejo" in r for r in reasons) is (expected == "PASS")


@pytest.mark.parametrize(
    ("cover", "criterion", "status"),
    [
        # The official acronym of the area, the notation of its Materia node, with or without the stage letter
        # (#57 review).
        ("<p>PC9N · 3.er ciclo EP</p>", "PC9N06CE5.2", "PASS"),
        ("<p>C9N · 6.º de Primaria</p>", "PC9N06CE5.2", "PASS"),
        ("<p>EAR · 3.er ciclo EP</p>", "PEAR06CE1.1", "PASS"),
        # A whole word, the declared area's and in capitals.
        ("<p>PMAT · 3.er ciclo EP</p>", "PC9N06CE5.2", "REVIEW"),
        ("<p>PC9N06CE5.2 · 3.er ciclo EP</p>", "PC9N06CE5.2", "REVIEW"),
        ("<p>pc9n · 3.er ciclo EP</p>", "PC9N06CE5.2", "REVIEW"),
        # The acronym names the area, not the course.
        ("<p>PC9N · 2.º ciclo EP</p>", "PC9N06CE5.2", "REVIEW"),
    ],
)
def test_the_cover_may_name_the_area_by_its_official_acronym(curriculum, cover, criterion, status):
    assert cover_status(cover, criterion, curriculum=curriculum) == status


def test_a_chain_of_thousands_of_pages_does_not_exhaust_the_stack():
    """The guide's subpages were searched with recursion: a chain of 1,000 pages ended in a RecursionError."""
    pages = [Page(f"p{n}", "Guía" if n == 0 else "Página", f"p{n - 1}" if n else "", n, True) for n in range(3000)]
    reflection = Idevice("p2999", "Página", "b", "i", "text", None, True, "<p>¿Qué has aprendido hoy?</p>")
    started = time.perf_counter()
    in_guide = check(Package("0" * 64, [reflection], {}, pages), Curriculum("test", "0" * 64, {}), resource_type="oa")
    assert statuses(in_guide, "OA-004") == ["REVIEW"]
    outside = check(
        Package("0" * 64, [reflection], {}, pages[1:]), Curriculum("test", "0" * 64, {}), resource_type="oa"
    )
    assert statuses(outside, "OA-004") == ["PASS"]
    assert time.perf_counter() - started < 10


@pytest.mark.parametrize("levels", [5, True, "abc", {"item": "x"}, None])
def test_a_checklist_whose_levels_are_not_a_list_has_no_statements(encode_game, levels):
    """A number there ended in a TypeError."""
    html = f"<div>{encode_game({'typeGame': 'x', 'levels': levels})}</div>"
    checklist = Idevice("p", "Página", "b", "i", "checklist", None, True, html)
    assert not template_guidance(checklist)


@pytest.mark.parametrize(
    "properties",
    [
        {"lomloeDataset": ["ES-CN"], "lomloeSelections": []},
        {"lomloeDataset": "ES-CN", "lomloeSelections": [{"type": ["criterio"]}]},
        {"lomloeDataset": "ES-CN", "lomloeSelections": [{"type": "otro", "": "X"}]},
    ],
)
def test_a_dataset_or_type_of_another_shape_is_reported_and_does_not_crash(properties):
    idevice = Idevice("p", "P", "b", "i", "lomloe", json.dumps(properties), True)
    report = check(Package("0" * 64, [idevice], {}, []), Curriculum("1", "0" * 64, {}))
    assert {r["status"] for r in report["results"] if r["rule"] in ("DEC-003", "CUR-001")} & {"FAIL", "UNKNOWN"}
