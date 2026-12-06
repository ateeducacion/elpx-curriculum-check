# Arquitectura y contrato de validación

Propuesta inicial, no especificación implementada.

## Componentes

1. **Lector ELPX:** inspeccionar el ZIP sin ejecutar contenido; extraer jerarquía, páginas, bloques, iDevices, metadatos, texto y referencias a medios según la versión de la especificación. Registrar contenidos no interpretados.
2. **Adaptador curricular:** consumir el JSON de una publicación fijada del [corpus canario](https://github.com/ateeducacion/curriculo_lomloe_canarias), verificar hash e indexar identificadores, tipos, vigencia y relaciones. No alterar la fuente.
3. **Modelo de recurso:** representar unidades, actividades, posibles instrumentos de evaluación y vínculos curriculares con identificadores y referencias de origen. Diferenciar declaraciones del recurso de inferencias del analizador.
4. **Validador determinista:** comprobar integridad, vigencia, coherencia de curso y materia, cobertura del alcance solicitado y existencia de evidencias declaradas.
5. **Adaptador IA opcional:** proponer relaciones semánticas justificadas con fragmentos y localización. Registrar proveedor, modelo, versión, prompt o su huella y parámetros. Validar la salida mediante esquema; no tratarla como hecho verificado.
6. **Experimentos formales:** Z3 para restricciones y búsqueda de contraejemplos; Lean para propiedades del modelo y del algoritmo formalizado. Documentar la distancia entre el modelo formal y el código que se ejecuta.
7. **Informe:** producir resultados reproducibles y auditablemente vinculados a las evidencias y la versión curricular.

## Declaraciones curriculares dentro del ELPX

eXeLearning incluye el iDevice `lomloe` («Fundamentación curricular»), con el que el autor declara los criterios y saberes que trabaja un recurso. Es la fuente principal de **declaraciones del autor**; su ausencia no es un incumplimiento (UNKNOWN o NOT_APPLICABLE según el alcance).

- Se guarda en el `jsonProperties` del iDevice dentro de `content.xml`: `lomloeDataset` (código ISO 3166-2, `ES-CN` para Canarias), `lomloeSelections`, `lomloeDescriptors` y `lomloeSummaryHtml`.
- Cada selección es un saber (`nombre`, `bloque`, `subtitulo1`…`subtitulo3`) o un criterio (`codigoComp`, `codigoCriterio`, `descripcionCriterio`, `competenciasClave` y `partial`). El editor actual ya no guarda niveles de cobertura (`coverage`) ni notas: los elimina al abrir un proyecto antiguo. La única marca del autor es `partial` en los criterios.
- La notación de ES-CN coincide con la del corpus: `codigoCriterio` → `crit:<código>`, `nombre` → `sb:<código>`, `codigoComp` → `ce:<código>`. La materia en un curso es la letra de etapa (`I`, `P`, `S`, `B`) + `codArea` + curso en dos cifras (`S` + `BIG` + `01` → `asig:SBIG01`).
- Las selecciones **copian** textos y descriptores. Hay que tratarlos como una copia que puede haber quedado obsoleta, no como la fuente: los códigos se resuelven siempre contra la versión fijada del corpus.
- `lomloeSummaryHtml` es una vista derivada. Si no coincide con `lomloeSelections`, mandan las selecciones y se informa de la discrepancia.
- El dataset ES-CN de eXeLearning anterior a [exelearning#2875](https://github.com/exelearning/exelearning/pull/2875) tenía códigos de saber mal formados, textos truncados o copiados de otra materia y dos materias ausentes. Los recursos creados con esa versión llevan esos datos copiados: es un caso real de deriva, no una hipótesis.

## Reglas candidatas

| Regla | Comprobación | Límite |
| --- | --- | --- |
| CUR-001 | Identificadores curriculares existentes y vigentes. | Un ID ausente no demuestra falta de alineación semántica. |
| CUR-002 | Compatibilidad entre criterio, materia y curso. | Permitir recursos interdisciplinares si se declaran los ámbitos. |
| CUR-003 | Cobertura de los criterios incluidos en el alcance. | No exigir cobertura del curso entero a un solo REA. |
| EVD-001 | Existencia y localización de evidencias asociadas. | Un enlace a una actividad no prueba suficiencia pedagógica. |
| EVD-002 | Correspondencia semántica entre evidencia y criterio. | Inferencia revisable, no verificación formal del significado. |
| PLAN-001 | Viabilidad de las restricciones temporales explícitas. | No inferir duraciones desconocidas como hechos. |
| CUR-004 | Identificador retirado (`obsoleto`) con o sin `sustituido_por`. | Avisar y proponer el sustituto; no reescribir el recurso. |
| CUR-005 | Materia impartida en el curso declarado (campo `cursos`, Anexo 5 del Decreto 30/2023). | Solo con materia y curso declarados o extraídos con certeza. |
| DEC-001 | El texto y los descriptores copiados en una selección coinciden con los oficiales de la versión fijada. | Una diferencia indica deriva del dataset, no un error pedagógico. |
| DEC-002 | `lomloeSummaryHtml` coincide con `lomloeSelections`. | Mandan las selecciones. |
| DEC-003 | Selecciones bien formadas (tipo y código). | Una selección ilegible es FAIL de formato; las reglas de alineación no la evalúan. |
| EVD-003 | Un recurso que declara criterios tiene alguna actividad interactiva visible para el alumnado. | Retirada en los OA, donde la sustituye `OA-002`; se mantiene en las SA y sin tipología. No dice qué actividad trabaja cada criterio. Nunca FAIL: sin actividades, REVIEW; con iDevices no interpretados, UNKNOWN. |
| TIP-001 | La tipología del recurso (OA o SA) está declarada o se detecta con confianza media o alta. | La detección es heurística (nombres de páginas y bloques, título, número de criterios y materias, herramientas docentes). Nunca FAIL: sin tipología, UNKNOWN, y no se aplican reglas `OA-` ni `SA-`. |
| BC-001 | Los criterios declarados vienen acompañados de algún saber de su bloque competencial. | No es una regla determinista: solo se valora en el prompt, que lleva la explicación del bloque (`scopeNote`) como contexto del criterio. El decreto no lo exige a un REA. |
| OA-001 a OA-005 | En un OA: uno o dos criterios de una materia, actividades que trabajen lo marcado, sin notas al alumnado, «¿Qué he aprendido?» (sugerencia) y justificación. | Solo con tipología OA. Nunca FAIL: como mucho, REVIEW. |
| SA-001 a SA-009 | En una SA: contextualización y reto, producto final, instrumentos declarados, herramienta del profesorado, técnicas, variedad de instrumentos, sin puntuar ni ponderar instrumentos, autoevaluación o metacognición (sugerencia) y aviso si un iDevice es instrumento. | Solo con tipología SA (`SA-003` a `SA-007` y `SA-009` también en un OA con evaluación). Los instrumentos son los que declara la guía, estén o no en el `.elpx`. Nunca FAIL. |
| TERM-001 | El texto no llama «instrumento» a una rúbrica, lista de cotejo, escala de valoración o diana. | Solo con la terminología de Canarias. Búsqueda de expresiones: REVIEW con la cita. |
| CUR-006 | La portada de la plantilla indica las áreas y el curso que marca el iDevice `lomloe`. | Búsqueda de expresiones: REVIEW si falta alguna; NOT_APPLICABLE sin portada o con la de la plantilla sin rellenar. |
| TPL-001 | No quedan indicaciones de la plantilla oficial, y sus «Recomendaciones para el profesorado» están en modo docente. | Todo recurso. Búsqueda de expresiones: REVIEW con las páginas. |

Los códigos son propuestas; se estabilizarán al definir el contrato. La justificación normativa de cada regla está en el [marco normativo](marco-normativo.md).

## Estados del informe

- **PASS:** una propiedad formalizada o determinista ha sido comprobada para la entrada y el alcance indicados.
- **FAIL:** existe una violación demostrable de la regla definida.
- **REVIEW:** hay una inferencia semántica o decisión pedagógica pendiente.
- **UNKNOWN:** faltan datos, el formato no se interpreta completamente o el solver no concluye.
- **SUGGESTION:** una recomendación que no es obligatoria (por ejemplo, la metacognición en `OA-004`). No cuenta entre lo que hay que revisar: la web y el Markdown la muestran aparte, como sugerencia.
- **NOT_APPLICABLE:** la regla no corresponde al alcance seleccionado.

No reducir los estados a una puntuación única de calidad. La falta de datos no equivale automáticamente a incumplimiento.

El informe registrará versión del esquema de informe y del conjunto de reglas, SHA-256 del ELPX y del currículo, versión curricular, alcance, métodos, estados, identificadores, evidencias localizables y limitaciones. Los fragmentos citados deberán minimizarse para no exponer datos personales ni material innecesario.

## Qué está implementado

Versión 0.6 del informe y 0.7 del conjunto de reglas ([#2](https://github.com/ateeducacion/elpx-curriculum-check/issues/2), [#5](https://github.com/ateeducacion/elpx-curriculum-check/issues/5), [#8](https://github.com/ateeducacion/elpx-curriculum-check/issues/8)):

- **Fuentes.** [`sources.json`](../sources.json) fija la URL y el SHA-256 del currículo (v1.1.5) y del corpus de pruebas (v0.4.0). Si los bytes descargados no coinciden, no se usan.
- **Lector** (`elpx.py`). Lee el ZIP en memoria, sin escribir nada en disco. Rechaza rutas fuera del paquete (`UNSAFE_PATH`), declaraciones de entidades XML (`XML_ENTITY`), más de 10 000 entradas o un `content.xml` de más de 64 MiB descomprimido (`PACKAGE_TOO_LARGE`). Abre paquetes envueltos en una carpeta y un único `.elpx` anidado, a un solo nivel. Los códigos de error coinciden con los del corpus. Marca cada iDevice como visible o no para el alumnado con la semántica del exportador de eXeLearning: una página oculta oculta sus subpáginas, salvo la primera, que siempre se ve; los bloques e iDevices con `visibility=false`, `teacherOnly=true` o `visibilityType=teacher` no se ven.
- **Reglas** (`rules.py`), por cada iDevice `lomloe`:
  - `DEC-003`: FAIL si `jsonProperties` no es JSON o una selección no tiene tipo `criterio` o `saber` con su código.
  - `CUR-001`: FAIL si el código no existe en la versión fijada.
  - `CUR-004`: REVIEW si el elemento está retirado, con el sustituto en el mensaje. La v1.1.5 no tiene ningún elemento retirado; la regla se prueba con un currículo sintético.
  - `DEC-001`: FAIL si el texto o los descriptores copiados de un criterio difieren de los oficiales (tras normalizar Unicode y espacios). El mensaje aclara que es deriva del dataset. Si la copia solo tiene siglas de competencias clave (`CCL`, `STEM`…) en lugar de descriptores, lo dice y pide volver a marcar el criterio ([#29](https://github.com/ateeducacion/elpx-curriculum-check/issues/29)): con el editor actual, volver a marcarlo copia los descriptores.
  - `DEC-002`: FAIL si los códigos y la marca `partial` que muestra `lomloeSummaryHtml` no coinciden con `lomloeSelections`.
  - `EVD-003`, por criterio declarado: PASS si el recurso tiene algún iDevice evaluable visible, que se lista como evidencia. Si no lo tiene, UNKNOWN cuando hay iDevices visibles sin interpretar y REVIEW cuando solo hay iDevices no evaluables, porque puede haber tareas dentro de un texto. El ámbito es el recurso entero: el iDevice `lomloe` no enlaza criterios con actividades y suele estar en una página propia.
  - `CUR-002`, por criterio o saber que existe en el currículo: FAIL si su materia y curso (`materia_curso`) no está en el alcance declarado. Un recurso interdisciplinar declara todas sus materias.
- **Tipología** (`--type oa|sa|auto`, `--includes-evaluation`, [#34](https://github.com/ateeducacion/elpx-curriculum-check/issues/34)). El informe guarda `resourceType` con la tipología declarada, la detectada, su confianza y las señales que la apoyan. La declarada manda. La detección cuenta señales. Un título que empieza por «OA» o «SA» (también «SA1:» u «OA2.») da confianza alta. Si no, la diferencia entre señales de OA y de SA da confianza media (2 o más) o baja (1). OA y SA comparten la plantilla oficial («Plantillas y guía de estilo para publicar recursos»: Justificación, bloques de actividades, ¿Qué he aprendido?, Guía didáctica con Fundamentación curricular, Enfoque metodológico, Recursos y Evaluación), así que sus nombres de página no son señales. Es señal de OA una guía didáctica sin evaluación con contenido propio y declarar uno o dos criterios de una materia. Son señales de SA una página o bloque «Evaluación» con contenido propio (no las cajas de la plantilla «borrar antes de publicar» o «Si la propuesta del REA lo requiere…»), apartados de técnicas, herramientas, instrumentos, sesiones o temporalización, 3 o más criterios, criterios de 2 o más materias y una rúbrica o lista de cotejo solo para el profesorado. «Autoevaluación» no cuenta como evaluación. `includesEvaluation` solo vale con OA declarado.
  - `TIP-001`: PASS si la tipología está declarada o se detecta con confianza media o alta; si no, UNKNOWN.
- **Reglas de OA** ([#35](https://github.com/ateeducacion/elpx-curriculum-check/issues/35)). Solo aparecen cuando la tipología es OA (declarada, o detectada con confianza media o alta). En un OA, `OA-002` sustituye a `EVD-003`. Ninguna da FAIL:
  - `OA-001`: REVIEW con más de dos criterios (`OA_MAX_CRITERIA`, orientativo) o con criterios de más de una materia y curso.
  - `OA-002`: PASS si hay actividades (clase `actividad`) visibles, que se listan como evidencia y alimentan «Qué se trabaja y dónde»; UNKNOWN si solo hay iDevices sin interpretar; REVIEW si no hay ninguna. Que cada criterio y saber tenga su actividad lo valora el prompt.
  - `OA-003`: si el OA incluye evaluación (casilla o apartado de evaluación), NOT_APPLICABLE, porque la revisan `SA-003` a `SA-007`. Si no, REVIEW cuando el texto visible para el alumnado habla de «sobre 10», «nota mínima», «puntuación mínima» o «calificación».
  - `OA-004`: PASS con una página «¿Qué he aprendido?» o una autoevaluación visible (`checklist` o `rubric`). Si no, SUGGESTION: la metacognición es recomendable, no obligatoria.
  - `OA-005`: PASS si el texto de la página de justificación tiene qué se aprenderá («aprender…»), a través de qué («a través de», «mediante») y con qué finalidad («finalidad», «con el fin de», «con el objetivo de», «propósito»). Es una búsqueda de expresiones, no una lectura del sentido.
- **Reglas de SA y terminología** ([#36](https://github.com/ateeducacion/elpx-curriculum-check/issues/36)). Con tipología SA se aplican `SA-001` a `SA-008`, y las reglas `OA-` dan NOT_APPLICABLE. En un OA, las `SA-` dan NOT_APPLICABLE salvo `SA-003` a `SA-007` si incluye evaluación. Ninguna da FAIL. Leen el texto visible para el alumnado y el de modo docente, párrafo a párrafo, sin las orientaciones de la plantilla oficial (`template_guidance`): las cajas «borrar antes de publicar», «Si la propuesta del REA lo requiere…», «Ejemplo de redacción», «Ejemplo (borrar)» y «Eliminar o duplicar tantas veces como sea necesario…», los «Escribir aquí…» sin rellenar y los bloques «Recomendaciones para el profesorado». Tampoco las leen las reglas `OA-`, la detección de la tipología ni el prompt. `OA-003` no cuenta «calificación» precedida de «sin», «no» o «ni». Los instrumentos son los que declara el texto con la etiqueta «Instrumento:»; no se deducen del tipo de iDevice, y uno fuera del recurso (exposición, maqueta, cuaderno) cuenta igual. Una etiqueta que nombra un código de criterio lo relaciona con él; si ninguna lo hace, los instrumentos declarados valen para todos.
  - `SA-001` contextualización y reto o pregunta guía; `SA-002` producto final; `SA-003` instrumentos declarados (REVIEW con `target` `herramienta` si solo hay rúbrica o lista de cotejo); `SA-004` herramienta del profesorado (rúbrica, lista de cotejo, escala de valoración o diana, como iDevice en modo docente o nombrada en el texto fuera de una autoevaluación o coevaluación; las visibles para el alumnado no cuentan); `SA-005` técnicas; `SA-006` más de un instrumento distinto (NOT_APPLICABLE si no consta ninguno); `SA-007` sin puntuar ni ponderar instrumentos; `SA-008` autoevaluación, coevaluación o metacognición, que si falta es SUGGESTION, no REVIEW; `SA-009` REVIEW si la guía declara como instrumento un iDevice (la etiqueta «Instrumento:» nombra una página con actividades), porque suelen ser formativos y el instrumento decide la calificación. Solo la heteroevaluación sirve para calificar: la autoevaluación y la coevaluación no cuentan como instrumentos en `SA-003` ni en `SA-006`.
  - `TERM-001`, solo con la terminología de Canarias: REVIEW, con la cita, si «instrumento(s) de evaluación» o «Instrumento:» va seguido, en unas 8 palabras de la misma frase (cortan «·», «;» y «.») y sin «herramienta» ni «técnica» por medio, de una rúbrica, lista de cotejo, escala de valoración o diana.
  - **Marco terminológico** ([#38](https://github.com/ateeducacion/elpx-curriculum-check/issues/38)). El informe lleva `glossary`: `canarias` (por defecto si las declaraciones usan el currículo `ES-CN` o no hay declaraciones) o `general`. Con `general`, `TERM-001` es NOT_APPLICABLE, los mensajes de `SA-003` a `SA-007` nombran cada elemento por su función (lo que produce el alumnado, cómo se recoge la información, con qué se valora el logro), el prompt cambia las reglas 11 y 12 y la tabla «Evaluación», y no cita las Instrucciones de evaluación de Canarias. El selector de la web y `--glossary` lo eligen.
  - El informe guarda `assessment`: una fila por criterio con instrumento, dónde se realiza (fuera del recurso, iDevice de una página o tarea descrita en un texto), técnica y herramienta; `null` es «no consta». La web y el Markdown lo muestran en la tarjeta «Evaluación».
- **Restos de la plantilla** ([#53](https://github.com/ateeducacion/elpx-curriculum-check/issues/53)). `TPL-001`, para todo recurso, da REVIEW si quedan indicaciones de la plantilla oficial, visibles o en modo docente: las cajas que reconoce `template_guidance` («borrar antes de publicar», «(borrar)», «Ejemplo de redacción», «Eliminar o duplicar…», «Escribir aquí…»), los títulos de bloque sin cambiar («Título de la actividad», «Título de la caja de información») y los campos de la portada sin rellenar («Área, materia o ámbito», «Nivel/Ciclo/Curso y Etapa»). Las «Recomendaciones para el profesorado» no se borran: solo da REVIEW si las ve el alumnado, para que se pasen a modo docente. Si una de ellas lleva dentro una indicación («Indicación para la mentoría (borrar antes de publicar)»), se señala la indicación. Nunca da FAIL.
- **Portada** ([#54](https://github.com/ateeducacion/elpx-curriculum-check/issues/54)). `CUR-006` lee la página «Portada» de la plantilla y comprueba que nombra cada área declarada (sus dos primeras palabras significativas: «Conocimiento del Medio», «Lengua Castellana»), la etapa (EI o Infantil, EP, E.P. o Primaria, ESO, Bachillerato) y el curso («6.º», «sexto»). En Primaria e Infantil vale el ciclo que lo contiene: «3.er ciclo» de Primaria para 5.º y 6.º, «2.º ciclo» o «segundo ciclo» de Infantil para 3 a 5 años. Da REVIEW si falta algo, PASS si está todo, NOT_APPLICABLE sin criterios declarados, sin página «Portada» o con los textos de la plantilla sin rellenar (lo avisa `TPL-001`), y UNKNOWN si la portada no tiene texto. No reconoce abreviaturas del área (CMNSC).
- **Alcance** (`--scope`, repetible). Materias y cursos a los que va dirigido el recurso, con la notación del currículo (`SBIG01` o `asig:SBIG01`). No se deduce de las declaraciones, porque entonces `CUR-002` siempre daría PASS. Por cada uno:
  - `CUR-005`: FAIL si la materia no se imparte en ese curso, con los cursos en que sí se imparte (Biología y Geología, `SBIG02`, solo está en 1.º, 3.º y 4.º de ESO), o si el código no existe.
- **Estados especiales.** Sin `--scope`, `CUR-002` y `CUR-005` dan NOT_APPLICABLE una vez para el recurso. Sin iDevice `lomloe`, las demás reglas dan NOT_APPLICABLE; `CUR-005` se comprueba igualmente si hay alcance. Con un dataset distinto de `ES-CN`, las reglas de ese iDevice dan UNKNOWN. Una declaración vacía da NOT_APPLICABLE salvo en `DEC-002`.
- **Informe.** Incluye `reportVersion`, `rulesetVersion`, el SHA-256 del paquete, la versión y el SHA-256 del currículo, el alcance (`scope`), las declaraciones normalizadas y los resultados (`rule`, `status`, `target`, `message`, `location` con página, bloque e iDevice, y `evidence`, con las localizaciones que apoyan el resultado), además de las limitaciones. El contrato está en [`schemas/report.schema.json`](../schemas/report.schema.json) ([#10](https://github.com/ateeducacion/elpx-curriculum-check/issues/10)), junto con el error de lectura (`{"error": {"code", "message"}}`). No admite campos fuera del esquema: un campo nuevo obliga a cambiar el esquema y la versión del informe. Los tests validan contra él la salida de todos los casos del corpus.
- **Informe legible** (`--format markdown`, [#12](https://github.com/ateeducacion/elpx-curriculum-check/issues/12)). Se genera a partir del informe JSON sin repetir ninguna comprobación, así que no puede contradecirlo. Ordena los resultados por estado (para corregir, para revisar, sin datos suficientes, correctos y no aplicables). Los nombres de página y los códigos vienen del ELPX: se escapan el HTML y la sintaxis Markdown, y se cortan las URL, para que un recurso no pueda inyectar enlaces, imágenes ni HTML en el informe.
- **Web** ([#16](https://github.com/ateeducacion/elpx-curriculum-check/issues/16)). Ejecuta este mismo paquete en el navegador con [Pyodide](https://pyodide.org/), así que da los mismos resultados que la CLI. Pyodide, el currículo y el proyecto de ejemplo se fijan en `sources.json` y se comprueban por SHA-256 al construir la web (`python -m elpx_curriculum_check.site`). La página solo se conecta a su propio origen y pinta el informe como texto, nunca como HTML. El selector de alcance solo ofrece materias y cursos que existen, así que en la web `CUR-005` no puede fallar. Se publica en GitHub Pages con cada push a `main`.
- **Prompt para una segunda opinión** ([#20](https://github.com/ateeducacion/elpx-curriculum-check/issues/20)). `prompt.py` prepara un texto que el docente puede pegar en la IA que elija. Contiene:
  - el texto oficial de cada criterio declarado, con su competencia específica y sus descriptores, sacado del currículo fijado y no de la copia del proyecto;
  - el texto que ve el alumnado, página a página, recortado si es muy largo;
  - las normas de la etapa, con su fuente oficial en el BOE o el BOC: la LOE consolidada con la LOMLOE, el real decreto de enseñanzas mínimas, el decreto canario de currículo y la orden de evaluación. Las estatales llevan además su texto en Markdown en [legalize-es](https://github.com/legalize-dev/legalize-es);
  - enlaces a [normativa_educativa_canaria](https://github.com/ateeducacion/normativa_educativa_canaria) y a [curriculo_lomloe_canarias](https://github.com/ateeducacion/curriculo_lomloe_canarias);
  - reglas estrictas para la respuesta: marcar ✅ sí, 🟡 parcial, ❌ no o ⬜ sin evidencia; dar cita literal y página; fundamentar en la norma sin inventar artículos; y separar el texto literal de la interpretación.

  Si el proyecto no declara ningún criterio pero hay materia en el alcance, el prompt lleva todos los criterios de esa materia y curso (cada competencia específica una sola vez) y pide a la IA que diga cuáles trabaja el recurso y cuáles convendría marcar en el iDevice «Fundamentación curricular». Sin criterios declarados ni materia no hay prompt: la web pide elegir la materia.


  **Por tipología** ([#37](https://github.com/ateeducacion/elpx-curriculum-check/issues/37)). `build()` monta `ROLE` + la tarea del tipo (`TASK_OA`, `TASK_SA` o la genérica si no hay tipología) + `RULES_COMMON` (1 a 8) + las reglas del tipo (`RULES_OA` o `RULES_SA`, 9 y 10) + `RULES_ASSESSMENT` (11 a 14: instrumento, técnica y herramienta; instrumentos tomados de lo declarado, «no consta» si no constan; sin puntuar ni ponderar; la autoevaluación y la coevaluación no son evidencias para calificar) en una SA o en un OA con evaluación + currículo + normativa + corpus + respuesta (con la tabla «Evaluación» si hay evaluación) + contenido. Cada criterio lleva la explicación de su bloque competencial (`scopeNote`), como contexto y no como referente. La marca «Parcial» no aparece en un OA. El contenido en modo docente va en un segundo bloque cercado (`<<<INICIO DE LA GUÍA DOCENTE>>>`), y ninguna de las dos parejas de marcas puede aparecer dentro del texto.

  El contenido del recurso va entre marcas que el propio recurso no puede contener, con el aviso de que no son instrucciones. Ni la web ni la CLI llaman a ninguna IA. La respuesta es una opinión: no cuenta como evidencia ni cambia el estado de ninguna regla.

Cada caso `lomloe` del corpus tiene en los tests el conjunto exacto de FAIL que debe producir. `valid/lomloe-with-quiz` (corpus v0.4.0) da PASS en `EVD-003` con el cuestionario de una página hermana como evidencia.

### Tipos de iDevice para `EVD-003`

Clasificación a partir de la categoría del `config.xml` de cada iDevice en eXeLearning y de su visibilidad docente (`teacher_only`). Es una decisión pedagógica revisable; está en `ACTIVIDAD`, `TOOL_OR_SELF`, `SEGUIMIENTO` e `INFORMATIVO` de `rules.py` (`activity_kind(idevice)`).

| Clase | iDevices |
| --- | --- |
| `actividad` | «Assessment and tracking» salvo `checklist`, `rubric` y `progress-report`; «Games»; «Interactive activities» salvo `beforeafter` y `flipcards`; `mathematicaloperations` y `mathproblems`. |
| `autoevaluacion` | `checklist` y `rubric` visibles para el alumnado (`teacher_only=False`). |
| `herramienta` | `checklist` y `rubric` solo en modo docente (`teacher_only=True`). |
| `seguimiento` | `progress-report`. |
| `informativo` | «Information and presentation» salvo `casestudy`; `3dmol`, `periodic-table`, `electrical-circuits` y `beforeafter`. |
| `sin_interpretar` | `flipcards` (puede usarse para estudiar o como prueba), `casestudy` (puede incluir actividades), `geogebra-activity` (puede puntuar o no) y cualquier tipo desconocido. |

Un juego cifrado (por ejemplo, `quick-questions`) cuenta como `actividad`: para saber si existe no hace falta leer su contenido. `EVD-003` (en una SA o sin tipología) y `OA-002` (en un OA) dan PASS solo con la clase `actividad`; con solo `autoevaluacion` o `herramienta` dan REVIEW. En un OA sin evaluación, esas actividades son «actividades interactivas con retroalimentación», nunca «actividades evaluables».

## Límites formales

Z3 puede comprobar si existe una asignación compatible con restricciones expresadas, o si son incompatibles. Lean puede verificar demostraciones de teoremas dentro de un modelo formal. Ninguno puede establecer directamente que un texto o actividad se ajusta al significado de un criterio curricular. La validez del modelo, la extracción y la interpretación deben evaluarse de manera independiente.
