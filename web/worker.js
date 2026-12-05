// Runs the Python checker (the same package as the CLI) with Pyodide, off the page's thread.
// Messages in: {type: "init"} and {type: "check", id, bytes, scope, resourceType, includesEvaluation, glossary}. Out: "ready", "result" or "failure".
import { loadPyodide } from "./pyodide/pyodide.mjs";

const PYTHON = `
import json, sys
sys.path.insert(0, "/home/pyodide/lib")
from elpx_curriculum_check.curriculum import load_curriculum
from elpx_curriculum_check.elpx import ElpxError, read_package
from elpx_curriculum_check.markdown import render
from elpx_curriculum_check.prompt import build as build_prompt
from elpx_curriculum_check.rules import PREFIX, check

CURRICULUM = load_curriculum("/home/pyodide/curriculo.json")


def subjects():
    """Subject-course pairs of the pinned curriculum, for the scope picker."""
    nodes = CURRICULUM.nodes
    pairs = [n for n in nodes.values() if n.get("tipo") == "MateriaCurso"]
    return json.dumps([
        {
            "id": n["id"],
            "subject": nodes.get(n["materia"], {}).get("prefLabel", n["notation"]),
            "course": nodes.get(n["curso"], {}).get("prefLabel", ""),
            "courseId": n["curso"],
        }
        for n in pairs
    ], ensure_ascii=False)


def describe(report):
    """Official text and subject of each declared code, for people: the report itself only has codes."""
    nodes, out = CURRICULUM.nodes, {}
    for declaration in report.get("declarations", []):
        for selection in declaration["selections"]:
            node = nodes.get(f"{PREFIX.get(selection['type'])}:{selection.get('code')}")
            if node:
                subject = nodes.get(node.get("materia_curso"), {}).get("prefLabel", "")
                out[selection["code"]] = {"text": node.get("definition", ""), "subject": subject}
    return out


def run(path, scope_json, resource_type, includes_evaluation, glossary):
    prompt = None
    try:
        package = read_package(path)
        report = check(
            package, CURRICULUM, json.loads(scope_json), resource_type, includes_evaluation, glossary or None
        )
        prompt = build_prompt(package, report, CURRICULUM)
    except ElpxError as error:
        report = {"error": {"code": error.code, "message": str(error)}}
    result = {"report": report, "markdown": render(report), "details": describe(report), "prompt": prompt}
    return json.dumps(result, ensure_ascii=False)
`;

let engine;

async function start() {
  const base = new URL("./", import.meta.url);
  const pyodide = await loadPyodide({ indexURL: new URL("pyodide/", base).href });
  const [pkg, curriculum] = await Promise.all(
    ["py/elpx_curriculum_check.zip", "data/curriculo.json"].map(async (path) => {
      const response = await fetch(new URL(path, base));
      if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
      return response.arrayBuffer();
    }),
  );
  pyodide.unpackArchive(pkg, "zip", { extractDir: "/home/pyodide/lib" });
  pyodide.FS.writeFile("/home/pyodide/curriculo.json", new Uint8Array(curriculum));
  pyodide.runPython(PYTHON);
  return pyodide;
}

self.onmessage = async ({ data }) => {
  try {
    engine ??= start();
    const pyodide = await engine;
    if (data.type === "init") {
      self.postMessage({ type: "ready", subjects: JSON.parse(pyodide.globals.get("subjects")()) });
    } else if (data.type === "check") {
      pyodide.FS.writeFile("/tmp/recurso.elpx", new Uint8Array(data.bytes));
      const output = pyodide.globals.get("run")(
        "/tmp/recurso.elpx",
        JSON.stringify(data.scope),
        data.resourceType ?? "auto",
        Boolean(data.includesEvaluation),
        data.glossary ?? "",
      );
      pyodide.FS.unlink("/tmp/recurso.elpx");
      self.postMessage({ type: "result", id: data.id, ...JSON.parse(output) });
    }
  } catch (error) {
    self.postMessage({ type: "failure", id: data.id, message: String(error?.message ?? error) });
  }
};
