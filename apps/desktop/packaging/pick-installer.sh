#!/bin/bash
# SPDX-FileCopyrightText: 2026 Alan Pipitone
# SPDX-License-Identifier: GPL-3.0-or-later

# Prints the path of the one installer of a folder with the extension and the kind given: the
# offline installer has "-offline" in its name, the standard one has not.
#
#   bash packaging/pick-installer.sh <folder> <extension> standard|offline

set -euo pipefail

folder=$1 extension=$2 kind=$3
found=()
for file in "$folder"/*."$extension"; do
  case $file in
    *-offline*) this=offline ;;
    *) this=standard ;;
  esac
  if [ "$this" = "$kind" ] && [ -f "$file" ]; then found+=("$file"); fi
done
if [ "${#found[@]}" -ne 1 ]; then
  echo "Expected one $kind .$extension installer in $folder, found ${#found[@]}." >&2
  exit 1
fi
echo "${found[0]}"
