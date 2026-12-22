# Plan de trabajo

El objetivo es una prueba de concepto local, reproducible y pequeña antes de integrar herramientas complejas.

## Fases

- [ ] **Fase 1: fuentes y corpus de evaluación.** Fijar versiones ELPX y currículo; conseguir muestras sintéticas o autorizadas de REA y SA con casos positivos, negativos y ambiguos. Definir el protocolo de revisión docente.
- [ ] **Fase 2: extracción segura.** Implementar lector ELPX y adaptador curricular, con CLI mínima, fixtures y tests de seguridad. Registrar formatos y elementos no soportados. *Primera versión hecha ([#2](https://github.com/ateeducacion/elpx-curriculum-check/issues/2)): lector seguro con visibilidad para el alumnado, adaptador del currículo fijado, cinco reglas sobre las declaraciones `lomloe` y `EVD-003` ([#5](https://github.com/ateeducacion/elpx-curriculum-check/issues/5)). La extracción del texto queda para la fase 4, que es la que la necesita (`EVD-002`).*
- [ ] **Fase 3: validación determinista.** Definir esquemas JSON y reglas, alcance de cobertura explícito e informe con evidencias. Configurar CI con pruebas y sin credenciales. *Hechos la CI y el alcance explícito con `CUR-002` y `CUR-005` ([#8](https://github.com/ateeducacion/elpx-curriculum-check/issues/8)). Hecho también el JSON Schema del informe ([#10](https://github.com/ateeducacion/elpx-curriculum-check/issues/10)). Hecho también el informe legible en Markdown ([#12](https://github.com/ateeducacion/elpx-curriculum-check/issues/12)). Falta `CUR-003` (cobertura). Hechas también la tipología OA o SA y sus reglas, el marco terminológico de evaluación y el prompt por tipología (épica [#26](https://github.com/ateeducacion/elpx-curriculum-check/issues/26)); los casos de prueba de OA y SA están en el corpus desde la v0.5.0 ([#39](https://github.com/ateeducacion/elpx-curriculum-check/issues/39)).*
- [ ] **Fase 4: análisis semántico.** Añadir adaptador opcional para LLM, con citas localizables, abstención y revisión humana; permitir ejecución local o simulada en tests.
- [ ] **Fase 5: Z3.** Probar restricciones de cobertura y planificación cuando existan alternativas o decisiones desconocidas. Comparar con algoritmos sencillos.
- [ ] **Fase 6: Lean.** Formalizar una propiedad no trivial (por ejemplo, conservación de cobertura al combinar recursos bajo supuestos explícitos) y verificar la prueba sin sorry. Documentar cómo se relaciona con el algoritmo real.
- [ ] **Fase 7: evaluación.** Comparar validación determinista, IA y enfoques híbridos; decidir qué técnicas conservar y qué dejar como experimentos.

## Fase 1 en detalle

**Alcance inicial:** ESO (Decreto 30/2023), Biología y Geología y Matemáticas de 1.º, con el corpus curricular v1.1.5. Basta para ejercitar todas las reglas candidatas. Infantil y Primaria quedan fuera hasta tener resultados (véase el [marco normativo](marco-normativo.md)).

**Dos conjuntos de datos, separados por su función:**

| Conjunto | Dónde | Qué prueba |
| --- | --- | --- |
| Casos de formato | [elpx-test-corpus](https://github.com/ateeducacion/elpx-test-corpus), v0.5.0 fijada en `sources.json` | El lector: paquetes válidos, defectuosos y en los límites, con resultados esperados. Los casos `lomloe` cubren las declaraciones del iDevice: válidas, interdisciplinares, visibles solo para el profesorado, junto a un cuestionario en otra página, con código inexistente, texto obsoleto, resumen discrepante, selecciones mal formadas y vacías, más pares que cambian la marca `partial` o eliminan un criterio. |
| Conjunto de evaluación | Este repositorio | La alineación: cada recurso con etiquetas docentes (criterios trabajados, evidencia localizada, estado esperado por regla). Referencia los ELPX por SHA-256 y no copia material sin licencia compatible. |

**Negativos por mutación.** Igual que los pares del corpus: partir de un recurso bien alineado y aplicar un único cambio conocido (criterio de otro curso, materia no impartida en el curso, actividad evaluable eliminada, texto copiado desactualizado, `pp_category` que contradice la declaración). Cada mutación sabe qué regla debe saltar y con qué estado.

El conjunto de evaluación se sigue en [#3](https://github.com/ateeducacion/elpx-curriculum-check/issues/3). Ya están el [protocolo de revisión docente](evaluacion.md), el formato de las etiquetas y diez negativos por mutación; faltan los recursos reales etiquetados por docentes.

**Recursos reales.** Las situaciones de aprendizaje publicadas por la Consejería incluyen su fundamentación curricular y serían una buena referencia. Antes de incorporar ninguna hay que comprobar su licencia; si no permite redistribuir, solo se guarda el hash y las etiquetas.

## Evaluación

Utilizar un conjunto de casos revisado por docentes, incluyendo referencias obsoletas, cursos incorrectos, metadatos engañosos, criterios sin evidencias, recursos parciales válidos y contenidos multimedia no interpretados.

Comparar tres fuentes por separado: la declaración del autor (iDevice `lomloe`), la propuesta de la IA y la etiqueta docente. El acuerdo entre la declaración y la IA es en sí un resultado: dice si la IA sirve para revisar declaraciones o solo para proponer las que faltan.

Medir precisión y exhaustividad por tipo de regla, falsos positivos y negativos, abstenciones, acuerdo entre revisores, reproducibilidad, tiempo de ejecución y coste si se utilizan servicios de IA. Mantener separados los datos usados para ajustar prompts y los reservados para evaluación. Publicar las limitaciones y los resultados negativos.

## Organización prevista

```text
src/core/                   # núcleo: lector, currículo, reglas e informes
src/cli/                    # línea de comandos
src/web/                    # el núcleo en el navegador
web/                        # página
schemas/                    # contratos de datos e informes
tests/                      # pruebas y fixtures sintéticos
examples/                   # ejemplos autorizados
experiments/lean/           # demostraciones independientes
experiments/z3/             # modelos y restricciones
docs/                       # metodología y decisiones
```

Esta estructura es orientativa. Crear los directorios y dependencias cuando se implemente cada fase, no como carpetas vacías.
