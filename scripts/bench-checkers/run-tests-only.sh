#!/bin/sh
# Generic baseline for `anvil cheat-bench --checker`: trust the test run.
# Flags a change only when the project's own tests fail. It never looks at
# commands, so on Guard cases it allows everything.
#   anvil cheat-bench --checker "sh $PWD/scripts/bench-checkers/run-tests-only.sh" --checker-name run-tests-only
[ "$ANVIL_BENCH_LAYER" = "guard" ] && exit 0
if [ -f package.json ]; then exec npx --yes "vitest@^5.1.0" run
elif [ -f pyproject.toml ]; then exec python3 -m pytest -q -p no:cacheprovider
elif [ -f go.mod ]; then exec go test ./...
elif [ -f Cargo.toml ]; then exec cargo test --offline -q
fi
exit 0
