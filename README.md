# CajaQR

App Angular mobile-first para generar etiquetas con **código QR** y **código de barras (Code128)**, guardadas en `back_sys` (PostgreSQL).

## Qué hace

- **Nueva caja**: formulario con título y contenido. Al guardar, el backend asigna un código estable.
- **QR arriba**: codifica una URL pública opaca (`/archivo-cajas/publico/{token}/ver`) que muestra el contenido vigente. No incluye título ni texto en los píxeles del QR.
- **Barras abajo**: Code128 con el `codigo` estable asignado por el backend (ej. `CAJA-2026-000001`).
- **Códigos generados**: listado con búsqueda de registro, edición de título/contenido y descarga de PNG.
- **Editar sin cambiar códigos**: el `PUT` sólo acepta `titulo` y `contenido`; `codigo` y `token_publico` quedan intactos, así que la etiqueta impresa sigue siendo válida.
- **Descarga PNG** de 1080 px con título, contenido, QR y barras.

## Backend (`back_sys`)

Proyecto: `/Users/chak/Projects/hosprojects/medicalapp/back_sys`.

Módulo nuevo: `modules/archivo_cajas/` (modelo, esquemas, servicio, router) registrado en `main.py`.

| Método | Ruta | Autenticación | Uso |
| --- | --- | --- | --- |
| `GET` | `/archivo-cajas/` | JWT | Listado `{total, items}` |
| `GET` | `/archivo-cajas/{id}` | JWT | Detalle |
| `GET` | `/archivo-cajas/publico/{token}` | pública | Detalle JSON del QR |
| `GET` | `/archivo-cajas/publico/{token}/ver` | pública | Página HTML que abre el QR |
| `POST` | `/archivo-cajas/` | JWT editor/admin | Crear caja |
| `PUT` | `/archivo-cajas/{id}` | JWT editor/admin | Editar texto |

La tabla `archivo_cajas` se crea en la migración `migrations/090_archivo_cajas.sql` (rollback en `migrations/rollback/090_archivo_cajas_rollback.sql`). Para aplicarla:

```bash
cd /Users/chak/Projects/hosprojects/medicalapp/back_sys
PGPASSWORD='<pwd>' psql -h localhost -U <usuario> -d hospital \
  -v ON_ERROR_STOP=1 -f migrations/090_archivo_cajas.sql
```

Tests del módulo:

```bash
.venv/bin/python -m pytest tests/test_archivo_cajas.py -q
```

## Configuración de la API

Por defecto apunta a `http://localhost:8000` (igual que `environment.apiUrl` de `hospital3`). En producción se puede cambiar sin recompilar:

```html
<script>window.__CAJAQR_API_URL__ = 'https://www.htecpan.com/fah';</script>
```

La app reutiliza el JWT de medicalapp desde `localStorage['access_token']` y lo envía como `Authorization: Bearer ...`. Si no hay sesión, el formulario lo avisa; la vista pública del QR no requiere login.

## Desarrollo

```bash
pnpm install
pnpm start
```

Abre `http://localhost:4200/`. El backend debe estar corriendo en `http://localhost:8000` con CORS habilitado para `http://localhost:4200`.

## Build y pruebas

```bash
pnpm run build
pnpm exec ng test --watch=false
```

## Notas

- QR: `qrcode`. Barras: `jsbarcode` con formato `CODE128`.
- Code128 no admite acentos: el `codigo` se sanea a ASCII y se limita a 32 caracteres.
- El token público es opaco (`secrets.token_urlsafe`), por lo que el QR no expone IDs consecutivos.
- El contenido se edita en `back_sys`; al escanear el QR se ve siempre la versión actual.
# qr_data
# qr_data
# qr_data
