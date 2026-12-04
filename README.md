# Radar · negocios locales y auditoría web

Aplicación **privada**, en español, para encontrar negocios de un código postal,
verificar si tienen web oficial, detectar problemas observables en sus páginas
públicas y mostrar sus vías de contacto comercial publicadas, **cada dato con su
fuente y fecha**. Sirve para revisar oportunidades de una en una: no envía
correos, SMS ni mensajes, ni hace llamadas.

- Next.js 16 (App Router) + TypeScript estricto · SQLite (`better-sqlite3`) · zod · Playwright.
- Funciona en local **sin claves** en modo demo, con datos y webs **ficticios**.

---

## 1. Arranque en Windows (PowerShell)

Requisitos: Node.js 22.12 o superior (LTS) y Git.

```powershell
git clone https://github.com/Alex30091966/Radar.git
cd Radar
npm ci
npx playwright install chromium
Copy-Item .env.example .env
npm run dev
```

Abre <http://127.0.0.1:3000>. La app escucha solo en `127.0.0.1`.

`npm run dev` arranca cuatro procesos (sin scripts de Bash): la web, el
**worker** (búsquedas, resolución de webs y auditorías en segundo plano), la
**pasarela de red** y el **servidor de webs ficticias**. Para la versión compilada:

```powershell
npm run build
npm start
```

Los datos se guardan en `.\data\` (base `radar.db` y capturas en `evidence\`).
Para empezar de cero, detén la app y borra esa carpeta.

### Comprobaciones

```powershell
npm run typecheck   # tipos
npm run lint        # ESLint
npm test            # Vitest: unidad, pasarela, API y flujo completo con fixtures
npm run build       # compilación
npm run check       # todo lo anterior
```

Las pruebas no dependen de webs de terceros: usan los fixtures locales.

---

## 2. Modo demo

Busca `28012` + «Peluquerías» (o «Todos los sectores»). La fuente demo cubre
`28012` y `46001`; otro código con formato válido devuelve «Ámbito no
confirmado», y uno mal escrito, un error de formato.

| Negocio (ficticio) | Qué demuestra |
|---|---|
| Peluquería Aurora | Web, teléfono, correo y formulario con aviso; banner con aceptar y rechazar en primera capa; cookie funcional; carrusel contenido. «Sin hallazgos observados». |
| Barbería Lince | Sin web encontrada; teléfono y perfil de Instagram de la fuente. |
| Peluquería Sol (dos homónimos) | El buscador devuelve la web del homónimo de Valencia y **no se atribuye**. |
| Estudio Trenza (dos sucursales) | Mismo dominio y centralita, direcciones distintas: se conservan ambas y se enlaza la página de cada centro. |
| Peluquería Nube | Ubicación cercana sin CP declarado: «Por verificar». |
| Peluquería Marea | Analítica antes de elegir, cookie desconocida, formulario sin aviso, casilla premarcada y enlace a privacidad roto (404 reproducible). El correo personal de un empleado no se guarda. |
| Peluquería Brisa | Fallo transitorio (503) en contacto que se resuelve con un reintento: no genera hallazgo. |
| Peluquería Coral | «Rechazar» solo en la segunda capa (capturas de ambas capas) y analítica tras rechazar. |
| Peluquería Duna | «Web sin verificar»: solo coincide el nombre. |
| Peluquería Ocaso | «Web oficial inaccesible»: atribuida manualmente antes, ahora responde 500. |
| Peluquería Faro | La web intenta cargar `127.0.0.1`, `localhost` y `169.254.169.254`: todo bloqueado. |
| Floristería Jazmín | Enlace de contacto roto, promoción vencida y desbordamiento horizontal en móvil. |
| Taller Engranaje | Proveedor de búsqueda caído: «Búsqueda incompleta» (no cuenta como hallazgo). |
| Peluquería Antigua | Cerrada permanentemente: fuera del listado principal. |

---

## 3. Importar un CSV autorizado

Menú «Importar CSV». Debes indicar el nombre de la fuente, **confirmar que tienes
autorización** y declarar si sus términos permiten exportar.

- UTF-8 (con o sin BOM), separador `,` o `;` (se detecta por la cabecera).
- Máximo `CSV_MAX_ROWS` filas (2000) y `CSV_MAX_BYTES` (2 MB).
- Columnas (cabecera, sin importar el orden): `nombre`*, `sector`*, `direccion`,
  `localidad`, `codigo_postal`, `telefono`, `correo`, `web`, `perfil`, `estado`,
  `id_externo`, `marca`.
- `sector`: `peluquerias`, `talleres`, `floristerias`, `restaurantes`, `clinicas_dentales` (o su nombre).
- `codigo_postal`: 5 dígitos **como texto** (`08001`).
- `estado`: `operativo`, `cerrado temporalmente`, `cerrado permanentemente`.
- Deduplicación: por `id_externo`; si falta, por nombre + dirección + CP.

Las filas inválidas se listan con su motivo y **no impiden** guardar las
válidas. Ejemplo: [`ejemplos/ejemplo-negocios.csv`](ejemplos/ejemplo-negocios.csv)
(incluye filas inválidas, un duplicado y texto hostil a propósito).

Después, busca con la fuente «Importados (CSV)».

### Exportar

En los resultados, «Exportar CSV» genera un archivo `;` con BOM. Incluye solo
negocios cuya fuente permite exportar y contactos con permiso de exportación.
**No** incluye capturas ni notas privadas. Toda celda que empiece por `=`, `+`,
`-`, `@`, tabulador o retorno se neutraliza con un apóstrofo.

---

## 4. Cómo interpretar los resultados

### Estado de la web (atribución)

| Estado | Significado |
|---|---|
| Web oficial encontrada | Coinciden nombre y teléfono o dirección (o lo confirmó el usuario). |
| Web oficial inaccesible | Ya estaba atribuida y no respondió en visitas acotadas (se guarda el error). |
| Web sin verificar | Hay un candidato, pero falta evidencia de que sea del negocio. |
| Sin web encontrada | La búsqueda prevista terminó sin candidato atribuible (se listan las fuentes consultadas). |
| Búsqueda incompleta | Faltó un proveedor, hubo bloqueo o falló una etapa. **No es un hallazgo.** |

Un nombre parecido por sí solo pesa poco. Instagram, Facebook, directorios y
agregadores de enlaces no cuentan como web oficial. Confirmar o descartar un
candidato en la ficha se guarda como **decisión manual** con su procedencia y
se respeta en comprobaciones futuras.

La auditoría técnica tiene su propio estado (completado, parcial, fallido,
cancelado), separado de la atribución.

### Hallazgos

Cada hallazgo guarda regla y versión, URL, fecha UTC, dispositivo, evidencia
mínima, pasos para reproducir, limitaciones y capturas recortadas. Estados:

- **Observado**: hecho comprobable (p. ej., «Rechazar» solo en la segunda capa).
- **Posible incidencia**: evidencia que merece revisión (p. ej., analítica antes de elegir).
- **Revisión manual**: la detección no es fiable (cookie desconocida, banner en iframe).
- **Descartado por revisor** / **Resuelto** (ya no se observa en una comprobación nueva).

Las comprobaciones son **observaciones**, no dictámenes: la aplicación nunca
afirma que una web cumple o incumple una norma. Una cookie o una petición a un
tercero no prueban por sí solas un problema de consentimiento. La finalidad de
cookies y dominios se **atribuye** con reglas conservadoras y versionadas
(`src/audit/trackers.ts`); lo desconocido queda como «Finalidad por verificar».

Alcance: portada, contacto, privacidad, cookies y aviso legal, encontrados por
navegación normal. Escenarios de cookies en contextos limpios: antes de elegir,
rechazar (con recarga), aceptar (comparación), cambiar preferencias y
presentación en móvil. Nunca se rellenan ni envían formularios, ni se inicia
sesión, compra o alta.

Referencias oficiales (consultadas el 2026-12-04), en `src/audit/rules.ts`:
[Guía de cookies de la AEPD](https://www.aepd.es/prensa-y-comunicacion/notas-de-prensa/aepd-actualiza-guia-cookies-para-adaptarla-a-nuevas-directrices-cepd),
[RGPD, art. 13](https://eur-lex.europa.eu/legal-content/ES/TXT/?uri=CELEX:32016R0679),
[LSSI consolidada (arts. 10 y 22.2)](https://www.boe.es/buscar/act.php?id=BOE-A-2002-13758).

### Prioridad

- **Alta**: contacto confirmado y hallazgo reproducible, o «Sin web encontrada» tras completar la búsqueda.
- **Media**: hallazgos sin contacto confirmado.
- **Baja**: el resto. «Búsqueda incompleta» y la falta de datos nunca suben la prioridad.

---

## 5. Seguridad

- **Red del navegador de auditoría**: todo su tráfico (navegación, redirecciones,
  iframes, scripts, websockets) pasa por la **pasarela de salida**
  (`src/net/egressGate.ts`, proceso aparte). La pasarela resuelve el DNS ella misma,
  exige que **todas** las IP sean públicas y conecta a la IP ya validada (evita
  *DNS rebinding*). Bloquea loopback, redes privadas, CGNAT, link-local
  (`169.254.169.254`), multicast, reservadas e IPv6 equivalentes; solo puertos 80/443.
  Además, el worker filtra cada solicitud (esquema, credenciales, IP literales,
  nombres internos) y limita solicitudes, bytes, páginas, tiempo y conexiones por
  destino; respeta `429`/`Retry-After` con un único reintento.
- **Navegador**: Chromium con sandbox, contextos nuevos sin credenciales ni
  perfiles compartidos, sin descargas, permisos, ventanas emergentes, service
  workers ni websockets; QUIC y WebRTC fuera del proxy desactivados; TLS sin relajar.
  Si aparece CAPTCHA o bloqueo, se registra y se detiene esa parte.
- **App**: por defecto solo acepta peticiones a `localhost`. Si se publica,
  `REQUIRE_AUTH=true` exige contraseña y sesión firmada (cookie HttpOnly,
  SameSite=Strict). Cada ruta comprueba acceso; las mutaciones exigen mismo origen.
  Entradas validadas con zod; SQL siempre parametrizado; textos externos
  renderizados como texto; enlaces mostrados solo si pasan la validación;
  evidencias servidas con control de acceso y sin caché.
- **Logs**: JSON con identificador de ejecución; URLs sin parámetros; sin HTML,
  cabeceras, cookies ni credenciales.
- **Sin modelos de IA**: todas las comprobaciones son deterministas.

## 6. Privacidad y retención

- Se guarda lo mínimo: datos del negocio, canales comerciales publicados (con
  fuente, fecha y permisos), nombres y dominios de cookies (**nunca sus valores**),
  URLs sin parámetros y capturas **recortadas** al aviso de cookies o a la vista
  afectada.
- No se adivinan correos, no se prueban buzones por SMTP y no se guardan correos
  personales de empleados (solo buzones de rol del dominio oficial).
- Capturas: caducan a los `EVIDENCE_RETENTION_DAYS` días (30 por defecto) y se
  borran automáticamente. Borrar la carpeta `data\` elimina todo.
- Notas privadas, estado de revisión y decisiones del revisor se guardan aparte y
  **no** se sobrescriben al repetir una comprobación.
- Permisos de persistencia y exportación por fuente y por contacto; se aplica el
  más restrictivo.

Antes de usar datos reales revisa: base jurídica y deber de información para
datos de contacto de profesionales, `EVIDENCE_RETENTION_DAYS`, permisos de
exportación de cada fuente, `REQUIRE_AUTH` si sale de tu PC, y los términos de
cada proveedor.

---

## 7. Modo real: qué falta para activarlo

`APP_MODE=real` funciona hoy con **OpenStreetMap** y con **importaciones CSV autorizadas**. Las
auditorías de webs reales están **desactivadas** hasta que se cumplan las tres
condiciones (`src/server/config.ts`):

1. `AUDITS_ENABLED=true`.
2. `AUDIT_GATE_URL` apuntando a la pasarela en modo real (`GATE_MODE=real npm run gate`).
3. `AUDIT_ISOLATION_CONFIRMED=true`, **solo** después de aislar la red con un control
   **externo a la app**: el worker y Chromium deben ejecutarse en un contenedor o
   máquina cuya única salida de red sea la pasarela. Ejemplo con Docker: worker en
   una red `internal: true` sin salida, y la pasarela conectada a esa red y a la red
   con Internet; o un firewall del sistema que bloquee toda salida del usuario del
   worker salvo hacia la pasarela. La pasarela sola no basta si el proceso del
   navegador puede abrir conexiones directas.

Mientras tanto, la demo y los datos importados siguen operativos.

### Fuente real de negocios

**OpenStreetMap (operativa, sin clave ni coste).** Con `APP_MODE=real` en `.env`,
la fuente «OpenStreetMap» aparece en el buscador y consulta la API pública Overpass
(`OSM_OVERPASS_URL`, varios servidores separados por comas; si uno está caído se usa
el siguiente). Condiciones y límites:

- Datos bajo licencia **ODbL**: se guardan y exportan, pero al reutilizarlos o
  publicarlos hay que citar «© colaboradores de OpenStreetMap».
- Primero salen los negocios con `addr:postcode` igual al CP (CP declarado). Después, los
  cercanos a direcciones con ese CP o dentro de un municipio con ese CP, o en 1,5 km del
  centro del CP (Nominatim): esos quedan «CP por verificar». Los que declaran otro CP no salen.
- OSM no confirma si un negocio sigue abierto (estado «desconocido»).
- Servidor público de uso razonable: si responde «saturado», espera unos minutos.

**Comprobación gratuita de webs (modo real, `WEB_VERIFY_ENABLED=true`).** Para cada negocio,
la app visita la web que indique la ficha y prueba los dominios con su nombre (`nombre.es`,
`.com`, `.cat` en Cataluña). Solo acepta una web si la página muestra el nombre del negocio
junto a su teléfono, dirección, CP o localidad. Si no hay ninguna: «No tiene web», con la
lista de dominios probados. Solo descarga HTML a través de la pasarela (que bloquea IPs
privadas); las auditorías con navegador siguen desactivadas hasta aislar la red.

**Google Places (preparada, necesita tu clave).** La fuente más completa. Para activarla:

1. En Google Cloud Console crea un proyecto, activa la facturación y habilita «Places API (New)».
2. Crea una clave de API y restríngela a «Places API (New)».
3. Pon `GOOGLE_PLACES_API_KEY=<tu clave>` en `.env` (nunca en Git) y reinicia `npm run dev`.

Cada página de 20 resultados con teléfono y web se factura como «Text Search Enterprise»
(una búsqueda general hace entre 3 y 20 consultas). Por los términos de Google, los datos
de esta fuente se guardan con atribución pero **no se exportan**.
Notas sobre Google Places (condiciones específicas de Google Maps Platform,
modificadas el 15-10-2026; revisar las del EEE si la cuenta factura en el EEE):

- Su disponibilidad técnica y el permiso para guardar o exportar son cosas distintas.
- Se pueden guardar los `place_id`; latitud y longitud solo hasta 30 días; el resto
  del contenido sigue las restricciones generales de caché y **exportación** del
  contrato (en la práctica, no se puede construir un CRM copiando resultados).
- No puede mostrarse junto a mapas que no sean de Google y exige atribución.

Si se integra, el proveedor debe declarar `permissions.persist/export` en
`src/providers/types.ts` para que la app desactive guardado y exportación de lo
no permitido. **No** se extraen datos de Google Maps, directorios ni buscadores
automatizando su interfaz.

---

## 7 bis. Escáner por municipio

La portada es un escáner: escribe el nombre de un municipio (por ejemplo «Montornès del Vallès») o usa
«Usar mi ubicación». Solo funciona en modo real (`APP_MODE=real`).

1. Se acepta un municipio de Cataluña (aunque esté sin acentos o con alguna falta) o un código postal.
   Fuente principal: **Overture Maps** (places, datos abiertos de Meta, Microsoft, Amazon…; CDLA Permissive 2.0),
   leída con DuckDB solo para la zona del municipio. OpenStreetMap completa lo que falte.
   Antes, Nominatim localiza el municipio y Overpass descarga todos los comercios y servicios de su término
   municipal (OpenStreetMap, © colaboradores de OpenStreetMap, ODbL). Las cadenas se excluyen.
2. Cada negocio se clasifica en una categoría (clínicas, dentistas, peluquerías, restaurantes, talleres…).
3. Para cada uno se comprueba la web (la de la ficha y dominios probables con su nombre). Si no aparece
   ninguna que coincida, se muestra «No tiene web» con los dominios probados.
4. En las webs encontradas se busca lo que se ve: WhatsApp, reservas o citas online, chat, formulario y correo.
5. La ficha muestra qué le pasa, cuántos competidores de su categoría hay en el municipio, qué se le
   puede ofrecer y cómo lo sabemos. No se muestran precios.

Límites: `SCAN_MAX_BUSINESSES` (600 por defecto) y `WEB_RECHECK_DAYS` (14): una web comprobada hace menos
días no se vuelve a comprobar. La búsqueda por código postal sigue en «Por código postal».
«No se encontró» en la web solo se refiere a las páginas revisadas (portada y una de contacto o reservas).

## 8. Estructura

```
db/migrations/        esquema SQLite
src/providers/        fuentes (demo, CSV) y buscador web
src/resolver/         atribución de la web y contactos publicados
src/audit/            motor de auditoría, reglas y persistencia de evidencias
src/net/              pasarela de salida y políticas de URL/IP
src/jobs/             cola persistente y worker
src/importer, export/ CSV de entrada y salida
src/app, src/ui/      páginas, API y componentes
fixtures/             webs ficticias de la demo y las pruebas
tests/                pruebas (Vitest)
PROGRESO.md           estado del trabajo para retomarlo
```

Los trabajos (búsqueda, resolución, auditoría) se guardan en SQLite: no dependen
de mantener abierta una petición HTTP, se deduplican ante doble clic o recarga,
pueden cancelarse y se reanudan si el PC se apaga a mitad. Para un despliegue
multiusuario habría que mover base, cola y evidencias fuera del disco local.
