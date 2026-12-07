// Where an address is: country, region, city, coordinates and network (ASN),
// read from MaxMind-format (.mmdb) databases on disk. No dependencies.
//
// The databases are DB-IP Lite (CC BY 4.0, https://db-ip.com), fetched by
// scripts/fetch-geo.sh into ./data. Without them every lookup answers null and
// the rest of my.ip works as before.

import { readFileSync } from 'node:fs'
import { isIPv4, isIPv6 } from 'node:net'

const MARKER = Buffer.from('\xab\xcd\xefMaxMind.com', 'latin1')

/** An address as bytes: 4 for IPv4, 16 for IPv6, null if it is neither. */
export function ipBytes(ip) {
  if (isIPv4(ip)) return Uint8Array.from(ip.split('.').map(Number))
  if (!isIPv6(ip)) return null
  let s = ip.split('%')[0]
  const tail = s.slice(s.lastIndexOf(':') + 1)
  if (isIPv4(tail)) {
    const [a, b, c, d] = tail.split('.').map(Number)
    s = `${s.slice(0, s.lastIndexOf(':') + 1)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`
  }
  const [head, rest] = s.split('::')
  const left = head ? head.split(':') : []
  const right = rest ? rest.split(':') : []
  const groups = rest === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill('0'), ...right]
  if (groups.length !== 8) return null
  const out = new Uint8Array(16)
  groups.forEach((g, i) => {
    const n = parseInt(g, 16)
    out[i * 2] = n >> 8
    out[i * 2 + 1] = n & 0xff
  })
  return out
}

/** One open .mmdb file. `get(ip)` is the record for that address, or null. */
export class Mmdb {
  constructor(buf) {
    const at = buf.lastIndexOf(MARKER)
    if (at < 0) throw new Error('not an mmdb file: no metadata marker')
    this.buf = buf
    this.base = 0 // metadata pointers are relative to the metadata itself
    this.base = at + MARKER.length
    this.meta = this.decode(this.base)[0]
    this.nodes = this.meta.node_count
    this.bits = this.meta.record_size
    if (![24, 28, 32].includes(this.bits)) throw new Error(`unsupported record size ${this.bits}`)
    this.nodeBytes = this.bits / 4
    this.treeBytes = this.nodes * this.nodeBytes
    this.base = this.treeBytes + 16 // data pointers are relative to the data section
    // An IPv4 address lives under ::/96 in an IPv6 tree: walk there once.
    this.v4Start = 0
    if (this.meta.ip_version === 6) {
      let n = 0
      for (let i = 0; i < 96 && n < this.nodes; i++) n = this.child(n, 0)
      this.v4Start = n
    }
  }

  static open(path) {
    return new Mmdb(readFileSync(path))
  }

  child(node, bit) {
    const b = this.buf
    const o = node * this.nodeBytes
    if (this.bits === 24) return bit ? b.readUIntBE(o + 3, 3) : b.readUIntBE(o, 3)
    if (this.bits === 28) {
      return bit ? ((b[o + 3] & 0x0f) << 24) | b.readUIntBE(o + 4, 3) : ((b[o + 3] & 0xf0) << 20) | b.readUIntBE(o, 3)
    }
    return bit ? b.readUInt32BE(o + 4) : b.readUInt32BE(o)
  }

  get(ip) {
    const bytes = ipBytes(ip)
    if (!bytes) return null
    let node = 0
    if (bytes.length === 4) {
      node = this.v4Start
    } else if (this.meta.ip_version === 4) {
      return null
    }
    for (let i = 0; i < bytes.length * 8 && node < this.nodes; i++) {
      node = this.child(node, (bytes[i >> 3] >> (7 - (i & 7))) & 1)
    }
    if (node <= this.nodes) return null // ran out of bits, or the "no data" record
    return this.decode(node - this.nodes + this.treeBytes)[0]
  }

  /** Decode the value at `o`; returns [value, offset after it]. */
  decode(o) {
    const b = this.buf
    const ctrl = b[o++]
    let type = ctrl >> 5
    if (type === 1) {
      const ss = (ctrl >> 3) & 3
      const v = ctrl & 7
      let p
      if (ss === 0) p = (v << 8) | b[o]
      else if (ss === 1) p = 2048 + ((v << 16) | b.readUInt16BE(o))
      else if (ss === 2) p = 526336 + ((v << 24) | b.readUIntBE(o, 3))
      else p = b.readUInt32BE(o)
      return [this.decode(this.base + p)[0], o + ss + 1]
    }
    if (type === 0) type = 7 + b[o++]
    let size = ctrl & 0x1f
    if (size === 29) size = 29 + b[o++]
    else if (size === 30) { size = 285 + b.readUInt16BE(o); o += 2 }
    else if (size === 31) { size = 65821 + b.readUIntBE(o, 3); o += 3 }

    switch (type) {
      case 2: return [b.toString('utf8', o, o + size), o + size]
      case 3: return [b.readDoubleBE(o), o + 8]
      case 4: return [b.subarray(o, o + size), o + size]
      case 5: case 6: return [size ? b.readUIntBE(o, size) : 0, o + size]
      case 8: return [size ? b.readIntBE(o, size) : 0, o + size]
      case 9: case 10: {
        let n = 0n
        for (let i = 0; i < size; i++) n = (n << 8n) | BigInt(b[o + i])
        return [n <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n) : n, o + size]
      }
      case 7: {
        const map = {}
        for (let i = 0; i < size; i++) {
          let key
          ;[key, o] = this.decode(o)
          ;[map[key], o] = this.decode(o)
        }
        return [map, o]
      }
      case 11: {
        const list = []
        for (let i = 0; i < size; i++) {
          let item
          ;[item, o] = this.decode(o)
          list.push(item)
        }
        return [list, o]
      }
      case 14: return [size !== 0, o]
      case 15: return [b.readFloatBE(o), o + 4]
      default: throw new Error(`unsupported mmdb type ${type}`)
    }
  }
}

const en = (names) => names?.en ?? null
const round = (n) => (typeof n === 'number' ? Math.round(n * 1e4) / 1e4 : null)

/** City and ASN records flattened into the one shape my.ip answers with. */
export function shape(city, asn) {
  if (!city && !asn) return null
  return {
    country: en(city?.country?.names),
    country_code: city?.country?.iso_code ?? null,
    region: en(city?.subdivisions?.[0]?.names),
    city: en(city?.city?.names),
    latitude: round(city?.location?.latitude),
    longitude: round(city?.location?.longitude),
    asn: asn?.autonomous_system_number ?? null,
    org: asn?.autonomous_system_organization ?? null,
  }
}

/** "Buffalo, New York, United States · AS36352 HostPapa", or '' when nothing is known. */
export function describe(g) {
  if (!g) return ''
  const place = [g.city, g.region, g.country].filter(Boolean).join(', ')
  const net = g.asn ? `AS${g.asn}${g.org ? ` ${g.org}` : ''}` : ''
  return [place, net].filter(Boolean).join(' · ')
}

/** Open the databases in `dir`. A missing or unreadable file just leaves that half null. */
export function openGeo(dir) {
  const open = (name) => {
    try { return Mmdb.open(new URL(name, dir)) } catch { return null }
  }
  const city = open('city.mmdb')
  const asn = open('asn.mmdb')
  const safe = (db, ip) => {
    try { return db?.get(ip) ?? null } catch { return null }
  }
  return {
    ready: Boolean(city || asn),
    built: city?.meta.build_epoch ? new Date(Number(city.meta.build_epoch) * 1000).toISOString().slice(0, 10) : null,
    lookup: (ip) => (ip ? shape(safe(city, ip), safe(asn, ip)) : null),
  }
}
