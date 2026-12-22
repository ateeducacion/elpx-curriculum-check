"""Packages made of the wordings the rules look for, for scripts/parity.py (#68).

The corpus and the tests have few of them: with \\w wrong in TypeScript, only two of their cases changed. Here each
package joins pieces of sentences of phrases.json at random, with other accents, capitals, spaces and punctuation, on
pages and blocks named as the rules expect. They mean nothing: what matters is that both languages read them the same.
"""

import json
import random
import unicodedata
from pathlib import Path

from elpx_curriculum_check.elpx import Idevice, Package, Page

DATA = json.loads(Path(__file__).with_suffix(".json").read_text(encoding="utf-8"))
PAGES, BLOCKS, PIECES, SENTENCES = (DATA[name] for name in ("pages", "blocks", "pieces", "sentences"))
JOINTS = (
    " ",
    " ",
    " ",
    " ",
    " ",
    "  ",
    ". ",
    ", ",
    ": ",
    "? ",
    "; ",
    "\u00a0",
    "\n",
    "",
    " · ",
    "<br>",
    "</p><p>",
    "|",
)
TYPES = ("text", "text", "text", "form", "trueorfalse", "checklist", "rubric", "casestudy", "lomloe", "nuevo")
CRITERIA = ("X01CE1.1", "X01CE1.10", "X01CE2.1", "SBIG01CE1.1")


def _vary(r, text):
    """Other accents, capitals or normal form, now and then."""
    chance = r.random()
    if chance < 0.08:
        return text.upper()
    if chance < 0.14:
        return unicodedata.normalize("NFD", text)
    if chance < 0.2:
        return "".join(c for c in unicodedata.normalize("NFD", text) if not unicodedata.combining(c))
    if chance < 0.26 and text:
        at = r.randrange(len(text))
        return text[:at] + r.choice(("", " ", "ñ", "s", "_", "1", ".", "\u200b")) + text[at + 1 :]
    return text


def _text(r, names):
    """Pieces, or sentences that name the pages of the package."""
    if r.random() < 0.4:
        chosen = [r.choice(SENTENCES).replace("{page}", r.choice(names)) for _ in range(r.randrange(1, 3))]
        return ". ".join(_vary(r, sentence) for sentence in chosen)
    return "".join(_vary(r, r.choice(PIECES)) + r.choice(JOINTS) for _ in range(r.randrange(1, 9)))


def _encode(data):
    """eXeLearning's encrypt(), for the ASCII that json.dumps writes."""
    return "".join(f"%{ord(c) ^ 146:02X}" for c in json.dumps(data))


def _html(r, names):
    html = f"<p>{_text(r, names)}</p>"
    chance = r.random()
    if chance < 0.1:
        return f"<div hidden>{html}</div>"
    if chance < 0.25:
        key = r.choice(("item", "question", "candadoTexto", "candadoMsg", "other"))
        levels = r.choice(
            ([{key: html}, {"item": "Sé ... (aprendizaje 1 del bloque)."}], [{key: _text(r, names)}], html)
        )
        return (
            html + f'<div class="js-hidden">{_encode({r.choice(("typeGame", "candado")): "x", "levels": levels})}</div>'
        )
    if chance < 0.3:
        return html.replace("</p>", r.choice(("", "</div>", "</p></li>", "<script>¿Qué has aprendido?</script>")))
    return html


def _properties(r, kind, names):
    if kind == "lomloe":
        chosen = r.sample(CRITERIA, r.randrange(3))
        selections = [{"type": "criterio", "codigoCriterio": c, "descripcionCriterio": _text(r, names)} for c in chosen]
        return json.dumps({"lomloeDataset": r.choice(("ES-CN", "ES-CN", "ES")), "lomloeSelections": selections})
    if r.random() < 0.2:
        return json.dumps(
            {r.choice(("question", "msgs", "textTextarea", "x")): _html(r, names), "items": [_text(r, names)]}
        )
    return None


def package(seed, number):
    """The package and its options: always the same for the same seed and number."""
    r = random.Random(f"{seed}:{number}")
    ids = [f"p{n}" for n in range(r.randrange(1, 6))]
    pages = [Page(i, _vary(r, r.choice(PAGES)), r.choice(("", "", *ids)), n, True) for n, i in enumerate(ids)]
    names = [page.name for page in pages]
    idevices = []
    for n in range(r.randrange(1, 7)):
        page, kind = r.choice(pages), r.choice(TYPES)
        shown = r.random() < 0.8
        idevices.append(
            Idevice(
                page_id=page.page_id,
                page_name=page.name,
                block_id=f"b{n}",
                idevice_id=f"i{n}",
                type=kind,
                json_properties=_properties(r, kind, names),
                learner_visible=shown,
                html_view=_html(r, names),
                block_name=_vary(r, r.choice(BLOCKS)),
                teacher_only=not shown and r.random() < 0.7,
            )
        )
    options = {
        "scope": r.choice(((), (), ("SBIG01",))),
        "resource_type": r.choice(("oa", "sa", "sa", "auto")),
        "includes_evaluation": r.random() < 0.3,
        "glossary": r.choice((None, None, "general")),
    }
    return Package("0" * 64, idevices, {}, pages), options
