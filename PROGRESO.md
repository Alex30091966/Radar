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
- Fase 5: pasarela de salida propia (DNS+IP al conectar, solo 80/443, IPs no públicas bloqueadas),
  política de URLs en el navegador, acceso solo local o con sesión firmada, mismo origen en mutaciones,
  logs saneados.
- Pruebas: `tests/unit.test.ts`, `gate.test.ts`, `api.test.ts`, `flow.test.ts` (17 casos de la sección 9).
  `npm run typecheck`, `npm run lint` (0 errores), `npm test` (42 pruebas) y `npm run build` pasan.
- README completo (PowerShell, demo, CSV, interpretación, seguridad, modo real).
- Fase 7: verificación desde un clon limpio (`npm ci`, `npm run check`).

## Pendiente (bloqueado por condiciones externas)
- Fase 6: fuente real OpenStreetMap (Overpass) operativa en modo real. Google Places requiere cuenta de facturación, clave
  (`GOOGLE_PLACES_API_KEY`) y aceptar sus términos; el adaptador no está implementado aún.
- Auditorías de webs reales: requieren red aislada del equipo (VM/contenedor sin acceso a la LAN)
  y activar `AUDITS_ENABLED=true`, `AUDIT_ISOLATION_CONFIRMED=true`, `AUDIT_GATE_URL`.
- Arranque en Windows/PowerShell no probado en una máquina Windows real (sí en Linux).

## 2026-12-04 (tarde)
- Corrida en el Windows de alex (C:\Users\user\proyectos\Radar, APP_MODE=real, SEARCH_RESULT_LIMIT=50).
- OSM: búsqueda general de pymes por caja de 1,5 km alrededor del centro del CP (Nominatim), cadenas fuera,
  5 servidores Overpass en cascada. Probado: 48 negocios en 08170, 50 en 08160 (pocos con web).
- Google Places (src/providers/googlePlaces.ts) programado; falta la clave de alex (GOOGLE_PLACES_API_KEY).
- Ideas pendientes: mostrar el tipo concreto de comercio en vez de «otros»; buscador de webs en modo real.

## 2026-12-04 (17h)
- alex no quiere pagar (ni Google). Comprobación gratuita de webs (d125978): web de la ficha + dominios
  probables verificados por la pasarela; «No tiene web» con dominios probados. 08160: 41 negocios, 9 con web.
- Pendiente: repetir 08170 (Overpass caído); excluir cadenas sin brand:wikidata (p. ej. Restaurant Viena).

## Siguiente paso
Revisión de alex. Si da clave de Google Places y acepta términos: implementar
`src/providers/googlePlaces.ts` según la interfaz de `src/providers/types.ts`.

## 2026-12-04 (noche): escáner por municipio
- Hecho: portada nueva con escáner por NOMBRE de municipio (o ubicación), radar con mapa OSM, filtros por
  categoría, fichas con etiquetas (Sin web / Sin WhatsApp / Sin reservas online…), «Qué le pasa» con nº de
  competidores, botones Llamar / Cómo llegar / Web / Email y «Qué le puedes ofrecer». Sin precios (alex).
- Código: src/scan/*, migración 003, /api/scans, /escaner/[id], ui/ScanForm y ui/ScanResults.
  La búsqueda por CP pasó a /codigo-postal. 70 pruebas pasan, build OK.
- Siguiente paso: probar en el PC de alex con «Montornès del Vallès» y ajustar según lo que vea.

## 2026-12-04 (noche, 2): correcciones tras la prueba en Montornès (escaneo 1: 24 negocios)
- Dominios probables: si el dominio sin www falla, se prueba con www. y por http; si existe pero bloquea (403), queda «Posible web (revisar)» y no «No tiene web».
- Más tipos de negocio en la consulta (súper y tiendas de barrio, oficinas de empresa, lavaderos, etc.).
- Fuera equipamientos públicos (CAP, CEM, centros juveniles, operador Ajuntament/ICS…) y fichas con nombre basura («B», «Ana») sin contacto.
- El escaneo pasa a «completado» cuando todos los negocios están comprobados.
- Pendiente: el «Confirmada manualmente» de Bar CULIBLANCO viene de una confirmación guardada en la base de datos del PC; revisar. Idea: redes sociales (Instagram/Facebook) como presencia.
- Escaneo 2 de Montornès salió «completado» con 0 negocios (Overpass devolvía vacío/errores). Corregido: respuesta vacía o con aviso = fallo del servidor, se pregunta al siguiente; 3 rondas con pausa; si nada, «fallido» con motivo.
- Bar CULIBLANCO: la confirmación manual se hizo desde la app el 2026-12-04 12:44Z (no es fallo del código).
- Escaneo 3 OK: 18 negocios (OSM tiene pocos comercios con nombre en Montornès). Añadido: fuera servicios municipales con el nombre del pueblo (Ràdio Montornès) y se recomprueban las webs revisadas antes del 2026-12-04 19:00Z (WEB_CHECKER_UPDATED_AT).
- Escaneo 4: 17 negocios, 2 con web (fsdelpozo.com encontrada). Añadido .cat cuando la ficha no tiene CP; el motivo aclara «con y sin www.».
- Escaneo 6: 17 negocios, 3 con web (onlyyoumontornes.com), 1 inaccesible (vinyallonga.com 500). Fecha de recomprobación movida a 20:25Z para que Can Campa y los del escaneo 4 prueben .cat.
- 2026-12-04 21h: «sant feliu de codinas» daba «no encontrado» (Nominatim no corrige faltas). Añadido: búsqueda aproximada del término municipal en Overpass (vocales/acentos/ny/l·l) y fallo claro si Nominatim no responde.
- 21h: nombres con una letra de menos/más («cardedu» → Cardedeu). Dominios inexistentes ya no salen en rojo en PowerShell.
- 21h: alex: Radar es solo para Cataluña. Búsqueda de municipios limitada a Cataluña (viewbox Nominatim + área ES-CT en Overpass).
- 21h10: alex: vale municipio O código postal, toda Cataluña. Hecho: lista local de los 947 municipios (OSM, se descarga una vez) con coincidencia aproximada y autocompletado; CP de Cataluña → su municipio (en ciudades >100k solo la zona del CP). Siguiente: segunda fuente gratuita Overture Maps (alex quiere «buscar en Google u otros medios»; Google gratis no es posible).
- 21h15: causa real de «Cardedeu no sale»: los escaneos esperaban en cola tras ~170 comprobaciones de webs de Granollers. Arreglo: los escaneos tienen prioridad y carril propio; comprobaciones del escaneo más reciente primero.
- 21h50: Overture Maps como fuente principal del escáner (src/scan/overture.ts, DuckDB @duckdb/node-api 2.0.1-r.1). En Montornès: 321 comercios abiertos (conf ≥0,6) frente a 17 de OSM. OSM complementa; si Overture falla, sigue con OSM. Web declarada cuyo dominio no existe → descartada. Pendiente: probar en el PC de alex (npm ci por la dependencia nueva).
- 2026-12-05: Montornès con Overture: 318 negocios en el PC de alex (tardó ~25 min en arrancar la primera vez). Añadidos límites de tiempo y registro por paso a la consulta de Overture.
- 2026-12-05: A Bocados (08028): su web publicada abocados.cat ya no existe (DNS); solo Instagram/Facebook. Añadido: etiqueta «Solo redes sociales» y el motivo nombra la web caducada de la ficha.
