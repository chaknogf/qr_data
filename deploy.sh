#!/usr/bin/env bash
#
# Despliegue de CajaQR (Angular) en Nginx.
#
# Hace, de forma segura e idempotente:
#   1. Actualiza el checkout (opcional) e instala dependencias con pnpm.
#   2. Compila en modo producción con baseHref /qrdata/.
#   3. Publica el build en /var/www/qrdata de forma atómica (staging + swap),
#      guardando el build anterior en /var/www/qrdata.previous para rollback.
#   4. Inserta/actualiza el bloque `location /qrdata/` dentro del server block
#      HTTPS de www.htecpan.com en /etc/nginx/conf.d/htecpan.conf (con backup
#      y `nginx -t` antes de recargar).
#   5. Verifica por HTTPS que /qrdata/ sirve el build nuevo y que el SPA
#      responde en rutas profundas.
#
# Uso:
#   ./deploy.sh                 # deploy completo
#   ./deploy.sh --no-pull       # no hace git pull
#   ./deploy.sh --skip-nginx    # solo publica archivos (no toca /etc/nginx)
#   ./deploy.sh --build-only    # solo compila y valida el dist
#
# Variables sobreescribibles:
#   PROJECT_DIR, DEST_DIR, NGINX_CONF, BASE_HREF, PUBLIC_URL,
#   SERVER_NAME, NGINX_USER, NGINX_GROUP, GIT_PULL, INSTALL_NGINX, VERIFY.
#
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="${PROJECT_DIR:-$SCRIPT_DIR}"
DEST_DIR="${DEST_DIR:-/var/www/qrdata}"
NGINX_CONF="${NGINX_CONF:-/etc/nginx/conf.d/htecpan.conf}"
LOCATION_SRC="$PROJECT_DIR/deploy/nginx/qrdata-location.conf"
BASE_HREF="${BASE_HREF:-/qrdata/}"
PUBLIC_URL="${PUBLIC_URL:-https://www.htecpan.com/qrdata/}"
SERVER_NAME="${SERVER_NAME:-www.htecpan.com}"
NGINX_USER="${NGINX_USER:-nginx}"
NGINX_GROUP="${NGINX_GROUP:-nginx}"
GIT_PULL="${GIT_PULL:-1}"
INSTALL_NGINX="${INSTALL_NGINX:-1}"
VERIFY="${VERIFY:-1}"
BUILD_ONLY="${BUILD_ONLY:-0}"
SYSTEM_ONLY="${SYSTEM_ONLY:-0}"

DIST_DIR="$PROJECT_DIR/dist/qr-data/browser"
STAGING="$DEST_DIR.staging.$$"
PREVIOUS="$DEST_DIR.previous"
NGINX_BACKUP=""
SITE_SWAPPED=0
PREV_SHA="desconocido"

# ── Salida ───────────────────────────────────────────────────────────────────
if [ -t 1 ]; then
  C_INFO=$'\033[1;36m'; C_OK=$'\033[1;32m'; C_WARN=$'\033[1;33m'
  C_ERR=$'\033[1;31m'; C_TITLE=$'\033[1;35m'; C_OFF=$'\033[0m'
else
  C_INFO=""; C_OK=""; C_WARN=""; C_ERR=""; C_TITLE=""; C_OFF=""
fi
info()  { printf '\n%s── %s%s\n' "$C_INFO" "$*" "$C_OFF"; }
ok()    { printf '  %s✓ %s%s\n' "$C_OK" "$*" "$C_OFF"; }
warn()  { printf '  %s! %s%s\n' "$C_WARN" "$*" "$C_OFF" >&2; }
die()   { printf '%sERROR: %s%s\n' "$C_ERR" "$*" "$C_OFF" >&2; exit 1; }

usage() {
  cat <<'EOF'
Despliegue de CajaQR (Angular) en Nginx.

Uso:
  ./deploy.sh                 # deploy completo
  ./deploy.sh --no-pull       # no hace git pull
  ./deploy.sh --skip-nginx    # solo publica archivos (no toca /etc/nginx)
  ./deploy.sh --build-only    # solo compila y valida el dist
  ./deploy.sh --system-only   # publica el dist ya compilado (instala Nginx)
  ./deploy.sh --no-verify     # omite la verificación HTTPS posterior

Variables sobreescribibles:
  PROJECT_DIR, DEST_DIR, NGINX_CONF, BASE_HREF, PUBLIC_URL,
  SERVER_NAME, NGINX_USER, NGINX_GROUP, GIT_PULL, INSTALL_NGINX, VERIFY,
  BUILD_ONLY, SYSTEM_ONLY.
EOF
}

# ── Argumentos ───────────────────────────────────────────────────────────────
while [ $# -gt 0 ]; do
  case "$1" in
    --no-pull)    GIT_PULL=0 ;;
    --skip-nginx) INSTALL_NGINX=0 ;;
    --build-only) BUILD_ONLY=1; INSTALL_NGINX=0; VERIFY=0 ;;
    --system-only) SYSTEM_ONLY=1; GIT_PULL=0 ;;
    --no-verify)  VERIFY=0 ;;
    -h|--help)    usage; exit 0 ;;
    *) die "opción desconocida: $1 (usa --help)" ;;
  esac
  shift
done

# ── sudo / root ──────────────────────────────────────────────────────────────
if [ "$(id -u)" -eq 0 ]; then
  SUDO=()
elif command -v sudo >/dev/null 2>&1; then
  SUDO=(sudo)
else
  SUDO=()
  warn "No eres root y no hay sudo: los pasos del sistema fallarán."
fi

require_sudo() {
  [ "${#SUDO[@]}" -eq 0 ] && return 0
  if [ -t 0 ]; then
    "${SUDO[@]}" -v || die "No se pudo autenticar con sudo."
  else
    "${SUDO[@]}" -n true 2>/dev/null \
      || die "sudo necesita contraseña y no hay terminal interactiva. Ejecuta ./deploy.sh desde una terminal."
  fi
}

# Comandos de git: si se ejecutan con sudo/root hay que volver al usuario real
# del checkout para usar sus claves SSH (p. ej. SSH key de matrix).
PROJECT_USER="$(stat -c '%U' "$PROJECT_DIR" 2>/dev/null || echo matrix)"
GIT_AS=()
if [ "$(id -u)" -eq 0 ]; then
  GIT_AS=(runuser -u "$PROJECT_USER" -- git -C "$PROJECT_DIR")
elif [ "${SUDO[0]:-}" != "" ]; then
  GIT_AS=(sudo -u "${SUDO_USER:-matrix}" git -C "$PROJECT_DIR")
fi

# Los binarios de Node/pnpm viven en el shell del propietario (zsh + nvm).
# Con sudo/root se pierden (PATH de root sin nvm/pnpm), así que los pasos de
# dependencias/build se ejecutan con el shell interactivo del propietario.
as_project_user() {
  if [ "$(id -u)" -eq 0 ]; then
    sudo -i -u "$PROJECT_USER" zsh -ic "$1"
  elif [ "${SUDO[0]:-}" != "" ]; then
    sudo -i -u "${SUDO_USER:-matrix}" zsh -ic "$1"
  else
    zsh -ic "$1"
  fi
}

rollback_site() {
  [ "$SITE_SWAPPED" = 1 ] || return 0
  [ -d "$PREVIOUS" ] || return 0
  warn "Restaurando el build anterior desde $PREVIOUS"
  "${SUDO[@]}" rm -rf "$DEST_DIR"
  "${SUDO[@]}" mv "$PREVIOUS" "$DEST_DIR"
}

rollback_nginx() {
  [ -n "$NGINX_BACKUP" ] && [ -f "$NGINX_BACKUP" ] || return 0
  warn "Restaurando $NGINX_CONF desde $NGINX_BACKUP"
  "${SUDO[@]}" cp -a "$NGINX_BACKUP" "$NGINX_CONF"
}

on_error() {
  local code=$?
  rollback_site
  if [ -n "$NGINX_BACKUP" ] && [ -f "$NGINX_BACKUP" ]; then
    rollback_nginx
    "${SUDO[@]}" nginx -t >/dev/null 2>&1 && "${SUDO[@]}" systemctl reload nginx >/dev/null 2>&1 || true
  fi
  printf '\n%sDeploy abortado.%s\n' "$C_ERR" "$C_OFF" >&2
  exit "$code"
}
trap on_error ERR

# ── Comprobaciones previas ───────────────────────────────────────────────────
info "Comprobando entorno"
[ -f "$LOCATION_SRC" ] || die "No se encontró el bloque de Nginx: $LOCATION_SRC"
if [ "$SYSTEM_ONLY" = 1 ]; then
  [ -f "$DIST_DIR/index.html" ] \
    || die "No hay build en $DIST_DIR. Ejecuta ./deploy.sh (sin --system-only) primero."
  ok "Modo sistema: se publica el build existente"
else
  [ -f "$PROJECT_DIR/package.json" ] || die "No se encontró package.json en $PROJECT_DIR"
  command -v node >/dev/null 2>&1 || die "Node.js no está instalado."
  ok "Entorno listo"
fi

if [ "$BUILD_ONLY" != 1 ] || [ "$INSTALL_NGINX" = 1 ]; then
  require_sudo
fi

# ── Código y build ───────────────────────────────────────────────────────────
if [ "$SYSTEM_ONLY" != 1 ]; then
  if [ "$GIT_PULL" = 1 ] && [ -d "$PROJECT_DIR/.git" ]; then
    info "Actualizando repositorio (git pull --ff-only)"
    PREV_SHA="$(git -C "$PROJECT_DIR" rev-parse --short HEAD 2>/dev/null || echo desconocido)"
    "${GIT_AS[@]}" pull --ff-only origin main \
      || die "git pull falló. Resuélvelo o ejecuta con --no-pull."
    ok "Código en $(git -C "$PROJECT_DIR" rev-parse --short HEAD) (antes: $PREV_SHA)"
  fi

  case "$(node -p "process.versions.node.split('.')[0]")" in
    ''|*[!0-9]*) ;;
    *)
      if [ "$(node -p "process.versions.node.split('.')[0]")" -lt 20 ]; then
        warn "Node $(node -v) es antiguo; Angular 22 requiere Node 20.19+/22.12+/24+."
      fi
      ;;
  esac

  if ! as_project_user 'command -v pnpm >/dev/null 2>&1'; then
    info "Instalando pnpm"
    as_project_user 'command -v corepack >/dev/null 2>&1 || exit 1; corepack enable >/dev/null 2>&1 || true; corepack prepare "pnpm@12.16.1" --activate >/dev/null 2>&1 || true; command -v pnpm >/dev/null 2>&1'
    ok "pnpm $(as_project_user 'pnpm -v')"
  fi

  info "Instalando dependencias (pnpm install --frozen-lockfile)"
  as_project_user "cd '$PROJECT_DIR' && exec pnpm install --frozen-lockfile"
  ok "Dependencias al día"

  info "Compilando en producción (baseHref=$BASE_HREF)"
  as_project_user "cd '$PROJECT_DIR' && exec pnpm exec ng build --configuration=production --base-href='$BASE_HREF'"
fi

[ -f "$DIST_DIR/index.html" ] || die "El build no generó $DIST_DIR/index.html"
grep -qF "<base href=\"$BASE_HREF\"" "$DIST_DIR/index.html" \
  || die "El index.html generado no usa base href $BASE_HREF"
ok "Build listo: $DIST_DIR"

if [ "$BUILD_ONLY" = 1 ]; then
  info "Deploy omitido (--build-only). Build verificado."
  exit 0
fi

# ── Publicación atómica ──────────────────────────────────────────────────────
info "Publicando en $DEST_DIR"
"${SUDO[@]}" mkdir -p "$(dirname "$DEST_DIR")"
"${SUDO[@]}" rm -rf "$STAGING"
"${SUDO[@]}" cp -a "$DIST_DIR" "$STAGING"
"${SUDO[@]}" chown -R "$NGINX_USER:$NGINX_GROUP" "$STAGING"
"${SUDO[@]}" chmod -R u=rwX,g=rX,o=rX "$STAGING"
if command -v restorecon >/dev/null 2>&1; then
  "${SUDO[@]}" restorecon -R "$STAGING" >/dev/null 2>&1 \
    || "${SUDO[@]}" chcon -R -t httpd_sys_content_t "$STAGING" 2>/dev/null \
    || warn "No se pudieron ajustar los contextos SELinux del build."
fi

if [ -d "$DEST_DIR" ]; then
  "${SUDO[@]}" rm -rf "$PREVIOUS"
  "${SUDO[@]}" mv "$DEST_DIR" "$PREVIOUS"
  ok "Build anterior conservado en $PREVIOUS"
fi
"${SUDO[@]}" mv "$STAGING" "$DEST_DIR"
SITE_SWAPPED=1
ok "Archivos publicados ($(find "$DEST_DIR" -type f | wc -l) archivos)"

# ── Nginx ────────────────────────────────────────────────────────────────────
if [ "$INSTALL_NGINX" = 1 ]; then
  info "Configurando Nginx"
  [ -f "$NGINX_CONF" ] || die "No existe $NGINX_CONF"
  command -v python3 >/dev/null 2>&1 || die "python3 es necesario para el helper de Nginx."

  NGINX_BACKUP="$NGINX_CONF.bak.$(date +%Y%m%d_%H%M%S)"
  "${SUDO[@]}" cp -a "$NGINX_CONF" "$NGINX_BACKUP"
  ok "Backup de Nginx: $NGINX_BACKUP"

  "${SUDO[@]}" python3 "$PROJECT_DIR/deploy/nginx/ensure-location.py" \
    "$NGINX_CONF" "$LOCATION_SRC" "$SERVER_NAME" 443 \
    || die "No se pudo agregar la ruta /qrdata/ a $NGINX_CONF"

  if ! "${SUDO[@]}" nginx -t; then
    rollback_nginx
    "${SUDO[@]}" nginx -t >/dev/null 2>&1 || true
    die "nginx -t falló; se restauró la configuración anterior."
  fi
  "${SUDO[@]}" systemctl reload nginx
  ok "Nginx recargado"
fi

# ── Verificación ─────────────────────────────────────────────────────────────
if [ "$VERIFY" = 1 ]; then
  info "Verificando el deploy por HTTPS"
  command -v curl >/dev/null 2>&1 || { warn "curl no disponible; se omite la verificación."; VERIFY=0; }
fi
if [ "$VERIFY" = 1 ]; then
  EXPECTED_MAIN="$(grep -o 'main-[A-Za-z0-9]*\.js' "$DIST_DIR/index.html" 2>/dev/null | head -n1 || true)"
  BASE_URL="https://$SERVER_NAME$BASE_HREF"
  BODY="$(mktemp)"
  cleanup_body() { rm -f "$BODY"; }
  trap cleanup_body EXIT

  CURL=(curl -sS --max-time 10 --resolve "$SERVER_NAME:443:127.0.0.1")
  CODE="$("${CURL[@]}" -o "$BODY" -w '%{http_code}' "$BASE_URL" || true)"
  [ "$CODE" = 200 ] || die "$BASE_URL respondió $CODE (se esperaba 200)."
  grep -qF "<base href=\"$BASE_HREF\"" "$BODY" \
    || die "$BASE_URL no está sirviendo CajaQR (base href incorrecto)."
  if [ -n "$EXPECTED_MAIN" ]; then
    grep -qF "$EXPECTED_MAIN" "$BODY" \
      || die "El index.html servido no referencia $EXPECTED_MAIN: hay caché o una versión anterior."
  fi
  ok "index.html sirve el build nuevo"

  DEEP_URL="${BASE_URL}archivo/123"
  CODE="$("${CURL[@]}" -o "$BODY" -w '%{http_code}' "$DEEP_URL" || true)"
  [ "$CODE" = 200 ] || die "Ruta profunda $DEEP_URL respondió $CODE (fallback SPA roto)."
  grep -qF "<base href=\"$BASE_HREF\"" "$BODY" \
    || die "La ruta profunda no devolvió el index.html del SPA."
  ok "Fallback SPA funcionando"

  CODE="$("${CURL[@]}" -o /dev/null -w '%{http_code}' "https://$SERVER_NAME/qrdata" || true)"
  [ "$CODE" = 301 ] || warn "/qrdata respondió $CODE (se esperaba 301 a /qrdata/)."
  ok "Redirección /qrdata → /qrdata/"

  if [ -n "$EXPECTED_MAIN" ]; then
    CACHE="$("${CURL[@]}" -I "$BASE_URL$EXPECTED_MAIN" | tr -d '\r' | grep -i '^cache-control:' || true)"
    case "$CACHE" in
      *max-age=31536000*) ok "Assets con hash cacheados un año" ;;
      *) warn "Cache-Control inesperado en assets: ${CACHE:-ninguno}" ;;
    esac
  fi

  API_CODE="$("${CURL[@]}" -o /dev/null -w '%{http_code}' "https://$SERVER_NAME/fah/health" || true)"
  case "$API_CODE" in
    200|401|403) ok "Proxy /fah responde ($API_CODE)" ;;
    *) warn "El proxy /fah respondió $API_CODE; revisa back_sys." ;;
  esac
fi

# ── Resumen ──────────────────────────────────────────────────────────────────
printf '\n%s=====================================\n' "$C_TITLE"
printf ' DEPLOY COMPLETADO\n'
printf '=====================================%s\n' "$C_OFF"
printf '  URL:        %s\n' "$PUBLIC_URL"
printf '  Destino:    %s\n' "$DEST_DIR"
printf '  Nginx:      %s\n' "$NGINX_CONF"
if [ -n "$NGINX_BACKUP" ]; then
  printf '  Backup:     %s\n' "$NGINX_BACKUP"
fi
if [ -d "$PREVIOUS" ]; then
  printf '  Rollback:   sudo mv %s /tmp/qrdata.fallido && sudo mv %s %s && sudo systemctl reload nginx\n' \
    "$DEST_DIR" "$PREVIOUS" "$DEST_DIR"
fi
if [ -d "$PROJECT_DIR/.git" ]; then
  printf '  Código:     %s\n' "$(git -C "$PROJECT_DIR" rev-parse --short HEAD 2>/dev/null || echo '?')"
fi
