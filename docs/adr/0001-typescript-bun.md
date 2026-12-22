# ADR 0001. Núcleo en TypeScript con Bun

- **Estado:** aceptada por el mantenedor.
- **Fecha:** 22 de diciembre de 2026.
- **Issue:** #68.

## Contexto

La web ejecuta en el navegador el mismo núcleo de Python que la CLI, con Pyodide. Eso obliga a descargar un intérprete de más de 6 MB y a esperar a que arranque. La propuesta es un solo núcleo en TypeScript para las dos.

Antes de portarlo entero se ha hecho un prototipo con lo más difícil: el lector ELPX y cuatro reglas (OA-004, OA-005, SA-006 y SA-009). La web y la CLI siguen usando Python.

## Criterios y resultado

| Criterio | Resultado | ¿Se cumple? |
|---|---|---|
| Mismos resultados que Python, salvo lo documentado | 10.490 casos, 0 diferencias. En los tres navegadores, el lector coincide en 2.892 paquetes | Sí, en lo portado |
| Los límites aguantan | Bomba ZIP, tamaño falso, 20.000 entradas y XML con 500.000 niveles: se rechazan o se leen en menos de 0,5 s en los tres navegadores. Un XML de 60 MB, dentro del límite, tarda entre 0,4 y 1,6 s | Sí |
| Motor de menos de 300 KB comprimidos | 45 KB, con `parse5`, el lector y cuatro reglas | Sí, a falta de las demás reglas |
| El peor paquete no tarda más que hoy | Entre 3,2 y 5,3 veces más rápido en navegador; 1,8 en CLI | Sí, en lo portado |

Una revisión independiente encontró después un fallo de límites: 20.000 acentos desordenados, en un archivo de 415 bytes, bloqueaban las reglas 12 s, porque `normalize()` tarda un tiempo cuadrático en Chromium, WebKit y Bun. Está corregido: dos millones de acentos tardan menos de 0,7 s en los tres navegadores.

Las diferencias aceptadas están en [paridad.md](../paridad.md).

## Mediciones

Los dos lenguajes leen los mismos 111 paquetes y aplican las mismas cuatro reglas. Mac con 10 núcleos y servidor local, así que **el arranque no incluye la descarga**. «En caliente» es recargar la página con los archivos en la caché del navegador.

| | Arranque en frío | En caliente | Los 111 paquetes | El peor paquete |
|---|---|---|---|---|
| Chromium, Pyodide | 1.664 ms | 1.345 ms | 1.707 ms | 744 ms |
| Chromium, TypeScript | 78 ms | 107 ms | 491 ms | 184 ms |
| Firefox, Pyodide | 1.764 ms | 1.494 ms | 2.712 ms | 1.310 ms |
| Firefox, TypeScript | 108 ms | 68 ms | 957 ms | 249 ms |
| WebKit, Pyodide | 1.205 ms | 1.208 ms | 1.129 ms | 504 ms |
| WebKit, TypeScript | 116 ms | 88 ms | 495 ms | 159 ms |
| CLI, Python 3.12 | | | 1.760 ms | 798 ms |
| CLI, Bun 1.5.0 | | | 1.244 ms | 433 ms |

Los navegadores se midieron dos veces y la tabla recoge la segunda. En la primera todo fue más lento, hasta tres veces, pero TypeScript ganó también en todas las columnas. En la CLI, Python se midió una vez y Bun dos, con resultados parecidos; la tabla recoge la segunda.

| Descarga comprimida | Tamaño |
|---|---|
| Pyodide y el núcleo de Python | 6,4 MB |
| TypeScript, con cuatro reglas | 45 KB |
| Currículo, igual en los dos | 1,2 MB |

**Memoria.** En la CLI, Bun gasta más: 122 MB frente a 38 MB de Python. En el navegador, Pyodide reserva 85 MB para su intérprete. No hay una comparación fiable del total, porque la memoria del proceso variaba más que la diferencia.

## Lo que no demuestra

- Faltan por portar las demás reglas, el currículo, el informe en Markdown, el prompt y la CLI. Los tiempos y el tamaño subirán.
- En la CLI, el paquete mediano tarda algo más en TypeScript (1,6 ms frente a 1,1 ms). No se nota al usarla.
- No se ha medido en móviles ni con una red lenta.
- Los guiones de medición no están en el repositorio.

## Decisiones del prototipo

- **`DecompressionStream` en lugar de `fflate`.** Lo incluyen los navegadores y Bun, y ahorra una dependencia. La única de ejecución es `parse5`.
- **Analizador de XML propio.** Es estricto, sin DTD, entidades ni recursión.
- **`NaN` e `Infinity` se rechazan** en el JSON del paquete, porque no son JSON.
- **Python es la referencia** hasta el cambio. Un fallo encontrado al portar se arregla en los dos lenguajes.
- **Los paquetes con frases generadas** (`scripts/phrases.py`) complementan el corpus. De diez errores introducidos a propósito en TypeScript, el comparador detectaba siete sin ellos y detecta nueve con ellos. Las pruebas unitarias detectan los diez.

## Consecuencias

Se portan las demás reglas, y después la CLI y la web. Python se retira cuando la versión nueva lleve una semana publicada sin incidencias.

## Actualización: migración completa

Con todas las reglas, el informe, el prompt, la CLI y la web ya portados:

- **Paridad:** 10.573 casos sin diferencias en modelo, error, informe, Markdown y prompt, y 226 líneas de comandos con la misma salida y el mismo código.
- **Web:** la nueva y la de Pyodide respondieron igual a 282 revisiones en Chromium, con todo el corpus y tres configuraciones.
- **Descarga:** el comprobador completo ocupa 60 KB comprimidos, frente a 6,4 MB.
- **Red de seguridad:** 156 mutantes, 63.000 paquetes de fuzz sin fallos y pruebas de la web en tres navegadores.

## Actualización del 22 de diciembre de 2026: Python retirado

- **Sin la semana de espera.** La web nueva (#96) y la retirada de Python (#97) se mezclaron el mismo día. La versión nueva no llevaba, por tanto, una semana publicada, como pedían las consecuencias de arriba.
- **Vuelta atrás.** Ya no basta con revertir #96: hay que revertir antes #97. Ese día los dos se revertían sin conflictos.
- **Dónde está Python.** En el commit [`a47f7e3`](https://github.com/ateeducacion/elpx-curriculum-check/tree/a47f7e3fd576f41e20b3c952666b753a442d209a), el último de `main` que lo tiene. Con ese código se han repetido la comparación (10.573 casos y 226 líneas de comandos, 0 diferencias) y `tests/fixtures/rules.jsonl.gz`, que sale idéntico.
- **Node.js.** El núcleo, empaquetado con `bun build`, da en Node 26.15 el mismo informe, Markdown, prompt o error que en Bun con los 112 paquetes del corpus. Node no carga los `.ts` tal cual, porque `src/core/errors.ts` usa una sintaxis que no admite; una biblioteca tendría que publicarse compilada. Se comprobó una vez, no en la CI.
- **Cobertura de ramas.** `bun test` no la mide. Se exige un 90 % de líneas y de funciones en cada archivo, y los mutantes cubren parte de lo que eso no ve.
- **Duración de la CI.** Casi igual: 3 min 50 s con Python y 3 min 49 s ahora, con las pruebas en tres navegadores incluidas. Es una ejecución de cada una.
