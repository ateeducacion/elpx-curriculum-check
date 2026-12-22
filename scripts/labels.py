"""Apply the mutations of evaluation/mutations.json to a package that was read: the evaluation tests and
scripts/parity.py share them."""

import dataclasses
import json

from elpx_curriculum_check.elpx import Idevice


def edit_text(idevice, old, new):
    """Edit a text where eXeLearning saves it: the HTML and its copy in jsonProperties, which the rules also read."""

    def edited(value):
        if isinstance(value, str):
            return value.replace(old, new)
        if isinstance(value, list):
            return [edited(v) for v in value]
        return {k: edited(v) for k, v in value.items()} if isinstance(value, dict) else value

    props = idevice.json_properties
    return dataclasses.replace(
        idevice,
        html_view=idevice.html_view.replace(old, new),
        json_properties=json.dumps(edited(json.loads(props))) if props else props,
    )


def mutate(package, mutation):
    """Apply a label's mutation to a package: JSON edits on the lomloe iDevice, dropped or hidden iDevice types, and
    edited or added texts."""
    idevices = []
    for idevice in package.idevices:
        if idevice.type in mutation.get("drop", []):
            continue
        if idevice.type in mutation.get("hide", []):
            idevice = dataclasses.replace(idevice, learner_visible=False)
        if idevice.type == "lomloe" and (mutation.get("set") or mutation.get("replace")):
            props = json.loads(idevice.json_properties)
            for edit in mutation.get("set", []):
                *parents, last = edit["path"]
                target = props
                for key in parents:
                    target = target[key]
                target[last] = edit["value"]
            for edit in mutation.get("replace", []):
                props[edit["field"]] = props[edit["field"]].replace(edit["old"], edit["new"])
            idevice = dataclasses.replace(idevice, json_properties=json.dumps(props))
        idevices.append(idevice)
    for edit in mutation.get("edit", []):
        found = [
            n for n, i in enumerate(idevices) if i.page_name == edit["page"] and edit["old"] in (i.html_view or "")
        ]
        if len(found) != 1 or idevices[found[0]].html_view.count(edit["old"]) != 1:
            raise ValueError(f"The text must appear once in «{edit['page']}»: {edit['old']}")
        idevices[found[0]] = edit_text(idevices[found[0]], edit["old"], edit["new"])
    pages = {i.page_name: i.page_id for i in package.idevices}
    for n, text in enumerate(mutation.get("add", [])):
        page_id = pages.get(text["page"], f"added-page-{n}")
        idevices.append(
            Idevice(
                page_id,
                text["page"],
                f"added-{n}",
                f"added-{n}",
                "text",
                None,
                not text.get("teacher", False),
                text["html"],
                teacher_only=text.get("teacher", False),
            )
        )
    return dataclasses.replace(package, idevices=idevices)
