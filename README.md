# ELPX Curriculum Check

Proyecto experimental para el análisis y la validación de la alineación curricular de recursos educativos abiertos (REA) y situaciones de aprendizaje (SA) creados con eXeLearning (.elpx), mediante inteligencia artificial y técnicas de verificación formal (Lean y Z3), utilizando el currículo LOMLOE como referencia.

> **Estado: fase de diseño.** No existe todavía un validador operativo. No es una certificación oficial ni sustituye la revisión docente.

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
| Python y JSON Schema | Extracción, normalización, integridad, trazabilidad y cobertura declarada. |
| IA generativa | Proponer correspondencias entre actividades, criterios y saberes, con evidencias localizables. |
| Z3 | Experimentar con restricciones incompatibles, viabilidad y cobertura bajo restricciones. |
| Lean 4 | Experimentar con demostraciones de propiedades generales del modelo y los algoritmos formalizados. |

Lean y Z3 son líneas de experimentación, no requisitos del validador básico. Una prueba formal solo garantiza la propiedad especificada bajo sus supuestos; no demuestra por sí sola la adecuación pedagógica ni la fidelidad normativa de una interpretación. Las comprobaciones de datos finitos deben empezar por soluciones sencillas y exhaustivas.

## Interfaz prevista

Ejemplo de uso futuro (aún no implementado):

```bash
elpx-curriculum-check recurso.elpx \
    --curriculum curriculo.json \
    --subject asig:SMAT01 \
    --output report.json
```

El análisis básico deberá poder realizarse localmente, sin enviar contenidos a servicios externos.

## Documentación

- [Arquitectura y contrato de validación](docs/arquitectura.md).
- [Marco normativo y consecuencias para las reglas](docs/marco-normativo.md).
- [Plan de trabajo y evaluación experimental](docs/plan.md).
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

Código y documentación original bajo [GNU GPL v3.0](LICENSE) (GPL-3.0-only). Los datos curriculares conservan las condiciones indicadas en su [licencia de datos](https://github.com/ateeducacion/curriculo_lomloe_canarias/blob/main/LICENCIA-DATOS.md), y los REA y demás materiales de terceros conservan sus propias licencias. No se deben redistribuir recursos sin autorización o licencia compatible.
