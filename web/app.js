// Page logic: pick a file, ask the worker for the report, explain it to a teacher.
// The report is the CLI's JSON (schemas/report.schema.json); its rule codes and messages stay available under
// "Detalles técnicos". Everything that comes from the .elpx is shown as text, never as HTML.

const MAX_BYTES = 256 * 1024 * 1024;

// What each finding means for a teacher, and what to do in eXeLearning. Keyed by rule and status.
const ADVICE = {
  "DEC-003 FAIL": {
    title: "Una de las marcas está incompleta",
    what: "eXeLearning guardó una selección sin su código, así que no se puede comprobar.",
    todo: "Abre el iDevice Fundamentación curricular, quita esa selección y vuelve a marcarla.",
  },
  "CUR-001 FAIL": {
    title: "Un código no existe en el currículo oficial",
    what: "Suele pasar con proyectos hechos con una versión antigua de eXeLearning.",
    todo: "En el iDevice Fundamentación curricular, desmárcalo y vuelve a elegirlo en el selector.",
  },
  "CUR-004 REVIEW": {
    title: "Un elemento ya no está vigente",
    what: "El currículo lo ha retirado.",
    todo: "Sustitúyelo por el que se indica abajo, si lo hay.",
  },
  "DEC-001 FAIL": {
    title: "El texto guardado no coincide con el oficial",
    what: "No es un error tuyo: eXeLearning guardó una copia del criterio que ya no coincide con la del currículo.",
    todo: "Desmarca el criterio y vuelve a marcarlo: se guardará el texto actual.",
  },
  "DEC-002 FAIL": {
    title: "El resumen que ve el alumnado no coincide con lo marcado",
    what: "La tabla que se muestra en la página no refleja exactamente tus selecciones.",
    todo: "Abre el iDevice Fundamentación curricular y guárdalo de nuevo para que se rehaga el resumen.",
  },
  "EVD-003 REVIEW": {
    title: "No hay actividades evaluables a la vista del alumnado",
    what: "El proyecto declara criterios de evaluación, pero no tiene cuestionarios, juegos u otras actividades que el alumnado pueda ver.",
    todo: "Si quieres evaluar estos criterios, añade una actividad o comprueba que no esté oculta. Si la tarea está en un texto, puedes ignorar este aviso.",
  },
  "EVD-003 UNKNOWN": {
    title: "Hay actividades que esta herramienta no sabe interpretar",
    what: "No se puede saber si alguna de ellas es evaluable.",
    todo: "Revisa tú si alguna de esas actividades evalúa el criterio.",
  },
  "CUR-002 FAIL": {
    title: "Un criterio es de otra materia o de otro curso",
    what: "No pertenece a la materia y el curso que has indicado arriba.",
    todo: "Si el proyecto es interdisciplinar, añade también esa materia arriba. Si no, comprueba que elegiste el curso correcto en el iDevice.",
  },
  "CUR-005 FAIL": {
    title: "Esa materia no se imparte en ese curso",
    what: "Según el currículo, la materia no existe en el curso elegido.",
    todo: "Elige otro curso para la materia.",
  },
};

// What a passing check means, in one line, for the list of things that are fine.
const FINE = {
  "DEC-003": "Las marcas están completas",
  "CUR-001": "Los códigos existen en el currículo oficial",
  "CUR-004": "Los elementos marcados siguen vigentes",
  "DEC-001": "El texto guardado coincide con el oficial",
  "DEC-002": "El resumen coincide con lo marcado",
  "EVD-003": "Hay actividades evaluables visibles para el alumnado",
  "CUR-002": "Los criterios son de la materia y el curso indicados",
  "CUR-005": "La materia se imparte en ese curso",
};

const ERRORS = {
  ZIP_INVALID: "El archivo está dañado o no es un proyecto de eXeLearning.",
  UNSAFE_PATH: "El archivo tiene una estructura extraña y, por seguridad, no se abre.",
  CONTENT_XML_MISSING: "No parece un proyecto de eXeLearning 3. Guárdalo de nuevo desde eXeLearning como .elpx.",
  NESTED_PACKAGE_AMBIGUOUS: "El .zip contiene varios proyectos. Sube solo uno.",
  PACKAGE_TOO_LARGE: "El proyecto es demasiado grande para revisarlo aquí.",
  XML_MALFORMED: "El proyecto está dañado. Prueba a abrirlo y guardarlo de nuevo en eXeLearning.",
  XML_ENTITY: "El archivo tiene una estructura extraña y, por seguridad, no se abre.",
};

const $ = (id) => document.getElementById(id);
const ui = {
  drop: $("drop"),
  file: $("file"),
  dropTitle: $("drop-title"),
  status: $("status"),
  start: $("start"),
  result: $("result"),
  scopeAdd: $("scope-add"),
  chips: $("scope-chips"),
};

const worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
const state = { ready: false, subjects: new Map(), scope: [], file: null, bytes: null, request: 0 };

// --- DOM helpers -----------------------------------------------------------------------------------

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") node.className = value;
    else node.setAttribute(key, value === true ? "" : value);
  }
  node.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

const ICONS = {
  fail: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm-3.2 5.8 6.4 6.4m0-6.4-6.4 6.4",
  review: "M12 3 2 20h20L12 3zm0 7v4.5m0 2.7v.3",
  unknown: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm-2.6 6.6a2.7 2.7 0 1 1 3.8 2.5c-.8.4-1.2 1-1.2 1.9v.4m0 2.8v.3",
  pass: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm-4 9.2 2.8 2.8 5.4-5.6",
};

function icon(name, size = 24) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", size);
  svg.setAttribute("height", size);
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", ICONS[name]);
  for (const [k, v] of Object.entries({
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "2",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
  }))
    path.setAttribute(k, v);
  svg.append(path);
  return svg;
}

function say(text, kind = "") {
  ui.status.textContent = text;
  ui.status.className = `status ${kind}`;
}

function size(bytes) {
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function step(n) {
  $("step-1").className = n === 1 ? "current" : "done";
  $("step-2").className = n === 2 ? "current" : "";
}

// --- the engine ------------------------------------------------------------------------------------

say("Preparando el revisor… La primera vez puede tardar unos segundos.", "busy");
worker.postMessage({ type: "init" });

worker.onmessage = ({ data }) => {
  if (data.type === "ready") {
    state.ready = true;
    fillSubjects(data.subjects);
    if (state.bytes) analyse();
    else say("");
  } else if (data.type === "result" && data.id === state.request) {
    showReport(data.report, data.markdown, data.details ?? {});
  } else if (data.type === "failure") {
    say(`No se ha podido completar la revisión: ${data.message}`, "error");
  }
};

worker.onerror = () => {
  say("El revisor no funciona en este navegador. Prueba con una versión reciente de Firefox, Chrome, Edge o Safari.", "error");
};

// --- subject and course ----------------------------------------------------------------------------

function fillSubjects(subjects) {
  const byCourse = new Map();
  for (const s of subjects) {
    state.subjects.set(s.id, s);
    if (!byCourse.has(s.courseId)) byCourse.set(s.courseId, { course: s.course, items: [] });
    byCourse.get(s.courseId).items.push(s);
  }
  const stages = ["S", "B", "P", "I"]; // ESO and Bachillerato first: the curriculum this tool was tested with.
  const courses = [...byCourse.entries()].sort(([a], [b]) => {
    const [x, y] = [stages.indexOf(a.at(6)), stages.indexOf(b.at(6))];
    return x - y || a.localeCompare(b);
  });
  ui.scopeAdd.replaceChildren(el("option", { value: "" }, "Elige materia y curso…"));
  for (const [, { course, items }] of courses) {
    items.sort((a, b) => a.subject.localeCompare(b.subject, "es"));
    ui.scopeAdd.append(el("optgroup", { label: course }, items.map((s) => el("option", { value: s.id }, s.subject))));
  }
  ui.scopeAdd.disabled = false;
}

function scopeLabel(id) {
  const s = state.subjects.get(id);
  return s ? `${s.subject.replace(/ \((ESO|Bachillerato|Primaria|Infantil)\)$/, "")}, ${s.course}` : id;
}

function drawChips() {
  ui.chips.replaceChildren(
    ...state.scope.map((id) =>
      el(
        "li",
        {},
        el("span", {}, scopeLabel(id)),
        el("button", { type: "button", "aria-label": `Quitar ${scopeLabel(id)}`, "data-id": id }, "×"),
      ),
    ),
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
    say(`«${file.name}» no es un proyecto de eXeLearning. Busca un archivo que termine en .elpx.`, "error");
    return;
  }
  if (file.size > MAX_BYTES) {
    say(`«${file.name}» ocupa ${size(file.size)}: es demasiado grande para revisarlo aquí.`, "error");
    return;
  }
  state.file = { name: file.name, size: file.size };
  state.bytes = await file.arrayBuffer();
  ui.drop.classList.add("filled");
  ui.dropTitle.textContent = file.name;
  ui.drop.querySelector(".button").textContent = "Elegir otro archivo…";
  if (state.ready) analyse();
  else say("Revisaré tu proyecto en cuanto el revisor esté listo…", "busy");
}

function analyse() {
  state.request += 1;
  say("Revisando tu proyecto…", "busy");
  worker.postMessage({ type: "check", id: state.request, bytes: state.bytes.slice(0), scope: state.scope });
}

ui.file.addEventListener("change", () => take(ui.file.files[0]));
for (const type of ["dragenter", "dragover"]) {
  ui.drop.addEventListener(type, (event) => {
    event.preventDefault();
    ui.drop.classList.add("over");
  });
}
for (const type of ["dragleave", "drop"]) ui.drop.addEventListener(type, () => ui.drop.classList.remove("over"));
ui.drop.addEventListener("drop", (event) => {
  event.preventDefault();
  take(event.dataTransfer.files[0]);
});
// A file dropped outside the box would make the browser open it and leave the page.
window.addEventListener("dragover", (event) => event.preventDefault());
window.addEventListener("drop", (event) => event.preventDefault());

$("example").addEventListener("click", async () => {
  const blob = await (await fetch("./examples/ejemplo.elpx")).blob();
  if (state.subjects.has("asig:SBIG01") && !state.scope.length) {
    state.scope = ["asig:SBIG01"];
    drawChips();
  }
  take(new File([blob], "volcanes-de-canarias.elpx"));
});

// --- the report -------------------------------------------------------------------------------------

function showReport(report, markdown, details) {
  say("");
  step(2);
  ui.result.hidden = false;
  const parts = report.error ? unreadable(report.error) : explain(report, markdown, details);
  ui.result.replaceChildren(...parts.filter(Boolean));
  ui.result.focus({ preventScroll: true });
  ui.result.scrollIntoView({ behavior: "smooth", block: "start" });
}

function unreadable(error) {
  return [
    el(
      "div",
      { class: "summary fail" },
      icon("fail", 40),
      el(
        "div",
        {},
        el("h2", {}, "No se ha podido abrir el proyecto"),
        el("p", {}, ERRORS[error.code] ?? "El archivo no se ha podido revisar."),
      ),
    ),
    again(false),
  ];
}

function explain(report, markdown, details) {
  const by = (status) => report.results.filter((r) => r.status === status);
  const [fails, reviews, unknowns, passes] = ["FAIL", "REVIEW", "UNKNOWN", "PASS"].map(by);
  const attention = [...fails, ...reviews, ...unknowns];
  return [
    summary(report, fails, reviews, unknowns, passes),
    declared(report, details),
    attention.length
      ? el(
          "section",
          { class: "block" },
          el("h2", {}, "Qué conviene mirar"),
          el("ol", { class: "findings" }, attention.map((r) => finding(r, details))),
        )
      : null,
    passes.length ? fine(passes) : null,
    el(
      "aside",
      { class: "keep-in-mind" },
      el("h2", {}, "Ten en cuenta"),
      el(
        "p",
        {},
        "Esta revisión mira lo que has marcado en la fundamentación curricular, no si las actividades trabajan de verdad cada criterio. Eso solo puedes valorarlo tú.",
      ),
    ),
    technical(report, markdown),
    again(),
  ];
}

function summary(report, fails, reviews, unknowns, passes) {
  const declaredSomething = report.declarations.some((d) => d.selections.length);
  let kind, title, text;
  if (!report.declarations.length) {
    [kind, title] = ["unknown", "Este proyecto no tiene fundamentación curricular"];
    text = "Añade el iDevice Fundamentación curricular en eXeLearning y marca los criterios y saberes que trabaja.";
  } else if (!declaredSomething && !fails.length) {
    [kind, title] = ["unknown", "La fundamentación curricular está vacía"];
    text = "El iDevice está en el proyecto, pero no tiene ningún criterio ni saber marcado.";
  } else if (fails.length) {
    kind = "fail";
    title = fails.length === 1 ? "Hay 1 cosa que corregir" : `Hay ${fails.length} cosas que corregir`;
    text = reviews.length + unknowns.length ? `Y ${reviews.length + unknowns.length} más que conviene revisar.` : "";
  } else if (reviews.length + unknowns.length) {
    kind = "review";
    const n = reviews.length + unknowns.length;
    title = n === 1 ? "Hay 1 cosa que conviene revisar" : `Hay ${n} cosas que conviene revisar`;
    text = "No hay nada que corregir.";
  } else {
    [kind, title] = ["pass", "Todo en orden en lo que has marcado"];
    text = "Los criterios y saberes existen, están al día y el resumen coincide.";
  }
  return el(
    "div",
    { class: `summary ${kind}` },
    icon(kind, 40),
    el(
      "div",
      {},
      el("p", { class: "summary-file" }, state.file?.name ?? "Tu proyecto"),
      el("h2", {}, title),
      text ? el("p", {}, text) : null,
      el(
        "ul",
        { class: "counts" },
        el("li", { class: "fail" }, el("b", {}, String(fails.length)), " para corregir"),
        el("li", { class: "review" }, el("b", {}, String(reviews.length + unknowns.length)), " para revisar"),
        el("li", { class: "pass" }, el("b", {}, String(passes.length)), " correctas"),
      ),
    ),
  );
}

function declared(report, details) {
  const items = report.declarations.flatMap((d) =>
    d.selections.map((s) => {
      const info = details[s.code];
      return el(
        "li",
        {},
        el(
          "p",
          { class: "declared-head" },
          el("span", { class: `tag ${s.type}` }, s.type === "criterio" ? "Criterio" : "Saber"),
          el("span", { class: "code" }, s.code),
          s.partial ? el("span", { class: "tag partial" }, "Parcial") : null,
          info?.subject ? el("span", { class: "subject" }, info.subject) : null,
        ),
        info?.text ? el("p", { class: "declared-text" }, info.text) : null,
      );
    }),
  );
  if (!items.length) return null;
  return el(
    "section",
    { class: "block" },
    el("h2", {}, "Lo que has marcado"),
    el("ul", { class: "declared" }, items),
  );
}

function finding(result, details) {
  const kind = result.status.toLowerCase();
  const advice = ADVICE[`${result.rule} ${result.status}`];
  const code = result.target?.replace(/^(crit|sb|asig):/, "");
  return el(
    "li",
    { class: `finding ${kind}` },
    icon(kind),
    el(
      "div",
      {},
      el("h3", {}, advice?.title ?? (result.status === "UNKNOWN" ? "No se ha podido comprobar" : "Conviene revisarlo")),
      code && !code.startsWith("lomloe")
        ? el(
            "p",
            { class: "finding-target" },
            el("span", { class: "code" }, code),
            details[code]?.text ? ` · ${details[code].text}` : "",
          )
        : null,
      advice ? el("p", {}, whatFor(result, advice, details[code])) : el("p", {}, result.message),
      advice ? el("p", { class: "todo" }, el("strong", {}, "Qué puedes hacer: "), advice.todo) : null,
      result.evidence.length
        ? el("p", { class: "muted" }, "Actividades: ", result.evidence.map((e) => e.page_name).join(", "))
        : null,
      el("p", { class: "rule-ref" }, `${result.rule} · ${result.message}`),
    ),
  );
}

function whatFor(result, advice, info) {
  if (result.rule === "CUR-002" && info?.subject) {
    return `Es de ${info.subject}, no de la materia y el curso que has indicado arriba.`;
  }
  return advice.what;
}

function fine(passes) {
  const rules = [...new Set(passes.map((r) => r.rule))];
  const evidence = passes.find((r) => r.rule === "EVD-003")?.evidence ?? [];
  return el(
    "details",
    { class: "block fine" },
    el("summary", {}, el("h2", {}, "Lo que está bien"), el("span", { class: "pill" }, String(rules.length))),
    el(
      "ul",
      {},
      rules.map((rule) =>
        el(
          "li",
          {},
          icon("pass", 20),
          FINE[rule] ?? rule,
          rule === "EVD-003" && evidence.length ? el("span", { class: "muted" }, ` (${evidence.map((e) => `«${e.page_name}»`).join(", ")})`) : null,
        ),
      ),
    ),
  );
}

function technical(report, markdown) {
  const name = (state.file?.name ?? "proyecto").replace(/\.(elpx|zip)$/i, "");
  return el(
    "details",
    { class: "block technical" },
    el("summary", {}, el("h2", {}, "Detalles técnicos")),
    el(
      "dl",
      {},
      el("dt", {}, "Currículo"),
      el("dd", {}, `LOMLOE de Canarias, versión ${report.curriculum.version}`),
      el("dt", {}, "Materia y curso"),
      el("dd", {}, report.scope.length ? report.scope.map(scopeLabel).join("; ") : "Sin indicar"),
      el("dt", {}, "Huella del archivo (SHA-256)"),
      el("dd", { class: "code" }, report.package.sha256),
    ),
    el(
      "p",
      { class: "downloads" },
      download("Descargar informe (JSON)", "application/json", `${JSON.stringify(report, null, 2)}\n`, `informe-${name}.json`),
      download("Descargar informe (Markdown)", "text/markdown", markdown, `informe-${name}.md`),
    ),
  );
}

function download(label, type, text, filename) {
  const button = el("button", { type: "button" }, label);
  button.addEventListener("click", () => {
    const url = URL.createObjectURL(new Blob([text], { type }));
    el("a", { href: url, download: filename }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  return button;
}

function again(printable = true) {
  const print = el("button", { type: "button", class: "primary" }, "Imprimir o guardar en PDF");
  print.addEventListener("click", () => window.print());
  const other = el("button", { type: "button" }, "Revisar otro proyecto");
  other.addEventListener("click", () => {
    step(1);
    ui.result.hidden = true;
    ui.drop.classList.remove("filled");
    ui.dropTitle.textContent = "Arrastra aquí tu archivo .elpx";
    ui.drop.querySelector(".button").textContent = "Elegir archivo…";
    Object.assign(state, { file: null, bytes: null });
    ui.file.value = "";
    window.scrollTo({ top: 0, behavior: "smooth" });
  });
  return el("p", { class: "result-actions" }, printable ? print : null, other);
}

// --- footer and dialogs -----------------------------------------------------------------------------

fetch("./site.json")
  .then((response) => (response.ok ? response.json() : null))
  .then((v) => {
    if (!v) return;
    $("versions").textContent = `Currículo ${v.curriculum}`;
    $("curriculum-version").textContent = v.curriculum;
  })
  .catch(() => {});

$("open-help").addEventListener("click", () => $("help").showModal());
$("open-licenses").addEventListener("click", () => $("licenses").showModal());
for (const button of document.querySelectorAll("[data-close]")) {
  button.addEventListener("click", () => button.closest("dialog").close());
}
