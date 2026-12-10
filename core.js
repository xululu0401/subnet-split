(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.AppCore = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var MAX_UINT32 = 4294967295;
  var MAX_SUBNETS = 16;
  var MAX_NAME_LEN = 40;
  var MAX_HOSTS = 16777214;
  var POW2 = [];
  for (var p = 0; p <= 32; p++) POW2.push(Math.pow(2, p));

  var PALETTE = [
    '#2563eb', '#0f766e', '#d97706', '#7c3aed',
    '#dc2626', '#0284c7', '#65a30d', '#c026d3',
    '#ea580c', '#0d9488', '#4f46e5', '#b45309',
    '#be123c', '#0369a1', '#4d7c0f', '#6d28d9'
  ];

  function intToIp(n) {
    var v = Math.floor(n);
    var o0 = Math.floor(v / 16777216) % 256;
    var o1 = Math.floor(v / 65536) % 256;
    var o2 = Math.floor(v / 256) % 256;
    var o3 = v % 256;
    return o0 + '.' + o1 + '.' + o2 + '.' + o3;
  }

  function hasLeadingZero(part) {
    return part.length > 1 && part.charCodeAt(0) === 48;
  }

  function parseCidr(raw, opts) {
    var o = opts || {};
    var minPrefix = typeof o.minPrefix === 'number' ? o.minPrefix : 0;
    var maxPrefix = typeof o.maxPrefix === 'number' ? o.maxPrefix : 32;
    if (typeof raw !== 'string') {
      return { ok: false, error: 'CIDR 必须是文本，例如 192.168.10.0/24' };
    }
    var s = raw.trim();
    if (!s) {
      return { ok: false, error: '请输入 CIDR 网段，例如 192.168.10.0/24' };
    }
    var m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/.exec(s);
    if (!m) {
      return { ok: false, error: '格式无效「' + s + '」，请使用 IPv4/前缀，例如 192.168.10.0/24' };
    }
    var octs = [];
    for (var i = 1; i <= 4; i++) {
      if (hasLeadingZero(m[i])) {
        return { ok: false, error: 'IP 段不允许前导零「' + m[i] + '」' };
      }
      var val = Number(m[i]);
      if (!Number.isInteger(val) || val < 0 || val > 255) {
        return { ok: false, error: 'IP 段超出 0–255 范围：「' + m[i] + '」' };
      }
      octs.push(val);
    }
    if (hasLeadingZero(m[5])) {
      return { ok: false, error: '前缀长度不允许前导零「' + m[5] + '」' };
    }
    var prefix = Number(m[5]);
    if (!Number.isInteger(prefix) || prefix < minPrefix || prefix > maxPrefix) {
      return { ok: false, error: '前缀长度 /' + m[5] + ' 超出允许范围（/' + minPrefix + ' 到 /' + maxPrefix + '）' };
    }
    var ip = (((octs[0] * 256 + octs[1]) * 256 + octs[2]) * 256 + octs[3]);
    var size = POW2[32 - prefix];
    var net = Math.floor(ip / size) * size;
    var broadcast = net + size - 1;
    var maskInt = prefix === 0 ? 0 : (4294967296 - size);
    var wildcardInt = size - 1;
    return {
      ok: true,
      raw: s,
      inputIp: intToIp(ip),
      net: net,
      broadcast: broadcast,
      prefix: prefix,
      size: size,
      normalized: intToIp(net) + '/' + prefix,
      netIp: intToIp(net),
      broadcastIp: intToIp(broadcast),
      mask: intToIp(maskInt),
      wildcard: intToIp(wildcardInt),
      wasHostBitsNonZero: ip !== net
    };
  }

  function getReserveInfo(reserveMode) {
    if (reserveMode === 'cloud5') {
      return {
        mode: 'cloud5',
        overhead: 5,
        minK: 3,
        maxParentPrefix: 29,
        frontReserve: 4,
        backReserve: 1,
        label: '云 VPC 常见扣 5（网络 + 网关/DNS/预留 + 广播）'
      };
    }
    return {
      mode: 'standard',
      overhead: 2,
      minK: 2,
      maxParentPrefix: 30,
      frontReserve: 1,
      backReserve: 1,
      label: '标准扣 2（网络地址 + 广播地址）'
    };
  }

  function calcBlockForHosts(hosts, reserveMode) {
    if (typeof hosts !== 'number' || !Number.isFinite(hosts) || !Number.isInteger(hosts) || hosts < 1 || hosts > MAX_HOSTS) {
      return { ok: false, error: '所需主机数必须是 1 到 ' + MAX_HOSTS + ' 之间的整数' };
    }
    var rInfo = getReserveInfo(reserveMode);
    var needed = hosts + rInfo.overhead;
    var k = rInfo.minK;
    while (k <= 24 && POW2[k] < needed) k++;
    if (k > 24) {
      return { ok: false, error: '单段所需主机数 ' + hosts + ' 加上保留位后超过 /8 上限' };
    }
    var size = POW2[k];
    var prefix = 32 - k;
    var usable = size - rInfo.overhead;
    var spare = usable - hosts;
    var prevSize = k > rInfo.minK ? POW2[k - 1] : null;
    var prevUsable = prevSize !== null ? (prevSize - rInfo.overhead) : null;
    var canHalve = prevUsable !== null && prevUsable >= 1 && hosts > prevUsable;
    var cutToHalf = canHalve ? (hosts - prevUsable) : null;
    var prevPrefix = canHalve ? (prefix + 1) : null;
    var addToDouble = spare + 1;
    return {
      ok: true,
      hosts: hosts,
      k: k,
      size: size,
      prefix: prefix,
      usable: usable,
      spare: spare,
      canHalve: canHalve,
      cutToHalf: cutToHalf,
      prevUsable: prevUsable,
      prevSize: prevSize,
      prevPrefix: prevPrefix,
      addToDouble: addToDouble
    };
  }

  function decomposeRangeToCidrs(start, end) {
    if (start > end || start < 0 || end > MAX_UINT32) return [];
    var blocks = [];
    var pos = start;
    while (pos <= end) {
      var maxK = 0;
      for (var k = 0; k <= 32; k++) {
        var sz = POW2[k];
        if (pos % sz !== 0) break;
        if (pos + sz - 1 > end) break;
        maxK = k;
      }
      var blockSize = POW2[maxK];
      var prefix = 32 - maxK;
      blocks.push({
        cidr: intToIp(pos) + '/' + prefix,
        net: pos,
        broadcast: pos + blockSize - 1,
        netIp: intToIp(pos),
        broadcastIp: intToIp(pos + blockSize - 1),
        prefix: prefix,
        size: blockSize
      });
      pos += blockSize;
    }
    return blocks;
  }

  function nextPow2(n) {
    var k = 0;
    while (k <= 32 && POW2[k] < n) k++;
    return k <= 32 ? { k: k, size: POW2[k] } : null;
  }

  function defaultState() {
    return {
      mode: 'split',
      parentCidr: '192.168.10.0/24',
      reserveMode: 'standard',
      subnets: [
        { name: '办公区 Wi-Fi', hosts: 63 },
        { name: '开发测试区', hosts: 50 },
        { name: '服务器机柜', hosts: 28 },
        { name: '访客与打印', hosts: 28 }
      ],
      checkParentCidr: '10.20.0.0/22',
      checkItems: [
        { name: '核心业务', cidr: '10.20.0.0/24' },
        { name: '灰度环境', cidr: '10.20.0.128/25' },
        { name: '运维跳板', cidr: '10.20.1.0/25' },
        { name: '外部测试', cidr: '10.20.4.0/25' }
      ]
    };
  }

  function computeSplit(input) {
    var errors = [];
    if (!input || typeof input !== 'object') {
      return { ok: false, errors: ['输入参数无效'] };
    }
    var reserveMode = input.reserveMode === 'cloud5' ? 'cloud5' : (input.reserveMode === 'standard' ? 'standard' : null);
    if (!reserveMode) {
      return { ok: false, errors: ['保留地址口径必须是 standard 或 cloud5'] };
    }
    var rInfo = getReserveInfo(reserveMode);
    var parent = parseCidr(input.parentCidr, { minPrefix: 8, maxPrefix: rInfo.maxParentPrefix });
    if (!parent.ok) { errors.push('母网段：' + parent.error); }

    var rawList = Array.isArray(input.subnets) ? input.subnets : [];
    if (rawList.length < 1 || rawList.length > MAX_SUBNETS) {
      errors.push('子网数量须在 1 到 ' + MAX_SUBNETS + ' 之间');
    }

    var parsedRows = [];
    for (var i = 0; i < rawList.length; i++) {
      var row = rawList[i] || {};
      var rawName = typeof row.name === 'string' ? row.name.trim() : '';
      if (rawName.length > MAX_NAME_LEN) {
        errors.push('第 ' + (i + 1) + ' 行名称超过 ' + MAX_NAME_LEN + ' 字上限');
      }
      var name = rawName || ('子网 #' + (i + 1));
      var hostsNum = typeof row.hosts === 'number' ? row.hosts : Number(String(row.hosts || '').trim());
      var blk = calcBlockForHosts(hostsNum, reserveMode);
      if (!blk.ok) {
        errors.push('第 ' + (i + 1) + ' 行「' + name + '」：' + blk.error);
      } else {
        parsedRows.push({
          origIndex: i,
          name: name,
          color: PALETTE[i % PALETTE.length],
          hosts: blk.hosts,
          k: blk.k,
          size: blk.size,
          prefix: blk.prefix,
          usable: blk.usable,
          spare: blk.spare,
          canHalve: blk.canHalve,
          cutToHalf: blk.cutToHalf,
          prevUsable: blk.prevUsable,
          prevSize: blk.prevSize,
          prevPrefix: blk.prevPrefix,
          addToDouble: blk.addToDouble
        });
      }
    }

    if (errors.length > 0) {
      return { ok: false, errors: errors };
    }

    var sorted = parsedRows.slice().sort(function (a, b) {
      if (b.size !== a.size) return b.size - a.size;
      return a.origIndex - b.origIndex;
    });

    var cursor = parent.net;
    var allocatedTotal = 0;
    var requiredTotal = 0;
    var requestedHostsTotal = 0;
    var usableHostsTotal = 0;
    var overflowCount = 0;
    var results = [];

    for (var j = 0; j < sorted.length; j++) {
      var it = sorted[j];
      requiredTotal += it.size;
      requestedHostsTotal += it.hosts;
      var fits = (cursor + it.size - 1) <= parent.broadcast;
      if (fits) {
        var net = cursor;
        var broadcast = net + it.size - 1;
        var firstUsable = net + rInfo.frontReserve;
        var lastUsable = broadcast - rInfo.backReserve;
        var maskInt = 4294967296 - it.size;
        allocatedTotal += it.size;
        usableHostsTotal += it.usable;
        cursor += it.size;
        results.push({
          origIndex: it.origIndex,
          order: j + 1,
          name: it.name,
          color: it.color,
          hosts: it.hosts,
          fits: true,
          cidr: intToIp(net) + '/' + it.prefix,
          net: net,
          broadcast: broadcast,
          netIp: intToIp(net),
          broadcastIp: intToIp(broadcast),
          firstUsableIp: intToIp(firstUsable),
          lastUsableIp: intToIp(lastUsable),
          mask: intToIp(maskInt),
          prefix: it.prefix,
          size: it.size,
          usable: it.usable,
          spare: it.spare,
          canHalve: it.canHalve,
          cutToHalf: it.cutToHalf,
          prevUsable: it.prevUsable,
          prevSize: it.prevSize,
          prevPrefix: it.prevPrefix,
          addToDouble: it.addToDouble,
          sharePct: (it.size / parent.size) * 100,
          hostUtilPct: (it.hosts / it.usable) * 100
        });
      } else {
        overflowCount++;
        results.push({
          origIndex: it.origIndex,
          order: j + 1,
          name: it.name,
          color: it.color,
          hosts: it.hosts,
          fits: false,
          cidr: '未分配（空间不足）',
          net: null,
          broadcast: null,
          netIp: '-',
          broadcastIp: '-',
          firstUsableIp: '-',
          lastUsableIp: '-',
          mask: intToIp(4294967296 - it.size),
          prefix: it.prefix,
          size: it.size,
          usable: it.usable,
          spare: it.spare,
          canHalve: it.canHalve,
          cutToHalf: it.cutToHalf,
          prevUsable: it.prevUsable,
          prevSize: it.prevSize,
          prevPrefix: it.prevPrefix,
          addToDouble: it.addToDouble,
          sharePct: (it.size / parent.size) * 100,
          hostUtilPct: (it.hosts / it.usable) * 100
        });
      }
    }

    var freeBlocks = cursor <= parent.broadcast ? decomposeRangeToCidrs(cursor, parent.broadcast) : [];
    var freeTotal = parent.size - allocatedTotal;
    var allFit = overflowCount === 0;
    var shortfall = allFit ? 0 : (requiredTotal - parent.size);

    var minPow = nextPow2(Math.max(requiredTotal, POW2[rInfo.minK]));
    var minParentPrefix = (minPow && minPow.k <= 24) ? (32 - minPow.k) : null;
    var minParentSize = minParentPrefix !== null ? POW2[32 - minParentPrefix] : null;
    var minParentCidr = null;
    if (minParentPrefix !== null) {
      var alignedNet = Math.floor(parent.net / minParentSize) * minParentSize;
      minParentCidr = intToIp(alignedNet) + '/' + minParentPrefix;
    }

    var suggestions = [];
    if (!allFit && minParentCidr) {
      suggestions.push({
        id: 'expand-parent',
        kind: 'expand_parent',
        title: '扩大母网段到 ' + minParentCidr,
        detail: '当前母网段共 ' + parent.size + ' 个地址，全部装下至少需要 ' + requiredTotal + ' 个地址（最小合规母网段 ' + minParentCidr + '，共 ' + minParentSize + ' 地址）。',
        payload: { parentCidr: minParentCidr }
      });
    }

    var halveCandidates = results.filter(function (r) {
      return r.canHalve && r.cutToHalf <= Math.max(4, Math.ceil(r.prevUsable * 0.15));
    }).sort(function (a, b) {
      if (a.cutToHalf !== b.cutToHalf) return a.cutToHalf - b.cutToHalf;
      return b.size - a.size;
    });
    for (var h = 0; h < Math.min(2, halveCandidates.length); h++) {
      var hc = halveCandidates[h];
      suggestions.push({
        id: 'halve-' + hc.origIndex,
        kind: 'trim_hosts',
        title: '把「' + hc.name + '」从 ' + hc.hosts + ' 台压到 ' + hc.prevUsable + ' 台',
        detail: '只减少 ' + hc.cutToHalf + ' 台，就能从 /' + hc.prefix + '（' + hc.size + ' 地址）缩到 /' + hc.prevPrefix + '（' + hc.prevSize + ' 地址），立省 ' + (hc.size - hc.prevSize) + ' 个地址。',
        payload: { origIndex: hc.origIndex, hosts: hc.prevUsable }
      });
    }

    if (reserveMode === 'standard') {
      suggestions.push({
        id: 'switch-cloud5',
        kind: 'switch_reserve',
        title: '切到「云 VPC 扣 5」口径复核',
        detail: '如果你要部署在常见云平台 VPC（每段多留网关/DNS/预留共 5 个地址），可一键切换看是否触发翻倍或溢出。',
        payload: { reserveMode: 'cloud5' }
      });
    } else {
      suggestions.push({
        id: 'switch-standard',
        kind: 'switch_reserve',
        title: '切回「标准扣 2」口径',
        detail: '普通局域网或自建路由通常只扣网络地址和广播地址共 2 个，切回可释放部分容量。',
        payload: { reserveMode: 'standard' }
      });
    }

    return {
      ok: true,
      mode: 'split',
      parent: parent,
      reserveInfo: rInfo,
      allFit: allFit,
      overflowCount: overflowCount,
      shortfall: shortfall,
      allocatedTotal: allocatedTotal,
      requiredTotal: requiredTotal,
      freeTotal: freeTotal,
      requestedHostsTotal: requestedHostsTotal,
      usableHostsTotal: usableHostsTotal,
      allocatedPct: (allocatedTotal / parent.size) * 100,
      hostEfficiencyPct: (requestedHostsTotal / parent.size) * 100,
      minParentPrefix: minParentPrefix,
      minParentCidr: minParentCidr,
      minParentSize: minParentSize,
      subnets: results,
      freeBlocks: freeBlocks,
      suggestions: suggestions
    };
  }

  function computeClash(input) {
    var errors = [];
    if (!input || typeof input !== 'object') {
      return { ok: false, errors: ['输入参数无效'] };
    }
    var parent = null;
    var rawParent = typeof input.checkParentCidr === 'string' ? input.checkParentCidr.trim() : '';
    if (rawParent) {
      var pRes = parseCidr(rawParent, { minPrefix: 0, maxPrefix: 32 });
      if (!pRes.ok) {
        errors.push('母网段边界：' + pRes.error);
      } else {
        parent = pRes;
      }
    }

    var rawItems = Array.isArray(input.checkItems) ? input.checkItems : [];
    if (rawItems.length < 2 || rawItems.length > MAX_SUBNETS) {
      errors.push('撞车检查需要 2 到 ' + MAX_SUBNETS + ' 条网段');
    }

    var items = [];
    for (var i = 0; i < rawItems.length; i++) {
      var row = rawItems[i] || {};
      var rawName = typeof row.name === 'string' ? row.name.trim() : '';
      if (rawName.length > MAX_NAME_LEN) {
        errors.push('第 ' + (i + 1) + ' 行名称超过 ' + MAX_NAME_LEN + ' 字上限');
      }
      var name = rawName || ('网段 #' + (i + 1));
      var cRes = parseCidr(row.cidr, { minPrefix: 0, maxPrefix: 32 });
      if (!cRes.ok) {
        errors.push('第 ' + (i + 1) + ' 行「' + name + '」：' + cRes.error);
      } else {
        items.push({
          origIndex: i,
          name: name,
          color: PALETTE[i % PALETTE.length],
          cidr: cRes.normalized,
          raw: cRes.raw,
          net: cRes.net,
          broadcast: cRes.broadcast,
          netIp: cRes.netIp,
          broadcastIp: cRes.broadcastIp,
          prefix: cRes.prefix,
          size: cRes.size,
          mask: cRes.mask,
          wasHostBitsNonZero: cRes.wasHostBitsNonZero,
          outOfParent: parent ? (cRes.net < parent.net || cRes.broadcast > parent.broadcast) : false,
          conflictCount: 0
        });
      }
    }

    if (errors.length > 0) {
      return { ok: false, errors: errors };
    }

    var conflicts = [];
    for (var a = 0; a < items.length; a++) {
      for (var b = a + 1; b < items.length; b++) {
        var ia = items[a];
        var ib = items[b];
        var ovStart = Math.max(ia.net, ib.net);
        var ovEnd = Math.min(ia.broadcast, ib.broadcast);
        if (ovStart <= ovEnd) {
          var relation = 'overlap';
          if (ia.net === ib.net && ia.broadcast === ib.broadcast) {
            relation = 'identical';
          } else if (ia.net <= ib.net && ia.broadcast >= ib.broadcast) {
            relation = 'a_contains_b';
          } else if (ib.net <= ia.net && ib.broadcast >= ia.broadcast) {
            relation = 'b_contains_a';
          }
          ia.conflictCount++;
          ib.conflictCount++;
          conflicts.push({
            aIndex: a,
            bIndex: b,
            aName: ia.name,
            bName: ib.name,
            aCidr: ia.cidr,
            bCidr: ib.cidr,
            relation: relation,
            overlapStartIp: intToIp(ovStart),
            overlapEndIp: intToIp(ovEnd),
            overlapCount: ovEnd - ovStart + 1
          });
        }
      }
    }

    var outOfParentItems = items.filter(function (x) { return x.outOfParent; });
    var totalSize = items.reduce(function (acc, x) { return acc + x.size; }, 0);

    // Compute non-overlapping repack proposal if parent exists or from min net
    var repackBaseNet = parent ? parent.net : items.reduce(function (m, x) { return Math.min(m, x.net); }, MAX_UINT32);
    var repackMinPow = nextPow2(totalSize);
    var repackPrefix = (repackMinPow && repackMinPow.k <= 24) ? (32 - repackMinPow.k) : null;
    var repackTargetParent = parent;
    var repackFitsParent = parent ? (totalSize <= parent.size) : true;
    if (!repackTargetParent && repackPrefix !== null) {
      var sz = POW2[32 - repackPrefix];
      var aligned = Math.floor(repackBaseNet / sz) * sz;
      repackTargetParent = parseCidr(intToIp(aligned) + '/' + repackPrefix, { minPrefix: 0, maxPrefix: 32 });
    }

    var repackItems = null;
    if (repackTargetParent && repackFitsParent) {
      var sorted = items.slice().sort(function (x, y) {
        if (y.size !== x.size) return y.size - x.size;
        return x.origIndex - y.origIndex;
      });
      var cur = repackTargetParent.net;
      var mapped = new Array(items.length);
      var okPack = true;
      for (var k = 0; k < sorted.length; k++) {
        var s = sorted[k];
        if (cur + s.size - 1 > repackTargetParent.broadcast) {
          okPack = false;
          break;
        }
        mapped[s.origIndex] = { name: s.name, cidr: intToIp(cur) + '/' + s.prefix };
        cur += s.size;
      }
      if (okPack) repackItems = mapped;
    }

    var suggestions = [];
    if ((conflicts.length > 0 || outOfParentItems.length > 0) && repackItems) {
      suggestions.push({
        id: 'repack-clash',
        kind: 'repack_clash',
        title: '按原大小无冲突重排到 ' + repackTargetParent.normalized + ' 内',
        detail: '保持各段前缀大小不变，从大到小重新对齐排布，立即消除 ' + conflicts.length + ' 组撞车与 ' + outOfParentItems.length + ' 处越界。',
        payload: { checkItems: repackItems, checkParentCidr: repackTargetParent.normalized }
      });
    } else if (parent && !repackFitsParent && repackPrefix !== null) {
      var needSz = POW2[32 - repackPrefix];
      var alignedParent = intToIp(Math.floor(parent.net / needSz) * needSz) + '/' + repackPrefix;
      suggestions.push({
        id: 'expand-check-parent',
        kind: 'expand_check_parent',
        title: '母网段至少需扩大到 ' + alignedParent,
        detail: '各段地址总计 ' + totalSize + '，超出当前母网段容量 ' + parent.size + '，先扩大边界再重排。',
        payload: { checkParentCidr: alignedParent }
      });
    }

    return {
      ok: true,
      mode: 'clash',
      parent: parent,
      items: items,
      conflicts: conflicts,
      outOfParentItems: outOfParentItems,
      totalSize: totalSize,
      isClean: conflicts.length === 0 && outOfParentItems.length === 0,
      repackItems: repackItems,
      suggestions: suggestions
    };
  }

  function escapeCsv(val) {
    var s = String(val === null || val === undefined ? '' : val);
    if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  function exportCsv(result) {
    if (!result || !result.ok) return '';
    var lines = [];
    if (result.mode === 'split') {
      lines.push(['分配序号', '子网名称', '需求主机', '分配CIDR', '子网掩码', '总地址数', '可用主机', '闲置主机', '可用范围', '广播地址', '状态'].map(escapeCsv).join(','));
      for (var i = 0; i < result.subnets.length; i++) {
        var s = result.subnets[i];
        lines.push([
          s.order, s.name, s.hosts, s.cidr, s.mask, s.size, s.usable, s.spare,
          s.fits ? (s.firstUsableIp + ' - ' + s.lastUsableIp) : '-',
          s.broadcastIp, s.fits ? '已分配' : '空间不足'
        ].map(escapeCsv).join(','));
      }
      for (var f = 0; f < result.freeBlocks.length; f++) {
        var fb = result.freeBlocks[f];
        lines.push([
          '空闲' + (f + 1), '未分配空闲块', 0, fb.cidr, intToIp(4294967296 - fb.size),
          fb.size, Math.max(0, fb.size - result.reserveInfo.overhead), '-',
          fb.netIp + ' - ' + fb.broadcastIp, fb.broadcastIp, '空闲'
        ].map(escapeCsv).join(','));
      }
    } else {
      lines.push(['序号', '网段名称', '归一化CIDR', '起始IP', '结束IP', '地址数', '冲突数', '是否越界'].map(escapeCsv).join(','));
      for (var j = 0; j < result.items.length; j++) {
        var it = result.items[j];
        lines.push([
          j + 1, it.name, it.cidr, it.netIp, it.broadcastIp, it.size, it.conflictCount, it.outOfParent ? '越界' : '正常'
        ].map(escapeCsv).join(','));
      }
    }
    return lines.join('\n') + '\n';
  }

  function exportMarkdown(result) {
    if (!result || !result.ok) return '';
    var out = [];
    out.push('# 网段别打架 · IPv4 子网划分报告');
    out.push('');
    if (result.mode === 'split') {
      out.push('- 模式：按主机数自动切分（VLSM）');
      out.push('- 母网段：`' + result.parent.normalized + '`（共 ' + result.parent.size + ' 地址，' + result.parent.netIp + ' – ' + result.parent.broadcastIp + '）');
      out.push('- 保留口径：' + result.reserveInfo.label);
      out.push('- 总体结论：' + (result.allFit ? '全部装下' : ('空间不足，缺口 ' + result.shortfall + ' 地址')) + '；已分配 ' + result.allocatedTotal + '/' + result.parent.size + '（' + result.allocatedPct.toFixed(1) + '%），剩余 ' + result.freeTotal + ' 地址，需求主机合计 ' + result.requestedHostsTotal + ' 台。');
      out.push('');
      out.push('| 顺序 | 子网名称 | 需求主机 | 分配 CIDR | 掩码 | 可用范围 | 可用/闲置 |');
      out.push('|---|---|---:|---|---|---|---:|');
      for (var i = 0; i < result.subnets.length; i++) {
        var s = result.subnets[i];
        out.push('| ' + s.order + ' | ' + s.name.replace(/\|/g, '/') + ' | ' + s.hosts + ' | `' + s.cidr + '` | `' + s.mask + '` | ' + (s.fits ? (s.firstUsableIp + ' – ' + s.lastUsableIp) : '未分配') + ' | ' + s.usable + ' / ' + s.spare + ' |');
      }
      if (result.freeBlocks.length > 0) {
        out.push('');
        out.push('## 剩余空闲 CIDR 块');
        for (var f = 0; f < result.freeBlocks.length; f++) {
          out.push('- `' + result.freeBlocks[f].cidr + '`（' + result.freeBlocks[f].size + ' 地址）');
        }
      }
    } else {
      out.push('- 模式：已有网段撞车核对');
      out.push('- 母网段边界：' + (result.parent ? ('`' + result.parent.normalized + '`') : '未限制'));
      out.push('- 核对结论：' + (result.isClean ? '无重叠、无越界' : ('发现 ' + result.conflicts.length + ' 组重叠，' + result.outOfParentItems.length + ' 处越界')) + '。');
      out.push('');
      out.push('| 序号 | 名称 | CIDR | 起止范围 | 地址数 | 状态 |');
      out.push('|---|---|---|---|---:|---|');
      for (var j = 0; j < result.items.length; j++) {
        var it = result.items[j];
        var st = (it.conflictCount > 0 ? ('冲突×' + it.conflictCount) : '无冲突') + (it.outOfParent ? ' / 越界' : '');
        out.push('| ' + (j + 1) + ' | ' + it.name.replace(/\|/g, '/') + ' | `' + it.cidr + '` | ' + it.netIp + ' – ' + it.broadcastIp + ' | ' + it.size + ' | ' + st + ' |');
      }
      if (result.conflicts.length > 0) {
        out.push('');
        out.push('## 重叠明细');
        for (var c = 0; c < result.conflicts.length; c++) {
          var cf = result.conflicts[c];
          out.push('- 「' + cf.aName + '」（`' + cf.aCidr + '`）与「' + cf.bName + '」（`' + cf.bCidr + '`）重叠 ' + cf.overlapCount + ' 地址：`' + cf.overlapStartIp + ' – ' + cf.overlapEndIp + '`');
        }
      }
    }
    out.push('');
    out.push('> 说明：仅做 IPv4 数学算术与边界核对；默认数据为虚构示例；不联网扫描设备，不替代云平台/路由器的具体保留地址规范。');
    return out.join('\n') + '\n';
  }

  return {
    MAX_SUBNETS: MAX_SUBNETS,
    MAX_NAME_LEN: MAX_NAME_LEN,
    MAX_HOSTS: MAX_HOSTS,
    PALETTE: PALETTE,
    intToIp: intToIp,
    parseCidr: parseCidr,
    getReserveInfo: getReserveInfo,
    calcBlockForHosts: calcBlockForHosts,
    decomposeRangeToCidrs: decomposeRangeToCidrs,
    defaultState: defaultState,
    computeSplit: computeSplit,
    computeClash: computeClash,
    exportCsv: exportCsv,
    exportMarkdown: exportMarkdown
  };
});
