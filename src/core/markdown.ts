/** Human-readable Markdown view of a report. It only formats the JSON report: it never checks anything itself. */
import { collapse } from "./py.ts";
import type { Report } from "./rules/index.ts";
import type { Result, Status } from "./rules/result.ts";
import type { AssessmentRow } from "./rules/sa.ts";
import type { ResourceType } from "./rules/type.ts";

/** What the command and the web answer for a package that cannot be read. */
export interface ReadError {
  error: { code: string; message: string };
}

const SECTIONS: [status: Status | "SUGGESTION", title: string][] = [
  ["FAIL", "Para corregir"],
  ["REVIEW", "Para revisar"],
  ["UNKNOWN", "Sin datos suficientes"],
  ["SUGGESTION", "Sugerencias"],
  ["PASS", "Correctos"],
  ["NOT_APPLICABLE", "No aplicables"],
];
const CONFIDENCE = { high: "alta", medium: "media", low: "baja" };
const COLUMNS = {
  canarias: "| Criterio | Instrumento | Dónde se realiza | Técnica | Herramienta |",
  general:
    "| Criterio | Lo que produce el alumnado | Dónde se realiza | Cómo se recoge la información | Con qué se valora |",
};

/** Untrusted text (page names, codes) as inert Markdown: no HTML, links, images, emphasis or table breaks. */
function inert(text: string): string {
  return collapse(text)
    .replaceAll("\\", "\\\\")
    .replaceAll("`", "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replace(/[*_[\]|#]/g, "\\$&")
    .replaceAll("://", ":\\/\\/")
    .replaceAll("www.", "www\\.");
}

export function render(report: Report | ReadError): string {
  if ("error" in report) {
    const { code, message } = report.error;
    return `# No se puede leer el paquete\n\n- Código: ${code}\n- Detalle: ${inert(message)}\n`;
  }
  const { curriculum, results, limitations } = report;
  const scope = report.scope.map(inert).join(", ") || "sin declarar (no se comprueban la materia ni el curso)";
  const byStatus = SECTIONS.map(([status, title]) => ({ title, found: results.filter((r) => r.status === status) }));
  const lines = [
    "# Informe de alineación curricular",
    "",
    `- Paquete (SHA-256): ${inert(report.package.sha256)}`,
    `- Currículo LOMLOE de Canarias ${inert(curriculum.version)} (SHA-256: ${inert(curriculum.sha256)})`,
    `- Alcance: ${scope}`,
    `- Tipología: ${typeOf(report.resourceType)}`,
    ...["", "## Resumen", "", "| Estado | Resultados |", "| --- | --- |"],
    ...byStatus.map(({ title, found }) => `| ${title} | ${found.length} |`),
    ...section("Qué se trabaja y dónde", activitiesByPage(results)),
    ...section("Evaluación", assessmentTable(report.assessment, report.glossary)),
    ...byStatus.flatMap(({ title, found }) => section(title, found.map(resultLine))),
    ...section(
      "Limitaciones",
      limitations.map((text) => `- ${inert(text)}`),
    ),
  ];
  return `${lines.join("\n")}\n`;
}

const section = (title: string, lines: string[]) => (lines.length ? ["", `## ${title}`, "", ...lines] : []);

function typeOf({ declared, detected, includesEvaluation, confidence, signals }: ResourceType): string {
  const evaluation = includesEvaluation ? ", incluye evaluación" : "";
  if (declared) return `${declared.toUpperCase()} (declarada${evaluation})`;
  if (!detected || !confidence) return "sin determinar (no se declaró y no se detecta)";
  const reasons = signals.filter(({ supports }) => supports === detected).map(({ reason }) => inert(reason));
  return `${detected.toUpperCase()} (detectada, confianza ${CONFIDENCE[confidence]}${evaluation}: ${reasons.join("; ")})`;
}

/** Activities of an OA by page, from the evidence of OA-002: what is worked and where. */
function activitiesByPage(results: readonly Result[]): string[] {
  const found = results.find(({ rule, status }) => rule === "OA-002" && status === "PASS");
  const pages = Map.groupBy(found?.evidence ?? [], ({ page_name }) => page_name);
  return [...pages].map(([page, all]) => `- ${inert(page)}: ${all.map(({ type }) => inert(type)).join(", ")}`);
}

/** One row per criterion: declared instrument, where it is done, technique and tool. */
function assessmentTable(rows: readonly AssessmentRow[], glossary: keyof typeof COLUMNS): string[] {
  if (!rows.length) return [];
  const cells = ({ criterion, instrument, where, technique, tool }: AssessmentRow) =>
    [criterion, instrument, where, technique, tool].map((cell) => (cell ? inert(cell) : "no consta"));
  return [COLUMNS[glossary], "| --- | --- | --- | --- | --- |", ...rows.map((row) => `| ${cells(row).join(" | ")} |`)];
}

function resultLine({ rule, target, message, location, evidence }: Result): string {
  const about = target ? ` ${inert(target)}` : "";
  const page = location ? ` Página «${inert(location.page_name)}».` : "";
  const places = evidence.map(({ page_name, type }) => `${inert(page_name)} (${inert(type)})`).join("; ");
  return `- **${inert(rule)}**${about}: ${inert(message)}${page}${places ? `\n  - Evidencias: ${places}` : ""}`;
}
