# Conjunto de evaluación

Sirve para medir las reglas deterministas, la IA y los enfoques híbridos (fases 4 a 7 del [plan](plan.md)). No es el [corpus de pruebas ELPX](https://github.com/ateeducacion/elpx-test-corpus): aquel prueba el lector y sus actividades son de relleno; este prueba la alineación curricular.

Hay dos tipos de elementos, con el mismo formato ([`schemas/labels.schema.json`](../schemas/labels.schema.json)):

- **Recursos reales etiquetados por docentes.** Todavía no hay ninguno; se siguen en [#3](https://github.com/ateeducacion/elpx-curriculum-check/issues/3).
- **Negativos por mutación**, en [`evaluation/mutations.json`](../evaluation/mutations.json): un recurso bien alineado con un único cambio conocido.

## Protocolo de revisión docente

**1. Selección de recursos.** Situaciones de aprendizaje o REA de 1.º de ESO, de Biología y Geología o de Matemáticas, del alcance inicial del plan.

- Antes de incorporar un recurso se comprueba su licencia. Valen CC BY, CC BY-SA o un permiso escrito del autor.
- Si la licencia no permite redistribuirlo, en el repositorio solo se guardan su SHA-256 y las etiquetas (`redistributable: false`).
- Se revisa que no contenga datos personales: nombres o fotos del alumnado, correos o datos de contacto. Si los tiene, no se incorpora.

**2. Qué etiqueta cada revisor.** Cada revisor trabaja sin ver el informe del validador ni la propuesta de la IA, para no sesgar la etiqueta. Etiqueta cada criterio del alcance (`criteria`):

- `worked`: si el recurso trabaja el criterio (`yes`, `partial` o `no`). Se juzga el recurso, no la declaración del autor.
- `evidence`: las actividades (página e iDevice) en las que lo ve. Un criterio trabajado sin una evidencia localizable se etiqueta como `partial`.
- `instruments`: en una SA o un OA con evaluación, el instrumento, la técnica y la herramienta que declara la guía para ese criterio, estén o no en el `.elpx`. En un OA sin evaluación no se anotan. Si los dos revisores anotan cosas distintas, se conservan las dos: es texto libre, no entra en el acuerdo ni en ninguna medida.

También etiqueta la tipología del recurso (`resource_type`): OA sin evaluación (`oa`), OA con evaluación (`oa_with_evaluation`) o SA (`sa`).

Con esas etiquetas y la declaración del iDevice `lomloe`, la coordinación rellena `expected`: los resultados distintos de PASS que debería dar cada regla determinista con esa tipología. Los `NOT_APPLICABLE` solo hacen falta si se quieren comprobar. Los revisores comprueban esa lista.

**3. Revisores.** Dos por recurso, que etiquetan de forma independiente.

- En el repositorio figuran con seudónimos (`R1`, `R2`…). La correspondencia entre seudónimos y personas queda fuera del repositorio.
- No se guardan nombres, correos ni centros.

**4. Desacuerdos.**

- Antes de discutir, se anotan las dos respuestas (`answers`), también las de la tipología. Con las de `worked` se calcula el acuerdo entre revisores (kappa de Cohen). Esa medida forma parte de los resultados de la fase 7.
- Después, un tercer revisor decide. Esos criterios llevan `agreement: adjudicated` y su respuesta (`decision`), y los demás, `agreement: unanimous`.

**5. Separación entre ajuste y evaluación** (`split`).

- Cada elemento se asigna al añadirlo, antes de ejecutar sobre él el validador o la IA. Aproximadamente un tercio va a `tuning` y el resto a `evaluation`.
- Los elementos de `tuning` se pueden usar para escribir prompts y ajustar reglas.
- Los de `evaluation` solo sirven para medir: nunca pasan a `tuning`. Si se usa uno para ajustar algo, se marca en `notes` y se sustituye por otro.

## Guía para docentes

1. **Abrir la plantilla.** Descargad [`plantilla-etiquetado.csv`](../evaluation/plantilla-etiquetado.csv) y abridla con Excel o LibreOffice. Cada docente rellena su propia copia, sin ver la de su pareja ni el informe de la herramienta.
2. **Escribir una fila por criterio.** Hay que responder a todos los criterios de la materia y el curso del recurso, también a los que no trabaja. Una celda vacía no cuenta como «No»: queda pendiente.
3. **Guardar como «CSV UTF-8»,** sin cambiar la cabecera, y enviarlo a la coordinación.

| Columna | Qué se escribe |
| --- | --- |
| Recurso | El nombre que da la coordinación, igual en todas las filas. |
| Licencia | Se puede dejar vacía: la comprueba la coordinación. |
| Tipología | `OA sin evaluación`, `OA con evaluación` o `SA`. Basta con ponerla en una fila de cada recurso. |
| Criterio | El código, como `SBIG01CE1.1`. |
| Revisor | Vuestro seudónimo: `R1`, `R2`… |
| ¿Lo trabaja? | `Sí`, `Parcialmente` o `No`. Cuenta lo que hace el recurso, no lo que dice que hace. |
| Página y Actividad | El título de la página y el de la actividad, como se ven en el recurso. Con `Sí` son obligatorias. Si no se puede señalar una actividad, dejad las dos vacías y poned `Parcialmente`. |
| Instrumento, Técnica y Herramienta | Solo en una SA o un OA con evaluación, y en los criterios que trabaja: lo que declara la guía didáctica, esté o no en el recurso. Si no lo dice, `no consta`. |
| Comentarios | Lo que ayude a entender la respuesta. No se publica. |

- **Varias actividades con el mismo título:** añadid cuál es, contando desde arriba en la página: `Juego (2)`. Si no tiene título, solo el número, con almohadilla: `#3` es la tercera actividad de la página. Contad solo lo que ve el alumnado.
- **Más de una actividad o de un instrumento para un criterio:** otra fila con el mismo recurso, criterio y revisor. No hace falta repetir la respuesta.
- **En un OA sin evaluación,** mirad si las actividades trabajan el criterio (la parte que indica la justificación). No se le exige evaluación ni la marca «Parcial».
- **No escribáis** nombres, correos, centros ni datos del alumnado, y no peguéis fotos ni capturas.

Ejemplo **ficticio** (el recurso no existe):

| Recurso | Tipología | Criterio | Revisor | ¿Lo trabaja? | Página | Actividad | Instrumento | Técnica | Herramienta |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Recurso inventado | SA | SBIG01CE1.1 | R1 | Sí | Comprueba lo aprendido | Juego (2) | Cuaderno de campo | Análisis de producciones | no consta |
| Recurso inventado | | SBIG01CE1.2 | R1 | No | | | | | |

**Si los dos no coincidís,** no cambiéis las respuestas. La coordinación pasa la lista de diferencias a una tercera persona, que rellena otra copia **solo** con esas filas, con su seudónimo. Si la diferencia es la tipología, basta una fila con el recurso, la tipología y el revisor.

## Negativos por mutación

Parten de casos del corpus fijado en `sources.json`. Casi todas usan `valid/lomloe-with-quiz`: con el alcance `SBIG01`, ese caso da PASS en todas las reglas. Las cuatro últimas usan los casos de OA y SA de la v0.5.0: `valid/oa-sin-evaluacion` y `valid/sa-instrumentos-fuera`.

| Mutación | Cambio | Resultado esperado |
| --- | --- | --- |
| `criterio-de-otro-curso` | El criterio pasa a ser de 3.º (`SBIG03CE1.1`), con texto, descriptores y resumen coherentes. | `CUR-002` FAIL |
| `materia-no-impartida` | Alcance `SBIG02`: Biología y Geología no se imparte en 2.º. | `CUR-005` y `CUR-002` FAIL |
| `actividad-eliminada` | Se elimina el cuestionario. | `EVD-003` REVIEW |
| `actividad-oculta` | El cuestionario deja de ser visible para el alumnado. | `EVD-003` REVIEW |
| `texto-desactualizado` | El texto copiado del criterio está truncado. | `DEC-001` FAIL |
| `descriptores-incompletos` | Faltan descriptores en la copia. | `DEC-001` FAIL |
| `resumen-vacio` | `lomloeSummaryHtml` está vacío. | `DEC-002` FAIL |
| `codigo-inexistente` | El código no existe en la versión fijada. | `CUR-001` FAIL |
| `marca-parcial` | La selección es parcial, pero el resumen no lo muestra. | `DEC-002` FAIL |
| `dataset-desconocido` | El dataset es `ES-AN`, sin currículo fijado. | UNKNOWN en las reglas de la declaración |
| `oa-sin-actividades` | Declarado como OA, se elimina el cuestionario. | `OA-002` REVIEW |
| `oa-cuatro-criterios` | Declarado como OA, marca cuatro criterios (con texto, descriptores y resumen coherentes). | `OA-001` REVIEW |
| `oa-nota-sobre-10` | Declarado como OA, un texto visible pide «una nota mínima de 5 sobre 10». | `OA-003` REVIEW |
| `instrumento-rubrica` | Un texto visible dice «Instrumento de evaluación: rúbrica del criterio». | `TERM-001` REVIEW |
| `sa-ponderacion` | Declarada como SA, un texto da un 40 % de la nota a un instrumento. | `SA-007` REVIEW |
| `sa-idevice-instrumento` | Declarada como SA, el instrumento es el cuestionario interactivo de una página. | `SA-009` REVIEW y `SA-006` REVIEW |
| `portada-otra-area` | La portada dice Matemáticas · 1.º ESO y la declaración es de Biología y Geología de 1.º ESO. | `CUR-006` REVIEW |
| `oa-sin-metacognicion` | Se retira la única reflexión sobre el propio aprendizaje de un OA. | `OA-004` REVIEW |
| `sa-sin-metacognicion` | Lo mismo en una SA. | `SA-008` REVIEW |
| `sa-instrumentos-retirados` | La guía deja de declarar los tres instrumentos, con sus técnicas y herramientas. | `SA-003`, `SA-004` y `SA-005` REVIEW; `SA-006` y `SA-009` NOT_APPLICABLE |
| `sa-un-instrumento` | De los tres instrumentos solo queda uno. | `SA-006` REVIEW |

- **Cómo se aplican.** Las mutaciones se aplican en memoria sobre el paquete ya leído; no hay un `.elpx` por mutación. Pueden cambiar el `jsonProperties` del iDevice `lomloe` (`set`, `replace`), eliminar u ocultar iDevices por tipo (`drop`, `hide`), cambiar o retirar un texto de una página, en el HTML y en su copia de `jsonProperties` (`edit`), y añadir textos en una página (`add`). Un `edit` cuyo texto no aparece exactamente una vez es un error, para que un cambio del corpus no deje la mutación sin efecto. Con `options` se fijan la tipología, la evaluación de un OA y el marco terminológico, para el recurso base y para la mutación. Ocultar o eliminar un iDevice simula ese cambio sin pasar por el lector, cuya semántica de visibilidad tiene sus propios tests.
- **Qué comprueba el test.** `tests/evaluation.test.ts` exige que cada mutación produzca exactamente los resultados de `expected`: los distintos de PASS que no da el recurso base. Los que el recurso base ya daba y desaparecen con la mutación se declaran en `fixed`, para que ningún cambio lateral quede oculto. También comprueba que ninguna mutación introduce un hallazgo que el base ya tuviera, que no cambia el tipo declarado, el tipo efectivo ni `includesEvaluation`. Sin `options.resourceType`, el recurso base debe dar PASS en todo. Con tipología, el base puede tener avisos propios del tipo (como OA, `valid/lomloe-with-quiz` no tiene «¿Qué he aprendido?» ni justificación: `OA-004` da REVIEW y `OA-005`, REVIEW), y solo cuentan los que añade la mutación. `TIP-001` no cuenta nunca, y `TERM-001` tampoco cuando el marco lo deja fuera.
- **Qué falta.**
  - La mutación de una `pp_category` que contradice la declaración llegará con la regla que la compruebe.
  - Medir el acierto de la tipología en recursos reales: el comando existe (véase [Medir](#medir)), pero faltan las etiquetas docentes de #15.
- **Casos de OA y SA.** `tests/corpus.test.ts` comprueba con el corpus fijado los seis casos del #39 y la variante de portada.

## Cómo añadir un recurso

1. Comprobar la licencia y que no tenga datos personales.
2. Guardar el `.elpx` en una carpeta local que no entra en Git, como `local/recursos/`, y añadirlo a su `recursos.json`, con lo que no deciden los docentes. El `split` se asigna aquí, **antes** de ejecutar nada sobre el recurso:

   ```json
   [
     {
       "name": "Recurso inventado",
       "file": "inventado.elpx",
       "id": "res/inventado",
       "split": "evaluation",
       "license": "CC-BY-SA-4.0",
       "redistributable": true,
       "scope": ["SBIG01"],
       "reviewers": ["R1", "R2"]
     }
   ]
   ```

   `name` es lo que los docentes escriben en «Recurso»; `reviewers`, los dos que revisan (cualquier otro seudónimo es quien decide). También admite `url`, `notes`, `options` y `expected`.
3. Con las hojas de los docentes, ejecutar:

   ```bash
   bun scripts/annotations.ts local/recursos local/R1.csv local/R2.csv
   ```

   Con algún error (un criterio que no existe, una actividad que no se encuentra o que puede ser varias, un `Sí` sin actividad…) no escribe nada. Lo que falta por responder o por decidir sale como pendiente, y ese recurso no se escribe. Los completos van a `evaluation/resources.json`, con el SHA-256 y los identificadores de página e iDevice. Los comentarios no se copian. Donde el docente escribe la actividad, la coordinación puede poner el identificador del iDevice que da el mensaje; hace falta si está oculta para el alumnado, si hay dos páginas con el mismo nombre o si un título se confunde con un número. En «Página» también vale el identificador de la página.
4. Rellenar `expected` en `recursos.json` con esas etiquetas, comprobarlo con los revisores y repetir el comando. Mientras falte, las reglas de ese recurso no se miden. Al repetir, `expected`, `notes`, `options` y `url` salen de `recursos.json`: si solo están en `resources.json`, el comando avisa y no escribe nada. Tampoco admite el mismo `.elpx` con otro `id`.
5. Revisar el cambio, que será público, y ejecutar `bun run test`: valida todos los ficheros de `evaluation/` y rechaza las entradas incompletas o con identificadores repetidos.

## Medir

```bash
bun scripts/labels.ts CARPETA
```

`CARPETA` contiene los `.elpx`, que se buscan por su SHA-256: los que no se pueden redistribuir nunca entran en Git (`/local/` y `*.elpx` están en `.gitignore`). Sin recursos etiquetados lo dice y no da ninguna cifra. Con ellos, muestra:

- **Acuerdo entre revisores** en `worked`: en cuántos criterios coinciden y la kappa de Cohen, sin ponderar, para cada pareja de revisores y con las respuestas anteriores a la decisión.
- **Tipología**, detectada sin declararla: en cuántos recursos acierta OA o SA y, en los OA, si incluyen evaluación. Una detección de confianza baja no cuenta como detección, porque las reglas tampoco la usan.
- **Reglas**: los resultados esperados que salen, los que faltan y los que sobran, con la tipología que dieron los docentes, aunque `options` diga otra. No se comparan en un OA que los docentes ven sin evaluación y que tiene un apartado de evaluación: el revisor aplicaría las reglas de evaluación, y el error de tipología contaría dos veces.

Antes de medir se comprueba que las etiquetas no se contradigan, también si se han editado a mano: respuestas y acuerdo, instrumentos que faltan o sobran, personas repetidas, criterios repetidos o un mismo `.elpx` con dos identificadores.

La tipología y las reglas se miden aparte en `evaluation` y en `tuning`; solo la primera mide el acierto. Un recurso ficticio se marca con `source.synthetic: true`: sale en un apartado propio, nunca cuenta como dato docente y no puede estar en `evaluation/`.
