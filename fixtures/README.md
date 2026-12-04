# Fixtures de demostración

Webs **ficticias** servidas por `scripts/fixtures-server.ts` solo en `127.0.0.1`.
El navegador de auditoría las alcanza con nombres `*.radar.test` a través de la
pasarela en modo `fixtures`. Ningún dato corresponde a negocios reales.

- `shared/static/consent.js`: aviso de cookies configurable (`data-layout`, `data-analytics`).
- `shared/analytics/ga.js`: analítica simulada (cookie `_ga` y baliza a `analytics.radar.test/collect`).
- `shared/pages/*.html`: páginas comunes (privacidad, aviso legal, cookies, contacto).
- `sites/<sitio>/site.json`: nombre, teléfono, dirección y comportamientos especiales.
