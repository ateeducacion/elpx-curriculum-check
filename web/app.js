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
    what: "Suele pasar con archivos .elpx hechos con una versión antigua de eXeLearning.",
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
  "DEC-001 FAIL competencias": {
    title: "Se guardaron las competencias clave, no los descriptores",
    what: "No es un error tuyo: la copia del criterio tiene las siglas de las competencias clave (CCL, STEM…) en lugar de sus descriptores operativos (CCL1, STEM2…). Suele venir de una versión anterior de eXeLearning o de un bloque copiado de otro recurso.",
    todo: "Desmarca el criterio y vuelve a marcarlo: se guardarán sus descriptores.",
  },
  "DEC-002 FAIL": {
    title: "El resumen que ve el alumnado no coincide con lo marcado",
    what: "La tabla que se muestra en la página no refleja exactamente tus selecciones.",
    todo: "Abre el iDevice Fundamentación curricular y guárdalo de nuevo para que se rehaga el resumen.",
  },
  "EVD-003 REVIEW": {
    title: "No hay actividades interactivas a la vista del alumnado",
    what: "La propuesta didáctica declara criterios, pero el alumnado no tiene a la vista ninguna actividad que le pida una respuesta. Sin actividades, lo marcado se queda en una declaración de intenciones.",
    todo: "Añade al menos una actividad por cada criterio y cada saber marcado, o comprueba que no esté oculta.",
  },
  "EVD-003 UNKNOWN": {
    title: "Hay actividades que esta herramienta no sabe interpretar",
    what: "No se puede saber si alguna de ellas pide una respuesta al alumnado.",
    todo: "Revisa si alguna de esas actividades trabaja los criterios y saberes marcados.",
  },
  "CUR-002 FAIL": {
    title: "Es de otra materia o de otro curso",
    what: "No pertenece a la materia y el curso que has indicado arriba.",
    todo: "Si la propuesta didáctica es interdisciplinar, añade también esa materia con «Cambiar materia». Si no, cambia el criterio en el iDevice.",
  },
  "TIP-001 UNKNOWN": {
    title: "No se sabe si es un OA o una SA",
    what: "No lo has indicado y el revisor no lo detecta con seguridad, así que no se aplican las comprobaciones propias de cada tipo.",
    todo: "Indícalo con «Cambiar tipo de recurso».",
  },
  "OA-001 REVIEW": {
    title: "Este OA trabaja muchos criterios",
    what: "Un OA trabaja uno o dos criterios; tres solo de forma excepcional.",
    todo: "Quédate con los criterios que de verdad trabajan las actividades, divide el recurso en varios OA o plántealo como SA.",
  },
  "OA-002 REVIEW": {
    title: "No hay ninguna actividad que trabaje lo declarado",
    what: "El alumnado no tiene a la vista ninguna actividad interactiva. Sin actividades, los criterios y saberes marcados se quedan en una declaración de intenciones.",
    todo: "Añade al menos una actividad por cada criterio y cada saber marcado, junto a la explicación que trabaja.",
  },
  "OA-002 UNKNOWN": {
    title: "Hay actividades que el revisor no sabe clasificar",
    what: "No se puede saber si piden al alumnado una respuesta (por ejemplo, unas tarjetas de memoria).",
    todo: "Revisa si alguna de esas actividades trabaja los criterios y saberes marcados.",
  },
  "OA-003 REVIEW": {
    title: "El OA plantea una calificación",
    what: "El OA pone notas o puntuaciones al alumnado, pero no tiene un apartado de evaluación. Por norma general, un OA no incluye evaluación: la evaluación corresponde a la SA en la que el profesorado lo integre.",
    todo: "Quita las notas y las puntuaciones mínimas, y desactiva la puntuación de los iDevices cuando no sea imprescindible. Si el OA debe incluir evaluación, añade el apartado con sus instrumentos, técnicas y herramientas, y marca «Este OA incluye evaluación».",
  },
  "OA-004 REVIEW": {
    title: "No se identifica un momento de metacognición",
    what: "No se encuentra un momento visible en el que el alumnado reflexione sobre su propio aprendizaje. Una autoevaluación o una coevaluación solo cuentan si invitan de verdad a esa reflexión.",
    todo: "Añade una actividad visible, por ejemplo una página «¿Qué he aprendido?» con preguntas sobre qué, cómo y con qué estrategias ha aprendido. No hace falta una por bloque.",
  },
  "OA-005 REVIEW": {
    title: "La justificación no sigue el modelo",
    what: "No se encuentran las tres partes: qué se aprenderá, a través de qué y con qué finalidad.",
    todo: "Redacta la justificación con «se aprenderá… a través de… con la finalidad de…», tomando el qué de los criterios marcados.",
  },
  "SA-001 REVIEW": {
    title: "Falta la contextualización o el reto",
    what: "No se encuentra la situación de partida ni el reto o la pregunta guía que da sentido a la SA.",
    todo: "Presenta en la guía didáctica el contexto del alumnado y el reto o la pregunta que guía la secuencia.",
  },
  "SA-002 REVIEW": {
    title: "No se identifica el producto final",
    what: "No consta qué producirá el alumnado al final de la SA.",
    todo: "Indica en la guía didáctica cuál es el producto final.",
  },
  "SA-003 REVIEW": {
    title: "No consta qué instrumentos se usan",
    what: "La SA declara criterios, pero no se encuentra qué producciones del alumnado aportarán las evidencias. Que haya actividades interactivas no basta: pueden ser solo práctica, y los instrumentos pueden estar fuera del recurso (una exposición, una maqueta, un cuaderno).",
    todo: "Indica en la guía didáctica, para cada criterio, el instrumento, dónde se realiza (en el recurso o fuera) y con qué técnica y herramienta se valora.",
  },
  "SA-003 REVIEW herramienta": {
    title: "Hay una herramienta de evaluación, pero no consta el producto",
    what: "La rúbrica o la lista de cotejo sirven al profesorado para valorar el logro; no son producciones del alumnado.",
    todo: "Indica qué producción del alumnado se valorará con esa herramienta, esté o no en el recurso.",
  },
  "SA-004 REVIEW": {
    title: "No se encuentra ninguna herramienta de evaluación",
    what: "No hay rúbrica, lista de cotejo, escala de valoración ni diana.",
    todo: "Concreta la rúbrica LOMLOE Canarias del criterio o añade otra herramienta en modo docente.",
  },
  "SA-005 REVIEW": {
    title: "No se indican las técnicas de evaluación",
    what: "No consta cómo recogerá la información el profesorado.",
    todo: "Indícalo en la guía didáctica junto a cada instrumento: análisis de producciones, observación sistemática, encuesta o entrevista.",
  },
  "SA-006 REVIEW": {
    title: "Solo consta un tipo de instrumento",
    what: "Los instrumentos de evaluación deben ser variados para recoger evidencias distintas del aprendizaje.",
    todo: "Combina instrumentos de distinto tipo: una producción escrita, una exposición, una maqueta…",
  },
  "SA-007 REVIEW": {
    title: "Se puntúa o pondera un instrumento",
    what: "Las Instrucciones de evaluación no permiten otorgar puntuación o ponderación a los instrumentos.",
    todo: "Quita los porcentajes y valora el criterio con su herramienta.",
  },
  "SA-009 REVIEW": {
    title: "Se usa un iDevice como instrumento de evaluación",
    what: "Los iDevices suelen ser actividades formativas. Si lo usas como instrumento, servirá para decidir la calificación del criterio.",
    todo: "Comprueba que es la producción con la que quieres valorar el criterio.",
  },
  "SA-010 REVIEW": {
    title: "La herramienta es propia: comprueba qué valora",
    what: "No es un error: el profesorado puede concretar la rúbrica LOMLOE Canarias en su propia herramienta. Solo debe valorar los aprendizajes que describe el criterio.",
    todo: "Si cada fila valora el criterio, no hay nada que cambiar.",
  },
  "SA-010 REVIEW incompleta": {
    title: "La herramienta no se ha podido comparar entera con el criterio",
    what: "Aquello con lo que se califica solo debe valorar los aprendizajes que describe el criterio.",
    todo: "Compárala tú con el criterio y corrige su código si no es el que has declarado.",
  },
  "SA-010 REVIEW ajenos": {
    title: "La herramienta valora aspectos que no están en el criterio",
    what: "Una herramienta de calificación solo debe valorar los aprendizajes que describe el criterio. Aspectos como la puntualidad o la presentación no forman parte de él, y las Instrucciones de evaluación no permiten calificarlos.",
    todo: "Quita esas filas o usa la rúbrica oficial del criterio.",
  },
  "SA-010 REVIEW oficial": {
    title: "La rúbrica no coincide con la oficial del criterio",
    what: "Se dice que es la rúbrica LOMLOE Canarias u oficial, pero sus descriptores son otros.",
    todo: "Copia los descriptores de la rúbrica oficial del criterio o indica que la rúbrica es propia.",
  },
  "SA-010 REVIEW oficial ajenos": {
    title: "La rúbrica no es la oficial y valora aspectos ajenos al criterio",
    what: "Se dice que es la rúbrica LOMLOE Canarias u oficial, pero sus descriptores son otros. Una herramienta de calificación solo debe valorar los aprendizajes que describe el criterio.",
    todo: "Usa la rúbrica oficial del criterio, o quita esas filas e indica que la rúbrica es propia.",
  },
  "SA-010 UNKNOWN": {
    title: "No se ha podido comparar la herramienta de evaluación",
    what: "No es un error: al revisor le falta un dato para saber si valora lo que describe el criterio.",
    todo: "Compárala tú con el criterio y con su rúbrica oficial.",
  },
  "SA-008 REVIEW": {
    title: "No se identifica un momento de metacognición",
    what: "No se encuentra un momento visible en el que el alumnado reflexione sobre su propio aprendizaje. Una autoevaluación o una coevaluación solo cuentan si invitan de verdad a esa reflexión.",
    todo: "Añade una actividad visible, por ejemplo una página «¿Qué he aprendido?» con preguntas sobre qué, cómo y con qué estrategias ha aprendido. No hace falta una por bloque.",
  },
  "CUR-006 REVIEW": {
    title: "La portada no coincide con la fundamentación curricular",
    what: "El área o el curso de la portada no son los que marca el iDevice «LOMLOE: Fundamentación Curricular».",
    todo: "Corrige la portada o la selección del iDevice LOMLOE para que digan lo mismo.",
  },
  "TPL-001 REVIEW": {
    title: "Quedan indicaciones de la plantilla sin borrar",
    what: "Son instrucciones para quien prepara el recurso; el alumnado no debería verlas.",
    todo: "Bórralas antes de publicar, y escribe las afirmaciones de la «Lista de comprobación» de «¿Qué he aprendido?» si la vas a usar. Las «Recomendaciones para el profesorado» no se borran: si las ve el alumnado, pásalas a modo docente.",
  },
  "TPL-001 REVIEW recomendaciones": {
    title: "El alumnado ve las recomendaciones para el profesorado",
    what: "Son orientaciones para el profesorado: se quedan en el recurso, pero el alumnado no debería verlas.",
    todo: "No las borres: pásalas a modo docente.",
  },
  "TERM-001 REVIEW": {
    title: "Se llama instrumento a una herramienta",
    what: "Los instrumentos de evaluación son los productos del alumnado. La rúbrica, la lista de cotejo, la escala de valoración y la diana son herramientas del profesorado.",
    todo: "Cambia la redacción: «Instrumento: … · Técnica: análisis de producciones · Herramienta: rúbrica».",
  },
  "CUR-005 FAIL": {
    title: "Esa materia no se imparte en ese curso",
    what: "Según el currículo, la materia no existe en el curso elegido.",
    todo: "Elige otro curso para la materia.",
  },
};

// With the general vocabulary each element is named by its function: elsewhere a rubric is often an instrument.
const ADVICE_GENERAL = {
  "SA-010 REVIEW": {
    title: "Comprueba qué valora la rúbrica o lista de cotejo",
    what: "Aquello con lo que se califica solo debe valorar los aprendizajes que describe el criterio.",
    todo: "Comprueba que cada fila valora el criterio.",
  },
  "SA-010 REVIEW ajenos": {
    title: "La rúbrica o lista de cotejo valora aspectos que no están en el criterio",
    what: "Aquello con lo que se califica solo debe valorar los aprendizajes que describe el criterio. Aspectos como la puntualidad o la presentación no suelen formar parte de él.",
    todo: "Quita esas filas, si el criterio no las incluye.",
  },
  "SA-010 UNKNOWN": {
    title: "No se ha podido comparar la rúbrica o lista de cotejo",
    what: "No es un error: al revisor le falta un dato para saber si valora lo que describe el criterio.",
    todo: "Compárala tú con el criterio.",
  },
  "SA-009 REVIEW": {
    title: "Una actividad del recurso sirve para valorar el criterio",
    what: "Las actividades del recurso suelen ser formativas. Si una sirve para valorar el criterio, decidirá su calificación.",
    todo: "Comprueba que es la producción con la que quieres valorar el criterio.",
  },
  "SA-003 REVIEW": {
    title: "No consta qué produce el alumnado",
    what: "La SA declara criterios, pero no se encuentra qué producciones del alumnado aportarán las evidencias. Que haya actividades interactivas no basta: pueden ser solo práctica, y las producciones pueden estar fuera del recurso (una exposición, una maqueta, un cuaderno).",
    todo: "Indica en la guía didáctica, para cada criterio, qué produce el alumnado, dónde lo hace (en el recurso o fuera), cómo recoges la información y con qué valoras el logro.",
  },
  "SA-003 REVIEW herramienta": {
    title: "Hay una rúbrica o lista de cotejo, pero no consta qué valora",
    what: "La rúbrica o la lista de cotejo sirven al profesorado para valorar el logro; no son producciones del alumnado.",
    todo: "Indica qué producción del alumnado se valorará con ella, esté o no en el recurso.",
  },
  "SA-004 REVIEW": {
    title: "No consta con qué se valora el logro",
    what: "No hay rúbrica, lista de cotejo, escala de valoración ni diana.",
    todo: "Añade en modo docente con qué valorarás el logro de cada criterio.",
  },
  "SA-005 REVIEW": {
    title: "No consta cómo se recoge la información",
    what: "No se indica cómo recogerá el profesorado la información sobre el aprendizaje.",
    todo: "Indícalo en la guía didáctica: análisis de producciones, observación sistemática, encuesta o entrevista.",
  },
  "SA-006 REVIEW": {
    title: "Solo consta un tipo de producción del alumnado",
    what: "Conviene que el alumnado aporte evidencias de distinto tipo.",
    todo: "Combina producciones de distinto tipo: un texto, una exposición, una maqueta…",
  },
  "SA-007 REVIEW": {
    title: "Se puntúa o pondera una producción del alumnado",
    what: "Hay porcentajes o puntuaciones asignados a las producciones del alumnado.",
    todo: "Comprueba qué permite la normativa de evaluación de tu comunidad.",
  },
};
const FINE_GENERAL = {
  "SA-003": "Consta lo que produce el alumnado",
  "SA-004": "Consta con qué se valora el logro",
  "SA-005": "Consta cómo se recoge la información",
  "SA-006": "Las producciones del alumnado son variadas",
  "SA-007": "No se puntúan ni ponderan las producciones",
  "SA-009": "Ninguna actividad del recurso sirve para valorar el criterio",
};

// What a passing check means, in one line, for the list of things that are fine.
const FINE = {
  "DEC-003": "Las marcas están completas",
  "CUR-001": "Los códigos existen en el currículo oficial",
  "CUR-004": "Los elementos marcados siguen vigentes",
  "DEC-001": "El texto guardado coincide con el oficial",
  "DEC-002": "El resumen coincide con lo marcado",
  "EVD-003": "Hay actividades interactivas para el alumnado",
  "CUR-002": "Los criterios son de la materia y el curso indicados",
  "CUR-005": "La materia se imparte en ese curso",
  "TIP-001": "Se sabe qué tipo de recurso es",
  "OA-001": "El OA trabaja uno o dos criterios",
  "OA-002": "Hay actividades interactivas para el alumnado",
  "OA-003": "El OA no plantea calificación",
  "OA-004": "Hay un momento de reflexión sobre el aprendizaje",
  "OA-005": "La justificación sigue el modelo",
  "SA-001": "Hay contextualización y reto",
  "SA-002": "Hay producto final",
  "SA-003": "Constan los instrumentos de evaluación",
  "SA-004": "Hay herramienta de evaluación",
  "SA-005": "Se indican las técnicas de evaluación",
  "SA-006": "Los instrumentos son variados",
  "SA-007": "No se puntúan ni ponderan los instrumentos",
  "SA-008": "Hay un momento de reflexión sobre el aprendizaje",
  "SA-009": "Ningún iDevice se usa como instrumento de evaluación",
  "SA-010": "La herramienta es la rúbrica oficial del criterio",
  "TERM-001": "La terminología de evaluación es la del marco de Canarias",
  "TPL-001": "No quedan indicaciones de la plantilla",
  "CUR-006": "La portada coincide con la fundamentación curricular",
};

const ERRORS = {
  ZIP_INVALID: "El archivo está dañado o no es un archivo .elpx de eXeLearning.",
  UNSAFE_PATH: "El archivo tiene una estructura extraña y, por seguridad, no se abre.",
  CONTENT_XML_MISSING: "No parece un archivo .elpx de eXeLearning 3. Guárdalo de nuevo desde eXeLearning como .elpx.",
  NESTED_PACKAGE_AMBIGUOUS: "El .zip contiene varios archivos .elpx. Sube solo uno.",
  PACKAGE_TOO_LARGE: "El archivo .elpx es demasiado grande para revisarlo aquí.",
  XML_MALFORMED: "El archivo .elpx está dañado. Prueba a abrirlo y guardarlo de nuevo en eXeLearning.",
  DUPLICATE_ENTRY: "El archivo tiene una estructura extraña y, por seguridad, no se abre.",
  MISSING_ROOT: "No parece un archivo .elpx de eXeLearning. Guárdalo de nuevo desde eXeLearning como .elpx.",
  XML_ENTITY: "El archivo tiene una estructura extraña y, por seguridad, no se abre.",
};

// How the note about self and peer assessment starts, at the end of the message of SA-003 and SA-006.
const SELF_NOTE = "La autoevaluación y la coevaluación no cuentan para calificar";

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
const state = {
  ready: false,
  failed: false,
  subjects: new Map(),
  scope: [],
  kind: "auto",
  includesEvaluation: false,
  glossary: "",
  general: false,
  file: null,
  bytes: null,
  request: 0,
  details: {},
};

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
  spark: "M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z",
  copy: "M9 9h11v11H9zM5 15H4V4h11v1",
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

// --- the engine ------------------------------------------------------------------------------------

const UNSUPPORTED =
  "El revisor no funciona en este navegador. Prueba con una versión reciente de Firefox, Chrome, Edge o Safari.";

say("Preparando el revisor… La primera vez puede tardar unos segundos.", "busy");
prepare();

function prepare() {
  // The newest thing the checker uses (2024): without it, every review would fail.
  state.failed = !Map.groupBy;
  if (state.failed) {
    say(UNSUPPORTED, "error");
    return;
  }
  worker.postMessage({ type: "init" });
}

worker.onmessage = ({ data }) => {
  if (data.type === "ready") {
    state.ready = true;
    fillSubjects(data.subjects);
    if (state.bytes) analyse();
    else say("");
  } else if (data.type === "result" && data.id === state.request) {
    showReport(data.report, data.markdown, data.details ?? {}, data.prompt);
  } else if (data.type === "failure" && !state.ready) {
    state.failed = true;
    say(`No se ha podido preparar el revisor (${data.message}). Comprueba la conexión y vuelve a elegir el archivo.`, "error");
  } else if (data.type === "failure" && data.id === state.request) {
    say(`No se ha podido completar la revisión: ${data.message}`, "error");
  }
};

worker.onerror = () => {
  say(UNSUPPORTED, "error");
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

// The resource type: declared here, or detected by the checker. Changing it redoes the report.
function setKind(kind) {
  document.querySelector(`input[name="kind"][value="${kind}"]`).checked = true;
  state.kind = kind;
  state.includesEvaluation = $("includes-evaluation").checked;
  $("kind-evaluation").hidden = kind !== "oa";
}

$("kind").addEventListener("change", (event) => {
  if (event.target.id === "glossary") state.glossary = event.target.value;
  else setKind(document.querySelector('input[name="kind"]:checked').value);
  if (state.bytes) analyse();
});

// --- choosing a file -------------------------------------------------------------------------------

async function take(file) {
  if (!file) return;
  if (!/\.(elpx|zip)$/i.test(file.name)) {
    say(`«${file.name}» no es un archivo de eXeLearning. Busca un archivo que termine en .elpx.`, "error");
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
  analyse();
}

function analyse() {
  if (!state.ready) {
    // It is reviewed when the checker is ready.
    say("Revisaré tu archivo .elpx en cuanto el revisor esté listo…", "busy");
    if (state.failed) prepare();
    return;
  }
  state.request += 1;
  say("Revisando tu archivo .elpx…", "busy");
  worker.postMessage({
    type: "check",
    id: state.request,
    bytes: state.bytes.slice(0),
    scope: state.scope,
    resourceType: state.kind,
    includesEvaluation: state.kind === "oa" && state.includesEvaluation,
    glossary: state.glossary,
  });
}

// The examples are public, so the online editor can fetch them; a teacher's own file has no URL.
const EDITOR = "https://online.exelearning.net/?url=";

function openLinks() {
  $("open-in").hidden = !state.example;
  if (!state.example) return;
  const url = encodeURIComponent(new URL(`./examples/${state.example}.elpx`, document.baseURI).href);
  $("open-editor").href = EDITOR + url;
}

ui.file.addEventListener("change", () => {
  state.example = null;
  take(ui.file.files[0]);
  // So that choosing the same file again, once saved or after a failure, is a change too.
  ui.file.value = "";
});
for (const type of ["dragenter", "dragover"]) {
  ui.drop.addEventListener(type, (event) => {
    event.preventDefault();
    ui.drop.classList.add("over");
  });
}
for (const type of ["dragleave", "drop"]) ui.drop.addEventListener(type, () => ui.drop.classList.remove("over"));
ui.drop.addEventListener("drop", (event) => {
  event.preventDefault();
  state.example = null;
  take(event.dataTransfer.files[0]);
});
// A file dropped outside the box would make the browser open it and leave the page.
window.addEventListener("dragover", (event) => event.preventDefault());
window.addEventListener("drop", (event) => event.preventDefault());

// Two corpus projects: one that passes and one with things to fix, each with the subject it was made for
// and, when it is known, its resource type.
const EXAMPLES = {
  bien: { file: "ejemplo-bien-hecho.elpx", scope: "asig:SBIG01", kind: "oa" },
  mal: { file: "ejemplo-con-errores.elpx", scope: "asig:SBIG03" },
};

for (const button of document.querySelectorAll("[data-example]")) {
  button.addEventListener("click", async () => {
    const example = EXAMPLES[button.dataset.example];
    const blob = await (await fetch(`./examples/${button.dataset.example}.elpx`)).blob();
    state.example = button.dataset.example;
    if (state.subjects.has(example.scope)) {
      state.scope = [example.scope];
      drawChips();
    }
    setKind(example.kind ?? "auto");
    take(new File([blob], example.file));
  });
}

// --- the report -------------------------------------------------------------------------------------

function showReport(report, markdown, details, prompt) {
  say("");
  state.details = details;
  ui.start.hidden = true;
  ui.result.hidden = false;
  $("file-name").textContent = state.file?.name ?? "Tu archivo .elpx";
  openLinks();
  $("file-scope").textContent = state.scope.length ? state.scope.map(scopeLabel).join("; ") : "Sin materia indicada";
  const parts = report.error ? unreadable(report.error) : explain(report, markdown, details, prompt);
  $("report").replaceChildren(...parts.filter(Boolean));
  ui.result.focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: "smooth" });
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
        el("h1", {}, "No se ha podido abrir el archivo .elpx"),
        el("p", {}, ERRORS[error.code] ?? "El archivo no se ha podido revisar."),
      ),
    ),
  ];
}

const ATTENTION = new Set(["FAIL", "REVIEW", "UNKNOWN"]);
const ORDER = { FAIL: 0, REVIEW: 1, UNKNOWN: 2 };

function explain(report, markdown, details, prompt) {
  state.general = report.glossary === "general";
  const count = (status) => report.results.filter((r) => r.status === status).length;
  const attention = report.results.filter((r) => ATTENTION.has(r.status)).sort((a, b) => ORDER[a.status] - ORDER[b.status]);
  const selections = report.declarations.flatMap((d) => d.selections);
  const keys = new Set(selections.map((s) => `${s.type === "criterio" ? "crit" : "sb"}:${s.code}`));
  const general = attention.filter((r) => !keys.has(r.target));
  return [
    summary(report, count("FAIL"), count("REVIEW") + count("UNKNOWN"), count("PASS")),
    kindNote(report.resourceType),
    prompt ? secondOpinion(prompt, selections.some((s) => s.type === "criterio"), effectiveKind(report.resourceType)) : askSubject(),
    ...selections.map((s) => card(s, details[s.code], attention)),
    where(report.results),
    assessmentCard(report.assessment ?? []),
    general.length
      ? el(
          "section",
          { class: "card" },
          el("div", { class: "card-head" }, el("h2", {}, "Sobre la propuesta didáctica en general")),
          general.map((r) => finding(r, details)),
        )
      : null,
    suggestions(report.results.filter((r) => r.status === "SUGGESTION"), details),
    fine(report.results.filter((r) => r.status === "PASS")),
    el(
      "aside",
      { class: "keep-in-mind" },
      el("strong", {}, "Ten en cuenta"),
      el(
        "p",
        {},
        "Esta revisión mira lo que marcaste, no si las actividades trabajan de verdad cada criterio. La última palabra es tuya.",
      ),
    ),
    actions(report, markdown),
  ];
}

// A prompt the teacher can paste into an AI of their choice. Nothing is sent from here.
// Without declared criteria, it asks which criteria of the chosen subject the project works.
// The type the rules used: declared, or detected with high or medium confidence. Never read from the prompt,
// which carries the resource's own text.
function effectiveKind(type) {
  if (!type) return null;
  return type.declared ?? (["high", "medium"].includes(type.confidence) ? type.detected : null);
}

function secondOpinion(prompt, declared, kind) {
  const text = el("textarea", { class: "prompt-text", readonly: true, rows: "12", "aria-label": "Prompt para la IA" });
  text.value = prompt;
  const copy = el("button", { type: "button", class: "primary" }, icon("copy", 20), "Copiar el prompt");
  const done = el("span", { class: "copied", role: "status" });
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(prompt);
    } catch {
      text.select();
      document.execCommand("copy");
    }
    done.textContent = "Copiado. Pégalo en la IA que uses.";
  });
  const teacher = prompt.includes("<<<INICIO DE LA GUÍA DOCENTE>>>");
  const [title, lead] = declared && kind === "sa"
    ? [
        "¿Trabajan tus actividades cada criterio? ¿Con qué evidencias?",
        `Esta revisión solo mira lo que marcaste y lo que declara la guía. Copia este prompt y pégalo en la IA que uses (ChatGPT, Gemini, Claude…). Lleva el texto oficial de tus criterios, la normativa, el contenido que ve el alumnado y la guía docente, y pide citas literales y una tabla con ${state.general ? "lo que produce el alumnado, cómo se recoge la información y con qué se valora" : "el instrumento, la técnica y la herramienta"} en cada criterio.`,
      ]
    : declared && kind === "oa"
    ? [
        "¿Trabaja cada criterio al menos una actividad?",
        "En un OA, cada criterio y cada saber marcado necesita al menos una actividad que lo trabaje. Copia este prompt y pégalo en la IA que uses (ChatGPT, Gemini, Claude…): lleva el texto oficial de tus criterios, la normativa y el contenido que ve el alumnado, y pide citas literales de tu propuesta didáctica.",
      ]
    : declared
    ? [
        "¿Trabajan de verdad tus actividades cada criterio?",
        "Esta revisión solo mira lo que marcaste. Para saber si las actividades trabajan cada criterio, copia este prompt y pégalo en la IA que uses (ChatGPT, Gemini, Claude…). Lleva el texto oficial de tus criterios, la normativa y el contenido que ve el alumnado, y pide citas literales de tu propuesta didáctica.",
      ]
    : [
        `¿Qué criterios de ${state.scope.map(scopeLabel).join(" y ")} trabaja tu propuesta didáctica?`,
        "Copia este prompt y pégalo en la IA que uses (ChatGPT, Gemini, Claude…). Lleva todos los criterios oficiales de la materia, la normativa y el contenido que ve el alumnado, y pide que te diga cuáles trabaja de verdad y cuáles marcar en la Fundamentación curricular.",
      ];
  return el(
    "section",
    { class: "card ai", "aria-labelledby": "ai-title" },
    el("div", { class: "ai-head" }, icon("spark", 28), el("div", {}, el("h2", { id: "ai-title" }, title), el("p", {}, lead))),
    el("p", { class: "ai-actions" }, copy, done),
    el(
      "p",
      { class: "ai-warning" },
      el("strong", {}, "Antes de pegarlo: "),
      "vas a enviar el contenido de tu propuesta didáctica a un servicio externo; comprueba que no hay datos del alumnado. La respuesta de una IA es una opinión que puede equivocarse, no una verificación: revisa sus citas.",
      teacher ? " El prompt incluye el contenido en modo docente: revisa que no haya datos del alumnado." : null,
    ),
    el("details", { class: "prompt-full" }, el("summary", {}, "Ver el prompt completo"), text),
  );
}

// Without declared criteria and without a subject there is nothing to ask the AI about yet.
function askSubject() {
  const choose = el("button", { type: "button", class: "primary" }, "Elegir materia y curso");
  choose.addEventListener("click", () => $("change-scope").click());
  return el(
    "section",
    { class: "card ai", "aria-labelledby": "ai-title" },
    el(
      "div",
      { class: "ai-head" },
      icon("spark", 28),
      el(
        "div",
        {},
        el("h2", { id: "ai-title" }, "¿Qué criterios trabaja tu propuesta didáctica?"),
        el(
          "p",
          {},
          "Elige la materia y el curso, y te preparo un prompt para que una IA te diga qué criterios trabajan tus actividades y cuáles marcar.",
        ),
      ),
    ),
    el("p", { class: "ai-actions" }, choose),
  );
}

const KIND_NAME = { oa: "OA", sa: "SA" };

// Says why a detected type was chosen, so a teacher can correct it. Nothing to say for a declared type.
function kindNote(kind) {
  if (!kind || kind.declared || !["high", "medium"].includes(kind.confidence)) return null;
  const reasons = kind.signals.filter((s) => s.supports === kind.detected).map((s) => s.reason);
  const why = reasons.length > 1 ? `${reasons.slice(0, -1).join(", ")} y ${reasons.at(-1)}` : reasons[0];
  const change = el("button", { type: "button" }, "Cambiar tipo de recurso");
  change.addEventListener("click", () => $("change-kind").click());
  return el(
    "p",
    { class: "kind-note" },
    `Hemos tratado esta propuesta didáctica como ${KIND_NAME[kind.detected]} porque ${why}. ¿No es correcto? `,
    change,
  );
}

function summary(report, fails, reviews, passes) {
  const declaredSomething = report.declarations.some((d) => d.selections.length);
  let kind, title, text;
  if (!report.declarations.length) {
    [kind, title] = ["unknown", "Esta propuesta didáctica no tiene fundamentación curricular"];
    text = "Añade el iDevice Fundamentación curricular en eXeLearning y marca los criterios y saberes que trabaja.";
  } else if (!declaredSomething && !fails) {
    [kind, title] = ["unknown", "La fundamentación curricular está vacía"];
    text = "El iDevice está en la propuesta didáctica, pero no tiene ningún criterio ni saber marcado.";
  } else if (fails) {
    kind = "fail";
    title = fails === 1 ? "Hay 1 cosa que corregir" : `Hay ${fails} cosas que corregir`;
    text = reviews ? `Y ${reviews} que conviene revisar. Todo lo demás está bien.` : "Todo lo demás está bien.";
  } else if (reviews) {
    kind = "review";
    title = reviews === 1 ? "Hay 1 cosa que conviene revisar" : `Hay ${reviews} cosas que conviene revisar`;
    text = "No hay nada que corregir.";
  } else {
    [kind, title] = ["pass", "Todo en orden en lo que has marcado"];
    text = "Los criterios y saberes existen y están al día. Falta comprobar que cada uno se trabaja con al menos una actividad: usa el prompt de segunda opinión.";
  }
  const pill = (n, cls, label) => (n ? el("li", { class: cls }, el("b", {}, String(n)), ` ${label}`) : null);
  return el(
    "div",
    { class: `summary ${kind}` },
    icon(kind, 44),
    el(
      "div",
      {},
      el("h1", {}, title),
      el("p", {}, text),
      el(
        "ul",
        { class: "counts" },
        pill(fails, "fail", "para corregir"),
        pill(reviews, "review", "para revisar"),
        pill(passes, "pass", passes === 1 ? "correcta" : "correctas"),
      ),
    ),
  );
}

function card(selection, info, attention) {
  const key = `${selection.type === "criterio" ? "crit" : "sb"}:${selection.code}`;
  const mine = attention.filter((r) => r.target === key);
  return el(
    "section",
    { class: "card" },
    el(
      "div",
      { class: "card-head" },
      el(
        "p",
        { class: "card-meta" },
        el("span", { class: `tag ${selection.type}` }, selection.type === "criterio" ? "Criterio" : "Saber"),
        el("strong", { class: "code" }, selection.code),
        selection.partial ? el("span", { class: "tag partial" }, "Parcial") : null,
        info?.subject ? el("span", { class: "subject" }, info.subject) : null,
      ),
      info?.text ? el("p", { class: "card-text" }, info.text) : null,
    ),
    mine.length
      ? mine.map((r) => finding(r, {}))
      : el("p", { class: "finding-ok" }, icon("pass", 20), "Sin avisos"),
  );
}

// What is worked and where: the activities of an OA by page, from the evidence of OA-002.
function where(results) {
  const activities = results.find((r) => r.rule === "OA-002" && r.status === "PASS")?.evidence ?? [];
  if (!activities.length) return null;
  const pages = Map.groupBy(activities, (a) => a.page_name);
  return el(
    "section",
    { class: "card" },
    el("div", { class: "card-head" }, el("h2", {}, "Qué se trabaja y dónde")),
    el(
      "ul",
      { class: "fine" },
      [...pages].map(([page, items]) =>
        el("li", {}, el("strong", {}, `«${page}»`), el("span", { class: "muted" }, ` ${items.map((a) => a.type).join(", ")}`)),
      ),
    ),
  );
}

// The assessment of an SA: one row per criterion with its instrument, where it is done, technique and tool.
function assessmentCard(rows) {
  if (!rows.length) return null;
  const cell = (value) => el("td", {}, value ?? el("span", { class: "muted" }, "no consta"));
  return el(
    "section",
    { class: "card" },
    el("div", { class: "card-head" }, el("h2", {}, "Evaluación")),
    el(
      "div",
      { class: "table-wrap" },
      el(
        "table",
        { class: "assessment" },
        el(
          "thead",
          {},
          el(
            "tr",
            {},
            (state.general
              ? ["Criterio", "Lo que produce el alumnado", "Dónde se realiza", "Cómo se recoge la información", "Con qué se valora"]
              : ["Criterio", "Instrumento", "Dónde se realiza", "Técnica", "Herramienta"]
            ).map((h) => el("th", { scope: "col" }, h)),
          ),
        ),
        el(
          "tbody",
          {},
          rows.map((r) => el("tr", {}, el("th", { scope: "row" }, r.criterion ?? "—"), cell(r.instrument), cell(r.where), cell(r.technique), cell(r.tool))),
        ),
      ),
    ),
  );
}

// Advisable, not required: shown apart and never counted among the things to review.
function suggestions(results, details) {
  if (!results.length) return null;
  return el(
    "section",
    { class: "card" },
    el("div", { class: "card-head" }, el("h2", {}, "Sugerencias")),
    results.map((r) => finding(r, details)),
  );
}

function finding(result, details) {
  const kind = result.status.toLowerCase();
  const variant =
    result.rule === "DEC-001" && result.message.includes("competencias clave")
      ? " competencias"
      : result.rule === "TPL-001" && !result.message.includes("sin borrar")
        ? " recomendaciones"
        : result.rule === "SA-010"
          ? /no declara|de otra forma|no se ha comparado: «/.test(result.message) && !/ valora aspectos .*: «/.test(result.message)
            ? " incompleta"
            : `${result.message.includes("no coincide con la oficial") ? " oficial" : ""}${/ valora aspectos .*: «/.test(result.message) ? " ajenos" : ""}`
          : "";
  const texts = state.general ? { ...ADVICE, ...ADVICE_GENERAL } : ADVICE;
  const advice = texts[`${result.rule} ${result.status} ${result.target}`] ?? texts[`${result.rule} ${result.status}${variant}`];
  const code = result.target?.replace(/^(crit|sb):/, "");
  const general = details[code];
  return el(
    "div",
    { class: `finding ${kind}` },
    el("span", { class: "dot", "aria-hidden": "true" }),
    el(
      "div",
      {},
      el("h2", {}, advice?.title ?? (result.status === "UNKNOWN" ? "No se ha podido comprobar" : "Conviene revisarlo")),
      general ? el("p", { class: "muted" }, `${code} · ${general.text}`) : null,
      el("p", { class: "muted" }, advice ? whatFor(result, advice, state.details[code]) : result.message),
      advice ? el("p", {}, el("strong", {}, "Qué hacer: "), advice.todo) : null,
      result.evidence.length
        ? evidenceLine(result)
        : null,
    ),
  );
}

// TPL-001 and CUR-006 already say where in the message; SA-009's evidence is the guide, so it names the pages
// from its message. The other rules list the activities they found.
function evidenceLine(result) {
  if (["TPL-001", "CUR-006"].includes(result.rule)) return null;
  if (result.rule === "SA-009") {
    return el("p", { class: "muted" }, "Páginas: ", result.message.slice(result.message.indexOf(": ") + 2, -1));
  }
  if (result.rule === "SA-010") {
    return el("p", { class: "muted" }, "Página: ", `«${result.evidence[0].page_name}»`);
  }
  return el("p", { class: "muted" }, "Actividades: ", result.evidence.map((e) => `«${e.page_name}»`).join(", "));
}

function whatFor(result, advice, info) {
  if (result.rule === "TERM-001") return `${result.message.split("»:")[0]}». ${advice.what}`;
  // The title already says what is left: the message only adds where.
  if (result.rule === "CUR-006") {
    return `${result.message.replace("La portada no coincide con la fundamentación curricular, que marca", "La fundamentación curricular marca")} ${advice.what}`;
  }
  if (result.rule === "TPL-001" && !result.message.includes("sin borrar")) {
    return `Están en ${result.message.match(/ de (.*) las ve el alumnado/)[1]}. ${advice.what}`;
  }
  if (result.rule === "TPL-001") {
    return `${result.message.replace("Quedan indicaciones de la plantilla sin borrar en", "Están en")} ${advice.what}`;
  }
  if (result.rule === "CUR-002" && info?.subject) {
    return `Es de ${info.subject}, no de la materia y el curso que has indicado.`;
  }
  // The message has the quotes, the criterion that is missing and the tool's name; the title may start like it.
  if (result.rule === "SA-010") {
    const said = result.message.startsWith(advice.title)
      ? result.message.slice(advice.title.length).replace(/^[.:] */, "")
      : result.message;
    return `${said} ${advice.what}`;
  }
  if (["SA-003", "SA-006"].includes(result.rule)) {
    const note = result.message.indexOf(SELF_NOTE);
    if (note >= 0) return `${advice.what} ${result.message.slice(note)}`;
  }
  return advice.what;
}

function fine(passes) {
  const rules = [...new Set(passes.map((r) => r.rule))];
  if (!rules.length) return null;
  const evidence = passes.find((r) => r.rule === "EVD-003")?.evidence ?? [];
  return el(
    "details",
    { class: "card fold" },
    el("summary", {}, icon("pass", 22), "Lo que está bien", el("span", { class: "pill" }, String(rules.length))),
    el(
      "ul",
      { class: "fine" },
      rules.map((rule) =>
        el(
          "li",
          {},
          (state.general ? FINE_GENERAL[rule] : null) ?? FINE[rule] ?? rule,
          rule === "EVD-003" && evidence.length
            ? el("span", { class: "muted" }, ` (${evidence.map((e) => `«${e.page_name}»`).join(", ")})`)
            : null,
        ),
      ),
    ),
  );
}

function actions(report, markdown) {
  const name = (state.file?.name ?? "propuesta").replace(/\.(elpx|zip)$/i, "");
  const print = el("button", { type: "button", class: "primary" }, "Imprimir o guardar en PDF");
  print.addEventListener("click", () => window.print());
  return el(
    "div",
    { class: "report-end" },
    print,
    el(
      "details",
      { class: "technical" },
      el("summary", {}, "Detalles técnicos y descargas"),
      el(
        "dl",
        {},
        el("dt", {}, "Currículo"),
        el("dd", {}, `LOMLOE de Canarias, versión ${report.curriculum.version}`),
        el("dt", {}, "Huella del archivo (SHA-256)"),
        el("dd", { class: "code" }, report.package.sha256),
      ),
      el(
        "ul",
        { class: "rule-list" },
        report.results.map((r) => el("li", {}, el("span", { class: "code" }, `${r.rule} ${r.status}`), ` · ${r.message}`)),
      ),
      el(
        "p",
        { class: "downloads" },
        download("Descargar informe (JSON)", "application/json", `${JSON.stringify(report, null, 2)}\n`, `informe-${name}.json`),
        download("Descargar informe (Markdown)", "text/markdown", markdown, `informe-${name}.md`),
      ),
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

$("another").addEventListener("click", () => {
  ui.result.hidden = true;
  ui.start.hidden = false;
  ui.drop.classList.remove("filled");
  ui.dropTitle.textContent = "Arrastra aquí tu archivo .elpx";
  ui.drop.querySelector(".button").textContent = "Elegir archivo…";
  Object.assign(state, { file: null, bytes: null });
  ui.file.value = "";
  window.scrollTo({ top: 0, behavior: "smooth" });
});

$("change-kind").addEventListener("click", () => {
  ui.result.hidden = true;
  ui.start.hidden = false;
  document.querySelector('input[name="kind"]:checked').focus();
});

$("change-scope").addEventListener("click", () => {
  ui.result.hidden = true;
  ui.start.hidden = false;
  $("scope").open = true;
  ui.scopeAdd.focus();
});

// --- light and dark ---------------------------------------------------------------------------------
// Light unless the person chose dark here; remembered in this browser if storage is allowed.

const THEME_KEY = "elpx-curriculum-check-theme";

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  $("theme").setAttribute("aria-label", theme === "dark" ? "Cambiar a modo claro" : "Cambiar a modo oscuro");
}

try {
  applyTheme(localStorage.getItem(THEME_KEY) === "dark" ? "dark" : "light");
} catch {
  applyTheme("light");
}

$("theme").addEventListener("click", () => {
  const theme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  applyTheme(theme);
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Not remembered: the choice still applies to this page.
  }
});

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
