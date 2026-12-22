# Paridad entre Python y TypeScript

La primera versión del comprobador era de Python. El [#68](https://github.com/ateeducacion/elpx-curriculum-check/issues/68) la pasó a TypeScript y la usó como referencia: antes de retirarla se compararon 10.573 casos (modelo o error, informe, Markdown y prompt) y 226 líneas de comandos, sin más diferencias que las de esta página. El código de Python y los comparadores están en el commit [`a47f7e3`](https://github.com/ateeducacion/elpx-curriculum-check/tree/a47f7e3fd576f41e20b3c952666b753a442d209a), el último de `main` que los tiene (etiqueta `python-final`).

De aquella comparación queda `tests/fixtures/rules.jsonl.gz`, con lo que Python respondía a sus propios tests de reglas, prompt y Markdown. `tests/golden.test.ts` lo comprueba, junto con su SHA-256.

## Diferencias aceptadas

Cada una tiene su motivo.

- **Detalle de `ZIP_INVALID` y `XML_MALFORMED`:** solo se compara el código. El texto que lo acompaña viene de la librería que lee el ZIP o el XML.
- **ZIP con BZip2, LZMA o Zstandard:** TypeScript responde `ZIP_INVALID`. El navegador solo trae Deflate y eXeLearning no usa otro método.
- **Codificación declarada en `content.xml`:** se admiten UTF-8, US-ASCII e ISO-8859-1; con cualquier otra, `XML_MALFORMED`. Python acepta también las de un byte que conoce, aunque el archivo tenga que ser UTF-8 igualmente.
- **`DOCTYPE` con declaraciones dentro:** `XML_MALFORMED`. Python solo rechaza las entidades. eXeLearning escribe `<!DOCTYPE ode SYSTEM "content.dtd">`, que se lee en los dos.
- **`NaN` e `Infinity` en el JSON:** no son JSON y TypeScript los rechaza, como hace eXeLearning con `JSON.parse`. Python los acepta.
- **HTML roto:** TypeScript lo lee como un navegador. Cambia en cuatro casos: una referencia a un carácter de control (`&#x8;`) o a un no carácter (`&#xFDD0;`) se conserva, de un atributo repetido vale el primero `<!-->` es un comentario completo y un carácter nulo dentro de `textarea` o `title` pasa a «�».
- **ZIP mal formado:** con bytes sobrantes tras los datos comprimidos, `ZIP_INVALID`; Python los pasa por alto. Con una marca de fin de directorio dentro del comentario, TypeScript lee el paquete y Python no.
- **XML poco común:** `XML_MALFORMED` si hay marca de orden de bytes y además se declara ISO-8859-1 o US-ASCII, si un atributo usa una entidad sin definir (`&nbsp;`) o si la versión está vacía. A la inversa, TypeScript admite algunos nombres de elemento, espacios de nombres e identificadores `PUBLIC` que Python rechaza. eXeLearning no escribe nada de esto.
- **Codificación declarada tras mil caracteres de espacios:** no se busca, para no recorrer el archivo entero.
- **Propiedades con nombre numérico:** salen las primeras, porque JavaScript ordena así las claves de un objeto. Ninguna regla depende del orden.
- **Iota suscrita combinada (U+0345) pegada delante de una etiqueta («instrumento:»):** la etiqueta no se reconoce, porque JavaScript la toma por una letra al ignorar mayúsculas. Es el único carácter al que le pasa.
- **Caracteres posteriores a Unicode 15:** en un mensaje que cita un valor entre comillas, TypeScript los escribe y Python 3.12 pone su código (`\u1c89`). Depende de la versión de Unicode de cada uno.
- **Dataset que es un número:** el mensaje lo escribe como JavaScript (`1`, no `1.0`).
- **Línea de comandos:** si falta el recurso o el currículo, o no se puede descargar, TypeScript lo dice en una línea y termina con 2. Python enseñaba su traza y terminaba con 1, que es también el código de «hay algo que corregir». Las opciones se escriben enteras: `--curr` ya no vale por `--curriculum`.
- **JSON con un entero de más de 4.300 cifras:** Python lo rechaza y TypeScript lo lee.

## Correcciones hechas en los dos lenguajes

- **Orden de página «²» o de miles de cifras:** Python acababa en un `ValueError` en vez de leer el paquete. Ahora una página cuyo orden no es un número, o tiene más de 15 cifras, no tiene orden.
- **Más de mil páginas anidadas:** Python acababa en un `RecursionError` al buscar las páginas de la guía. Ahora las recorre sin recursión.
- **Lista de cotejo con `levels` que no es una lista:** Python acababa en un `TypeError`. Ahora la trata como una lista de cotejo sin elementos.
- **Marcas del prompt:** un recurso podía falsificar una marca de inicio o fin partiéndola con otra dentro, porque se borraban de una en una. Ahora cada marca se cambia por «[…]». También podía ponerla en un código de criterio inexistente, que va fuera de las marcas: ahora ese código ocupa una sola línea de 40 caracteres como mucho.
- **`lomloeDataset` o el tipo de una selección que no son texto, o un tipo desconocido con un campo sin nombre:** Python acababa en un `TypeError` o un `KeyError`. Ahora el informe dice que no hay currículo para ese dataset o que la selección no tiene un tipo conocido.
