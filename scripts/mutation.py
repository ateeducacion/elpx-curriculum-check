"""The mutation gate: would a test notice if the code were wrong?

Coverage says a line ran; it does not say a test would fail if the line changed. Each mutant below is an exact
substitution in ``src``, named for the property it breaks, with the test files that must fail once it is applied.
A mutant that survives fails the gate.

Checked before anything runs:

- ``old`` occurs exactly once in its file, so reformatting the code breaks the mutant and someone re-reads whether
  the property still holds.
- Every module of the package has at least one mutant, except those ``EXEMPT`` lists with a reason.

A mutant that no input can tell apart from the original is equivalent: remove it and say why in the pull request.

Each run copies ``src`` to a temporary tree whose other top-level entries link to the repository, and runs pytest
there with that ``src`` first on the path. The unmutated tree must pass first, and must import the copy.

    uv run python scripts/mutation.py            # every mutant
    uv run python scripts/mutation.py cover      # only mutants whose name contains «cover»
"""

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
PACKAGE = Path("src/elpx_curriculum_check")
TIMEOUT = 300
# Modules without logic to mutate.
EXEMPT = {
    "__init__.py": "empty",
}

RULES, ELPX, CLI = "tests/test_rules.py", "tests/test_elpx.py", "tests/test_cli.py"


def _mutant(name, file, old, new, *tests):
    return {"name": name, "file": file, "old": old, "new": new, "tests": list(tests)}


MUTANTS = [
    # rules.py: the template's guidance boxes
    _mutant(
        "a box marked to delete before publishing is content",
        "rules.py",
        "return bool(TEMPLATE_HINT.search(_fold(_plain(idevice.html_view)))) or _unwritten_checklist(idevice)",
        "return _unwritten_checklist(idevice)",
        RULES,
    ),
    _mutant(
        "teacher recommendations are guidance whatever they say",
        "rules.py",
        "        return not advice_text(idevice)",
        "        return True",
        RULES,
        "tests/test_prompt.py",
    ),
    _mutant(
        "teacher recommendations with the template's text are the author's",
        "rules.py",
        "        return not advice_text(idevice)",
        "        return False",
        RULES,
        "tests/test_prompt.py",
    ),
    _mutant(
        "the template's text inside teacher recommendations is the author's",
        "rules.py",
        "    return [unit for unit in _plain_units(idevice.html_view) if not advice_template_text(unit)]",
        "    return _plain_units(idevice.html_view)",
        RULES,
        "tests/test_prompt.py",
    ),
    _mutant(
        "a recommendations block with extra spaces is not recognized",
        "rules.py",
        'return bool(TEMPLATE_ADVICE.search(" ".join(_fold(idevice.block_name).split())))',
        "return bool(TEMPLATE_ADVICE.search(_fold(idevice.block_name)))",
        RULES,
    ),
    _mutant(
        "the template's example text inside teacher recommendations is the author's",
        "rules.py",
        "    return template_text(unit) or _advice_key(unit) in TEMPLATE_ADVICE_UNITS",
        "    return template_text(unit)",
        RULES,
        "tests/test_prompt.py",
    ),
    _mutant(
        "the template's «Evaluación» box is an assessment of the resource's own",
        "rules.py",
        "if named and not is_teacher_advice(idevice) and own_text(idevice).strip():",
        "if named and not is_teacher_advice(idevice) and _plain(idevice.html_view).strip():",
        RULES,
    ),
    _mutant(
        "teacher recommendations make an evaluation section of their own",
        "rules.py",
        "if named and not is_teacher_advice(idevice) and own_text(idevice).strip():",
        "if named and own_text(idevice).strip():",
        RULES,
    ),
    _mutant(
        "teacher recommendations in teacher mode are an indication left in",
        "rules.py",
        "if TEMPLATE_ADVICE.search(title) and idevice.learner_visible:",
        "if TEMPLATE_ADVICE.search(title):",
        RULES,
    ),
    _mutant(
        "the template's checklist with its statements unwritten is content of the resource",
        "rules.py",
        "return bool(TEMPLATE_HINT.search(_fold(_plain(idevice.html_view)))) or _unwritten_checklist(idevice)",
        "return bool(TEMPLATE_HINT.search(_fold(_plain(idevice.html_view))))",
        RULES,
    ),
    _mutant(
        "an unwritten checklist is not a leftover of the template",
        "rules.py",
        " or _unwritten_checklist(idevice):",
        ":",
        RULES,
    ),
    _mutant(
        "a reflection page counts by its name, with nothing of its own in it",
        "rules.py",
        "if any(_reflects(block) for block in blocks) or (learning_named and not assessed and instruction):",
        "if any(_reflects(block) for block in blocks) or learning_named:",
        RULES,
    ),
    _mutant(
        "a reflection page with no iDevices of its own does not count by its subpages",
        "rules.py",
        "while page and page.parent_id in by_id and page.parent_id not in seen:",
        "while False:",
        RULES,
    ),
    _mutant(
        "a reflection block counts by its page's name only",
        "rules.py",
        "yield from (idevice.page_name, idevice.block_name)",
        "yield idevice.page_name",
        RULES,
    ),
    _mutant(
        "one placeholder left makes the whole checklist unwritten",
        "rules.py",
        "all(TEMPLATE_STATEMENT.fullmatch(_bare(s)) for s in statements)",
        "any(TEMPLATE_STATEMENT.fullmatch(_bare(s)) for s in statements)",
        RULES,
    ),
    _mutant(
        "an author's statement with the template's note is unwritten",
        "rules.py",
        'UNWRITTEN_STATEMENT = re.compile(r"se (?:\\.{3}|…) \\(aprendizaje',
        'UNWRITTEN_STATEMENT = re.compile(r".*\\(aprendizaje',
        RULES,
    ),
    _mutant(
        "the statement the template brings written is the author's",
        "rules.py",
        'rf"{UNWRITTEN_STATEMENT.pattern}|se explicar como lo he conseguido\\.?"',
        'rf"{UNWRITTEN_STATEMENT.pattern}"',
        RULES,
    ),
    _mutant(
        "a placeholder with HTML or the editor's spaces is the author's",
        "rules.py",
        'return " ".join(_fold(_plain(text)).split())',
        "return _fold(text)",
        RULES,
        "tests/test_prompt.py",
    ),
    _mutant(
        "the unwritten checklist in teacher mode is the teacher's tool",
        "rules.py",
        "if i.type in TOOL_OR_SELF and i.teacher_only and not _unwritten_checklist(i) and not is_teacher_advice(i)",
        "if i.type in TOOL_OR_SELF and i.teacher_only and not is_teacher_advice(i)",
        RULES,
    ),
    _mutant(
        "the unwritten checklist in teacher mode is a typology signal",
        "rules.py",
        'activity_kind(i) == "herramienta" and not _unwritten_checklist(i)',
        'activity_kind(i) == "herramienta"',
        RULES,
    ),
    _mutant(
        "a game longer than the limit is decoded",
        "rules.py",
        "if len(encoded) > MAX_GAME_CHARS:",
        "if False:",
        "tests/test_prompt.py",
    ),
    _mutant(
        "a padlock game is no game",
        "rules.py",
        ' or any(str(key).startswith("candado") for key in obj)',
        "",
        "tests/test_prompt.py",
    ),
    # rules.py: games and checklists, which eXeLearning saves encoded
    _mutant(
        "a game is decoded with another key",
        "rules.py",
        "chr(ord(unit) ^ 146)",
        "chr(ord(unit) ^ 147)",
        RULES,
        "tests/test_prompt.py",
    ),
    _mutant(
        "the two halves of an emoji in a game are not joined",
        "rules.py",
        'return text.encode("utf-16-le", "surrogatepass").decode("utf-16-le", "replace")',
        "return text",
        "tests/test_prompt.py",
    ),
    _mutant(
        "a %uXXXX escape in a game is not read",
        "rules.py",
        'r"%u([0-9A-Fa-f]{4})|%([0-9A-Fa-f]{2})"',
        'r"%U([0-9A-Fa-f]{4})|%([0-9A-Fa-f]{2})"',
        "tests/test_prompt.py",
    ),
    # rules.py: typology
    _mutant(
        "an SA section may be any name holding the word: «Instrumentos herreños»",
        "rules.py",
        "triad = TRIAD_SECTION.fullmatch(bare)",
        "triad = TRIAD_SECTION.search(bare)",
        RULES,
    ),
    _mutant(
        "an SA section may be any name holding the word: «Evaluación de daños»",
        "rules.py",
        "if EVALUATION_SECTION.fullmatch(bare) or",
        "if EVALUATION_SECTION.search(bare) or",
        RULES,
    ),
    _mutant(
        "«Evaluación de los aprendizajes» is no assessment section",
        "rules.py",
        '"(?: final| de (?:los )?aprendizajes|',
        '"(?: final|',
        RULES,
    ),
    _mutant(
        "«Instrumentos de evaluación» is no assessment section, only an instrument one",
        "rules.py",
        'or (triad and triad["of"]):',
        ":",
        RULES,
    ),
    _mutant(
        "a gap of one signal gives medium confidence",
        "rules.py",
        'confidence = "medium" if gap >= 2 else "low"',
        'confidence = "medium"',
        RULES,
    ),
    _mutant(
        "a low-confidence detection decides which rules apply",
        "rules.py",
        'return kind["detected"] if kind["confidence"] in ("high", "medium") else None',
        'return kind["detected"]',
        RULES,
    ),
    _mutant(
        "an SA may say it does not include assessment",
        "rules.py",
        'bool(includes_evaluation) and declared == "oa"',
        "bool(includes_evaluation)",
        RULES,
        CLI,
    ),
    _mutant(
        "criteria of two subjects are no SA signal",
        "rules.py",
        "    if len(subjects) >= 2:\n        signals.append",
        "    if len(subjects) >= 3:\n        signals.append",
        RULES,
    ),
    # rules.py: OA
    _mutant(
        "an OA may declare criteria of two subjects",
        "rules.py",
        "if len(criteria) > OA_MAX_CRITERIA or len(subjects) > 1:",
        "if len(criteria) > OA_MAX_CRITERIA:",
        RULES,
    ),
    _mutant(
        "«sin calificación» is a grade shown to learners",
        "rules.py",
        'GRADES.search(NO_GRADE.sub("", _fold(own_text(i))))',
        "GRADES.search(_fold(own_text(i)))",
        RULES,
    ),
    _mutant(
        "the template's grade inside a mixed recommendation is a grade",
        "rules.py",
        'GRADES.search(NO_GRADE.sub("", _fold(own_text(i))))',
        'GRADES.search(NO_GRADE.sub("", _fold(_plain(i.html_view))))',
        RULES,
    ),
    _mutant(
        "hidden text counts as what learners see",
        "rules.py",
        "visible = [i for i in package.idevices if i.learner_visible and not template_guidance(i)]",
        "visible = [i for i in package.idevices if not template_guidance(i)]",
        RULES,
    ),
    _mutant(
        "a relative clause is a metacognition question",
        "rules.py",
        'rf"\\bqué\\s+{LEARNED}"',
        'rf"\\bque\\s+{LEARNED}"',
        RULES,
    ),
    _mutant(
        "a justification in teacher mode is not the justification",
        "rules.py",
        "                if (i.learner_visible or i.teacher_only)\n",
        "                if i.learner_visible\n",
        RULES,
    ),
    _mutant(
        "a hidden justification is the justification",
        "rules.py",
        "                if (i.learner_visible or i.teacher_only)\n",
        "                if True\n",
        RULES,
    ),
    _mutant(
        "the template's text inside a mixed recommendation justifies the OA",
        "rules.py",
        'raw = " ".join(own_text(i) for i in idevices)',
        'raw = " ".join(_plain(i.html_view) for i in idevices)',
        RULES,
    ),
    _mutant(
        "a generic reflection title is a learning title",
        "rules.py",
        '    r"\\b(?:que (?:he|has|hemos|han) aprendido|metacogni|'
        '(?:mi|tu|nuestro|vuestro) (?:proceso de )?aprendizaje"',
        '    r"\\b(?:que (?:he|has|hemos|han) aprendido|metacogni|reflexion|'
        '(?:mi|tu|nuestro|vuestro) (?:proceso de )?aprendizaje"',
        RULES,
    ),
    _mutant(
        "a hidden reflection page is metacognition",
        "rules.py",
        "        if not idevice.learner_visible or idevice.teacher_only:",
        "        if idevice.teacher_only:",
        RULES,
    ),
    _mutant(
        "a teacher recommendation is evidence of the learners' metacognition",
        "rules.py",
        "        if is_teacher_advice(idevice) or template_guidance(idevice):",
        "        if template_guidance(idevice):",
        RULES,
    ),
    _mutant(
        "the absence of metacognition is only a suggestion",
        "rules.py",
        '    return _result(rule, "REVIEW", None, message)',
        '    return _result(rule, "SUGGESTION", None, message)',
        RULES,
    ),
    _mutant(
        "any self-assessment is metacognition",
        "rules.py",
        "    return bool(METACOGNITION_QUESTION.search(nfc) or METACOGNITION_INSTRUCTION.search(folded))",
        "    return bool(METACOGNITION_QUESTION.search(nfc) or METACOGNITION_INSTRUCTION.search(folded) or "
        '"autoevaluacion" in folded)',
        RULES,
    ),
    _mutant(
        "any peer assessment is metacognition",
        "rules.py",
        "    return bool(METACOGNITION_QUESTION.search(nfc) or METACOGNITION_INSTRUCTION.search(folded))",
        "    return bool(METACOGNITION_QUESTION.search(nfc) or METACOGNITION_INSTRUCTION.search(folded) or "
        '"coevaluacion" in folded)',
        RULES,
    ),
    _mutant(
        "one moment of metacognition is not enough",
        "rules.py",
        "    if evidence:",
        "    if len(evidence) > 1:",
        RULES,
    ),
    _mutant(
        "SA-008 accepts a rubric that OA-004 does not",
        "rules.py",
        "    if evidence:",
        '    if evidence or (rule == "SA-008" and any(i.type in TOOL_OR_SELF for i in package.idevices)):',
        RULES,
    ),
    _mutant(
        "teacher-only metacognition is evidence",
        "rules.py",
        "        if not idevice.learner_visible or idevice.teacher_only:",
        "        if not idevice.learner_visible:",
        RULES,
    ),
    _mutant(
        "a mere mention of metacognition is an activity",
        "rules.py",
        "    return bool(METACOGNITION_QUESTION.search(nfc) or METACOGNITION_INSTRUCTION.search(folded))",
        "    return bool(METACOGNITION_QUESTION.search(nfc) or METACOGNITION_INSTRUCTION.search(folded) or "
        '"metacognicion" in folded)',
        RULES,
    ),
    _mutant(
        "a knowledge check hides a reflection in the same iDevice",
        "rules.py",
        "    return bool(METACOGNITION_QUESTION.search(nfc) or METACOGNITION_INSTRUCTION.search(folded))",
        "    return bool(\n        (METACOGNITION_QUESTION.search(nfc) or METACOGNITION_INSTRUCTION.search(folded))\n"
        "        and not KNOWLEDGE_ACTIVITY.search(folded)\n    )",
        RULES,
    ),
    _mutant(
        "the lomloe iDevice is an activity",
        "rules.py",
        '        if idevice.type == "lomloe":\n            continue',
        "        if False:\n            continue",
        RULES,
    ),
    _mutant(
        "JSON metadata is content",
        "rules.py",
        "            if _is_content_key(name) or name in CONTENT_CONTAINERS:",
        "            if True:",
        RULES,
    ),
    _mutant(
        "a game's decoded statements are dropped",
        "rules.py",
        "                        decoded.append(part)",
        "                        pass",
        RULES,
    ),
    _mutant(
        "a negation is a positive mention",
        "rules.py",
        '    text = _without_negations(" ".join((text or "").split()))',
        '    text = " ".join((text or "").split())',
        RULES,
    ),
    _mutant(
        "text inside a script is visible",
        "html_text.py",
        "        if not self.skipping and not (self.skip_hidden and self.hidden):",
        "        if not (self.skip_hidden and self.hidden):",
        "tests/test_rules.py",
    ),
    _mutant(
        "«para» with an infinitive says no purpose",
        "rules.py",
        'r"|\\bpara (?:que\\b|(?!(?:primer|tercer|cualquier)\\b)\\w+[aei]r(?:se|lo|la|los|las|le|les)?\\b)"',
        'r""',
        RULES,
    ),
    _mutant(
        "«para primer ciclo» says a purpose",
        "rules.py",
        "(?!(?:primer|tercer|cualquier)\\b)",
        "",
        RULES,
    ),
    _mutant(
        "«maneras» says what will be learned",
        "rules.py",
        "\\w+(?:ará|erá|irá)[ns]?",
        "\\w+(?:ara|era|ira)[ns]?",
        RULES,
    ),
    # rules.py: SA
    _mutant(
        "the variety of instruments is required in an OA with assessment",
        "rules.py",
        'SA_ASSESSMENT = ("SA-003", "SA-004", "SA-005", "SA-007", "SA-009")',
        'SA_ASSESSMENT = ("SA-003", "SA-004", "SA-005", "SA-006", "SA-007", "SA-009")',
        RULES,
    ),
    _mutant(
        "self-assessment is an instrument",
        "rules.py",
        "        d for d in _declared_instruments(texts, criteria, pages) if not SELF_OR_PEER.search("
        '_fold(d[1]["instrument"]))',
        "        d for d in _declared_instruments(texts, criteria, pages)",
        RULES,
    ),
    _mutant(
        "a rubric learners see is the teacher's tool",
        "rules.py",
        "if i.type in TOOL_OR_SELF and i.teacher_only and not _unwritten_checklist(i) and not is_teacher_advice(i)",
        "if i.type in TOOL_OR_SELF and not _unwritten_checklist(i) and not is_teacher_advice(i)",
        RULES,
    ),
    _mutant(
        "a tool inside teacher recommendations is the teacher's tool",
        "rules.py",
        "if i.type in TOOL_OR_SELF and i.teacher_only and not _unwritten_checklist(i) and not is_teacher_advice(i)",
        "if i.type in TOOL_OR_SELF and i.teacher_only and not _unwritten_checklist(i)",
        RULES,
    ),
    _mutant(
        "an activity inside teacher recommendations is an activity of the resource",
        "rules.py",
        "    for idevice in package.idevices:\n        if is_teacher_advice(idevice):\n"
        "            continue\n        kind = activity_kind(idevice)",
        "    for idevice in package.idevices:\n        if False:\n"
        "            continue\n        kind = activity_kind(idevice)",
        RULES,
    ),
    _mutant(
        "teacher recommendations satisfy the SA's own rules",
        "rules.py",
        "    sa_texts = [pair for pair in texts if not is_teacher_advice(pair[0])]",
        "    sa_texts = texts",
        RULES,
    ),
    _mutant(
        "a weighting described in teacher recommendations is not a warning",
        "rules.py",
        "        for i, text in (*texts, *advice_texts)",
        "        for i, text in texts",
        RULES,
    ),
    _mutant(
        "an iDevice named in teacher recommendations is not a warning",
        "rules.py",
        "    all_declared = [*declared, *advised]",
        "    all_declared = declared",
        RULES,
    ),
    _mutant(
        "a percentage without an instrument is a weighting",
        "rules.py",
        '            re.search(r"\\binstrumento", _fold(text)) or any('
        "p in _fold(text) for p in instruments | advice_instruments)",
        '            re.search(r"\\binstrumento", _fold(text)) or True',
        RULES,
        "tests/test_evaluation.py",
    ),
    _mutant(
        "one instrument is a varied set",
        "rules.py",
        "len(instruments) > 1",
        "len(instruments) > 0",
        RULES,
    ),
    _mutant(
        "an oral presentation is done in an iDevice",
        "rules.py",
        "if OUTSIDE.search(words):",
        "if False:",
        RULES,
    ),
    _mutant(
        "a conservation proposal is not an instrument outside the resource",
        "rules.py",
        '    r"|\\bpropuesta de conservacion\\b"',
        '    r""',
        RULES,
    ),
    _mutant(
        "any proposal is an instrument outside the resource",
        "rules.py",
        '    r"|\\bpropuesta de conservacion\\b"',
        '    r"|\\bpropuesta\\b"',
        RULES,
    ),
    _mutant(
        "a page said to describe an instrument is where it is done",
        "rules.py",
        "            if not DESCRIBED.search(words):",
        "            if True:",
        RULES,
    ),
    _mutant(
        "an instrument named with a page loses the page when it is also outside",
        "rules.py",
        "                places += [named[int(n)] for n in CALLED_PAGE.findall(part)]",
        "                pass",
        RULES,
    ),
    _mutant(
        "an instrument outside the resource is done in a page that shares its topic",
        "rules.py",
        "places += [named[int(n)] for n in CALLED_PAGE.findall(part)]",
        "places += mine",
        RULES,
    ),
    _mutant(
        "a page without a name is named by any instrument",
        "rules.py",
        "continue  # a page without a name would match anywhere",
        "pass",
        RULES,
    ),
    _mutant(
        "self-assessment is never noted",
        "rules.py",
        'self_note = SELF_OR_PEER_NOTE if _has_self_or_peer(package, texts) else ""',
        'self_note = ""',
        RULES,
    ),
    _mutant(
        "self-assessment is noted in every resource",
        "rules.py",
        'self_note = SELF_OR_PEER_NOTE if _has_self_or_peer(package, texts) else ""',
        "self_note = SELF_OR_PEER_NOTE",
        RULES,
    ),
    _mutant(
        "a self-assessment said to be missing is noted",
        "rules.py",
        "if not NO_SELF_OR_PEER.search(folded[max(start, match.start() - 80) : match.start()]):",
        "if True:",
        RULES,
    ),
    _mutant(
        "any denial before the self-assessment hides it",
        "rules.py",
        "if not NO_SELF_OR_PEER.search(folded[max(start, match.start() - 80) : match.start()]):",
        "if not NEGATION.search(folded[start : match.start()]):",
        RULES,
    ),
    _mutant(
        "a denied self-assessment hides the peer assessment after it",
        "rules.py",
        "            start = match.end()",
        "            break",
        RULES,
    ),
    _mutant(
        "a question does not end a clause",
        "rules.py",
        r'return re.split(r"(?<=[.;?!])\s+|',
        r'return re.split(r"(?<=[.;])\s+|',
        RULES,
    ),
    _mutant(
        "a verb or a hyphen hides the self-assessment",
        "rules.py",
        r'SELF_OR_PEER = re.compile(r"\b(?:auto|co)-?evalu")',
        r'SELF_OR_PEER = re.compile(r"\b(?:auto|co)evaluaci")',
        RULES,
    ),
    _mutant(
        "a page above the iDevice named self-assessment is not noted",
        "rules.py",
        "if any(_mentions_self_or_peer(name) for name in _names(idevice, by_id)):",
        "if any(_mentions_self_or_peer(name) for name in (idevice.page_name, idevice.block_name)):",
        RULES,
    ),
    _mutant(
        "the official text of a criterion is a self-assessment",
        "rules.py",
        'for idevice, text in texts if idevice.type != "lomloe")',
        "for idevice, text in texts)",
        RULES,
    ),
    _mutant(
        "a checklist for learners is no self-assessment",
        "rules.py",
        "        if idevice.type in TOOL_OR_SELF:\n            return True",
        "        if False:\n            return True",
        RULES,
    ),
    _mutant(
        "a block named self-assessment is not noted",
        "rules.py",
        "if any(_mentions_self_or_peer(name) for name in _names(idevice, by_id)):",
        "if _mentions_self_or_peer(idevice.page_name):",
        RULES,
    ),
    _mutant(
        "a page named self-assessment is not noted",
        "rules.py",
        "if any(_mentions_self_or_peer(name) for name in _names(idevice, by_id)):",
        "if _mentions_self_or_peer(idevice.block_name):",
        RULES,
    ),
    _mutant(
        "the template's checklist left to write is a self-assessment",
        "rules.py",
        'if not idevice.learner_visible or idevice.type == "lomloe" or template_guidance(idevice):',
        'if not idevice.learner_visible or idevice.type == "lomloe":',
        RULES,
    ),
    _mutant(
        "a rubric called an instrument is an instrument",
        "rules.py",
        "continue  # a tool called an instrument: TERM-001 says so",
        "pass",
        RULES,
    ),
    # rules.py: cover
    _mutant(
        "the cover need not name the area",
        "rules.py",
        "return area and bool(said)",
        "return bool(said)",
        RULES,
    ),
    _mutant(
        "the template's fields inside a mixed recommendation fill the cover",
        "rules.py",
        'units = [" ".join(_fold(u).split()) for i in cover for u in own_units(i)]',
        "units = [u for i in cover for u in _units(i.html_view)]",
        RULES,
    ),
    _mutant(
        "the cover need not name the stage",
        "rules.py",
        'if not (re.search(STAGES.get(stage, r"$^"), text) or (stage == "ESO" and ESO.search(raw))):',
        "if False:",
        RULES,
    ),
    _mutant(
        "the cover may not give the cycle instead of the course",
        "rules.py",
        'said = said or re.search(rf"{_ordinal(cycle)}\\s*ciclo\\b", text)',
        "said = said",
        RULES,
    ),
    _mutant(
        "every Infantil course is in the first cycle",
        "rules.py",
        '"INF": 1 if number <= 3 else 2',
        '"INF": 1',
        RULES,
    ),
    # rules.py: declarations
    _mutant(
        "copied descriptors need not match the official ones",
        "rules.py",
        "if same_text and same_descriptors:",
        "if same_text:",
        RULES,
    ),
    _mutant(
        "a code outside the declared scope is within it",
        "rules.py",
        "        if owner in scope:",
        "        if owner:",
        RULES,
    ),
    _mutant(
        "a withdrawn element is current",
        "rules.py",
        'if node.get("obsoleto"):',
        "if False:",
        RULES,
    ),
    _mutant(
        "the summary's «Parcial» mark is not read",
        "rules.py",
        'kind == "criterio" and code in parser.partial',
        "False",
        RULES,
    ),
    _mutant(
        "a declaration from another dataset is checked against this curriculum",
        "rules.py",
        "if dataset != DATASET:",
        "if False:",
        RULES,
    ),
    _mutant(
        "a dict of descriptors passes for the copied descriptors",
        "rules.py",
        "copied = set(declared) if valid else None",
        "copied = set(declared)",
        RULES,
    ),
    _mutant(
        "a criterion text that is not a string reaches the normalization",
        "rules.py",
        'unicodedata.normalize("NFC", text if isinstance(text, str) else "")',
        'unicodedata.normalize("NFC", text or "")',
        RULES,
    ),
    _mutant(
        "a summary that is not a string reaches the HTML parser",
        "rules.py",
        'html if isinstance(html, str) else ""',
        'html or ""',
        RULES,
    ),
    # elpx.py: the reader of untrusted packages
    _mutant(
        "an entry may climb out of the package with «..»",
        "elpx.py",
        ' or ".." in posixpath.normpath(name.replace("\\\\", "/")).split("/")',
        "",
        ELPX,
    ),
    _mutant(
        "content.xml may declare entities",
        "elpx.py",
        'if "<!ENTITY" in text:',
        "if False:",
        ELPX,
    ),
    _mutant(
        "an entry may expand beyond its limit",
        "elpx.py",
        "    if len(data) > limit:",
        "    if False:",
        ELPX,
    ),
    _mutant(
        "a package may hold any number of entries",
        "elpx.py",
        "if len(names) > MAX_ENTRIES:",
        "if False:",
        ELPX,
    ),
    _mutant(
        "a nested package may nest another",
        "elpx.py",
        "if not nested and len(inner) == 1:",
        "if len(inner) == 1:",
        ELPX,
    ),
    _mutant(
        "a package with two content.xml is read",
        "elpx.py",
        'if names.count("content.xml") > 1:',
        "if False:",
        ELPX,
    ),
    _mutant(
        "an XML that is not a project is read as an empty one",
        "elpx.py",
        'if _local(root.tag) != "ode":',
        "if False:",
        ELPX,
    ),
    _mutant(
        "a corrupt ZIP directory escapes as ValueError, not ZIP_INVALID",
        "elpx.py",
        "    ValueError,\n    OSError,",
        "    OSError,",
        ELPX,
    ),
    _mutant(
        "a corrupt bzip2 stream escapes as OSError, not ZIP_INVALID",
        "elpx.py",
        "    OSError,\n    OverflowError,",
        "    OverflowError,",
        ELPX,
    ),
    _mutant(
        "a zip64 offset past 2**63 escapes as OverflowError, not ZIP_INVALID",
        "elpx.py",
        "    OverflowError,\n    ZstdError,",
        "    ZstdError,",
        ELPX,
    ),
    # Its test needs Zstandard in zipfile; before Python 3.14 ZstdError is zlib.error and the mutant is equivalent.
    *(
        [
            _mutant(
                "a corrupt Zstandard stream escapes as ZstdError, not ZIP_INVALID",
                "elpx.py",
                "    ZstdError,\n)",
                ")",
                ELPX,
            )
        ]
        if sys.version_info >= (3, 14)
        else []
    ),
    _mutant(
        "content.xml in an encoding the parser cannot read escapes, not XML_MALFORMED",
        "elpx.py",
        "(ElementTree.ParseError, LookupError, ValueError)",
        "ElementTree.ParseError",
        ELPX,
    ),
    _mutant(
        "a hidden page does not hide its subpages",
        "elpx.py",
        "page_id = parent[page_id]\n",
        "return True\n",
        ELPX,
    ),
    _mutant(
        "teacher-only content is shown to learners",
        "elpx.py",
        'return not (properties.get("visibility") == "false" or _teacher_only(properties))',
        'return not properties.get("visibility") == "false"',
        ELPX,
    ),
    _mutant(
        "a hidden block does not hide its iDevices",
        "elpx.py",
        "page_id in visible_pages and block_shown and _shown(comp_props)",
        "page_id in visible_pages and _shown(comp_props)",
        ELPX,
    ),
    # elpx.py: the JSON a package carries
    _mutant(
        "JSON nested beyond the limit is read",
        "elpx.py",
        "if brackets:",
        "if False:",
        ELPX,
    ),
    _mutant(
        "a bracket inside a JSON string counts as nesting",
        "elpx.py",
        'JSON_STRING.sub("", text)',
        "text",
        ELPX,
    ),
    _mutant(
        "a string that never closes is not a string",
        "elpx.py",
        """JSON_STRING = re.compile(r'"(?:[^"\\\\]|\\\\.?)*+"?', re.DOTALL)""",
        """JSON_STRING = re.compile(r'"(?:[^"\\\\]|\\\\.)*+"', re.DOTALL)""",
        ELPX,
    ),
    _mutant(
        "nested objects do not count towards the depth limit",
        "elpx.py",
        'NOT_A_BRACKET = re.compile(r"[^\\[\\]{}]+")',
        'NOT_A_BRACKET = re.compile(r"[^\\[\\]]+")',
        ELPX,
    ),
    _mutant(
        "the declaration's JSON is read without the depth limit",
        "rules.py",
        'props = load_json(idevice.json_properties or "")',
        'props = __import__("json").loads(idevice.json_properties or "")',
        RULES,
    ),
    _mutant(
        "a game's JSON is read without the depth limit",
        "rules.py",
        "obj = load_json(_game_text(encoded))",
        'obj = __import__("json").loads(_game_text(encoded))',
        "tests/test_prompt.py",
    ),
    _mutant(
        "an iDevice's JSON reaches the prompt without the depth limit",
        "prompt.py",
        'data = load_json(idevice.json_properties or "null")',
        'data = __import__("json").loads(idevice.json_properties or "null")',
        "tests/test_prompt.py",
    ),
    # sources.py: pinned downloads
    _mutant(
        "a download with another SHA-256 is accepted",
        "sources.py",
        "if actual != expected:",
        "if False:",
        "tests/test_sources.py",
    ),
    _mutant(
        "a cached copy is reused without checking its SHA-256",
        "sources.py",
        "if path.is_file() and _sha256(path.read_bytes()) == expected:",
        "if path.is_file():",
        "tests/test_sources.py",
    ),
    _mutant(
        "plain http is allowed",
        "sources.py",
        'not in ("https", "file")',
        'not in ("https", "file", "http")',
        "tests/test_sources.py",
    ),
    # curriculum.py
    _mutant(
        "the report does not pin the curriculum's SHA-256",
        "curriculum.py",
        "sha256=hashlib.sha256(data).hexdigest(),",
        'sha256="",',
        RULES,
        CLI,
    ),
    # __main__.py
    _mutant(
        "a FAIL does not change the exit code",
        "__main__.py",
        'return 1 if any(r["status"] == "FAIL" for r in report["results"]) else 0',
        "return 0",
        CLI,
    ),
    # markdown.py
    _mutant(
        "a page name may inject Markdown links or tables",
        "markdown.py",
        'for char in "*_[]|#":',
        'for char in "":',
        "tests/test_markdown.py",
    ),
    # prompt.py
    _mutant(
        "teacher recommendations lose their label in the prompt",
        "prompt.py",
        'ADVICE_LABEL = "Recomendación para el profesorado: "',
        'ADVICE_LABEL = ""',
        "tests/test_prompt.py",
    ),
    _mutant(
        "hidden text reaches the prompt as content",
        "prompt.py",
        '    visible = text_blocks(idevice.html_view or "", skip_hidden=True)',
        '    visible = text_blocks(idevice.html_view or "")',
        "tests/test_prompt.py",
    ),
    _mutant(
        "a padlock game's own fields are not content",
        "rules.py",
        'return name in CONTENT_KEYS or (name.startswith("candado") and "msg" not in name)',
        "return name in CONTENT_KEYS",
        "tests/test_prompt.py",
    ),
    _mutant(
        "the template's guidance boxes go into the prompt",
        "prompt.py",
        'if not include(idevice) or idevice.type == "lomloe" or template_guidance(idevice):',
        'if not include(idevice) or idevice.type == "lomloe":',
        "tests/test_prompt.py",
    ),
    _mutant(
        "teacher recommendations with the template's text go into the prompt",
        "prompt.py",
        '        for line in [f"{ADVICE_LABEL}{unit}" for unit in advice_text(idevice)] if advice else '
        "_lines(idevice):",
        "        for line in _lines(idevice):",
        "tests/test_prompt.py",
    ),
    _mutant(
        "teacher recommendations with the author's text do not go into the prompt",
        "prompt.py",
        '        for line in [f"{ADVICE_LABEL}{unit}" for unit in advice_text(idevice)] if advice else '
        "_lines(idevice):",
        "        for line in [] if advice else _lines(idevice):",
        "tests/test_prompt.py",
    ),
    _mutant(
        "teacher-mode content goes into the learners' part of the prompt",
        "prompt.py",
        "content, cut = _content(package, max_chars, lambda i: i.learner_visible)",
        "content, cut = _content(package, max_chars, lambda i: True)",
        "tests/test_prompt.py",
    ),
    _mutant(
        "the template checklist's statements left to write go into the prompt",
        "rules.py",
        "                    if not unwritten_statement(part):",
        "                    if True:",
        "tests/test_prompt.py",
    ),
    # site.py
    _mutant(
        "the web app ships without the reader",
        "site.py",
        'archive.write(PACKAGE / f"{module}.py", f"elpx_curriculum_check/{module}.py")',
        "pass",
        "tests/test_site.py",
    ),
]


def problems(root=ROOT):
    """What makes the gate unsound before anything runs: an ambiguous mutant or an unguarded module."""
    found = []
    for mutant in MUTANTS:
        module = root / PACKAGE / mutant["file"]
        if not module.is_file():
            found.append(f"«{mutant['name']}»: {PACKAGE / mutant['file']} does not exist.")
            continue
        count = module.read_text(encoding="utf-8").count(mutant["old"])
        if count != 1:
            found.append(f"«{mutant['name']}»: the text occurs {count} times in {mutant['file']}, not once.")
        found += [f"«{mutant['name']}»: {t} does not exist." for t in mutant["tests"] if not (root / t).is_file()]
    guarded = {m["file"] for m in MUTANTS}
    for module in sorted(p.name for p in (root / PACKAGE).glob("*.py")):
        if module not in guarded and module not in EXEMPT:
            found.append(f"{module} has no mutant and is not exempt.")
    names = [m["name"] for m in MUTANTS]
    found += [f"«{n}» names two mutants." for n in sorted({n for n in names if names.count(n) > 1})]
    return found


def _tree(directory):
    """A copy of src with every other top-level entry of the repository linked, not copied."""
    # The download cache must be the repository's, or each run downloads into the temporary tree.
    (ROOT / ".cache").mkdir(exist_ok=True)
    for entry in ROOT.iterdir():
        if entry.name in ("src", ".git", ".venv"):
            continue
        (directory / entry.name).symlink_to(entry, target_is_directory=entry.is_dir())
    shutil.copytree(ROOT / "src", directory / "src", ignore=shutil.ignore_patterns("__pycache__"))


def _run(directory, tests):
    """'passed', 'failed', 'timeout' or 'broken' (pytest could not run the tests: an import error, say), and what
    pytest said."""
    env = os.environ | {"PYTHONPATH": str(directory / "src"), "PYTHONDONTWRITEBYTECODE": "1"}
    command = [sys.executable, "-m", "pytest", "-x", "-q", "-p", "no:cacheprovider", *tests]
    try:
        run = subprocess.run(command, cwd=directory, env=env, capture_output=True, text=True, timeout=TIMEOUT)
    except subprocess.TimeoutExpired:
        return "timeout", f"pytest took more than {TIMEOUT} s."
    verdict = {0: "passed", 1: "failed"}.get(run.returncode, "broken")
    return verdict, f"pytest exited with {run.returncode}.\n{run.stdout}{run.stderr}"


def main(argv):
    if found := problems():
        print("\n".join(found))
        return 1
    selected = [m for m in MUTANTS if not argv or any(a in m["name"] for a in argv)]
    if not selected:
        print(f"No mutant name contains {' or '.join(map(repr, argv))}.")
        return 1
    with tempfile.TemporaryDirectory(prefix="elpx-mutation-") as tmp:
        directory = Path(tmp)
        _tree(directory)
        env = os.environ | {"PYTHONPATH": str(directory / "src"), "PYTHONDONTWRITEBYTECODE": "1"}
        where = subprocess.run(
            [sys.executable, "-c", "import elpx_curriculum_check.rules as m; print(m.__file__)"],
            cwd=directory,
            env=env,
            capture_output=True,
            text=True,
            check=True,
        ).stdout.strip()
        if not where.startswith(str(directory)):
            print(f"The run proves nothing: the tests import {where}, not the copy.")
            return 1
        # Each set of tests a mutant runs must pass on its own before any mutant is applied.
        for tests in sorted({tuple(m["tests"]) for m in selected}):
            verdict, said = _run(directory, tests)
            if verdict != "passed":
                print(f"Before any mutant is applied, {' '.join(tests)}: {verdict}. {said}")
                return 1
        survivors = []
        for mutant in selected:
            path = directory / PACKAGE / mutant["file"]
            original = path.read_text(encoding="utf-8")
            path.write_text(original.replace(mutant["old"], mutant["new"]), encoding="utf-8")
            try:
                verdict, _ = _run(directory, mutant["tests"])
            finally:
                path.write_text(original, encoding="utf-8")
            # A failure, a hang or a run the mutant breaks (an import error) all kill it.
            print(f"{verdict:7} {mutant['file']}: {mutant['name']}", flush=True)
            if verdict == "passed":
                survivors.append(mutant["name"])
    print(f"\n{len(selected) - len(survivors)} of {len(selected)} mutants killed.")
    if survivors:
        print("Survivors, each a property no test checks:\n" + "\n".join(f"- {s}" for s in survivors))
    return 1 if survivors else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
