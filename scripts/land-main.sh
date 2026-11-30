#!/usr/bin/env bash
# Lands this branch on main and releases it (scripts/land.ts says how); /metamax:land runs this file.
# A landing metamax starts by itself (METAMAX_LAND_ALONE=1, its land skill's "Landing by itself") hands land.ts the
# path of metamax's check in metamax's own checkout, never the branch's, and land.ts asks it, after metamax's review,
# before anything is pushed (scripts/land-alone.ts). The switch is not passed on, so nothing the landing starts sees it.
alone=()
if [ "${METAMAX_LAND_ALONE:-}" = 1 ]; then
  alone=(--alone "${METAMAX_HOME:+$METAMAX_HOME/scripts/land-alone-check.ts}")
fi
unset METAMAX_LAND_ALONE
exec bun "$(dirname "$0")/land.ts" ${alone[@]+"${alone[@]}"} "$@"
