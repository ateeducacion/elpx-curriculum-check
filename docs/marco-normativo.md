# Marco normativo y consecuencias para las reglas

Lectura de trabajo de las normas que afectan al experimento, no una interpretación oficial. Las citas remiten al texto publicado; ante cualquier duda prevalece el BOE o el BOC.

## Normas de referencia

| Norma | Alcance | Uso en el proyecto |
| --- | --- | --- |
| Ley Orgánica 3/2020 (LOMLOE) | Marco general | Define el modelo competencial. |
| Real Decreto 217/2022 (ESO), 157/2022 (Primaria), 243/2022 (Bachillerato) | Enseñanzas mínimas estatales | Definiciones de los elementos curriculares (art. 2 del RD 217/2022). |
| Decreto 30/2023 (BOC n.º 58, 23-03-2023) | Currículo de ESO y Bachillerato en Canarias | Competencias, criterios, saberes, bloques competenciales; Anexo 4 (situaciones de aprendizaje) y Anexo 5 (horario). |
| Decreto 211/2022 | Currículo de Primaria en Canarias | Fuera del alcance inicial. |
| Decreto 196/2022 | Currículo de Infantil en Canarias | Fuera del alcance inicial. |
| Orden de 31 de mayo de 2023 (BOC n.º 110) | Evaluación y promoción en Canarias | Referentes de la evaluación. |
| [Instrucciones de la Dirección General de Ordenación de las Enseñanzas, Inclusión e Innovación para la evaluación y calificación del alumnado a partir del curso 2026/2027](https://www.gobiernodecanarias.org/cmsgob1/export/sites/educacion/web/_galerias/descargas/normativa-internas/20261006-instrucciones-evaluacion-calificacion-lomloe-26-27.pdf) (06/10/2026) | Evaluación y calificación en Canarias | Tríada instrumento, técnica y herramienta; sin puntuar ni ponderar instrumentos; rúbricas LOMLOE Canarias. |

Los textos curriculares proceden del corpus [Currículo LOMLOE de Canarias](https://github.com/ateeducacion/curriculo_lomloe_canarias), en una versión fijada. Las disposiciones normativas no son objeto de propiedad intelectual (art. 13 del TRLPI); la estructura y las correcciones del corpus se distribuyen con CC BY 4.0.

## Qué se deduce para el validador

1. **Los criterios de evaluación son el referente.** El RD 217/2022 (art. 2.d) los define como los referentes del nivel de desempeño esperado, y la Orden de 31 de mayo de 2023 los fija, junto con el Perfil de salida, como referentes de la evaluación. El informe se organiza por criterios. Los saberes básicos (art. 2.e) son lo necesario para adquirir las competencias, no un referente de evaluación.
2. **La programación se estructura en situaciones de aprendizaje con los criterios como referencia** (Decreto 30/2023, apartados 6 y 7 del artículo dedicado al currículo). Esto justifica pedir que cada criterio declarado tenga alguna actividad localizable, pero no exige una forma concreta de SA.
3. **El Anexo 4 «no presenta carácter prescriptivo»** (apartado 8). Sus orientaciones (retos o proyectos, agrupamientos variados, recursos auténticos, DUA, contextos reales) **nunca producen FAIL**: como máximo, REVIEW con la cita del anexo.
4. **La materia debe impartirse en el curso declarado.** El Anexo 5 fija el horario por curso (por ejemplo, Física y Química no tiene horas en 1.º ESO). El corpus curricular lo refleja en el campo `cursos` de cada materia, que es la fuente que usa la regla.
5. **Los bloques competenciales integran los elementos.** En el currículo canario cada criterio pertenece a un bloque competencial, que relaciona competencias, criterios, descriptores y saberes. Seleccionar criterios sin ninguno de los saberes de su bloque es una señal para revisar, no un error.
6. **Los descriptores operativos son datos del currículo.** Si un recurso copia los descriptores de un criterio, deben coincidir con los oficiales; esta sí es una comprobación determinista.
7. **El Perfil de salida se evalúa al final de la enseñanza básica.** En Infantil no hay descriptores por criterio: es otro motivo para dejar Infantil fuera del alcance inicial.

De las Instrucciones de evaluación y calificación 2026/2027 se toma lo siguiente (entre paréntesis, la instrucción y el apartado):

8. **Los criterios de evaluación siguen siendo el referente** (Primera, 1). Se evalúa y se califica por criterios, no por actividades ni por instrumentos. La puntuación automática de un iDevice no es la calificación de un criterio.
9. **No se puntúan ni se ponderan los instrumentos** (Segunda, 10). Un porcentaje o una puntuación asignados a un instrumento es una señal para revisar (`SA-007`, y la regla 13 del prompt con la terminología de Canarias; el prompt general no la incluye).
10. **Sin calificadores numéricos en Infantil, Primaria y ESO** (Segunda, 6). Las notas «sobre 10» o las puntuaciones mínimas dirigidas al alumnado en un OA son una señal para revisar (`OA-003`), no un incumplimiento demostrado.
11. **Las rúbricas LOMLOE Canarias son la herramienta de referencia** (Segunda, 2). El profesorado puede concretarlas en otra rúbrica, una lista de cotejo o una escala (Segunda, 7). Mencionarlas cuenta como herramienta de evaluación (`SA-004`).
12. **La calificación se basa en la heteroevaluación.** La autoevaluación y la coevaluación aportan información al alumnado y al profesorado, pero no se toman en cuenta para calificar, salvo que el propio criterio de evaluación lo contemple (por ejemplo, reflexionar sobre el propio aprendizaje o valorar el trabajo propio y el de los compañeros). La calificación se basa en la evaluación del profesorado, individual o grupal. Las reglas deterministas no distinguen esa excepción y se quedan en lo conservador: por eso una rúbrica visible para el alumnado no cuenta como herramienta (`SA-004`), la autoevaluación y la coevaluación no cuentan como instrumentos (`SA-003`, `SA-006`). Si el recurso las tiene, el mensaje de `SA-003` y `SA-006` avisa de la excepción para que la revise una persona, y el prompt lo recuerda.
13. **La metacognición es obligatoria en los REA de este proyecto.** Es una decisión pedagógica acordada en el issue #73, no una obligación legal general. El software solo puede identificar indicios visibles: `OA-004` y `SA-008` dan REVIEW si no se identifica un momento visible de reflexión sobre el propio aprendizaje, nunca FAIL, y el mensaje pide revisión docente en vez de afirmar que no existe. Una autoevaluación o una coevaluación solo cuentan si invitan de verdad a reflexionar sobre el aprendizaje; una rúbrica, una lista de cotejo o un cuestionario de comprobación de conocimientos no bastan, ni tampoco una mera mención de la metacognición o un texto curricular. Basta una por propuesta didáctica, no una por bloque.
14. **Una herramienta solo califica lo que describe el criterio.** «Los criterios de calificación no podrán contemplar aspectos no descritos en los criterios de evaluación (puntualidad, asistencia, trabajo diario, actitud, tarea…)» (Instrucciones 2026/2027, Segunda, 4). `SA-010` señala esos aspectos, con la cita, si no aparecen en el texto del criterio ni en su rúbrica oficial. El profesorado puede concretar las rúbricas LOMLOE Canarias en sus propias rúbricas, listas de cotejo o escalas (Segunda, 7): una herramienta propia no es un error, y el REVIEW solo pide comprobar que cada fila valora el criterio. PASS se reserva para la rúbrica oficial. Nunca da FAIL, porque los aspectos se buscan por familias de palabras y no por su significado. Los cuatro niveles de la rúbrica, aunque se numeren del 1 al 4, no son una ponderación.

## Objeto de Aprendizaje, Situación de Aprendizaje y tríada de evaluación

Definiciones operativas para el revisor, no definiciones normativas:

- **Objeto de Aprendizaje (OA).** Unidad mínima de una propuesta didáctica, que trabaja uno o dos criterios de una materia. Por norma general no incluye evaluación: la evaluación corresponde a la SA en la que el profesorado lo integre. Lo que siempre debe acreditar es que cada criterio y cada saber marcado se trabaja con al menos una actividad. Sus iDevices son «actividades interactivas con retroalimentación», no «actividades evaluables». La marca «Parcial» no se pide ni se interpreta en un OA.
- **Situación de Aprendizaje (SA).** Secuencia completa, con contextualización, reto o pregunta guía y producto final, y con la evaluación de los criterios seleccionados.
- **Tríada de evaluación**, con la terminología de Canarias:
  - el **instrumento** es lo que produce el alumnado y aporta las evidencias: una exposición, una maqueta, un cuaderno, un cuestionario;
  - la **técnica** es cómo recoge la información el profesorado: análisis de producciones, observación sistemática, encuesta o entrevista;
  - la **herramienta** es con qué valora el logro: rúbrica, lista de cotejo, escala de valoración o diana.

  Por eso una rúbrica nunca es un instrumento (`TERM-001`). Fuera de Canarias es habitual llamar instrumento a la rúbrica: con el marco terminológico general, el revisor nombra cada elemento por su función y no aplica `TERM-001`.
- **Los instrumentos los declara la guía didáctica**, estén o no en el archivo `.elpx`. Una exposición oral o una maqueta cuentan igual que un iDevice. Un iDevice es instrumento solo si la guía lo relaciona con un criterio; el revisor no lo deduce de su tipo. Si no consta, el informe dice «no consta».
- **La explicación del bloque competencial** (`scopeNote`) ayuda a dar sentido al criterio y a relacionarlo con sus saberes, pero nunca sustituye al criterio como referente.

## Límites

- Un recurso educativo abierto no es una programación didáctica: no se le exige cubrir una materia ni un curso completos (véase `CUR-003` en [arquitectura](arquitectura.md)).
- Que una actividad esté vinculada a un criterio no prueba que lo evalúe con suficiencia; eso queda para la revisión docente.
- Las instrucciones de la Consejería sobre el contenido de las programaciones didácticas pueden concretar estas ideas. No se han incorporado todavía.
- De las Instrucciones de evaluación y calificación 2026/2027 solo se recoge lo que afecta a las reglas. El punto 12 no cita un apartado: que la calificación se base en la heteroevaluación es un criterio acordado en la épica [#26](https://github.com/ateeducacion/elpx-curriculum-check/issues/26) y en el [#72](https://github.com/ateeducacion/elpx-curriculum-check/issues/72); las Instrucciones solo dicen que las rúbricas favorecen la autoevaluación y la coevaluación (Tercera, 3).
- La tipología OA o SA se declara o se detecta con señales heurísticas (`TIP-001`). La detección puede equivocarse, y la tipología declarada siempre manda.
