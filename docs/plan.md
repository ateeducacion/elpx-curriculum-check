# Plan de trabajo

El objetivo es una prueba de concepto local, reproducible y pequeña antes de integrar herramientas complejas.

## Fases

- [ ] **Fase 1: fuentes y corpus de evaluación.** Fijar versiones ELPX y currículo; conseguir muestras sintéticas o autorizadas de REA y SA con casos positivos, negativos y ambiguos. Definir el protocolo de revisión docente.
- [ ] **Fase 2: extracción segura.** Implementar lector ELPX y adaptador curricular, con CLI mínima en Python, fixtures y tests de seguridad. Registrar formatos y elementos no soportados.
- [ ] **Fase 3: validación determinista.** Definir esquemas JSON y reglas, alcance de cobertura explícito e informe con evidencias. Configurar CI con pruebas y sin credenciales.
- [ ] **Fase 4: análisis semántico.** Añadir adaptador opcional para LLM, con citas localizables, abstención y revisión humana; permitir ejecución local o simulada en tests.
- [ ] **Fase 5: Z3.** Probar restricciones de cobertura y planificación cuando existan alternativas o decisiones desconocidas. Comparar con algoritmos sencillos.
- [ ] **Fase 6: Lean.** Formalizar una propiedad no trivial (por ejemplo, conservación de cobertura al combinar recursos bajo supuestos explícitos) y verificar la prueba sin sorry. Documentar cómo se relaciona con el algoritmo real.
- [ ] **Fase 7: evaluación.** Comparar validación determinista, IA y enfoques híbridos; decidir qué técnicas conservar y qué dejar como experimentos.

## Evaluación

Utilizar un conjunto de casos revisado por docentes, incluyendo referencias obsoletas, cursos incorrectos, metadatos engañosos, criterios sin evidencias, recursos parciales válidos y contenidos multimedia no interpretados.

Medir precisión y exhaustividad por tipo de regla, falsos positivos y negativos, abstenciones, acuerdo entre revisores, reproducibilidad, tiempo de ejecución y coste si se utilizan servicios de IA. Mantener separados los datos usados para ajustar prompts y los reservados para evaluación. Publicar las limitaciones y los resultados negativos.

## Organización prevista

```text
src/elpx_curriculum_check/   # núcleo Python
schemas/                    # contratos de datos e informes
tests/                      # pruebas y fixtures sintéticos
examples/                   # ejemplos autorizados
experiments/lean/           # demostraciones independientes
experiments/z3/             # modelos y restricciones
docs/                       # metodología y decisiones
```

Esta estructura es orientativa. Crear los directorios y dependencias cuando se implemente cada fase, no como carpetas vacías.
