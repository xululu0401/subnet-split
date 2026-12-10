'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../core.js');

test('1. parseCidr handles valid IPv4, host-bit normalization, and rejects invalid inputs', () => {
  const ok = core.parseCidr('192.168.10.0/24');
  assert.equal(ok.ok, true);
  assert.equal(ok.normalized, '192.168.10.0/24');
  assert.equal(ok.netIp, '192.168.10.0');
  assert.equal(ok.broadcastIp, '192.168.10.255');
  assert.equal(ok.mask, '255.255.255.0');
  assert.equal(ok.size, 256);
  assert.equal(ok.wasHostBitsNonZero, false);

  const norm = core.parseCidr('192.168.10.55/24');
  assert.equal(norm.ok, true);
  assert.equal(norm.normalized, '192.168.10.0/24');
  assert.equal(norm.wasHostBitsNonZero, true);

  // /0 and /32 boundary
  const z = core.parseCidr('0.0.0.0/0');
  assert.equal(z.ok, true);
  assert.equal(z.size, 4294967296);
  assert.equal(z.broadcastIp, '255.255.255.255');
  const s32 = core.parseCidr('255.255.255.255/32');
  assert.equal(s32.ok, true);
  assert.equal(s32.size, 1);
  assert.equal(s32.mask, '255.255.255.255');

  // Invalid cases
  for (const bad of ['', '192.168.1.0', '256.0.0.0/24', '10.01.0.0/24', '10.0.0.0/33', '10.0.0.0/08', 'abc/24', '10.0.0.-1/24']) {
    assert.equal(core.parseCidr(bad).ok, false, `should reject ${bad}`);
  }
});

test('2. calcBlockForHosts threshold sides (standard vs cloud5) and halving math', () => {
  // Standard: /26 has 62 usable, /25 has 126 usable
  const b62 = core.calcBlockForHosts(62, 'standard');
  assert.equal(b62.prefix, 26);
  assert.equal(b62.size, 64);
  assert.equal(b62.usable, 62);
  assert.equal(b62.spare, 0);
  assert.equal(b62.addToDouble, 1);

  const b63 = core.calcBlockForHosts(63, 'standard');
  assert.equal(b63.prefix, 25);
  assert.equal(b63.size, 128);
  assert.equal(b63.usable, 126);
  assert.equal(b63.canHalve, true);
  assert.equal(b63.cutToHalf, 1);
  assert.equal(b63.prevUsable, 62);

  // Cloud5: /27 (32) has 27 usable; 28 hosts forces /26 (64)
  const c27 = core.calcBlockForHosts(27, 'cloud5');
  assert.equal(c27.prefix, 27);
  assert.equal(c27.usable, 27);
  const c28 = core.calcBlockForHosts(28, 'cloud5');
  assert.equal(c28.prefix, 26);
  assert.equal(c28.size, 64);
  assert.equal(c28.cutToHalf, 1);

  // Minimum block
  assert.equal(core.calcBlockForHosts(1, 'standard').prefix, 30);
  assert.equal(core.calcBlockForHosts(1, 'cloud5').prefix, 29);

  // Invalid hosts
  for (const bad of [0, -5, 1.5, NaN, Infinity, core.MAX_HOSTS + 1]) {
    assert.equal(core.calcBlockForHosts(bad, 'standard').ok, false);
  }
});

test('3. default fictional scenario exact anchor numbers & actionable suggestions', () => {
  const st = core.defaultState();
  const res = core.computeSplit(st);
  assert.equal(res.ok, true);
  assert.equal(res.allFit, true);
  assert.equal(res.parent.size, 256);
  assert.equal(res.allocatedTotal, 256);
  assert.equal(res.freeTotal, 0);
  assert.equal(res.requestedHostsTotal, 169);
  assert.equal(res.usableHostsTotal, 248);
  assert.equal(res.subnets[0].cidr, '192.168.10.0/25');
  assert.equal(res.subnets[0].firstUsableIp, '192.168.10.1');
  assert.equal(res.subnets[0].lastUsableIp, '192.168.10.126');
  assert.equal(res.subnets[1].cidr, '192.168.10.128/26');
  assert.equal(res.subnets[2].cidr, '192.168.10.192/27');
  assert.equal(res.subnets[3].cidr, '192.168.10.224/27');
  assert.equal(res.freeBlocks.length, 0);

  // Apply halving suggestion: trim 63 -> 62
  const trimSug = res.suggestions.find(s => s.kind === 'trim_hosts');
  assert.ok(trimSug);
  assert.equal(trimSug.payload.hosts, 62);
  const stTrim = JSON.parse(JSON.stringify(st));
  stTrim.subnets[trimSug.payload.origIndex].hosts = trimSug.payload.hosts;
  const resTrim = core.computeSplit(stTrim);
  assert.equal(resTrim.allocatedTotal, 192);
  assert.equal(resTrim.freeTotal, 64);
  assert.equal(resTrim.freeBlocks.length, 1);
  assert.equal(resTrim.freeBlocks[0].cidr, '192.168.10.192/26');

  // Switch to cloud5: overflows /24 -> needs /23
  const stCloud = Object.assign({}, st, { reserveMode: 'cloud5' });
  const resCloud = core.computeSplit(stCloud);
  assert.equal(resCloud.ok, true);
  assert.equal(resCloud.allFit, false);
  assert.equal(resCloud.requiredTotal, 320);
  assert.equal(resCloud.shortfall, 64);
  assert.equal(resCloud.minParentPrefix, 23);
  assert.equal(resCloud.minParentCidr, '192.168.10.0/23');
});

test('4. overflow & expand-parent suggestion resolves overflow completely', () => {
  const res = core.computeSplit({
    parentCidr: '10.0.0.0/26',
    reserveMode: 'standard',
    subnets: [
      { name: 'A', hosts: 50 },
      { name: 'B', hosts: 20 }
    ]
  });
  assert.equal(res.ok, true);
  assert.equal(res.allFit, false);
  assert.equal(res.overflowCount, 1);
  const exp = res.suggestions.find(s => s.kind === 'expand_parent');
  assert.ok(exp);
  assert.equal(exp.payload.parentCidr, '10.0.0.0/25');
  const res2 = core.computeSplit({
    parentCidr: exp.payload.parentCidr,
    reserveMode: 'standard',
    subnets: [
      { name: 'A', hosts: 50 },
      { name: 'B', hosts: 20 }
    ]
  });
  assert.equal(res2.allFit, true);
  assert.equal(res2.allocatedTotal, 96);
  assert.equal(res2.freeTotal, 32);
  assert.equal(res2.freeBlocks[0].cidr, '10.0.0.96/27');
});

test('5. clash check detects identical, containment, out-of-parent, and repack eliminates all clashes', () => {
  const st = core.defaultState();
  const res = core.computeClash(st);
  assert.equal(res.ok, true);
  assert.equal(res.isClean, false);
  assert.equal(res.conflicts.length, 1);
  assert.equal(res.conflicts[0].relation, 'a_contains_b');
  assert.equal(res.conflicts[0].overlapCount, 128);
  assert.equal(res.conflicts[0].overlapStartIp, '10.20.0.128');
  assert.equal(res.conflicts[0].overlapEndIp, '10.20.0.255');
  assert.equal(res.outOfParentItems.length, 1);
  assert.equal(res.outOfParentItems[0].name, '外部测试');

  const repack = res.suggestions.find(s => s.kind === 'repack_clash');
  assert.ok(repack);
  const res2 = core.computeClash({
    checkParentCidr: repack.payload.checkParentCidr,
    checkItems: repack.payload.checkItems
  });
  assert.equal(res2.ok, true);
  assert.equal(res2.isClean, true);
  assert.equal(res2.conflicts.length, 0);
  assert.equal(res2.outOfParentItems.length, 0);
});

test('6. 300 seeded randomized VLSM invariance & conservation crosscheck', () => {
  let seed = 20261210;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let t = 0; t < 300; t++) {
    const reserveMode = rand() < 0.35 ? 'cloud5' : 'standard';
    const parentPrefix = 16 + Math.floor(rand() * 10); // /16 .. /25
    const count = 1 + Math.floor(rand() * 12);
    const subnets = [];
    for (let i = 0; i < count; i++) {
      const maxH = Math.pow(2, 32 - parentPrefix - 1);
      const h = 1 + Math.floor(rand() * Math.min(2000, Math.max(4, maxH)));
      subnets.push({ name: 'S' + i, hosts: h });
    }
    const res = core.computeSplit({
      parentCidr: '10.128.0.0/' + parentPrefix,
      reserveMode,
      subnets
    });
    assert.equal(res.ok, true);
    // Theorem: allFit iff requiredTotal <= parent.size
    assert.equal(res.allFit, res.requiredTotal <= res.parent.size);

    // Every allocated block must be aligned, inside parent, and pairwise disjoint
    const allocs = res.subnets.filter(s => s.fits);
    for (let i = 0; i < allocs.length; i++) {
      const a = allocs[i];
      assert.equal(a.net % a.size, 0, 'alignment');
      assert.ok(a.net >= res.parent.net && a.broadcast <= res.parent.broadcast, 'within parent');
      assert.equal(a.broadcast - a.net + 1, a.size);
      assert.ok(a.usable >= a.hosts);
      for (let j = i + 1; j < allocs.length; j++) {
        const b = allocs[j];
        assert.ok(a.broadcast < b.net || b.broadcast < a.net, 'disjoint');
      }
    }

    // Conservation: allocated + free == parent.size, and free blocks aligned & disjoint
    const freeSum = res.freeBlocks.reduce((acc, fb) => acc + fb.size, 0);
    assert.equal(res.allocatedTotal + freeSum, res.parent.size);
    for (const fb of res.freeBlocks) {
      assert.equal(fb.net % fb.size, 0);
      assert.ok(fb.net >= res.parent.net && fb.broadcast <= res.parent.broadcast);
    }
  }
});

test('7. invalid inputs return structured errors without throwing', () => {
  assert.equal(core.computeSplit({ parentCidr: 'bad', reserveMode: 'standard', subnets: [{ name: 'a', hosts: 5 }] }).ok, false);
  assert.equal(core.computeSplit({ parentCidr: '10.0.0.0/24', reserveMode: 'invalid', subnets: [{ name: 'a', hosts: 5 }] }).ok, false);
  assert.equal(core.computeSplit({ parentCidr: '10.0.0.0/24', reserveMode: 'standard', subnets: [] }).ok, false);
  assert.equal(core.computeSplit({ parentCidr: '10.0.0.0/24', reserveMode: 'standard', subnets: [{ name: 'a', hosts: 0 }] }).ok, false);
  assert.equal(core.computeClash({ checkParentCidr: '10.0.0.0/24', checkItems: [{ name: 'only1', cidr: '10.0.0.0/25' }] }).ok, false);
  assert.equal(core.computeClash({ checkParentCidr: 'bad', checkItems: [{ name: 'a', cidr: '10.0.0.0/25' }, { name: 'b', cidr: '10.0.0.128/25' }] }).ok, false);
});

test('8. CSV and Markdown exports contain exact calculated figures', () => {
  const res = core.computeSplit(core.defaultState());
  const csv = core.exportCsv(res);
  const md = core.exportMarkdown(res);
  assert.ok(csv.includes('192.168.10.0/25'));
  assert.ok(csv.includes('192.168.10.224/27'));
  assert.ok(md.includes('192.168.10.0/24'));
  assert.ok(md.includes('256/256'));
  assert.ok(md.includes('169'));

  const clashRes = core.computeClash(core.defaultState());
  const clashCsv = core.exportCsv(clashRes);
  const clashMd = core.exportMarkdown(clashRes);
  assert.ok(clashCsv.includes('越界'));
  assert.ok(clashMd.includes('10.20.0.128 – 10.20.0.255'));
});
