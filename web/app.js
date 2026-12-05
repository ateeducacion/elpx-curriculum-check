// Page logic: pick a file, ask the worker for the report, draw it. The report is the CLI's JSON
// (schemas/report.schema.json); everything in it that comes from the .elpx is shown as text, never as HTML.

const MAX_BYTES = 256 * 1024 * 1024;

const STATUSES = [
  { key: "FAIL", title: "Para corregir", one: "cosa para corregir", many: "cosas para corregir" },
  { key: "REVIEW", title: "Para revisar", one: "cosa para revisar", many: "cosas para revisar" },
  { key: "UNKNOWN", title: "Sin datos suficientes", one: "sin datos suficientes", many: "sin datos suficientes" },
  { key: "PASS", title: "Correctas", one: "comprobación correcta", many: "comprobaciones correctas" },
  { key: "NOT_APPLICABLE", title: "No aplicables", one: "no aplicable", many: "no aplicables" },
];

const RULES = {
  "DEC-003": "Selección bien formada",
  "CUR-001": "Existe en el currículo",
  "CUR-004": "Elemento vigente",
  "DEC-001": "Copia fiel del texto oficial",
  "DEC-002": "Resumen coherente",
  "EVD-003": "Actividad evaluable visible",
  "CUR-002": "Dentro del alcance",
  "CUR-005": "Materia impartida en el curso",
};

const ERRORS = {
  ZIP_INVALID: "El archivo no es un ZIP válido o está dañado.",
  UNSAFE_PATH: "El paquete contiene rutas que salen de él. Por seguridad no se analiza.",
  CONTENT_XML_MISSING: "No es un proyecto de eXeLearning 3: falta content.xml.",
  NESTED_PACKAGE_AMBIGUOUS: "El ZIP contiene varios proyectos .elpx. Sube solo uno.",
  PACKAGE_TOO_LARGE: "El proyecto es demasiado grande para analizarlo.",
  XML_MALFORMED: "El content.xml del proyecto está mal formado.",
  XML_ENTITY: "El content.xml declara entidades XML. Por seguridad no se analiza.",
};

const $ = (id) => document.getElementById(id);
const ui = {
  drop: $("drop"),
  file: $("file"),
  dropFile: $("drop-file"),
  status: $("status"),
  result: $("result"),
  scopeAdd: $("scope-add"),
  chips: $("scope-chips"),
  example: $("example"),
};

const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
const state = { ready: false, subjects: new Map(), scope: [], file: null, bytes: null, request: 0 };

// --- small DOM helpers ---------------------------------------------------------------------------

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") node.className = value;
    else node.setAttribute(key, value === true ? "" : value);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

function say(text, kind = "") {
  ui.status.textContent = text;
  ui.status.className = `status ${kind}`;
}

function plural(n, { one, many }) {
  return `${n} ${n === 1 ? one : many}`;
}

function size(bytes) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// --- the engine ------------------------------------------------------------------------------------

say("Preparando el validador: la primera vez descarga unos 15 MB (Python y el currículo)…", "busy");
worker.postMessage({ type: "init" });

worker.onmessage = ({ data }) => {
  if (data.type === "ready") {
    state.ready = true;
    fillSubjects(data.subjects);
    if (state.bytes) analyse();
    else say("Listo. Arrastra un proyecto para empezar.");
  } else if (data.type === "result" && data.id === state.request) {
    showReport(data.report, data.markdown);
  } else if (data.type === "failure") {
    say(`No se ha podido completar el análisis: ${data.message}`, "error");
  }
};

worker.onerror = (event) => {
  say(`El validador no ha podido arrancar en este navegador (${event.message || "error desconocido"}).`, "error");
};

// --- scope ------------------------------------------------------------------------------------------

function fillSubjects(subjects) {
  const byCourse = new Map();
  for (const s of subjects) {
    state.subjects.set(s.id, s);
    if (!byCourse.has(s.courseId)) byCourse.set(s.courseId, { course: s.course, items: [] });
    byCourse.get(s.courseId).items.push(s);
  }
  const order = ["I", "P", "S", "B"];
  const courses = [...byCourse.entries()].sort(([a], [b]) => {
    const [ea, eb] = [order.indexOf(a.at(6)), order.indexOf(b.at(6))];
    return ea - eb || a.localeCompare(b);
  });
  ui.scopeAdd.replaceChildren(el("option", { value: "" }, "Añadir materia y curso…"));
  for (const [, { course, items }] of courses) {
    items.sort((a, b) => a.subject.localeCompare(b.subject, "es"));
    ui.scopeAdd.append(el("optgroup", { label: course }, items.map((s) => el("option", { value: s.id }, s.subject))));
  }
  ui.scopeAdd.disabled = false;
}

function drawChips() {
  ui.chips.replaceChildren(
    ...state.scope.map((id) => {
      const s = state.subjects.get(id);
      return el(
        "li",
        {},
        el("span", {}, `${s.subject} · ${s.course}`),
        el("button", { type: "button", "aria-label": `Quitar ${s.subject}, ${s.course}`, "data-id": id }, "×"),
      );
    }),
  );
}

ui.scopeAdd.addEventListener("change", () => {
  const id = ui.scopeAdd.value;
  ui.scopeAdd.value = "";
  if (!id || state.scope.includes(id)) return;
  state.scope.push(id);
  drawChips();
  if (state.bytes) analyse();
});

ui.chips.addEventListener("click", (event) => {
  const id = event.target.closest("button")?.dataset.id;
  if (!id) return;
  state.scope = state.scope.filter((s) => s !== id);
  drawChips();
  if (state.bytes) analyse();
});

// --- choosing a file -------------------------------------------------------------------------------

async function take(file) {
  if (!file) return;
  if (!/\.(elpx|zip)$/i.test(file.name)) {
    say(`«${file.name}» no es un .elpx ni un .zip.`, "error");
    return;
  }
  if (file.size > MAX_BYTES) {
    say(`«${file.name}» ocupa ${size(file.size)}; el límite es ${size(MAX_BYTES)}.`, "error");
    return;
  }
  state.file = { name: file.name, size: file.size };
  state.bytes = await file.arrayBuffer();
  ui.drop.classList.add("filled");
  ui.dropFile.textContent = `${file.name} · ${size(file.size)}`;
  if (state.ready) analyse();
  else say("Analizaré el proyecto en cuanto termine de cargar el validador…", "busy");
}

function analyse() {
  state.request += 1;
  say("Analizando…", "busy");
  worker.postMessage({ type: "check", id: state.request, bytes: state.bytes.slice(0), scope: state.scope });
}

ui.file.addEventListener("change", () => take(ui.file.files[0]));
for (const type of ["dragenter", "dragover"]) {
  ui.drop.addEventListener(type, (event) => {
    event.preventDefault();
    ui.drop.classList.add("over");
  });
}
for (const type of ["dragleave", "drop"]) {
  ui.drop.addEventListener(type, () => ui.drop.classList.remove("over"));
}
ui.drop.addEventListener("drop", (event) => {
  event.preventDefault();
  take(event.dataTransfer.files[0]);
});
// A file dropped outside the box would make the browser open it and leave the page.
window.addEventListener("dragover", (event) => event.preventDefault());
window.addEventListener("drop", (event) => event.preventDefault());

ui.example.addEventListener("click", async () => {
  const response = await fetch("./examples/ejemplo.elpx");
  const blob = await response.blob();
  if (!state.scope.includes("asig:SBIG01") && state.subjects.has("asig:SBIG01")) {
    state.scope = ["asig:SBIG01"];
    drawChips();
  }
  take(new File([blob], "volcanes-de-canarias.elpx"));
});

// --- the report -------------------------------------------------------------------------------------

function showReport(report, markdown) {
  ui.result.hidden = false;
  if (report.error) {
    say("No se ha podido leer el proyecto.", "error");
    ui.result.replaceChildren(
      el(
        "div",
        { class: "read-error" },
        el("h2", {}, "No se puede leer el proyecto"),
        el("p", {}, ERRORS[report.error.code] ?? "El archivo no se ha podido analizar."),
        el("p", { class: "muted mono" }, report.error.code),
      ),
    );
    return;
  }
  const groups = Object.fromEntries(STATUSES.map((s) => [s.key, report.results.filter((r) => r.status === s.key)]));
  say("Análisis terminado.");
  const parts = [head(report, groups, markdown), declarations(report), ...STATUSES.map((s) => section(s, groups[s.key]))];
  ui.result.replaceChildren(...parts.filter(Boolean), limitations(report));
  ui.result.focus({ preventScroll: true });
  ui.result.scrollIntoView({ behavior: "smooth", block: "start" });
}

function verdict(groups) {
  const pending = ["FAIL", "REVIEW", "UNKNOWN"].filter((k) => groups[k].length);
  if (!pending.length) return "No hay nada que corregir ni que revisar en la fundamentación declarada.";
  const parts = pending.map((k) => plural(groups[k].length, STATUSES.find((s) => s.key === k)));
  return `${parts.join(", ").replace(/, ([^,]*)$/, " y $1")}.`;
}

function head(report, groups, markdown) {
  const total = report.results.length || 1;
  const bar = el(
    "div",
    { class: "bar", role: "img", "aria-label": STATUSES.map((s) => `${s.title}: ${groups[s.key].length}`).join(", ") },
    STATUSES.filter((s) => groups[s.key].length).map((s) =>
      el("span", { class: `seg ${s.key.toLowerCase()}`, style: null, "data-n": groups[s.key].length }),
    ),
  );
  for (const seg of bar.children) seg.style.flexGrow = String(Number(seg.dataset.n) / total);

  const scope = report.scope.length
    ? report.scope.map((id) => {
        const s = state.subjects.get(id);
        return s ? `${s.subject} · ${s.course}` : id;
      })
    : ["sin declarar"];
  return el(
    "header",
    { class: "report-head" },
    el("p", { class: "label" }, "Informe"),
    el("h2", {}, state.file?.name ?? "Proyecto"),
    el("p", { class: "verdict" }, verdict(groups)),
    bar,
    el(
      "ul",
      { class: "legend" },
      STATUSES.map((s) =>
        el("li", { class: s.key.toLowerCase() }, el("b", {}, String(groups[s.key].length)), ` ${s.title.toLowerCase()}`),
      ),
    ),
    el(
      "dl",
      { class: "facts" },
      el("div", {}, el("dt", {}, "Currículo"), el("dd", {}, `LOMLOE de Canarias ${report.curriculum.version}`)),
      el("div", {}, el("dt", {}, "Alcance"), el("dd", {}, scope.join("; "))),
      el(
        "div",
        {},
        el("dt", {}, "SHA-256 del proyecto"),
        el("dd", { class: "mono", title: report.package.sha256 }, `${report.package.sha256.slice(0, 16)}…`),
      ),
    ),
    el(
      "div",
      { class: "actions" },
      download("Descargar JSON", "application/json", `${JSON.stringify(report, null, 2)}\n`, "json"),
      download("Descargar Markdown", "text/markdown", markdown, "md"),
      el("button", { type: "button", class: "print" }, "Imprimir"),
    ),
  );
}

function download(label, type, text, extension) {
  const name = (state.file?.name ?? "proyecto").replace(/\.(elpx|zip)$/i, "");
  const button = el("button", { type: "button" }, label);
  button.addEventListener("click", () => {
    const url = URL.createObjectURL(new Blob([text], { type }));
    el("a", { href: url, download: `informe-${name}.${extension}` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  return button;
}

function declarations(report) {
  const rows = report.declarations.flatMap((d) =>
    d.selections.map((s) =>
      el(
        "tr",
        {},
        el("td", {}, s.type === "criterio" ? "Criterio" : "Saber"),
        el("td", { class: "mono" }, s.code),
        el("td", {}, s.partial ? "Sí" : s.type === "criterio" ? "No" : "—"),
        el("td", {}, d.location.page_name),
      ),
    ),
  );
  if (!report.declarations.length) {
    return el(
      "section",
      { class: "declared" },
      el("h3", {}, "Qué declara el proyecto"),
      el("p", { class: "muted" }, "El proyecto no incluye el iDevice Fundamentación curricular."),
    );
  }
  return el(
    "section",
    { class: "declared" },
    el("h3", {}, "Qué declara el proyecto"),
    rows.length
      ? el(
          "table",
          {},
          el("thead", {}, el("tr", {}, ["Tipo", "Código", "Parcial", "Página"].map((h) => el("th", { scope: "col" }, h)))),
          el("tbody", {}, rows),
        )
      : el("p", { class: "muted" }, "La fundamentación curricular está vacía."),
  );
}

function section(status, results) {
  if (!results.length) return null;
  const list = el("ol", { class: "results" }, results.map(item));
  const quiet = status.key === "PASS" || status.key === "NOT_APPLICABLE";
  const title = [status.title, el("span", { class: "count" }, String(results.length))];
  return quiet
    ? el("details", { class: `group ${status.key.toLowerCase()}` }, el("summary", {}, el("h3", {}, title)), list)
    : el("section", { class: `group ${status.key.toLowerCase()}` }, el("h3", {}, title), list);
}

function item(result) {
  return el(
    "li",
    { class: `item ${result.status.toLowerCase()}` },
    el(
      "p",
      { class: "item-head" },
      el("span", { class: "rule mono" }, result.rule),
      el("span", { class: "rule-name" }, RULES[result.rule] ?? ""),
      result.target ? el("code", {}, result.target) : null,
    ),
    el("p", { class: "message" }, result.message),
    result.location ? el("p", { class: "where muted" }, `Página «${result.location.page_name}»`) : null,
    result.evidence.length
      ? el(
          "p",
          { class: "evidence" },
          "Evidencias: ",
          result.evidence.map((e, n) => [n ? "; " : "", `«${e.page_name}» (${e.type})`]),
        )
      : null,
  );
}

function limitations(report) {
  return el(
    "section",
    { class: "limits" },
    el("h3", {}, "Lo que este informe no dice"),
    el("ul", {}, report.limitations.map((text) => el("li", {}, text))),
  );
}

ui.result.addEventListener("click", (event) => {
  if (event.target.closest("button.print")) window.print();
});

// --- footer and dialog ------------------------------------------------------------------------------

fetch("./site.json")
  .then((response) => (response.ok ? response.json() : null))
  .then((v) => {
    if (v) $("versions").textContent = `Currículo ${v.curriculum} · Pyodide ${v.pyodide}`;
  })
  .catch(() => {});

$("open-licenses").addEventListener("click", () => $("licenses").showModal());
$("close-licenses").addEventListener("click", () => $("licenses").close());
