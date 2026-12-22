#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
export PATH="$HOME/.blood/bin:$PATH"

if git grep --untracked -nE '(^|[^:"])//' -- '*.blood'; then
  echo "gate: comments are not allowed in the code" >&2
  exit 1
fi

blood test
blood check
blood lint
echo "gate ok ($(blood --version))"
