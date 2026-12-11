"""Text of an HTML fragment that a reader can see, shared by the rules and the prompt.

Scripts, styles, templates and comments are never text. Hidden elements can be left out when the caller asks:
the encoded data of a game often lives in a hidden element, so callers that need it read the raw HTML too.
"""

import re
from html.parser import HTMLParser

SKIP = frozenset({"script", "style", "template"})
# Elements that start a new unit of text: paragraphs, headings, list items, table cells, sections and SVG lines.
BLOCKS = frozenset(
    {
        "p",
        "div",
        "li",
        "tr",
        "h1",
        "h2",
        "h3",
        "h4",
        "h5",
        "h6",
        "td",
        "th",
        "section",
        "blockquote",
        "figcaption",
        "text",
        "tspan",
    }
)
VOID = frozenset(
    {"br", "img", "hr", "input", "meta", "link", "source", "track", "wbr", "area", "base", "col", "embed", "param"}
)
HIDDEN_STYLE = re.compile(r"display\s*:\s*none|visibility\s*:\s*hidden", re.I)


class _Text(HTMLParser):
    def __init__(self, skip_hidden, split_breaks):
        super().__init__(convert_charrefs=True)
        self.parts = [""]
        self.skipping = 0
        self.hidden = 0
        self.skip_hidden = skip_hidden
        self.split_breaks = split_breaks
        self.stack = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "br":
            self.parts[-1] += " "
            if self.split_breaks:
                self.parts.append("")
            return
        if tag in SKIP:
            self.skipping += 1
        elif tag in BLOCKS:
            self.parts.append("")
        if tag in VOID:
            return
        hidden = (
            "hidden" in attrs
            or attrs.get("aria-hidden") == "true"
            or bool(HIDDEN_STYLE.search(attrs.get("style") or ""))
        )
        self.stack.append((tag, hidden))
        if hidden and self.skip_hidden:
            self.hidden += 1

    def handle_startendtag(self, tag, attrs):
        if tag == "br":
            self.parts[-1] += " "
            if self.split_breaks:
                self.parts.append("")
        elif tag in BLOCKS:
            self.parts.append("")

    def _close(self, tag):
        """Pop the nearest open element with this tag, and any unclosed ones above it."""
        for index in range(len(self.stack) - 1, -1, -1):
            if self.stack[index][0] == tag:
                for _, hidden in self.stack[index:]:
                    if hidden and self.skip_hidden:
                        self.hidden -= 1
                del self.stack[index:]
                return

    def handle_endtag(self, tag):
        if tag in SKIP and self.skipping:
            self.skipping -= 1
        elif tag in BLOCKS:
            self.parts.append("")
        self._close(tag)

    def handle_data(self, data):
        if not self.skipping and not (self.skip_hidden and self.hidden):
            self.parts[-1] += data


def text_blocks(markup, *, skip_hidden=False, split_breaks=False):
    """Visible text of an HTML fragment, one string per paragraph, heading, cell or line.

    ``split_breaks`` keeps each side of a ``<br>`` apart, for callers that classify line by line.
    """
    parser = _Text(skip_hidden, split_breaks)
    parser.feed(markup or "")
    parser.close()
    return [" ".join(part.split()) for part in parser.parts if part.strip()]


def plain_text(markup, *, skip_hidden=False):
    """Visible text of an HTML fragment as one string."""
    return " ".join(text_blocks(markup, skip_hidden=skip_hidden))
