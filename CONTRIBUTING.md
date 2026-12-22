# Contribuir

## Contribuciones externas

Las contribuciones externas son bienvenidas. Solo se pueden presentar pull requests sin aprobación previa para corregir errores en funcionalidades existentes o resolver issues etiquetados como `good first issue`, respetando su alcance.

Las nuevas funcionalidades, mejoras, refactorizaciones, cambios arquitectónicos, modificaciones de APIs públicas y nuevas dependencias deben proponerse mediante un issue, discutirse con el equipo mantenedor y contar con su aprobación explícita antes de comenzar la implementación. Un issue abierto no implica aprobación. Los pull requests deben limitarse al alcance acordado y evitar cambios no relacionados. El equipo mantenedor podrá cerrar pull requests no solicitados sin una revisión técnica detallada. La aprobación de una propuesta no garantiza que se incorpore su implementación. Siguen vigentes los requisitos de contribución, pruebas y seguridad del proyecto.


El proyecto está en fase experimental. Antes de implementar una nueva regla, abrir una issue con la propiedad que se quiere comprobar, su fuente, el alcance, los posibles contraejemplos y la forma de evaluar el resultado.

- Mantener la documentación en español y el código en inglés.
- Proponer cambios mediante pull requests pequeños y con pruebas reproducibles. Indicar lo que se ha comprobado y lo que no.
- Usar ejemplos sintéticos o recursos cuya licencia permita redistribución, con atribución y procedencia cuando corresponda.
- Para cambios de interpretación curricular, enlazar la fuente y solicitar revisión de una persona con competencia pedagógica. No modificar el corpus de origen desde este proyecto.
- Seguir [AGENTS.md](AGENTS.md) y [SECURITY.md](SECURITY.md).

Las contribuciones originales se distribuyen bajo la licencia del proyecto (AGPL-3.0-or-later). No incorporar material de terceros sin comprobar sus condiciones de uso.

Antes de abrir un PR, ejecutar las pruebas y el linter (necesitan [uv](https://docs.astral.sh/uv/); la primera vez descargan y verifican el currículo y el corpus fijados en `sources.json`):

```bash
uv run pytest --cov    # falla por debajo del 90 % de cobertura
uv run ruff check src tests scripts && uv run ruff format --check src tests scripts
uv run python scripts/mutation.py    # todos los mutantes deben morir
uv run python scripts/fuzz.py        # ningún paquete mutado rompe el contrato
```

El código TypeScript ([#68](https://github.com/ateeducacion/elpx-curriculum-check/issues/68), en curso) necesita [Bun](https://bun.sh/) 1.5 o posterior. Cómo se compara con Python está en [docs/paridad.md](docs/paridad.md):

```bash
bun install --frozen-lockfile
bun run lint && bun run format --check && bun run typecheck
bun run test               # falla por debajo del 90 % de líneas o funciones en cualquier archivo
bun scripts/mutation.ts    # todos los mutantes deben morir
bun scripts/fuzz.ts        # ningún paquete mutado rompe el contrato
```

### Mutantes de código

La cobertura dice que una línea se ejecutó, no que un test fallaría si estuviera mal. Casi todas las reglas son expresiones regulares y filtros, y quitar una alternativa o invertir un filtro no baja la cobertura. Por eso `scripts/mutation.py` guarda una lista de mutantes: cada uno es una sustitución exacta en `src`, con el nombre de la propiedad que rompe y los tests que deben fallar al aplicarla.

```python
_mutant(
    "a rubric learners see is the teacher's tool",
    "rules.py",
    "i.type in TOOL_OR_SELF and i.teacher_only",
    "i.type in TOOL_OR_SELF",
    "tests/test_rules.py",
),
```

- **Si un mutante sobrevive,** falta un test para esa propiedad: escríbelo. Si ninguna entrada puede distinguir el mutante del original (es equivalente), quítalo y explica por qué en el PR.
- **Al añadir una regla o un filtro,** añade el mutante de la propiedad que protege. Cada módulo de `src` necesita al menos uno, salvo los exentos de `EXEMPT`.
- **El texto sustituido aparece una sola vez en su archivo.** Si alguien reformatea esa línea, el mutante se rompe (`tests/test_mutation.py` lo detecta) y hay que volver a revisarlo.
- **Para probar solo unos pocos,** pasa parte de sus nombres: `uv run python scripts/mutation.py cover`.
- **Antes de aplicar ningún mutante,** cada conjunto de tests que corre un mutante tiene que pasar sin mutar. Un filtro que no casa con ningún nombre falla. Un mutante mata si los tests fallan, se cuelgan o no llegan a ejecutarse (un error de importación).

Los de TypeScript están en `scripts/mutants.ts` y se ejecutan con `bun scripts/mutation.ts`, varios a la vez. Cada uno pasa por todas las pruebas unitarias, así que no hace falta indicar cuáles. Solo cambia una cosa: un mutante que no se puede cargar, por un error de sintaxis o de importación, no cuenta como muerto y hay que corregirlo.

No tiene que ver con las mutaciones de `evaluation/mutations.json`. Aquellas cambian el **recurso** para medir las reglas; estas cambian el **código** para medir los tests.

### Fuzz del lector y de las reglas

El lector recibe archivos no fiables. `scripts/fuzz.py` toma los `.elpx` del corpus fijado y los muta al azar:

- Bytes del ZIP y truncados.
- Trozos de `content.xml` y fragmentos peligrosos (`<!ENTITY`, `NUL`, UTF-8 inválido, anidamiento profundo).
- Visibilidad, modo docente y padres de página, con ciclos.
- `jsonProperties` con formas inesperadas, también con JSON anidado a miles de niveles, y listas de comprobación cifradas.
- Entradas con nombres inseguros y paquetes anidados.

Para cada caso comprueba un contrato:

- El lector devuelve un paquete o lanza `ElpxError`; nunca otra excepción.
- `check` no lanza ninguna excepción.
- El informe valida contra `schemas/report.schema.json` y sale igual en una segunda ejecución.
- El Markdown y el prompt se construyen sin errores. Uno de cada tres casos lleva una materia y curso con criterios, para que el prompt se construya aunque el recurso no declare nada; otro de cada tres, un alcance sin criterios (`XXXX99`), con el que no se construye.
- El caso termina en menos de 20 s.

Cada caso sale de la semilla y de su número. Si uno falla, se repite y se guarda con `--replay SEMILLA:N --save caso.elpx` (`--save` solo vale con `--replay`). El límite de tiempo usa `SIGALRM`, así que el fuzz solo funciona en sistemas POSIX (Linux, macOS). Después se escribe un test de regresión mínimo con ese fallo (sin subir el archivo), se arregla y se añade su mutante.

`scripts/fuzz.ts` hace lo mismo con el código TypeScript: mismas mutaciones, paquetes al azar propios y las mismas opciones. Reparte los casos entre varios procesos y corta el que pase de 20 s, así que funciona en cualquier sistema. Los tests de TypeScript también descargan y verifican el corpus y el currículo la primera vez.

Para probar la web en local, construirla y servir la carpeta (la primera vez descarga y verifica el currículo y los ejemplos):

```bash
bun scripts/build-site.ts _site
python3 -m http.server -d _site 8000
```

Para probarla en Chromium, Firefox y WebKit (`bunx playwright install chromium firefox webkit` los instala):

```bash
bun scripts/e2e.ts
```

La página (`web/`) es HTML, CSS y JavaScript tal cual. Solo se empaqueta el comprobador, `src/web/worker.ts`, en un único archivo. El informe se pinta con `textContent`: nada de lo que viene del `.elpx` se inserta como HTML.
