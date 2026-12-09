#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DEST="${1:-${ROOT}/dist/LottiePrev}"

if [[ ! -f "${ROOT}/plugin.json" || ! -d "${ROOT}/src" ]]; then
  echo "error: run from LottiePrev repo (missing plugin.json or src/): ${ROOT}" >&2
  exit 1
fi

if [[ -z "${DEST}" || "${DEST}" == "/" || "${DEST}" == "." || "${DEST}" == ".." ]]; then
  echo "error: unsafe destination path: ${DEST}" >&2
  exit 1
fi

rm -rf "${DEST}"
mkdir -p "${DEST}"

cp "${ROOT}/plugin.json" "${DEST}/"
rsync -a --exclude '.DS_Store' "${ROOT}/src/" "${DEST}/src/"

if [[ -d "${DEST}/.git" ]]; then
  echo "error: .git unexpectedly present in ${DEST}" >&2
  exit 1
fi

echo "OK: ${DEST}"
du -sh "${DEST}" "${DEST}/src"
