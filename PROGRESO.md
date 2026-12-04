# PROGRESO

Registro para retomar el trabajo desde el último punto (regla de continuidad).
Última actualización: 2026-12-04.

## Hecho
- Fase 1: esquema SQLite (`db/migrations`), cola de trabajos persistente con deduplicación,
  proveedor demo con 17 negocios ficticios, búsqueda, resultados y ficha (UI + API).
- Fase 2: estados de web (5 estados + pendiente), candidatos con señales, decisiones manuales,
  procedencia por contacto, revisión (Pendiente/Revisado/Descartado) y notas privadas.
- Fase 3: importador CSV (validación por fila, duplicados, permisos por fuente) y exportación neutralizada.
- Fase 4: motor de auditoría Playwright (cookies 5 escenarios, privacidad, aviso legal, funcionamiento,
  contenido), evidencias recortadas con retención, histórico y «Resuelto».
- Fase 5 (parcial): pasarela de salida propia (DNS+IP al conectar), política de URLs en el navegador,
  acceso solo local o con sesión firmada, mismo origen en mutaciones, logs saneados.

## Pendiente
- Pruebas automáticas (vitest) de los 17 casos de la sección 9.
- Verificar `npm run build` y recorrido completo de la UI.
- README (PowerShell, demo, CSV, interpretación, modo real).
- Fase 6: sin fuente real operativa (Google Places requiere cuenta/clave y revisión de términos).
- Fase 7: instalación limpia.

## Siguiente paso
Escribir tests en `tests/` y ejecutar `npm run check`.
