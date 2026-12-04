"""Read-only index of a pinned release of the Currículo LOMLOE Canarias corpus."""

import hashlib
import json
from dataclasses import dataclass
from pathlib import Path


@dataclass(frozen=True)
class Curriculum:
    version: str
    sha256: str
    nodes: dict


def load_curriculum(path):
    data = Path(path).read_bytes()
    corpus = json.loads(data)
    return Curriculum(
        version=corpus["corpus"]["version"],
        sha256=hashlib.sha256(data).hexdigest(),
        nodes={node["id"]: node for node in corpus["nodos"]},
    )
