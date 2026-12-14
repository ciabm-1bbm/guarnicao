#!/usr/bin/env bash
# Publica os arquivos do adjunto no branch "ao-vivo-adjunto" do site.
# Commit órfão + push forçado: o branch guarda só a versão mais recente
# (não acumula histórico) e não dispara recompilação do GitHub Pages.
# As páginas leem pelo raw.githubusercontent.com, que tem cache de ~5 min.
set -euo pipefail
ARQS=()
for f in dados/RELATORIO_ADJUNTO.json dados/PAINEL_MES_ATUAL.csv; do [ -s "$f" ] && ARQS+=("$f"); done
[ ${#ARQS[@]} -eq 0 ] && { echo "Nada para publicar."; exit 0; }
D=$(mktemp -d)
mkdir -p "$D/dados"
for f in "${ARQS[@]}"; do cp "$f" "$D/$f"; done
cd "$D"
git init -q
git config user.name  "coletor-adjunto"
git config user.email "actions@users.noreply.github.com"
git add -A
git commit -qm "Ao vivo (adjunto) — $(TZ=America/Sao_Paulo date '+%d/%m %H:%M')"
git push -qf "https://x-access-token:${TOKEN_SITE}@github.com/ciabm-1bbm/site2027.git" HEAD:ao-vivo-adjunto
echo "Publicado: ${ARQS[*]}"
cd / && rm -rf "$D"
