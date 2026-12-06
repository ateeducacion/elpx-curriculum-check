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

Las contribuciones originales se distribuyen bajo la licencia del proyecto (GPL-3.0-only). No incorporar material de terceros sin comprobar sus condiciones de uso.

Antes de abrir un PR, ejecutar las pruebas y el linter (necesitan [uv](https://docs.astral.sh/uv/); la primera vez descargan y verifican el currículo y el corpus fijados en `sources.json`):

```bash
uv run pytest --cov    # falla por debajo del 90 % de cobertura
uv run ruff check src tests && uv run ruff format --check src tests
```

Para probar la web en local, construirla y servir la carpeta (la primera vez descarga y verifica Pyodide):

```bash
uv run python -m elpx_curriculum_check.site _site
python3 -m http.server -d _site 8000
```

La web (`web/`) no usa ningún empaquetador: HTML, CSS y JavaScript tal cual. El informe se pinta con `textContent`: nada de lo que viene del `.elpx` se inserta como HTML.
