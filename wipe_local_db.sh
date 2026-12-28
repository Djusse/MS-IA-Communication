#!/usr/bin/env bash
# Vide uniquement la MySQL locale. Ne touche pas à MinIO ni aux fichiers du dépôt.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
BACKEND="$ROOT/Backend"

if [[ -x "$BACKEND/venv/bin/python" ]]; then
  PYTHON="$BACKEND/venv/bin/python"
elif [[ -x "$BACKEND/.venv/bin/python" ]]; then
  PYTHON="$BACKEND/.venv/bin/python"
else
  echo "Python du backend introuvable (Backend/venv ou Backend/.venv)." >&2
  exit 1
fi

exec "$PYTHON" "$BACKEND/scripts/wipe_local_database.py" "$@"
