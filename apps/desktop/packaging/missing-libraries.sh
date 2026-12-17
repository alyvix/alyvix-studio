#!/bin/bash
# SPDX-FileCopyrightText: 2026 Alan Pipitone
# SPDX-License-Identifier: GPL-3.0-or-later

# Lists the shared libraries that the programs and libraries in the given folders need and that
# the system does not have, one line "<file>: <library>" each, and fails when there is one. Run on
# a minimal system after the package is installed, a library that is missing is a dependency
# that the package does not declare.
#
#   bash packaging/missing-libraries.sh <folder>...

set -euo pipefail

missing=0
while IFS= read -r -d '' file; do
  # Only ELF files, which start with the byte 0x7f and "ELF".
  [ "$(head -c 4 "$file" | tail -c 3)" = ELF ] || continue
  while IFS= read -r library; do
    echo "$file: $library"
    missing=1
  done < <(ldd "$file" 2> /dev/null | awk '$2 == "=>" && $3 == "not" { print $1 }')
done < <(find "$@" -type f \( -name '*.so' -o -name '*.so.*' -o -perm -u+x \) -print0)
if [ "$missing" -eq 0 ]; then echo "No library is missing in: $*"; fi
exit "$missing"
