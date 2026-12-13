#!/usr/bin/env bash
# nexxo-fp: b804e34a
# Usage: scripts/fp.sh <path-from-repo-root>   -> prints 8-hex fingerprint
# scripts/fp.sh --check                        -> verifies every tracked + new file's fingerprint
# scripts/fp.sh --fix <file>...                 -> replaces the placeholder "nexxo-fp: FP" with the real hash
set -euo pipefail
CODE="NX-7441376786701645"
fp() { printf '%s' "$CODE:$1" | shasum -a 256 | cut -c1-8; }
if [[ "${1:-}" == "--fix" ]]; then
  shift
  for f in "$@"; do f="${f#./}"; h=$(fp "$f"); sed -i.bak "s/nexxo-fp: FP\b/nexxo-fp: $h/; s/nexxo-fp: FP /nexxo-fp: $h /; s/nexxo-fp: FP$/nexxo-fp: $h/" "$f" && rm -f "$f.bak"; done
  exit 0
fi
if [[ "${1:-}" != "--check" ]]; then fp "$1"; exit 0; fi
fail=0
while IFS= read -r f; do
  case "$f" in *.json|*.lock|*.lockb|*.png|*.jpg|*.ico|*.svg|*.woff*|LICENSE|.gitignore|*.webp|next-env.d.ts) continue;; esac
  want=$(fp "$f")
  head=$(head -n 2 "$f")
  if ! grep -q "nexxo-fp: $want" <<<"$head"; then echo "MISSING/WRONG fp: $f (want $want)"; fail=1; fi
done < <(git ls-files --cached --others --exclude-standard)
[[ $fail == 0 ]] && echo "all fingerprints ok"
exit $fail
