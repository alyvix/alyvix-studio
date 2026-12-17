#!/bin/bash
# SPDX-FileCopyrightText: 2026 Alan Pipitone
# SPDX-License-Identifier: GPL-3.0-or-later

# Lists the SHA-256 and the path of every file in a folder, in a fixed order, so that two builds
# can be compared with diff. Links are listed with their target.
#
#   bash packaging/list-files.sh <folder>

set -euo pipefail

if command -v sha256sum > /dev/null; then sum=(sha256sum); else sum=(shasum -a 256); fi
cd "$1"
find . -type f -print0 | LC_ALL=C sort -z | xargs -0 "${sum[@]}"
find . -type l | LC_ALL=C sort | while IFS= read -r link; do
  echo "link $link -> $(readlink "$link")"
done
