(function () {
  'use strict';
  var Core = window.AppCore;
  var STORAGE_KEY = 'subnet_split_v1';

  var state = loadSavedState() || Core.defaultState();
  var undoSnapshot = null;
  var lastResult = null;
  var flashNotice = '';

  var els = {
    tabSplit: document.getElementById('tab-split'),
    tabClash: document.getElementById('tab-clash'),
    errorBanner: document.getElementById('error-banner'),
    noticeBar: document.getElementById('notice-bar'),
    resultPanel: document.getElementById('result-panel'),
    resultHeading: document.getElementById('result-heading'),
    btnUndo: document.getElementById('btn-undo'),
    verdictBox: document.getElementById('verdict-box'),
    verdictTitle: document.getElementById('verdict-title'),
    verdictSub: document.getElementById('verdict-sub'),
    kpiGrid: document.getElementById('kpi-grid'),
    ribbonSection: document.getElementById('ribbon-section'),
    ribbon: document.getElementById('ribbon'),
    ribbonAxis: document.getElementById('ribbon-axis'),
    ribbonLegend: document.getElementById('ribbon-legend'),
    inputHeading: document.getElementById('input-heading'),
    splitControls: document.getElementById('split-controls'),
    clashControls: document.getElementById('clash-controls'),
    inpParent: document.getElementById('inp-parent'),
    selReserve: document.getElementById('sel-reserve'),
    inpCheckParent: document.getElementById('inp-check-parent'),
    rowsList: document.getElementById('rows-list'),
    btnAddRow: document.getElementById('btn-add-row'),
    btnSave: document.getElementById('btn-save'),
    btnReset: document.getElementById('btn-reset'),
    btnImport: document.getElementById('btn-import'),
    fileImport: document.getElementById('file-import'),
    detailPanel: document.getElementById('detail-panel'),
    detailHeading: document.getElementById('detail-heading'),
    detailTableWrap: document.getElementById('detail-table-wrap'),
    freeSection: document.getElementById('free-section'),
    freeChips: document.getElementById('free-chips'),
    sugPanel: document.getElementById('sug-panel'),
    sugList: document.getElementById('sug-list'),
    btnExpCsv: document.getElementById('btn-exp-csv'),
    btnExpMd: document.getElementById('btn-exp-md'),
    btnExpPng: document.getElementById('btn-exp-png'),
    btnExpJson: document.getElementById('btn-exp-json')
  };

  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function cloneState(st) {
    return JSON.parse(JSON.stringify(st));
  }

  function validateImportedState(obj) {
    if (!obj || typeof obj !== 'object') return null;
    var def = Core.defaultState();
    var mode = obj.mode === 'clash' ? 'clash' : 'split';
    var reserveMode = obj.reserveMode === 'cloud5' ? 'cloud5' : 'standard';
    var parentCidr = typeof obj.parentCidr === 'string' ? obj.parentCidr : def.parentCidr;
    var checkParentCidr = typeof obj.checkParentCidr === 'string' ? obj.checkParentCidr : def.checkParentCidr;
    var subnets = Array.isArray(obj.subnets) && obj.subnets.length >= 1 && obj.subnets.length <= Core.MAX_SUBNETS
      ? obj.subnets.map(function (s) {
          return { name: String((s && s.name) || ''), hosts: (s && s.hosts !== undefined) ? s.hosts : 1 };
        })
      : def.subnets;
    var checkItems = Array.isArray(obj.checkItems) && obj.checkItems.length >= 2 && obj.checkItems.length <= Core.MAX_SUBNETS
      ? obj.checkItems.map(function (c) {
          return { name: String((c && c.name) || ''), cidr: String((c && c.cidr) || '') };
        })
      : def.checkItems;
    var candidate = {
      mode: mode,
      parentCidr: parentCidr,
      reserveMode: reserveMode,
      subnets: subnets,
      checkParentCidr: checkParentCidr,
      checkItems: checkItems
    };
    var testRes = mode === 'split' ? Core.computeSplit(candidate) : Core.computeClash(candidate);
    if (!testRes.ok) return null;
    return candidate;
  }

  function loadSavedState() {
    try {
      var raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      return validateImportedState(JSON.parse(raw));
    } catch (e) {
      return null;
    }
  }

  function persistState() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      return true;
    } catch (e) {
      return false;
    }
  }

  function setNotice(msg) {
    flashNotice = msg || '';
    if (flashNotice) {
      els.noticeBar.textContent = flashNotice;
      els.noticeBar.classList.remove('hidden');
    } else {
      els.noticeBar.classList.add('hidden');
    }
  }

  function syncControlsFromState() {
    els.tabSplit.classList.toggle('active', state.mode === 'split');
    els.tabSplit.setAttribute('aria-selected', state.mode === 'split' ? 'true' : 'false');
    els.tabClash.classList.toggle('active', state.mode === 'clash');
    els.tabClash.setAttribute('aria-selected', state.mode === 'clash' ? 'true' : 'false');

    els.splitControls.classList.toggle('hidden', state.mode !== 'split');
    els.clashControls.classList.toggle('hidden', state.mode !== 'clash');
    els.inpParent.value = state.parentCidr;
    els.selReserve.value = state.reserveMode;
    els.inpCheckParent.value = state.checkParentCidr;
    els.inputHeading.textContent = state.mode === 'split' ? '切分条件与子网需求（1–16 组）' : '已有网段列表（2–16 条）';
    els.btnUndo.classList.toggle('hidden', !undoSnapshot);
    renderRows();
  }

  function renderRows() {
    var list = state.mode === 'split' ? state.subnets : state.checkItems;
    var html = [];
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      var minLen = state.mode === 'split' ? 1 : 2;
      var disDel = list.length <= minLen ? ' disabled' : '';
      if (state.mode === 'split') {
        html.push(
          '<div class="row-item" data-idx="' + i + '">' +
            '<span class="row-idx">' + (i + 1) + '</span>' +
            '<input class="inp-name" type="text" maxlength="40" data-field="name" value="' + esc(item.name) + '" placeholder="子网名称" aria-label="第' + (i + 1) + '个子网名称">' +
            '<input class="inp-val mono" type="number" min="1" max="16777214" step="1" data-field="hosts" value="' + esc(item.hosts) + '" placeholder="主机数" aria-label="第' + (i + 1) + '个子网主机数">' +
            '<button type="button" class="btn btn-danger btn-del" data-action="del"' + disDel + '>删除</button>' +
          '</div>'
        );
      } else {
        html.push(
          '<div class="row-item" data-idx="' + i + '">' +
            '<span class="row-idx">' + (i + 1) + '</span>' +
            '<input class="inp-name" type="text" maxlength="40" data-field="name" value="' + esc(item.name) + '" placeholder="网段名称" aria-label="第' + (i + 1) + '个网段名称">' +
            '<input class="inp-val mono" type="text" data-field="cidr" value="' + esc(item.cidr) + '" placeholder="例如 10.20.0.0/24" aria-label="第' + (i + 1) + '个网段CIDR">' +
            '<button type="button" class="btn btn-danger btn-del" data-action="del"' + disDel + '>删除</button>' +
          '</div>'
        );
      }
    }
    els.rowsList.innerHTML = html.join('');
    els.btnAddRow.disabled = list.length >= Core.MAX_SUBNETS;
  }

  function setExportsEnabled(enabled) {
    els.btnExpCsv.disabled = !enabled;
    els.btnExpMd.disabled = !enabled;
    els.btnExpPng.disabled = !enabled;
    els.btnExpJson.disabled = !enabled;
  }

  function render() {
    var res = state.mode === 'split' ? Core.computeSplit(state) : Core.computeClash(state);
    lastResult = res;

    if (!res.ok) {
      els.errorBanner.innerHTML = '<strong>输入有误，已暂停重算与导出：</strong><ul>' +
        res.errors.map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') +
        '</ul>';
      els.errorBanner.classList.remove('hidden');
      els.resultPanel.classList.add('stale');
      els.detailPanel.classList.add('stale');
      els.sugPanel.classList.add('stale');
      setExportsEnabled(false);
      return;
    }

    els.errorBanner.classList.add('hidden');
    els.resultPanel.classList.remove('stale');
    els.detailPanel.classList.remove('stale');
    els.sugPanel.classList.remove('stale');
    setExportsEnabled(true);
    persistState();

    if (res.mode === 'split') {
      renderSplitResult(res);
    } else {
      renderClashResult(res);
    }
  }

  function renderSplitResult(res) {
    els.resultHeading.textContent = '地址空间条带图与分配结论';
    els.detailHeading.textContent = '逐段分配明细表（按块大小降序对齐）';
    els.freeSection.classList.remove('hidden');
    els.ribbonSection.classList.remove('hidden');

    var normHint = res.parent.wasHostBitsNonZero
      ? ('（已自动将主机地址 ' + res.parent.inputIp + ' 归并到网络地址 ' + res.parent.normalized + '）') : '';

    els.verdictBox.className = 'verdict-box' + (res.allFit ? (res.freeTotal === 0 ? ' is-warn' : '') : ' is-err');
    if (res.allFit) {
      els.verdictTitle.textContent = res.freeTotal === 0
        ? ('全部 ' + res.subnets.length + ' 段刚好装满 ' + res.parent.normalized + '（无剩余扩容空间）')
        : ('全部 ' + res.subnets.length + ' 段互不打架，剩余 ' + res.freeTotal + ' 个空闲地址');
      els.verdictSub.textContent = '需求合计 ' + res.requestedHostsTotal + ' 台主机，分配 ' + res.allocatedTotal + '/' + res.parent.size + ' 地址（占母网段 ' + res.allocatedPct.toFixed(1) + '%，主机实占 ' + res.hostEfficiencyPct.toFixed(1) + '%）。' + normHint;
    } else {
      els.verdictTitle.textContent = '空间装不下：' + res.overflowCount + ' 个子网放不进 ' + res.parent.normalized + '（差 ' + res.shortfall + ' 个地址）';
      els.verdictSub.textContent = '共需 ' + res.requiredTotal + ' 个地址，母网段仅有 ' + res.parent.size + ' 个；至少需要扩大到 ' + (res.minParentCidr || '更大网段') + '。' + normHint;
    }

    els.kpiGrid.innerHTML = [
      { l: '母网段容量', v: res.parent.size.toLocaleString(), n: res.parent.normalized },
      { l: '已分配地址', v: res.allocatedTotal.toLocaleString(), n: res.allocatedPct.toFixed(1) + '% 占用' },
      { l: '剩余空闲', v: res.freeTotal.toLocaleString(), n: res.freeBlocks.length + ' 个空闲 CIDR' },
      { l: '需求 / 可用主机', v: res.requestedHostsTotal + ' / ' + res.usableHostsTotal, n: res.reserveInfo.mode === 'cloud5' ? '云 VPC 扣 5' : '标准扣 2' }
    ].map(function (k) {
      return '<div class="kpi"><div class="kpi-label">' + esc(k.l) + '</div><div class="kpi-val">' + esc(k.v) + '</div><div class="kpi-note">' + esc(k.n) + '</div></div>';
    }).join('');

    var segs = [];
    var leg = [];
    for (var i = 0; i < res.subnets.length; i++) {
      var s = res.subnets[i];
      if (s.fits) {
        var pct = (s.size / res.parent.size) * 100;
        segs.push('<div class="ribbon-seg" style="width:' + pct.toFixed(4) + '%;background:' + s.color + ';" title="' + esc(s.name + ' ' + s.cidr) + '">' + (pct >= 10 ? ('/' + s.prefix) : '') + '</div>');
      }
      leg.push('<span class="legend-item"><span class="dot" style="background:' + s.color + ';"></span><span class="legend-text">' + esc(s.name) + ' (' + (s.fits ? esc(s.cidr) : '溢出') + ')</span></span>');
    }
    if (res.freeTotal > 0) {
      var fpct = (res.freeTotal / res.parent.size) * 100;
      segs.push('<div class="ribbon-seg free" style="width:' + fpct.toFixed(4) + '%;" title="空闲 ' + res.freeTotal + ' 地址">' + (fpct >= 12 ? ('空闲 ' + res.freeTotal) : '') + '</div>');
      leg.push('<span class="legend-item"><span class="dot" style="background:#d1d5db;"></span><span class="legend-text">未分配空闲 (' + res.freeTotal + ' 地址)</span></span>');
    }
    els.ribbon.innerHTML = segs.join('');
    els.ribbonAxis.innerHTML = '<span>' + esc(res.parent.netIp) + '</span><span>' + esc(res.parent.broadcastIp) + '</span>';
    els.ribbonLegend.innerHTML = leg.join('');

    var rowsHtml = res.subnets.map(function (s) {
      var tip = s.canHalve && s.cutToHalf <= 5
        ? ('<span class="tag tag-warn">减 ' + s.cutToHalf + ' 台省一半</span>')
        : (s.fits ? '<span class="tag tag-ok">已对齐</span>' : '<span class="tag tag-err">空间不足</span>');
      return '<tr>' +
        '<td class="name-col"><span class="dot" style="display:inline-block;margin-right:6px;background:' + s.color + ';"></span>' + esc(s.name) + '</td>' +
        '<td class="mono">' + s.hosts + '</td>' +
        '<td class="mono"><strong>' + esc(s.cidr) + '</strong><br><span style="color:#6b7280;font-size:11px;">' + esc(s.mask) + '</span></td>' +
        '<td class="mono">' + (s.fits ? (esc(s.firstUsableIp) + ' – ' + esc(s.lastUsableIp)) : '-') + '</td>' +
        '<td class="mono">' + s.usable + ' / 余 ' + s.spare + '</td>' +
        '<td>' + tip + '</td>' +
      '</tr>';
    }).join('');

    els.detailTableWrap.innerHTML = '<table><thead><tr>' +
      '<th>子网名称</th><th>需求主机</th><th>分配 CIDR / 掩码</th><th>可用主机范围</th><th>可用 / 闲置</th><th>状态与临界</th>' +
      '</tr></thead><tbody>' + rowsHtml + '</tbody></table>';

    if (res.freeBlocks.length === 0) {
      els.freeChips.innerHTML = '<span class="hint">无剩余空闲块（母网段已 100% 占满）。</span>';
    } else {
      els.freeChips.innerHTML = res.freeBlocks.map(function (fb) {
        return '<span class="free-chip">' + esc(fb.cidr) + '（' + fb.size + ' 地址）</span>';
      }).join('');
    }

    renderSuggestions(res.suggestions);
  }

  function renderClashResult(res) {
    els.resultHeading.textContent = '网段撞车体检结果';
    els.detailHeading.textContent = '已有网段逐条核对';
    els.freeSection.classList.add('hidden');
    els.ribbonSection.classList.toggle('hidden', !res.parent);

    els.verdictBox.className = 'verdict-box' + (res.isClean ? '' : ' is-err');
    if (res.isClean) {
      els.verdictTitle.textContent = '全部 ' + res.items.length + ' 条网段互不打架，无重叠、无越界';
      els.verdictSub.textContent = '各段合计覆盖 ' + res.totalSize.toLocaleString() + ' 个 IPv4 地址。';
    } else {
      els.verdictTitle.textContent = '检测到 ' + res.conflicts.length + ' 组网段撞车、' + res.outOfParentItems.length + ' 处超出母网段';
      els.verdictSub.textContent = '撞车网段会导致路由歧义或 IP 冲突，下方列出精确重叠区间，并可一键按原大小无冲突重排。';
    }

    els.kpiGrid.innerHTML = [
      { l: '检查网段数', v: String(res.items.length), n: res.parent ? ('边界 ' + res.parent.normalized) : '未设母网段' },
      { l: '重叠冲突对', v: String(res.conflicts.length), n: res.conflicts.length === 0 ? '无撞车' : '需处理' },
      { l: '越界网段数', v: String(res.outOfParentItems.length), n: res.parent ? '相对母网段' : '未检查边界' },
      { l: '声明地址总计', v: res.totalSize.toLocaleString(), n: '各段块大小之和' }
    ].map(function (k) {
      return '<div class="kpi"><div class="kpi-label">' + esc(k.l) + '</div><div class="kpi-val">' + esc(k.v) + '</div><div class="kpi-note">' + esc(k.n) + '</div></div>';
    }).join('');

    if (res.parent) {
      // Draw relative positioned bars inside ribbon for clash mode
      var pStart = res.parent.net;
      var pSize = res.parent.size;
      var bars = res.items.filter(function (x) { return !x.outOfParent; }).map(function (it) {
        var left = ((it.net - pStart) / pSize) * 100;
        var width = Math.max(0.8, (it.size / pSize) * 100);
        return '<div style="position:absolute;top:0;bottom:0;left:' + left.toFixed(3) + '%;width:' + width.toFixed(3) + '%;background:' + it.color + ';opacity:0.65;border-right:1px solid #fff;" title="' + esc(it.name + ' ' + it.cidr) + '"></div>';
      }).join('');
      els.ribbon.innerHTML = '<div style="position:relative;width:100%;height:100%;">' + bars + '</div>';
      els.ribbonAxis.innerHTML = '<span>' + esc(res.parent.netIp) + '</span><span>' + esc(res.parent.broadcastIp) + '（深色叠层表示重叠）</span>';
      els.ribbonLegend.innerHTML = res.items.map(function (it) {
        return '<span class="legend-item"><span class="dot" style="background:' + it.color + ';"></span><span class="legend-text">' + esc(it.name) + ' (' + esc(it.cidr) + (it.outOfParent ? ' · 越界' : '') + ')</span></span>';
      }).join('');
    }

    var rowsHtml = res.items.map(function (it) {
      var badges = [];
      if (it.conflictCount > 0) badges.push('<span class="tag tag-err">撞车×' + it.conflictCount + '</span>');
      else badges.push('<span class="tag tag-ok">无重叠</span>');
      if (it.outOfParent) badges.push('<span class="tag tag-warn">超出母网段</span>');
      return '<tr>' +
        '<td class="name-col"><span class="dot" style="display:inline-block;margin-right:6px;background:' + it.color + ';"></span>' + esc(it.name) + '</td>' +
        '<td class="mono"><strong>' + esc(it.cidr) + '</strong></td>' +
        '<td class="mono">' + esc(it.netIp) + ' – ' + esc(it.broadcastIp) + '</td>' +
        '<td class="mono">' + it.size.toLocaleString() + '</td>' +
        '<td>' + badges.join(' ') + '</td>' +
      '</tr>';
    }).join('');

    var conflictHtml = '';
    if (res.conflicts.length > 0) {
      conflictHtml = '<div style="margin-top:14px;"><strong style="font-size:13px;color:#b91c1c;">撞车重叠明细：</strong>' +
        '<ul style="margin:6px 0 0;padding-left:18px;font-size:13px;">' +
        res.conflicts.map(function (c) {
          var relText = c.relation === 'identical' ? '完全相同' : (c.relation === 'a_contains_b' ? '前者包含后者' : '后者包含前者');
          return '<li>「' + esc(c.aName) + '」（<code>' + esc(c.aCidr) + '</code>）与「' + esc(c.bName) + '」（<code>' + esc(c.bCidr) + '</code>）：' + relText + '，重叠 <strong>' + c.overlapCount + '</strong> 个地址（<code>' + esc(c.overlapStartIp) + ' – ' + esc(c.overlapEndIp) + '</code>）</li>';
        }).join('') + '</ul></div>';
    }

    els.detailTableWrap.innerHTML = '<table><thead><tr>' +
      '<th>网段名称</th><th>归一化 CIDR</th><th>起止 IP 范围</th><th>地址数</th><th>体检状态</th>' +
      '</tr></thead><tbody>' + rowsHtml + '</tbody></table>' + conflictHtml;

    renderSuggestions(res.suggestions);
  }

  function renderSuggestions(sugs) {
    if (!sugs || sugs.length === 0) {
      els.sugList.innerHTML = '<div class="hint">当前配置干净无冲突，无需调整。</div>';
      return;
    }
    els.sugList.innerHTML = sugs.map(function (s, idx) {
      return '<div class="sug-card">' +
        '<div class="sug-body">' +
          '<div class="sug-title">' + esc(s.title) + '</div>' +
          '<div class="sug-detail">' + esc(s.detail) + '</div>' +
        '</div>' +
        '<button type="button" class="btn btn-primary" data-sug-idx="' + idx + '">一键采用</button>' +
      '</div>';
    }).join('');
  }

  function applySuggestion(idx) {
    if (!lastResult || !lastResult.ok || !lastResult.suggestions[idx]) return;
    var s = lastResult.suggestions[idx];
    undoSnapshot = cloneState(state);
    if (s.kind === 'expand_parent') {
      state.parentCidr = s.payload.parentCidr;
    } else if (s.kind === 'trim_hosts') {
      state.subnets[s.payload.origIndex].hosts = s.payload.hosts;
    } else if (s.kind === 'switch_reserve') {
      state.reserveMode = s.payload.reserveMode;
    } else if (s.kind === 'repack_clash') {
      state.checkItems = cloneState(s.payload.checkItems);
      state.checkParentCidr = s.payload.checkParentCidr;
    } else if (s.kind === 'expand_check_parent') {
      state.checkParentCidr = s.payload.checkParentCidr;
    }
    setNotice('已采用建议：' + s.title + '（可点右上角「撤销上一步建议」还原）');
    syncControlsFromState();
    render();
  }

  function triggerDownload(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 1500);
  }

  function wrapTextLines(ctx, text, maxW, maxLines) {
    var chars = Array.from(String(text || ''));
    var lines = [];
    var cur = '';
    for (var i = 0; i < chars.length; i++) {
      var next = cur + chars[i];
      if (ctx.measureText(next).width > maxW && cur.length > 0) {
        lines.push(cur);
        cur = chars[i];
        if (lines.length >= maxLines) break;
      } else {
        cur = next;
      }
    }
    if (cur && lines.length < maxLines) lines.push(cur);
    if (lines.length === maxLines && chars.length > lines.join('').length) {
      lines[maxLines - 1] = lines[maxLines - 1].slice(0, -1) + '…';
    }
    return lines;
  }

  function exportPngCard() {
    if (!lastResult || !lastResult.ok) return;
    var res = lastResult;
    var W = 1080, H = 1350;
    var canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    var ctx = canvas.getContext('2d');

    ctx.fillStyle = '#f6f7f9';
    ctx.fillRect(0, 0, W, H);

    // Main white card
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(48, 48, W - 96, H - 96);
    ctx.strokeStyle = '#e5e7eb';
    ctx.lineWidth = 2;
    ctx.strokeRect(48, 48, W - 96, H - 96);

    // Top accent bar
    ctx.fillStyle = '#1d4ed8';
    ctx.fillRect(48, 48, W - 96, 12);

    var x = 88, y = 122, maxW = W - 176;
    ctx.fillStyle = '#111827';
    ctx.font = 'bold 46px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    ctx.fillText('网段别打架', x, y);

    ctx.fillStyle = '#4b5563';
    ctx.font = '24px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    ctx.fillText(res.mode === 'split' ? 'IPv4 变长子网分配单（VLSM）' : 'IPv4 已有网段撞车核对单', x, y + 42);

    // Verdict box
    y = 200;
    ctx.fillStyle = (res.mode === 'split' ? (res.allFit ? '#ecfdf5' : '#fef2f2') : (res.isClean ? '#ecfdf5' : '#fef2f2'));
    ctx.fillRect(x, y, maxW, 132);
    ctx.strokeStyle = (res.mode === 'split' ? (res.allFit ? '#a7f3d0' : '#fecaca') : (res.isClean ? '#a7f3d0' : '#fecaca'));
    ctx.strokeRect(x, y, maxW, 132);

    ctx.fillStyle = '#111827';
    ctx.font = 'bold 30px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    var vLines = wrapTextLines(ctx, els.verdictTitle.textContent, maxW - 44, 2);
    for (var vi = 0; vi < vLines.length; vi++) {
      ctx.fillText(vLines[vi], x + 22, y + 48 + vi * 40);
    }
    ctx.fillStyle = '#4b5563';
    ctx.font = '20px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    var sLines = wrapTextLines(ctx, els.verdictSub.textContent, maxW - 44, 1);
    ctx.fillText(sLines[0] || '', x + 22, y + 114);

    y = 368;
    if (res.mode === 'split') {
      // Address space ribbon
      ctx.fillStyle = '#374151';
      ctx.font = 'bold 24px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.fillText('母网段空间分布：' + res.parent.normalized + '（共 ' + res.parent.size + ' 地址）', x, y);
      y += 20;
      var rx = x, rw = maxW, rh = 56;
      ctx.fillStyle = '#e5e7eb';
      ctx.fillRect(rx, y, rw, rh);
      var curX = rx;
      for (var i = 0; i < res.subnets.length; i++) {
        var s = res.subnets[i];
        if (!s.fits) continue;
        var sw = (s.size / res.parent.size) * rw;
        ctx.fillStyle = s.color;
        ctx.fillRect(curX, y, sw, rh);
        if (sw >= 66) {
          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold 20px Menlo, monospace';
          ctx.fillText('/' + s.prefix, curX + 10, y + 35);
        }
        curX += sw;
      }
      y += 88;
      ctx.fillStyle = '#6b7280';
      ctx.font = '18px Menlo, monospace';
      ctx.fillText(res.parent.netIp, x, y);
      var endW = ctx.measureText(res.parent.broadcastIp).width;
      ctx.fillText(res.parent.broadcastIp, x + maxW - endW, y);

      y += 42;
      ctx.fillStyle = '#111827';
      ctx.font = 'bold 24px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.fillText('逐段分配明细（前 8 段）', x, y);
      y += 24;
      var showN = Math.min(8, res.subnets.length);
      for (var j = 0; j < showN; j++) {
        var item = res.subnets[j];
        ctx.fillStyle = j % 2 === 0 ? '#f9fafb' : '#ffffff';
        ctx.fillRect(x, y, maxW, 66);
        ctx.fillStyle = item.color;
        ctx.fillRect(x, y, 10, 66);
        ctx.fillStyle = '#111827';
        ctx.font = 'bold 22px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        var nm = wrapTextLines(ctx, item.name, 260, 1)[0];
        ctx.fillText(nm, x + 22, y + 30);
        ctx.fillStyle = '#4b5563';
        ctx.font = '18px Menlo, monospace';
        ctx.fillText('需 ' + item.hosts + ' 台 · 可用 ' + item.usable + ' · 余 ' + item.spare, x + 22, y + 55);
        ctx.fillStyle = '#1d4ed8';
        ctx.font = 'bold 22px Menlo, monospace';
        var cidrTxt = item.cidr;
        var cw = ctx.measureText(cidrTxt).width;
        ctx.fillText(cidrTxt, x + maxW - cw - 16, y + 30);
        ctx.fillStyle = '#6b7280';
        ctx.font = '17px Menlo, monospace';
        var rngTxt = item.fits ? (item.firstUsableIp + ' - ' + item.lastUsableIp) : '未分配';
        var rw2 = ctx.measureText(rngTxt).width;
        ctx.fillText(rngTxt, x + maxW - rw2 - 16, y + 55);
        y += 72;
      }
      if (res.subnets.length > 8) {
        ctx.fillStyle = '#6b7280';
        ctx.font = '18px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.fillText('…其余 ' + (res.subnets.length - 8) + ' 段见 CSV / Markdown 完整导出', x, y + 20);
      }
    } else {
      ctx.fillStyle = '#111827';
      ctx.font = 'bold 24px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
      ctx.fillText('核对明细（前 8 条）', x, y);
      y += 24;
      var showM = Math.min(8, res.items.length);
      for (var k = 0; k < showM; k++) {
        var ci = res.items[k];
        ctx.fillStyle = k % 2 === 0 ? '#f9fafb' : '#ffffff';
        ctx.fillRect(x, y, maxW, 66);
        ctx.fillStyle = ci.color;
        ctx.fillRect(x, y, 10, 66);
        ctx.fillStyle = '#111827';
        ctx.font = 'bold 22px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
        ctx.fillText(wrapTextLines(ctx, ci.name, 260, 1)[0], x + 22, y + 30);
        ctx.fillStyle = '#4b5563';
        ctx.font = '18px Menlo, monospace';
        ctx.fillText(ci.netIp + ' - ' + ci.broadcastIp, x + 22, y + 55);
        ctx.fillStyle = (ci.conflictCount > 0 || ci.outOfParent) ? '#b91c1c' : '#047857';
        ctx.font = 'bold 22px Menlo, monospace';
        var stTxt = ci.cidr + (ci.conflictCount > 0 ? (' 撞车×' + ci.conflictCount) : '') + (ci.outOfParent ? ' 越界' : '');
        var sw2 = ctx.measureText(stTxt).width;
        ctx.fillText(stTxt, x + maxW - sw2 - 16, y + 40);
        y += 72;
      }
    }

    // Footer
    ctx.fillStyle = '#e5e7eb';
    ctx.fillRect(x, H - 156, maxW, 2);
    ctx.fillStyle = '#6b7280';
    ctx.font = '19px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
    ctx.fillText('口径：' + (res.mode === 'split' ? res.reserveInfo.label : 'IPv4 CIDR 区间重叠与越界核对'), x, H - 118);
    ctx.fillText('网段别打架 · 仅做 IPv4 数学算术与边界核对，默认数据为虚构示例', x, H - 84);

    canvas.toBlob(function (blob) {
      if (blob) triggerDownload(blob, 'subnet-split-card.png');
    }, 'image/png');
  }

  // Event bindings
  els.tabSplit.addEventListener('click', function () {
    state.mode = 'split';
    setNotice('');
    syncControlsFromState();
    render();
  });
  els.tabClash.addEventListener('click', function () {
    state.mode = 'clash';
    setNotice('');
    syncControlsFromState();
    render();
  });

  els.inpParent.addEventListener('input', function () {
    state.parentCidr = els.inpParent.value;
    setNotice('');
    render();
  });
  els.selReserve.addEventListener('change', function () {
    state.reserveMode = els.selReserve.value;
    setNotice('');
    render();
  });
  els.inpCheckParent.addEventListener('input', function () {
    state.checkParentCidr = els.inpCheckParent.value;
    setNotice('');
    render();
  });

  els.rowsList.addEventListener('input', function (ev) {
    var t = ev.target;
    var rowEl = t.closest('.row-item');
    if (!rowEl) return;
    var idx = Number(rowEl.getAttribute('data-idx'));
    var field = t.getAttribute('data-field');
    if (state.mode === 'split') {
      if (field === 'name') state.subnets[idx].name = t.value;
      if (field === 'hosts') state.subnets[idx].hosts = t.value === '' ? '' : Number(t.value);
    } else {
      if (field === 'name') state.checkItems[idx].name = t.value;
      if (field === 'cidr') state.checkItems[idx].cidr = t.value;
    }
    setNotice('');
    render();
  });

  els.rowsList.addEventListener('click', function (ev) {
    var btn = ev.target.closest('button[data-action="del"]');
    if (!btn) return;
    var rowEl = btn.closest('.row-item');
    var idx = Number(rowEl.getAttribute('data-idx'));
    if (state.mode === 'split' && state.subnets.length > 1) {
      state.subnets.splice(idx, 1);
    } else if (state.mode === 'clash' && state.checkItems.length > 2) {
      state.checkItems.splice(idx, 1);
    }
    syncControlsFromState();
    render();
  });

  els.btnAddRow.addEventListener('click', function () {
    if (state.mode === 'split' && state.subnets.length < Core.MAX_SUBNETS) {
      state.subnets.push({ name: '新子网 ' + (state.subnets.length + 1), hosts: 14 });
    } else if (state.mode === 'clash' && state.checkItems.length < Core.MAX_SUBNETS) {
      state.checkItems.push({ name: '新网段 ' + (state.checkItems.length + 1), cidr: '10.20.2.0/25' });
    }
    syncControlsFromState();
    render();
  });

  els.sugList.addEventListener('click', function (ev) {
    var btn = ev.target.closest('button[data-sug-idx]');
    if (!btn) return;
    applySuggestion(Number(btn.getAttribute('data-sug-idx')));
  });

  els.btnUndo.addEventListener('click', function () {
    if (!undoSnapshot) return;
    state = cloneState(undoSnapshot);
    undoSnapshot = null;
    setNotice('已撤销上一步建议，恢复之前条件。');
    syncControlsFromState();
    render();
  });

  els.btnSave.addEventListener('click', function () {
    if (lastResult && lastResult.ok) {
      persistState();
      setNotice('已保存到本机浏览器（刷新页面可自动恢复）。');
    } else {
      setNotice('当前输入有误，请先修正后再保存。');
    }
  });

  els.btnReset.addEventListener('click', function () {
    state = Core.defaultState();
    undoSnapshot = null;
    persistState();
    setNotice('已恢复默认虚构示例。');
    syncControlsFromState();
    render();
  });

  els.btnImport.addEventListener('click', function () {
    els.fileImport.value = '';
    els.fileImport.click();
  });

  els.fileImport.addEventListener('change', function () {
    var file = els.fileImport.files && els.fileImport.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var parsed = JSON.parse(String(reader.result || ''));
        var valid = validateImportedState(parsed);
        if (!valid) {
          setNotice('导入失败：JSON 文件格式或网段数据不合法，已保留当前有效内容。');
          return;
        }
        state = valid;
        undoSnapshot = null;
        persistState();
        setNotice('已成功导入 JSON 备份并重新计算。');
        syncControlsFromState();
        render();
      } catch (e) {
        setNotice('导入失败：无法解析 JSON 文件，已保留当前有效内容。');
      }
    };
    reader.readAsText(file, 'utf-8');
  });

  els.btnExpCsv.addEventListener('click', function () {
    if (!lastResult || !lastResult.ok) return;
    var csv = '\uFEFF' + Core.exportCsv(lastResult);
    triggerDownload(new Blob([csv], { type: 'text/csv;charset=utf-8' }), 'subnet-split.csv');
  });

  els.btnExpMd.addEventListener('click', function () {
    if (!lastResult || !lastResult.ok) return;
    var md = Core.exportMarkdown(lastResult);
    triggerDownload(new Blob([md], { type: 'text/markdown;charset=utf-8' }), 'subnet-split.md');
  });

  els.btnExpJson.addEventListener('click', function () {
    if (!lastResult || !lastResult.ok) return;
    var payload = JSON.stringify(state, null, 2);
    triggerDownload(new Blob([payload], { type: 'application/json;charset=utf-8' }), 'subnet-split-backup.json');
  });

  els.btnExpPng.addEventListener('click', exportPngCard);

  syncControlsFromState();
  render();
})();
