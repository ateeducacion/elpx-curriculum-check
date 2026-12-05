# Contribuir

El proyecto está en fase experimental. Antes de implementar una nueva regla, abrir una issue con la propiedad que se quiere comprobar, su fuente, el alcance, los posibles contraejemplos y la forma de evaluar el resultado.

- Mantener la documentación en español y el código en inglés.
- Proponer cambios mediante pull requests pequeños y con pruebas reproducibles. Indicar lo que se ha comprobado y lo que no.
- Usar ejemplos sintéticos o recursos cuya licencia permita redistribución, con atribución y procedencia cuando corresponda.
- Para cambios de interpretación curricular, enlazar la fuente y solicitar revisión de una persona con competencia pedagógica. No modificar el corpus de origen desde este proyecto.
- Seguir [AGENTS.md](AGENTS.md) y [SECURITY.md](SECURITY.md).

Las contribuciones originales se distribuyen bajo la licencia del proyecto (GPL-3.0-only). No incorporar material de terceros sin comprobar sus condiciones de uso.

Antes de abrir un PR, ejecutar las pruebas y el linter (necesitan [uv](https://docs.astral.sh/uv/); la primera vez descargan y verifican el currículo y el corpus fijados en `sources.json`):

```bash
uv run pytest --cov    # falla por debajo del 90 % de cobertura
uv run ruff check src tests && uv run ruff format --check src tests
```
