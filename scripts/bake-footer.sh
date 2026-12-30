#!/bin/sh
# Bake the shared footer into public/footer.html: the ring verifier reads the HTML and runs no
# script, then embed.js swaps in the @latest footer in the browser, so releases need no redeploy.
set -eu
cd "$(dirname "$0")/.."
site=https://my.ip.pit.world/
html=$(npx -y @profullstack/footer@latest html --site "$site" --since 2026)
printf '<div data-profullstack-footer data-site="%s" data-since="2026">\n%s\n</div>\n<script type="module" src="https://cdn.jsdelivr.net/npm/@profullstack/footer@latest/src/embed.js"></script>\n' "$site" "$html" > public/footer.html
grep -o 'data-pfs-footer="[^"]*"' public/footer.html
