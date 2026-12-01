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

La URL base se resuelve sola (`src/app/api-base-url.ts`):

| Dónde corre la app | API usada |
| --- | --- |
| Dev server con puerto (p. ej. `http://localhost:62555` o `http://192.88.1.117:4200`) | `http://<host>:8000` |
| Producción en un dominio (`https://www.htecpan.com/qrdata`) | mismo origen + `/fah` (`https://www.htecpan.com/fah`) |

En desarrollo el backend (`back_sys`) acepta cualquier origen `http` y cualquier
host local/privado por CORS (`ENVIRONMENT != production`), así que no hace falta
registrar el puerto del dev server en `CORS_ORIGINS`.

Para forzar otra URL sin recompilar (p. ej. API en otro host):

```html
<script>window.__CAJAQR_API_URL__ = 'https://www.htecpan.com/fah';</script>
```

La app incluye un **login mínimo** que usa el endpoint existente
`POST /auth/login` de `back_sys` (mismo usuario de medicalapp). El JWT se guarda
en `localStorage['access_token']` y el interceptor lo envía como
`Authorization: Bearer ...`. Si `medicalapp` corre en el mismo origen
(producción: `www.htecpan.com`), ambas apps comparten esa sesión; en desarrollo
cada puerto tiene su propio `localStorage`, así que CajaQR pide el login una vez.
La vista pública del QR no requiere login.

## Desarrollo

```bash
pnpm install
pnpm start
```

Abre `http://localhost:4200/` (o el puerto que asigne Angular). El backend debe
estar corriendo en `http://localhost:8000`.

## Build y despliegue

```bash
pnpm run build   # producción, base href /qrdata/
pnpm exec ng test --watch=false
```

El build de producción usa `baseHref: /qrdata/` (`angular.json`) para servirse
en `https://www.htecpan.com/qrdata/`: copia `dist/qr-data/browser/` a esa ruta
en el servidor web. El backend expone la API en `https://www.htecpan.com/fah`
y la página pública del QR queda en
`https://www.htecpan.com/fah/archivo-cajas/publico/{token}/ver`.

### Despliegue automatizado (`deploy.sh`)

En el servidor (Fedora, Nginx + SELinux), desde el checkout del proyecto:

```bash
./deploy.sh
```

El script:

1. Hace `git pull --ff-only` (`--no-pull` para omitirlo), instala dependencias
   con `pnpm` y compila en producción con `baseHref=/qrdata/`.
2. Publica el build de forma **atómica** en `/var/www/qrdata`: copia a un
   directorio de staging, ajusta propietario (`nginx:nginx`), permisos y
   contexto SELinux (`restorecon`), y hace el swap. El build anterior queda en
   `/var/www/qrdata.previous` para rollback.
3. Agrega el bloque del proyecto [`deploy/nginx/qrdata-location.conf`](deploy/nginx/qrdata-location.conf)
   (marcadores `# BEGIN CajaQR` / `# END CajaQR`) dentro del `server` HTTPS de
   `www.htecpan.com` en `/etc/nginx/conf.d/htecpan.conf`: actualiza el bloque si
   ya existe, o lo inserta al final del server si no está. Con backup
   `htecpan.conf.bak.<fecha>`. Valida con `nginx -t` y solo entonces recarga
   Nginx; si falla, restaura la configuración anterior.
4. Verifica por HTTPS contra `127.0.0.1` que `/qrdata/` sirve el hash nuevo del
   build, que las rutas profundas caen en `index.html` (SPA) y que `/qrdata`
   redirige a `/qrdata/`.

Opciones: `--no-pull`, `--skip-nginx` (solo publica archivos), `--build-only`
(solo compila y valida el `dist`) y `--no-verify`.

Ruteo que agrega Nginx:

| Ruta | Comportamiento |
| --- | --- |
| `/qrdata` | `301` a `/qrdata/` |
| `/qrdata/` | `index.html` con `Cache-Control: no-cache` |
| `/qrdata/<ruta>` | fallback SPA a `/qrdata/index.html` |
| `/qrdata/*-<hash>.js\|css` | caché de un año (assets inmutables) |
| `/fah/...` | proxy existente a `back_sys` (`127.0.0.1:8015`) |

Permisos requeridos: el script usa `sudo` para escribir en `/var/www` y
`/etc/nginx`; ejecútalo desde una terminal (pide la contraseña una vez).

Rollback manual:

```bash
sudo rm -rf /var/www/qrdata
sudo mv /var/www/qrdata.previous /var/www/qrdata
# y, si aplica, restaurar el backup de Nginx:
sudo cp -a /etc/nginx/conf.d/htecpan.conf.bak.<fecha> /etc/nginx/conf.d/htecpan.conf
sudo nginx -t && sudo systemctl reload nginx
```

## Notas

- QR: `qrcode`. Barras: `jsbarcode` con formato `CODE128`.
- Code128 no admite acentos: el `codigo` se sanea a ASCII y se limita a 32 caracteres.
- El token público es opaco (`secrets.token_urlsafe`), por lo que el QR no expone IDs consecutivos.
- El contenido se edita en `back_sys`; al escanear el QR se ve siempre la versión actual.
# qr_data
# qr_data
# qr_data
