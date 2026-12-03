# Arquitectura y contrato de validación

Propuesta inicial, no especificación implementada.

## Componentes

1. **Lector ELPX:** inspeccionar el ZIP sin ejecutar contenido; extraer jerarquía, páginas, bloques, iDevices, metadatos, texto y referencias a medios según la versión de la especificación. Registrar contenidos no interpretados.
2. **Adaptador curricular:** consumir el JSON de una publicación fijada del [corpus canario](https://github.com/ateeducacion/curriculo_lomloe_canarias), verificar hash e indexar identificadores, tipos, vigencia y relaciones. No alterar la fuente.
3. **Modelo de recurso:** representar unidades, actividades, posibles instrumentos de evaluación y vínculos curriculares con identificadores y referencias de origen. Diferenciar declaraciones del recurso de inferencias del analizador.
4. **Validador determinista:** comprobar integridad, vigencia, coherencia de curso y materia, cobertura del alcance solicitado y existencia de evidencias declaradas.
5. **Adaptador IA opcional:** proponer relaciones semánticas justificadas con fragmentos y localización. Registrar proveedor, modelo, versión, prompt o su huella y parámetros. Validar la salida mediante esquema; no tratarla como hecho verificado.
6. **Experimentos formales:** Z3 para restricciones y búsqueda de contraejemplos; Lean para propiedades del modelo y del algoritmo formalizado. Documentar la distancia entre el modelo formal y el código que se ejecuta.
7. **Informe:** producir resultados reproducibles y auditablemente vinculados a las evidencias y la versión curricular.

## Reglas candidatas

| Regla | Comprobación | Límite |
| --- | --- | --- |
| CUR-001 | Identificadores curriculares existentes y vigentes. | Un ID ausente no demuestra falta de alineación semántica. |
| CUR-002 | Compatibilidad entre criterio, materia y curso. | Permitir recursos interdisciplinares si se declaran los ámbitos. |
| CUR-003 | Cobertura de los criterios incluidos en el alcance. | No exigir cobertura del curso entero a un solo REA. |
| EVD-001 | Existencia y localización de evidencias asociadas. | Un enlace a una actividad no prueba suficiencia pedagógica. |
| EVD-002 | Correspondencia semántica entre evidencia y criterio. | Inferencia revisable, no verificación formal del significado. |
| PLAN-001 | Viabilidad de las restricciones temporales explícitas. | No inferir duraciones desconocidas como hechos. |

Los códigos son propuestas; se estabilizarán al definir el contrato.

## Estados del informe

- **PASS:** una propiedad formalizada o determinista ha sido comprobada para la entrada y el alcance indicados.
- **FAIL:** existe una violación demostrable de la regla definida.
- **REVIEW:** hay una inferencia semántica o decisión pedagógica pendiente.
- **UNKNOWN:** faltan datos, el formato no se interpreta completamente o el solver no concluye.
- **NOT_APPLICABLE:** la regla no corresponde al alcance seleccionado.

No reducir los estados a una puntuación única de calidad. La falta de datos no equivale automáticamente a incumplimiento.

El informe registrará versión del esquema de informe y del conjunto de reglas, SHA-256 del ELPX y del currículo, versión curricular, alcance, métodos, estados, identificadores, evidencias localizables y limitaciones. Los fragmentos citados deberán minimizarse para no exponer datos personales ni material innecesario.

## Límites formales

Z3 puede comprobar si existe una asignación compatible con restricciones expresadas, o si son incompatibles. Lean puede verificar demostraciones de teoremas dentro de un modelo formal. Ninguno puede establecer directamente que un texto o actividad se ajusta al significado de un criterio curricular. La validez del modelo, la extracción y la interpretación deben evaluarse de manera independiente.
