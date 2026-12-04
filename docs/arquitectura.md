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
| DEC-003 | Selecciones bien formadas (tipo, código, materia). | Una selección ilegible es UNKNOWN, no FAIL de alineación. |
| EVD-003 | Un criterio declarado tiene alguna actividad evaluable localizable. | Juegos cifrados, vídeos o iDevices no interpretados dan UNKNOWN. |
| BC-001 | Los criterios declarados vienen acompañados de algún saber de su bloque competencial. | REVIEW; el decreto no lo exige a un REA. |
| SA-001 | Rasgos orientativos del Anexo 4 (reto o proyecto, agrupamientos, producto, recursos auténticos). | Anexo no prescriptivo: nunca FAIL. |

Los códigos son propuestas; se estabilizarán al definir el contrato. La justificación normativa de cada regla está en el [marco normativo](marco-normativo.md).

## Estados del informe

- **PASS:** una propiedad formalizada o determinista ha sido comprobada para la entrada y el alcance indicados.
- **FAIL:** existe una violación demostrable de la regla definida.
- **REVIEW:** hay una inferencia semántica o decisión pedagógica pendiente.
- **UNKNOWN:** faltan datos, el formato no se interpreta completamente o el solver no concluye.
- **NOT_APPLICABLE:** la regla no corresponde al alcance seleccionado.

No reducir los estados a una puntuación única de calidad. La falta de datos no equivale automáticamente a incumplimiento.

El informe registrará versión del esquema de informe y del conjunto de reglas, SHA-256 del ELPX y del currículo, versión curricular, alcance, métodos, estados, identificadores, evidencias localizables y limitaciones. Los fragmentos citados deberán minimizarse para no exponer datos personales ni material innecesario.

## Límites formales

Z3 puede comprobar si existe una asignación compatible con restricciones expresadas, o si son incompatibles. Lean puede verificar demostraciones de teoremas dentro de un modelo formal. Ninguno puede establecer directamente que un texto o actividad se ajusta al significado de un criterio curricular. La validez del modelo, la extracción y la interpretación deben evaluarse de manera independiente.
