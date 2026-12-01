#!/usr/bin/env python3
"""Inserta o actualiza el bloque `location /qrdata/` en un server block de Nginx.

Uso:
    ensure-location.py <nginx.conf> <qrdata-location.conf> [server_name] [puerto]

- Busca el server block que escucha en <puerto> (443 por defecto) y cuyo
  `server_name` contiene <server_name> (www.htecpan.com por defecto).
- Inserta el contenido del archivo entre marcadores:
      # BEGIN CajaQR (...)
      ...
      # END CajaQR (...)
  Si los marcadores ya existen, reemplaza solo ese rango (idempotente), de modo
  que los cambios futuros del bloque se aplican sin duplicarlo.
- No toca el archivo si el contenido ya está al día.

Pensado para ejecutarse con privilegios; `nginx -t` debe validar después.
Solo usa la biblioteca estándar.
"""

from __future__ import annotations

import re
import sys

BEGIN = "# BEGIN CajaQR (gestionado por deploy.sh)"
END = "# END CajaQR"
INDENT = "    "


def die(msg: str) -> None:
    print(f"ERROR: {msg}", file=sys.stderr)
    raise SystemExit(1)


def server_blocks(lines: list[str]) -> list[tuple[int, int]]:
    """Rangos (inicio, fin) de los bloques `server { ... }`."""
    blocks: list[tuple[int, int]] = []
    depth = 0
    start: int | None = None
    for i, line in enumerate(lines):
        if line.lstrip().startswith("#"):
            continue
        before = depth
        depth += line.count("{") - line.count("}")
        if before == 0 and depth > 0 and re.search(r"\bserver\s*\{", line):
            start = i
        elif start is not None and depth == 0:
            blocks.append((start, i))
            start = None
    return blocks


def marked_block(content: str) -> list[str]:
    indent_lines = [
        f"{INDENT}{line}" if line.strip() else line
        for line in content.splitlines(keepends=True)
    ]
    return [f"{INDENT}{BEGIN}\n", *indent_lines, f"{INDENT}{END}\n"]


def main(argv: list[str]) -> int:
    if len(argv) < 3:
        die("uso: ensure-location.py <nginx.conf> <qrdata-location.conf> [server_name] [puerto]")

    conf_path, block_path = argv[1], argv[2]
    server_name = argv[3] if len(argv) > 3 else "www.htecpan.com"
    port = argv[4] if len(argv) > 4 else "443"

    try:
        with open(conf_path, encoding="utf-8") as fh:
            lines = fh.read().splitlines(keepends=True)
        with open(block_path, encoding="utf-8") as fh:
            content = fh.read()
    except OSError as exc:
        die(f"no se pudo leer: {exc}")

    block = marked_block(content)

    begin_idx = next((i for i, line in enumerate(lines) if BEGIN in line), None)
    end_idx = next((i for i, line in enumerate(lines) if line.strip() == END), None)

    if begin_idx is not None or end_idx is not None:
        if begin_idx is None or end_idx is None or end_idx < begin_idx:
            die("marcadores CajaQR incompletos en el archivo; corrígelos a mano")
        current = lines[begin_idx : end_idx + 1]
        if current == block:
            print("  · location /qrdata/ ya está al día")
            return 0
        lines[begin_idx : end_idx + 1] = block
        action = "actualizado"
    else:
        target = None
        for start, end in server_blocks(lines):
            server = "".join(lines[start : end + 1])
            listens = re.search(r"^\s*listen\s+[^;]*\b" + re.escape(port) + r"\b", server, re.M)
            named = re.search(
                r"^\s*server_name\s+[^;]*\b" + re.escape(server_name) + r"\b", server, re.M
            )
            if listens and named:
                target = end
                break
        if target is None:
            die(f"no se encontró un server block :{port} con server_name {server_name}")
        lines[target:target] = block
        action = "insertado"

    try:
        with open(conf_path, "w", encoding="utf-8") as fh:
            fh.write("".join(lines))
    except OSError as exc:
        die(f"no se pudo escribir {conf_path}: {exc}")

    print(f"  ✓ bloque location /qrdata/ {action} en {conf_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
