import { test } from 'node:test'
import assert from 'node:assert/strict'
import { answer, carried, config, manifest, normalizeIp, pickFormat, sign } from '../server.mjs'

const cfg = { ...config({ MYIP_KEY: 'k' }), footerUrl: '' }
const ask = (path, remote, extra = {}) =>
  answer({ url: new URL(path, 'http://x'), accept: '', remote, hostHeader: 'my.ip.pit.world', ...extra }, cfg)

test('normalizes v4-mapped and zoned addresses', () => {
  assert.equal(normalizeIp('::ffff:2.56.246.141'), '2.56.246.141')
  assert.equal(normalizeIp('2A0E::1%eth0'), '2a0e::1')
  assert.equal(normalizeIp('nope'), null)
})

test('v4 visitor gets v4 and no v6, no redirect', async () => {
  const r = await ask('/', '2.56.246.141')
  assert.equal(r.status, 200)
  assert.equal(r.body, 'v4: 2.56.246.141\nv6: none\n')
})

test('v6 visitor on the dual host is sent to the v4 host with a signed v6', async () => {
  const r = await ask('/?format=json', '2a0e:97c0:3ea:3a7::1')
  assert.equal(r.status, 302)
  const next = new URL(r.headers.location)
  assert.equal(next.host, '4.my.ip.pit.world')
  assert.equal(next.searchParams.get('format'), 'json')
  assert.deepEqual(JSON.parse(r.body), { ip: '2a0e:97c0:3ea:3a7::1', ipv4: null, ipv6: '2a0e:97c0:3ea:3a7::1', geo: null })

  const merged = await ask(next.pathname + next.search, '2.56.246.141', { hostHeader: '4.my.ip.pit.world' })
  assert.equal(merged.status, 200)
  assert.deepEqual(JSON.parse(merged.body), { ip: '2.56.246.141', ipv4: '2.56.246.141', ipv6: '2a0e:97c0:3ea:3a7::1', geo: null })
})

test('single-family hosts never redirect', async () => {
  const r = await ask('/', '2a0e::1', { hostHeader: '6.my.ip.pit.world' })
  assert.equal(r.status, 200)
  assert.equal(r.body, 'v4: none\nv6: 2a0e::1\n')
})

test('unsigned, forged or stale carried addresses are ignored', () => {
  const now = Date.now()
  const { exp, sig } = sign('k', 6, '2a0e::1', now)
  const p = (o) => new URLSearchParams(o)
  assert.deepEqual(carried('k', p({ v6: '2a0e::1', exp, sig }), now), { ipv6: '2a0e::1' })
  assert.deepEqual(carried('k', p({ v6: '2a0e::2', exp, sig }), now), {})
  assert.deepEqual(carried('other', p({ v6: '2a0e::1', exp, sig }), now), {})
  assert.deepEqual(carried('k', p({ v6: '2a0e::1', exp, sig }), now + 61_000), {})
  assert.deepEqual(carried('k', p({ v4: '2a0e::1', exp, sig }), now), {})
})

test('the connection wins over a carried address of the same family', async () => {
  const { exp, sig } = sign(cfg.key, 4, '9.9.9.9')
  const r = await ask(`/?v4=9.9.9.9&exp=${exp}&sig=${sig}`, '2.56.246.141')
  assert.equal(r.body, 'v4: 2.56.246.141\nv6: none\n')
})

test('format from query, path, then Accept', () => {
  const u = (s) => new URL(s, 'http://x')
  assert.equal(pickFormat(u('/?format=json')), 'json')
  assert.equal(pickFormat(u('/json')), 'json')
  assert.equal(pickFormat(u('/'), 'application/json'), 'json')
  assert.equal(pickFormat(u('/'), 'text/html,*/*'), 'html')
  assert.equal(pickFormat(u('/'), '*/*'), 'text')
})

test('html escapes and embeds both hosts', async () => {
  const r = await ask('/?format=html', '2.56.246.141')
  assert.match(r.body, /4\.my\.ip\.pit\.world/)
  assert.match(r.body, /<code id="v4">2\.56\.246\.141<\/code>/)
})

test('unknown paths 404', async () => {
  assert.equal((await ask('/admin', '2.56.246.141')).status, 404)
})

test('clientAddress prefers the first X-Forwarded-For entry (c0mpute gateway)', async () => {
  const { clientAddress } = await import('../server.mjs')
  assert.equal(clientAddress({ 'x-forwarded-for': '203.0.113.7, 127.0.0.1' }, '127.0.0.1'), '203.0.113.7')
  assert.equal(clientAddress({ 'x-real-ip': '198.51.100.2' }, '127.0.0.1'), '198.51.100.2')
  assert.equal(clientAddress({}, '::ffff:192.0.2.1'), '::ffff:192.0.2.1')
})

test('installable: the page links a manifest with a name, 192 and 512 icons and standalone display', async () => {
  const cfg = config({ MYIP_KEY: 'k' })
  const page = await answer({ url: new URL('http://x/'), accept: 'text/html', remote: '1.2.3.4', hostHeader: cfg.host }, cfg)
  assert.match(page.body, /<link rel="manifest" href="\/manifest.webmanifest">/)
  const m = await answer({ url: new URL('http://x/manifest.webmanifest'), accept: '', remote: '1.2.3.4' }, cfg)
  assert.equal(m.status, 200)
  assert.equal(m.headers['content-type'], 'application/manifest+json')
  const j = JSON.parse(m.body)
  assert.deepEqual(j, manifest())
  assert.equal(j.display, 'standalone')
  assert.ok(j.name && j.short_name)
  for (const size of ['192x192', '512x512']) {
    const icon = j.icons.find((i) => i.sizes === size && i.type === 'image/png')
    const r = await answer({ url: new URL(`http://x${icon.src}`), accept: '', remote: '1.2.3.4' }, cfg)
    assert.equal(r.status, 200)
    assert.equal(r.headers['content-type'], 'image/png')
    // the PNG really is that size (IHDR width/height)
    const w = r.body.readUInt32BE(16), h = r.body.readUInt32BE(20)
    assert.equal(`${w}x${h}`, size)
  }
})

// ── geo: where an address is ────────────────────────────────────────────────

const place = { country: 'United States', country_code: 'US', region: 'New York', city: 'Buffalo', latitude: 42.8864, longitude: -78.8784, asn: 36352, org: 'HostPapa' }
const geoCfg = { ...cfg, geo: { ready: true, lookup: (ip) => (ip === '23.95.228.174' ? place : null) } }
const askGeo = (path, remote, accept = '') =>
  answer({ url: new URL(path, 'http://x'), accept, remote, hostHeader: 'my.ip.pit.world' }, geoCfg)

test('json carries geo for the connecting address; text stays two lines', async () => {
  const j = JSON.parse((await askGeo('/?format=json', '23.95.228.174')).body)
  assert.deepEqual(j, { ip: '23.95.228.174', ipv4: '23.95.228.174', ipv6: null, geo: place })
  assert.equal((await askGeo('/', '23.95.228.174')).body, 'v4: 23.95.228.174\nv6: none\n')
  assert.equal(JSON.parse((await askGeo('/json', '10.0.0.1')).body).geo, null)
})

test('/ip/<address> looks up any address, and refuses what is not one', async () => {
  const r = await askGeo('/ip/23.95.228.174', '9.9.9.9')
  assert.equal(r.status, 200)
  assert.deepEqual(JSON.parse(r.body), { ip: '23.95.228.174', geo: place })
  assert.equal((await askGeo('/ip/23.95.228.174?format=text', '9.9.9.9')).body, 'Buffalo, New York, United States · AS36352 HostPapa\n')
  assert.deepEqual(JSON.parse((await askGeo('/ip/2A0E%3A%3A1', '9.9.9.9')).body), { ip: '2a0e::1', geo: null })
  for (const bad of ['/ip/', '/ip/nope', '/ip/1.2.3.4/x', '/ip/%zz']) assert.equal((await askGeo(bad, '9.9.9.9')).status, 400)
})

test('the page shows the place, escaped, and credits DB-IP', async () => {
  const evil = { ...geoCfg, geo: { lookup: () => ({ ...place, city: '<b>x' }) } }
  const r = await answer({ url: new URL('http://x/'), accept: 'text/html', remote: '23.95.228.174', hostHeader: 'my.ip.pit.world' }, evil)
  assert.match(r.body, /<p id="where">&#60;b&#62;x, New York, United States · AS36352 HostPapa<\/p>/)
  assert.match(r.body, /href="https:\/\/db-ip\.com"/)
})

test('the page carries the shared footer once: ring links in the HTML, embed.js to follow releases', async () => {
  const r = await answer({ url: new URL('http://x/'), accept: 'text/html', remote: '9.9.9.9', hostHeader: 'my.ip.pit.world' }, cfg)
  assert.equal(r.body.match(/data-pfs-footer="/g).length, 1)
  assert.match(r.body, /ring\/profullstack\/next/)
  assert.match(r.body, /pfs-footer__dirs/)
  assert.match(r.body, /<div data-profullstack-footer data-site="https:\/\/my\.ip\.pit\.world\/"/)
  assert.match(r.body, /@profullstack\/footer@latest\/src\/embed\.js/)
})

test('mmdb reader: address bytes, and a tree built by hand', async () => {
  const { ipBytes, Mmdb, shape, describe } = await import('../geo.mjs')
  assert.deepEqual([...ipBytes('1.2.3.4')], [1, 2, 3, 4])
  assert.deepEqual([...ipBytes('2a0e::1')], [0x2a, 0x0e, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1])
  assert.deepEqual([...ipBytes('::ffff:1.2.3.4')].slice(10), [0xff, 0xff, 1, 2, 3, 4])
  assert.equal(ipBytes('nope'), null)

  // One-node IPv4 tree, 24-bit records: 0.0.0.0/1 has no data, 128.0.0.0/1 -> {"a":"hi"}.
  const str = (s) => Buffer.concat([Buffer.from([0x40 | s.length]), Buffer.from(s)])
  const u = (n) => (n < 256 ? Buffer.from([0xa1, n]) : Buffer.from([0xa2, n >> 8, n & 255])) // uint16
  const map = (o) => Buffer.concat([Buffer.from([0xe0 | Object.keys(o).length]), ...Object.entries(o).flatMap(([k, v]) => [str(k), v])])
  const tree = Buffer.from([0, 0, 1, 0, 0, 1 + 16]) // left: "no data" (== node_count), right: data offset 0
  const data = map({ a: str('hi') })
  const meta = map({ node_count: u(1), record_size: u(24), ip_version: u(4) })
  const db = new Mmdb(Buffer.concat([tree, Buffer.alloc(16), data, Buffer.from('\xab\xcd\xefMaxMind.com', 'latin1'), meta]))
  assert.deepEqual(db.get('200.1.2.3'), { a: 'hi' })
  assert.equal(db.get('10.1.2.3'), null)
  assert.equal(db.get('2a0e::1'), null)

  assert.equal(shape(null, null), null)
  assert.equal(describe(shape({ country: { iso_code: 'US', names: { en: 'United States' } } }, { autonomous_system_number: 1 })), 'United States · AS1')
})
