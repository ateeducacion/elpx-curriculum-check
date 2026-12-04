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

Los textos curriculares proceden del corpus [Currículo LOMLOE de Canarias](https://github.com/ateeducacion/curriculo_lomloe_canarias), en una versión fijada. Las disposiciones normativas no son objeto de propiedad intelectual (art. 13 del TRLPI); la estructura y las correcciones del corpus se distribuyen con CC BY 4.0.

## Qué se deduce para el validador

1. **Los criterios de evaluación son el referente.** El RD 217/2022 (art. 2.d) los define como los referentes del nivel de desempeño esperado, y la Orden de 31 de mayo de 2023 los fija, junto con el Perfil de salida, como referentes de la evaluación. El informe se organiza por criterios. Los saberes básicos (art. 2.e) son lo necesario para adquirir las competencias, no un referente de evaluación.
2. **La programación se estructura en situaciones de aprendizaje con los criterios como referencia** (Decreto 30/2023, apartados 6 y 7 del artículo dedicado al currículo). Esto justifica pedir que cada criterio declarado tenga alguna actividad localizable, pero no exige una forma concreta de SA.
3. **El Anexo 4 «no presenta carácter prescriptivo»** (apartado 8). Sus orientaciones (retos o proyectos, agrupamientos variados, recursos auténticos, DUA, contextos reales) **nunca producen FAIL**: como máximo, REVIEW con la cita del anexo.
4. **La materia debe impartirse en el curso declarado.** El Anexo 5 fija el horario por curso (por ejemplo, Física y Química no tiene horas en 1.º ESO). El corpus curricular lo refleja en el campo `cursos` de cada materia, que es la fuente que usa la regla.
5. **Los bloques competenciales integran los elementos.** En el currículo canario cada criterio pertenece a un bloque competencial, que relaciona competencias, criterios, descriptores y saberes. Seleccionar criterios sin ninguno de los saberes de su bloque es una señal para revisar, no un error.
6. **Los descriptores operativos son datos del currículo.** Si un recurso copia los descriptores de un criterio, deben coincidir con los oficiales; esta sí es una comprobación determinista.
7. **El Perfil de salida se evalúa al final de la enseñanza básica.** En Infantil no hay descriptores por criterio: es otro motivo para dejar Infantil fuera del alcance inicial.

## Límites

- Un recurso educativo abierto no es una programación didáctica: no se le exige cubrir una materia ni un curso completos (véase `CUR-003` en [arquitectura](arquitectura.md)).
- Que una actividad esté vinculada a un criterio no prueba que lo evalúe con suficiencia; eso queda para la revisión docente.
- Las instrucciones de la Consejería sobre el contenido de las programaciones didácticas pueden concretar estas ideas. No se han incorporado todavía.
