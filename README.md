# my.ip

Your public IPv4 **and** IPv6 in one answer.

```sh
$ curl -L my.ip.pit.world
v4: 2.56.246.141
v6: 2a0e:97c0:3ea:3a7::1

$ curl -L 'my.ip.pit.world/?format=json'
{"ip":"2.56.246.141","ipv4":"2.56.246.141","ipv6":"2a0e:97c0:3ea:3a7::1","geo":{…}}

$ curl my.ip.pit.world/ip/8.8.8.8
{"ip":"8.8.8.8","geo":{"country":"United States","country_code":"US","region":"California","city":"Mountain View","latitude":37.422,"longitude":-122.085,"asn":15169,"org":"Google LLC"}}
```

Also the Moshpit name `my.ip`, and a page for browsers at https://my.ip.pit.world.

## Why the `-L`

One HTTP request rides one address family, so no server can see both from one
connection. Three hosts make up for it:

| host | DNS | answers over |
| --- | --- | --- |
| `my.ip.pit.world` | A + AAAA | whichever your machine picks |
| `4.my.ip.pit.world` | A | IPv4 only |
| `6.my.ip.pit.world` | AAAA | IPv6 only |

A dual-stack machine reaches `my.ip.pit.world` over v6, gets one redirect to the
v4 host with its v6 address signed into the URL (HMAC, 60 s), and that response
carries both. A v4-only machine gets `v6: none` straight away. Without `-L` you
still get the half that was seen.

Formats: `?format=json|text|html`, `/json`, `/text`, or `Accept: application/json`.
Default is text; browsers get HTML. CORS is open.

## Where an address is

The JSON answer carries `geo` for `ip`, the address the request came from: country,
region, city, coordinates and the network (ASN and its organisation). `geo` is `null`
for private and unrouted addresses. The text answer is unchanged, so scripts that read
the `v4:` and `v6:` lines keep working.

`/ip/<address>` looks up any IPv4 or IPv6 address (`?format=text` for one line,
`400` for anything that is not an address). CORS is open and nothing is logged.

The location is that of the network, not the person: good to a city at best, and
wrong for VPNs, mobile carriers and anycast addresses.

Data is [DB-IP Lite](https://db-ip.com) (CC BY 4.0), read from two `.mmdb` files by
`geo.mjs`, a dependency-free MaxMind-format reader. The files are too big for the
repository, so fetch them:

```sh
scripts/fetch-geo.sh   # data/city.mmdb (~125 MB) + data/asn.mmdb (~10 MB), this month's
```

DB-IP republishes monthly, so fetch again and redeploy to refresh. Without the files
the server runs as before and answers `"geo": null`.

## CLI

`bin/myip` asks the two single-family hosts (falls back to ipify, then icanhazip):

```sh
myip            # v4: … / v6: …
myip --json     # {"ipv4":…,"ipv6":…}
myip -4 / -6    # one bare address
```

## Run

```sh
npm test
scripts/fetch-geo.sh                                         # the geo databases, into data/
PORT=8797 MYIP_KEY=$(openssl rand -hex 32) node server.mjs   # behind nginx, which sets X-Real-IP
c0mpute apps deploy . --name my-ip --port 8080 --health /health   # c0mpute Apps (Dockerfile)
```

Hosted on c0mpute Apps. No dependencies.
