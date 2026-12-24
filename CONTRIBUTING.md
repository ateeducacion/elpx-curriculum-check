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

Antes de abrir un PR, ejecutar las pruebas y el linter. Necesitan [Bun](https://bun.sh/) 1.5 o posterior; la primera vez descargan y verifican el currículo y el corpus fijados en `sources.json`:

```bash
bun install --frozen-lockfile
bun run lint && bun run format --check && bun run typecheck
bun run test               # falla por debajo del 90 % de líneas o funciones en cualquier archivo
bun scripts/mutation.ts    # todos los mutantes deben morir
bun scripts/fuzz.ts        # ningún paquete mutado rompe el contrato
```

El comprobador se escribió primero en Python. Ese código está en el commit [`a47f7e3`](https://github.com/ateeducacion/elpx-curriculum-check/tree/a47f7e3fd576f41e20b3c952666b753a442d209a), y lo que respondía a sus propios tests se sigue comprobando en `tests/golden.test.ts`. Las diferencias aceptadas están en [docs/paridad.md](docs/paridad.md).

### Mutantes de código

La cobertura dice que una línea se ejecutó, no que un test fallaría si estuviera mal. Casi todas las reglas son expresiones regulares y filtros, y quitar una alternativa o invertir un filtro no baja la cobertura. Por eso `scripts/mutants.ts` guarda una lista de mutantes por archivo: cada uno es una sustitución exacta en `src`, con el nombre de la propiedad que rompe. `scripts/mutation.ts` los aplica, varios a la vez, y ejecuta todos los tests con cada uno.

```ts
"cli/sources.ts": [
  ["a download with another SHA-256 is accepted", "if (actual !== expected) throw", "if (!actual) throw"],
],
```

- **Si un mutante sobrevive,** falta un test para esa propiedad: escríbelo. Si ninguna entrada puede distinguir el mutante del original (es equivalente), quítalo y explica por qué en el PR.
- **Al añadir una regla o un filtro,** añade el mutante de la propiedad que protege. Cada módulo de `src` necesita al menos uno, salvo los exentos de `EXEMPT`.
- **El texto sustituido aparece una sola vez en su archivo.** Si alguien reformatea esa línea, el mutante se rompe (`tests/mutation.test.ts` lo detecta) y hay que volver a revisarlo.
- **Para probar solo unos pocos,** pasa parte de sus nombres: `bun scripts/mutation.ts cover`.
- **La CI los reparte entre varias máquinas** con `--part K/N` (por ejemplo, `--part 1/3`). Sin esa opción se ejecutan todos.
- **Antes de aplicar ningún mutante, y al terminar,** los tests tienen que pasar sin mutar y con la misma carga: uno que falle porque la máquina está ocupada daría por muertos mutantes que nadie comprueba. Un filtro que no casa con ningún nombre falla.
- **Un mutante muere** si los tests fallan o se cuelgan. Si no se puede cargar, por un error de sintaxis o de importación, no cuenta como muerto y hay que corregirlo.

No tiene que ver con las mutaciones de `evaluation/mutations.json`. Aquellas cambian el **recurso** para medir las reglas; estas cambian el **código** para medir los tests.

### Fuzz del lector y de las reglas

El lector recibe archivos no fiables. `scripts/fuzz.ts` toma los `.elpx` del corpus fijado y los muta al azar, o crea paquetes nuevos:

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

Cada caso sale de la semilla y de su número. Si uno falla, se repite y se guarda con `--replay SEMILLA:N --save caso.elpx` (`--save` solo vale con `--replay`). Los casos se reparten entre varios procesos, y se corta el que pase del límite. Después se escribe un test de regresión mínimo con ese fallo (sin subir el archivo), se arregla y se añade su mutante.

Para probar la web en local, construirla y servir la carpeta (la primera vez descarga y verifica el currículo y los ejemplos):

```bash
bun scripts/build-site.ts _site
bunx serve _site
```

Para probarla en Chromium, Firefox y WebKit (`bunx playwright install chromium firefox webkit` los instala):

```bash
bun scripts/e2e.ts
```

La página (`web/`) es HTML, CSS y JavaScript tal cual. Solo se empaqueta el comprobador, `src/web/worker.ts`, en un único archivo. El informe se pinta con `textContent`: nada de lo que viene del `.elpx` se inserta como HTML.
