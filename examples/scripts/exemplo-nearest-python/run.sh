#!/bin/sh
# Inicia o script Python repassando os argumentos do NyanGIF. Código 3 = dependência ausente.
# Starts the Python script with NyanGIF's arguments. Exit code 3 = missing dependency.
DIR="$(cd "$(dirname "$0")" && pwd)"
for PY in python3 python; do
  if command -v "$PY" >/dev/null 2>&1; then exec "$PY" "$DIR/nearest.py" "$@"; fi
done
echo "ERROR Python 3 não encontrado / Python 3 not found (https://www.python.org/downloads/)"
exit 3
