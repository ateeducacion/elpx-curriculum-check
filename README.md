# ELPX Curriculum Check

[![CI](https://github.com/ateeducacion/elpx-curriculum-check/actions/workflows/ci.yml/badge.svg)](https://github.com/ateeducacion/elpx-curriculum-check/actions/workflows/ci.yml)
[![Web](https://img.shields.io/github/deployments/ateeducacion/elpx-curriculum-check/github-pages?label=web&logo=github)](https://ateeducacion.github.io/elpx-curriculum-check/)
[![Coverage](https://codecov.io/gh/ateeducacion/elpx-curriculum-check/graph/badge.svg)](https://codecov.io/gh/ateeducacion/elpx-curriculum-check)
[![Bun](https://img.shields.io/badge/bun-1.5-14151a?logo=bun&logoColor=white)](package.json)
[![License: AGPL-3.0-or-later](https://img.shields.io/badge/license-AGPL--3.0--or--later-blue)](LICENSE)
![Estado: experimental](https://img.shields.io/badge/estado-experimental-orange)

Proyecto experimental para el análisis y la validación de la alineación curricular de recursos educativos abiertos (REA) y situaciones de aprendizaje (SA) creados con eXeLearning (.elpx), mediante inteligencia artificial y técnicas de verificación formal (Lean y Z3), utilizando el currículo LOMLOE como referencia.

> **Estado: experimental.** Hay una primera versión determinista que comprueba las declaraciones del iDevice `lomloe` contra el currículo fijado; comprueba si hay actividades interactivas visibles, pero no analiza todavía qué actividad trabaja cada criterio. No es una certificación oficial ni sustituye la revisión docente.

## Objetivo

Explorar hasta qué punto es posible comprobar la alineación curricular de un recurso, detectar incoherencias y localizar evidencias concretas en su contenido. Se pretende distinguir lo que puede comprobarse de forma determinista de lo que requiere interpretación semántica o juicio pedagógico.

El proyecto es independiente de eXeLearning y del repositorio del currículo. No requiere modificar ninguno de ellos.

## Entradas y salidas

- Un archivo ELPX de eXeLearning, analizado sin ejecutar su contenido. Si incluye el iDevice `lomloe` (fundamentación curricular), sus selecciones se tratan como declaraciones del autor.
- Una versión fijada del corpus [Currículo LOMLOE de Canarias](https://github.com/ateeducacion/curriculo_lomloe_canarias), con su versión y SHA-256.
- El contexto curricular (etapa, materia, curso y objetivos de cobertura), declarado por el usuario o extraído cuando existan datos suficientes. No se presupone que todo REA deba cubrir todos los criterios de un curso.

La salida prevista es un informe JSON y una representación legible que identifiquen las comprobaciones realizadas, los elementos curriculares, la ubicación de las evidencias, las contradicciones y los casos pendientes de revisión.

## Enfoque

```mermaid
flowchart TD
    A[Archivo ELPX] --> B[Extracción segura de contenido]
    C[Currículo versionado] --> D[Modelo curricular]
    B --> E[Modelo de recurso y evidencias]
    D --> F[Comprobaciones deterministas]
    E --> F
    E --> G[Análisis semántico con IA]
    D --> G
    G --> H[Correspondencias propuestas]
    F --> I[Verificación de restricciones]
    H --> I
    I --> J[Informe y revisión docente]
```

| Capa | Propósito |
| --- | --- |
| TypeScript y JSON Schema | Extracción, normalización, integridad, trazabilidad y cobertura declarada. |
| IA generativa | Proponer correspondencias entre actividades, criterios y saberes, con evidencias localizables. |
| Z3 | Experimentar con restricciones incompatibles, viabilidad y cobertura bajo restricciones. |
| Lean 4 | Experimentar con demostraciones de propiedades generales del modelo y los algoritmos formalizados. |

Lean y Z3 son líneas de experimentación, no requisitos del validador básico. Una prueba formal solo garantiza la propiedad especificada bajo sus supuestos; no demuestra por sí sola la adecuación pedagógica ni la fidelidad normativa de una interpretación. Las comprobaciones de datos finitos deben empezar por soluciones sencillas y exhaustivas.

## Uso

**En la web:** [ateeducacion.github.io/elpx-curriculum-check](https://ateeducacion.github.io/elpx-curriculum-check/). Se arrastra el archivo `.elpx` de una propuesta didáctica (un OA o una SA) y aparece el informe. Antes se puede indicar si es un Objeto de Aprendizaje o una Situación de Aprendizaje (o dejar que el revisor lo detecte) y qué terminología de evaluación usar. El archivo se analiza en el navegador y no se sube a ningún sitio.

**En la línea de órdenes:**

Requiere [Bun](https://bun.sh/) 1.5 o posterior. En ejecución solo depende de [parse5](https://github.com/inikulin/parse5), para leer el HTML.

```bash
bun install --frozen-lockfile
bun src/cli/main.ts recurso.elpx --scope SBIG01 > informe.json
```

La primera vez descarga el currículo fijado en [`sources.json`](sources.json) y comprueba su SHA-256; con `--curriculum curriculo.json` se usa una copia local. Si `sources.json` fija también las rúbricas oficiales, se descargan y comprueban igual, incluso con `--curriculum`: la primera vez hace falta conexión, y sin ella el revisor termina con un error. `--scope` declara la materia y el curso a los que va dirigido el recurso, con el código del currículo (`SBIG01`: Biología y Geología de 1.º de ESO); se repite para un recurso interdisciplinar. Sin `--scope`, las reglas de materia y curso no se aplican: el alcance no se deduce de las declaraciones. `--type oa` o `--type sa` declara si el recurso es un Objeto de Aprendizaje o una Situación de Aprendizaje (con `--includes-evaluation` si el OA incluye evaluación); sin `--type`, el revisor intenta detectarlo y la regla `TIP-001` avisa si no lo consigue. `--glossary canarias|general` elige la terminología de evaluación: por defecto la de Canarias (instrumento, técnica, herramienta) si el archivo usa su currículo, y la general (cada elemento por su función) si no. Con `--format markdown` el informe sale legible para el docente: resumen por estado, lo que hay que corregir primero, las evidencias y las limitaciones. El JSON sigue siendo el formato por defecto. El código de salida es 0 si ninguna regla da FAIL, 1 si alguna lo da y 2 si el paquete no se puede leer, falta un archivo o la orden está mal escrita.

Hoy se aplican (véase [arquitectura](docs/arquitectura.md#qué-está-implementado)):

- cinco reglas a las declaraciones del iDevice `lomloe` (`DEC-003`, `CUR-001`, `CUR-004`, `DEC-001` y `DEC-002`);
- una que busca actividades interactivas visibles para el alumnado (`EVD-003`), que en un OA sustituye `OA-002`;
- dos sobre el alcance declarado (`CUR-002` y `CUR-005`);
- una sobre la tipología OA o SA (`TIP-001`);
- las de cada tipología: `OA-001` a `OA-005` y `SA-001` a `SA-010`;
- `TERM-001`, sobre la terminología de evaluación de Canarias;
- `TPL-001`, que avisa de las indicaciones de la plantilla oficial sin borrar;
- `CUR-006`, que compara el área y el curso de la portada con la fundamentación curricular.

Ninguna regla de tipología da FAIL: como mucho, REVIEW. El informe sigue el esquema [`schemas/report.schema.json`](schemas/report.schema.json). Siguen pendientes `CUR-003` (cobertura) y las reglas semánticas.

Pruebas, sobre el [corpus de pruebas ELPX](https://github.com/ateeducacion/elpx-test-corpus) en la versión fijada (se descarga y verifica igual que el currículo):

```bash
bun run test
```

## Documentación

- [Arquitectura y contrato de validación](docs/arquitectura.md).
- [Marco normativo y consecuencias para las reglas](docs/marco-normativo.md).
- [Plan de trabajo y evaluación experimental](docs/plan.md).
- [Conjunto de evaluación y protocolo de revisión docente](docs/evaluacion.md).
- [Cómo contribuir](CONTRIBUTING.md).
- [Instrucciones para agentes de desarrollo](AGENTS.md).
- [Seguridad y privacidad](SECURITY.md).

## Referencias

- [Formato ELPX de eXeLearning](https://exelearning.github.io/exelearning/elpx-format/).
- [Corpus de pruebas ELPX](https://github.com/ateeducacion/elpx-test-corpus).
- [Currículo LOMLOE de Canarias: modelo de datos](https://github.com/ateeducacion/curriculo_lomloe_canarias/blob/main/docs/modelo.md).
- [Publicaciones del currículo](https://github.com/ateeducacion/curriculo_lomloe_canarias/releases).
- [Debate de origen de la propuesta](https://github.com/ateeducacion/curriculo_lomloe_canarias/issues/29).
- [Lean 4](https://lean-lang.org/) y [How to Prove It with Lean](https://djvelleman.github.io/HTPIwL/).
- [Z3](https://github.com/Z3Prover/z3).

## Licencia

Código y documentación original bajo [GNU AGPL v3.0](LICENSE) o posterior (AGPL-3.0-or-later). Los datos curriculares conservan las condiciones indicadas en su [licencia de datos](https://github.com/ateeducacion/curriculo_lomloe_canarias/blob/main/LICENCIA-DATOS.md), y los REA y demás materiales de terceros conservan sus propias licencias. No se deben redistribuir recursos sin autorización o licencia compatible.
