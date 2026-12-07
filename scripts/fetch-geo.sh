#!/bin/sh
# Fetch the DB-IP Lite city and ASN databases (CC BY 4.0, https://db-ip.com) into ./data.
# DB-IP publishes one file per month; early in a month the new one may not be up yet,
# so fall back to last month's.
set -eu
cd "$(dirname "$0")/.."
mkdir -p data
this=$(date -u +%Y-%m)
last=$(date -u -d "$(date -u +%Y-%m-15) -1 month" +%Y-%m 2>/dev/null || date -u -v-1m +%Y-%m)

fetch() { # fetch <dbip name> <local name>
  for month in "$this" "$last"; do
    url="https://download.db-ip.com/free/dbip-$1-lite-$month.mmdb.gz"
    if curl -fsSL --retry 2 --max-time 600 "$url" -o "data/$2.mmdb.gz"; then
      gunzip -f "data/$2.mmdb.gz"
      echo "data/$2.mmdb  $month  $(wc -c < "data/$2.mmdb") bytes"
      return 0
    fi
  done
  echo "could not fetch dbip-$1-lite for $this or $last" >&2
  return 1
}

fetch city city
fetch asn asn
