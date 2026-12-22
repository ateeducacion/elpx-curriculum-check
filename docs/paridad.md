# Paridad entre Python y TypeScript

El [#68](https://github.com/ateeducacion/elpx-curriculum-check/issues/68) evalúa pasar el núcleo de Python a TypeScript con Bun. El producto sigue siendo el de Python: la web y la CLI no cambian mientras no haya una decisión.

Python es la referencia. `scripts/parity.py` guarda lo que da para cada caso y `scripts/parity.ts` lo compara con TypeScript:

```bash
uv run python scripts/parity.py --out .cache/parity    # unos minutos; --part 1/4 … 4/4 en paralelo va más rápido
bun scripts/parity.ts .cache/parity
```

## Qué se compara

- **Casos:** cada paquete del corpus fijado como `auto`, `oa` y `sa`, con y sin alcance; las mutaciones de `evaluation/mutations.json`; y 3.000 paquetes de `scripts/fuzz.py`. Todos los genera Python, porque su generador aleatorio no se reproduce en JavaScript.
- **Etapas:** el modelo leído (o el error), el informe, el Markdown y el prompt. Cada etapa parte del resultado de Python, no del de la etapa anterior en TypeScript: así un fallo del lector no oculta los de las reglas.
- **Cómo:** igualdad exacta, también en el orden de las claves.

Una etapa que aún no se ha portado sale como «not compared». Que haya cero diferencias solo dice algo de las etapas comparadas.

## Diferencias aceptadas

Cada una necesita un motivo y un test. Cualquier otra es un fallo.

- **Detalle de `ZIP_INVALID` y `XML_MALFORMED`:** solo se compara el código. El texto que lo acompaña viene de la librería que lee el ZIP o el XML.
