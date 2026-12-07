# my.ip on c0mpute Apps (no dependencies: plain node:24 + server.mjs + geo.mjs)
FROM node:24-alpine
WORKDIR /app
# --chmod: the container runs as nobody, and a checkout made under umask 007
# would otherwise copy files that user cannot read.
COPY --chmod=755 package.json server.mjs geo.mjs ./
# DB-IP Lite city + ASN (.mmdb), fetched by scripts/fetch-geo.sh before the build.
# Without them the image still runs and answers geo: null.
COPY --chmod=755 data ./data
COPY --chmod=755 public ./public
COPY --chmod=755 bin ./bin
ENV PORT=8080 BIND=0.0.0.0
USER 65534:65534
EXPOSE 8080
CMD ["node", "server.mjs"]
