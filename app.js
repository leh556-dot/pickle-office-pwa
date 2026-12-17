/* 피클 사무실 — 폰 설치용 상황실 PWA
 * 데이터: Firebase RTDB(대원 상태·회의실·토론·성과) + 사단 허브(별도 화면으로 임베드)
 * 보안: 코드에 개인정보·비밀번호·토큰·카드번호를 두지 않는다. 전송 문구도 패턴으로 막는다.
 */
(function () {
  'use strict';

  var RTDB = 'https://pickle-office-raun-default-rtdb.firebaseio.com';
  var HUB = 'https://sadan-hub-test.leh556.workers.dev';
  var METRICS_FALLBACK = 'metrics.json';
  var REFRESH_MS = 15000;
  var METRICS_MS = 60000;
  var TIMEOUT_MS = 12000;

  /* 비밀번호·토큰·카드번호 패턴은 전송을 막는다(기존 PC판 규칙 유지) */
  var SECRETS = [
    /(비밀\s*번호|패스워드|password|passwd|pwd)\s*[:=]?\s*\S+/i,
    /(api[_-]?key|secret[_-]?key|access[_-]?token|refresh[_-]?token)\s*[:=]?\s*\S+/i,
    /Bearer\s+[A-Za-z0-9._\-]{10,}/i,
    /\b\d{4}[- ]?\d{4}[- ]?\d{4}[- ]?\d{4}\b/
  ];

  var state = {
    members: [],
    meeting: [],
    debate: [],
    lastKey: { meeting: null, debate: null },
    tab: 'meeting',
    firstPaint: true,
    pending: 0,
    timer: null,
    hubLoaded: false,
    metrics: null
  };

  var $ = function (id) { return document.getElementById(id); };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function kstNow() {
    var d = new Date(Date.now() + 9 * 3600 * 1000);
    var hh = String(d.getUTCHours()).padStart(2, '0');
    var mm = String(d.getUTCMinutes()).padStart(2, '0');
    return hh + ':' + mm;
  }

  function kstStamp() {
    var d = new Date(Date.now() + 9 * 3600 * 1000);
    return d.toISOString().slice(0, 16).replace('T', ' ') + ' KST';
  }

  function initials(name) {
    var n = String(name || '?').replace(/[^0-9A-Za-z가-힣]/g, '');
    return n ? n.slice(0, 1).toUpperCase() : '?';
  }

  /* ── 토스트 ── */
  var toastTimer = null;
  function toast(msg, isErr) {
    var el = $('toast');
    el.textContent = msg;
    el.className = 'toast show' + (isErr ? ' err' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.className = 'toast' + (isErr ? ' err' : ''); }, 2600);
  }

  /* ── 네트워크 ── */
  function getJSON(url) {
    if (typeof AbortController === 'undefined') return fetch(url, { cache: 'no-store' }).then(function (r) { return r.json(); });
    var ctrl = new AbortController();
    var t = setTimeout(function () { ctrl.abort(); }, TIMEOUT_MS);
    return fetch(url, { cache: 'no-store', signal: ctrl.signal })
      .then(function (r) { return r.json(); })
      .then(function (d) { clearTimeout(t); return d; })
      .catch(function (e) { clearTimeout(t); throw e; });
  }

  function normalize(res) {
    if (!res || typeof res !== 'object') return [];
    return Object.keys(res)
      .filter(function (k) { return res[k] && typeof res[k] === 'object'; })
      .sort(function (a, b) { return a < b ? -1 : a > b ? 1 : 0; })
      .map(function (k) {
        var v = res[k];
        return {
          id: k,
          sender: v.sender || v.from || v.author || '알 수 없음',
          role: v.role || '',
          color: v.color || '#64748b',
          content: v.content || v.text || '',
          created_at: v.created_at || v.time || (v.ts ? String(v.ts) : '')
        };
      })
      .filter(function (m) { return m.content; })
      .slice(-60);
  }

  /* ── 데이터 로드 ── */
  var lastMetricsAt = 0;
  var metricsOnlyReal = false;

  /* 성과·수익: RTDB /rooms/metrics.json(공개 경로) → /metrics.json → 같은 폴더 metrics.json */
  function fetchMetrics() {
    var urls = [RTDB + '/rooms/metrics.json', RTDB + '/metrics.json'];
    var chain = Promise.reject(new Error('start'));
    urls.forEach(function (u) {
      chain = chain.catch(function () {
        return getJSON(u).then(function (d) {
          if (!d || !d.channels) throw new Error('empty');
          return d;
        });
      });
    });
    return chain.catch(function () {
      return getJSON(METRICS_FALLBACK + '?t=' + Date.now());
    });
  }

  function loadMetrics(force) {
    var now = Date.now();
    if (!force && state.metrics && now - lastMetricsAt < METRICS_MS) return;
    lastMetricsAt = now;
    var btn = $('mRefresh');
    if (force && btn) btn.textContent = '불러오는 중…';
    fetchMetrics().then(function (d) {
      state.metrics = d;
      renderMetrics();
    }).catch(function () {
      if (state.metrics) return;
      $('mUpdated').textContent = '성과 데이터를 불러오지 못했습니다';
      $('mCards').innerHTML = '<div class="empty"><span class="big">📊</span>성과 데이터를 받지 못했습니다.<br>잠시 뒤 새로고침을 눌러 주세요.</div>';
    }).then(function () {
      if (btn) btn.textContent = '새로고침';
    });
  }

  function num(v) {
    if (v == null || v === '' || isNaN(Number(v))) return null;
    return Number(v);
  }
  function fmt(v) {
    var n = num(v);
    return n == null ? null : n.toLocaleString('ko-KR');
  }
  function money(c) {
    var krw = num(c.revenue_krw), usd = num(c.revenue_usd);
    if (krw == null && usd == null) return null;
    var out = [];
    if (krw != null) out.push(krw === 0 ? '0원' : krw.toLocaleString('ko-KR') + '원');
    if (usd != null && usd > 0) out.push('$' + usd);
    if (!out.length) out.push('0원');
    return out.join(' · ');
  }
  function gmv(c) {
    var v = num(c.gmv_krw);
    if (v == null) return null;
    return v === 0 ? '0원' : v.toLocaleString('ko-KR') + '원';
  }
  function clickText(c) {
    var k = fmt(c.clicks);
    if (k == null) return null;
    return num(c.ctr) == null ? k : k + ' · ' + c.ctr + '%';
  }
  function hasData(c) {
    return ['published', 'views', 'impressions', 'clicks', 'sales', 'gmv_krw', 'revenue_krw'].some(function (k) { return num(c[k]) != null; });
  }
  function cell(label, value, cls) {
    return '<div class="mc-cell"><span>' + esc(label) + '</span><b' +
      (value == null ? ' class="unk"' : (cls ? ' style="color:' + cls + '"' : '')) + '>' + esc(value == null ? '미확인' : value) + '</b></div>';
  }

  function renderMetrics() {
    var d = state.metrics;
    if (!d || !d.channels) return;
    var groups = d.groups || [{ id: '', label: '채널', emoji: '📊' }];
    var t = d.totals || {};
    var all = d.channels;
    var unknown = all.filter(function (c) { return !hasData(c); }).length;

    $('mState').textContent = '📊 성과·수익';
    $('mUpdated').textContent = (d.updated_at || '') + ' 기준';
    var onlyBtn = $('mOnly');
    if (onlyBtn) onlyBtn.className = 'm-refresh' + (metricsOnlyReal ? ' on' : '');

    var revKrw = num(t.revenue_krw), revUsd = num(t.revenue_usd);
    var revTxt = revKrw == null ? '미확인' : (revKrw === 0 ? '0원' : revKrw.toLocaleString('ko-KR') + '원');
    var revSub = revUsd != null && revUsd > 0 ? '+$' + revUsd + ' · 12월 정산 전' : '12월 정산 자료 없음';
    var sales = num(t.sales);
    var clicks = num(t.clicks);

    $('mSummary').innerHTML = [
      '<div class="m-tile blue"><span>총 조회·방문</span><b>' + (fmt(t.views) || '미확인') + '</b><small>측정 ' + (num(t.views_channels) || 0) + '개 채널 합</small></div>',
      '<div class="m-tile violet"><span>총 클릭수</span><b>' + (clicks == null ? '미확인' : fmt(clicks)) + '</b><small>측정 ' + (num(t.clicks_channels) || 0) + '개 채널 합(30일)</small></div>',
      '<div class="m-tile ok"><span>총 판매갯수</span><b>' + (sales == null ? '미확인' : fmt(sales) + '건') + '</b><small>실측 확인분</small></div>',
      '<div class="m-tile warn"><span>실수령 수익</span><b>' + esc(revTxt) + '</b><small>' + esc(revSub) + '</small></div>'
    ].join('') +
      '<div class="m-strip">📤 총 발행·등록 ' + (fmt(t.published) || '미확인') + '건 · 숫자 확인 ' + (num(t.published_channels) || 0) +
      '개 채널 ｜ 💰 총 거래액 ' + (num(t.gmv_krw) == null ? '미확인' : (num(t.gmv_krw) === 0 ? '0원' : fmt(t.gmv_krw) + '원')) +
      ' ｜ ❓ 미확인 ' + unknown + '/' + all.length + '</div>';

    var cards = [];
    groups.forEach(function (g) {
      var list = all.filter(function (c) { return (c.group || '') === g.id; });
      if (metricsOnlyReal) list = list.filter(hasData);
      if (!list.length) return;
      cards.push('<div class="m-group"><span>' + esc(g.emoji || '') + ' ' + esc(g.label) + '</span><i>' + list.length + '</i></div>');
      list.forEach(function (c) {
        cards.push('<div class="mc" style="--mc:' + esc(c.color || '#64748b') + '">' +
          '<div class="mc-top">' +
            '<span class="mc-emoji" aria-hidden="true">' + esc(c.emoji || '📊') + '</span>' +
            '<span class="mc-name">' + esc(c.name) + '</span>' +
            '<span class="mc-pub' + (fmt(c.published) == null ? ' unk' : '') + '">' +
              (fmt(c.published) == null ? '발행 미확인' : '발행 ' + fmt(c.published)) + '</span>' +
          '</div>' +
          '<div class="mc-grid">' +
            cell(c.views_note ? '조회·방문' : '조회·방문', fmt(c.views), '#60a5fa') +
            cell('노출', fmt(c.impressions)) +
            cell('클릭·CTR', clickText(c), '#a78bfa') +
            cell('판매', num(c.sales) == null ? null : fmt(c.sales) + '건', '#4ade80') +
            cell('총 거래액', gmv(c)) +
            cell('실수령', money(c), '#fbbf24') +
          '</div>' +
          (c.memo ? '<p class="mc-memo">' + esc(c.memo) + '</p>' : '') +
          (c.basis ? '<p class="mc-basis">🗓 ' + esc(c.basis) + '</p>' : '') +
        '</div>');
      });
    });
    $('mCards').innerHTML = cards.join('');

    var rows = [];
    groups.forEach(function (g) {
      var list = all.filter(function (c) { return (c.group || '') === g.id; });
      if (metricsOnlyReal) list = list.filter(hasData);
      if (!list.length) return;
      rows.push('<tr class="m-grp"><td colspan="10">' + esc(g.emoji || '') + ' ' + esc(g.label) + ' · ' + list.length + '</td></tr>');
      list.forEach(function (c) {
        function td(v, cls) { return '<td' + (v == null ? ' class="unk"' : (cls ? ' style="color:' + cls + '"' : '')) + '>' + esc(v == null ? '미확인' : v) + '</td>'; }
        rows.push('<tr>' +
          '<td>' + esc((c.emoji || '') + ' ' + c.name) + '</td>' +
          td(fmt(c.published)) +
          td(fmt(c.views)) +
          td(fmt(c.impressions)) +
          td(fmt(c.clicks)) +
          td(num(c.ctr) == null ? null : c.ctr + '%') +
          td(num(c.sales) == null ? null : fmt(c.sales)) +
          td(gmv(c)) +
          td(money(c), '#fbbf24') +
          td(c.basis || null) +
        '</tr>');
      });
    });
    $('mTableBody').innerHTML = rows.join('');

    var notes = (d.notes || []).map(function (n) { return '<p>· ' + esc(n) + '</p>'; }).join('');
    if (d.adsense && d.adsense.balance_usd != null) {
      notes += '<p>· 애드센스 계정 전체: 7일 $' + d.adsense.account_7d_usd + ' · 잔고 $' + d.adsense.balance_usd +
        ' (' + esc(d.adsense.basis || '') + ')</p>';
    }
    notes += '<p>· ' + esc(d.rule || '') + '</p>';
    $('mNotes').innerHTML = notes;
  }

  function loadAll(opts) {
    opts = opts || {};
    var btn = $('btnRefresh');
    if (opts.manual) btn.classList.add('spin');
    setConn('loading');
    loadMetrics();

    return Promise.all([
      getJSON(RTDB + '/members.json'),
      getJSON(RTDB + '/rooms/meeting/messages.json'),
      getJSON(RTDB + '/rooms/debate/messages.json')
    ]).then(function (out) {
      var mObj = (out[0] && typeof out[0] === 'object') ? out[0] : {};
      state.members = Object.keys(mObj)
        .filter(function (k) { return mObj[k] && typeof mObj[k] === 'object'; })
        .map(function (k) {
          var m = mObj[k];
          return {
            name: m.name || k,
            status: m.status || 'idle',
            division: m.division || '',
            role: m.role || '',
            room: m.room || '',
            color: m.color || '#64748b',
            current_task: m.current_task || '',
            last_message: m.last_message || '',
            updated_at: m.updated_at || ''
          };
        });

      var before = state.lastKey[state.tab];
      var wasFirst = state.firstPaint;
      state.meeting = normalize(out[1]);
      state.debate = normalize(out[2]);
      render();
      if (wasFirst) settleScroll();
      var after = lastKeyOf(state.tab);
      if (!state.firstPaint && before && after && before !== after && state.tab !== 'members' && state.tab !== 'hub') {
        var n = countAfter(activeList(), before);
        if (!nearBottom()) showJump(n);
      }
      state.firstPaint = false;
      setConn('live');
    }).catch(function (e) {
      setConn('err');
      toast('불러오기 실패: ' + (e && e.name === 'AbortError' ? '시간 초과' : (e && e.message) || '네트워크'), true);
    }).then(function () {
      btn.classList.remove('spin');
    });
  }

  function activeList() { return state.tab === 'debate' ? state.debate : state.meeting; }

  function lastKeyOf(tab) {
    var list = tab === 'debate' ? state.debate : state.meeting;
    return list.length ? list[list.length - 1].id : null;
  }

  function countAfter(list, key) {
    var i = list.findIndex(function (m) { return m.id === key; });
    return i < 0 ? list.length : Math.max(0, list.length - i - 1);
  }

  function setConn(mode) {
    var el = $('conn');
    var tx = $('connText');
    el.classList.remove('live', 'err');
    if (mode === 'live') {
      el.classList.add('live');
      tx.textContent = isOnline() ? '실시간 · ' + kstNow() + ' 갱신' : '오프라인 · ' + kstNow() + ' 기준';
    } else if (mode === 'err') {
      el.classList.add('err');
      tx.textContent = '연결 실패 · 다시 시도합니다';
    } else {
      tx.textContent = '연결 중…';
    }
  }

  function isOnline() { return navigator.onLine !== false; }

  /* ── 렌더 ── */
  function render() {
    renderStats();
    renderChat('chat-meeting', state.meeting);
    renderChat('chat-debate', state.debate);
    renderMembers();
    layout();
  }

  function renderStats() {
    var active = state.members.filter(function (m) { return m.status === 'working' || m.status === 'meeting'; }).length;
    var meeting = state.members.filter(function (m) { return m.status === 'meeting'; }).length;
    var away = state.members.filter(function (m) { return m.status === 'away'; }).length;
    $('stats').innerHTML = [
      '<div class="stat"><b>' + state.members.length + '</b><span>대원</span></div>',
      '<div class="stat ok"><b>' + active + '</b><span>활동 중</span></div>',
      '<div class="stat blue"><b>' + meeting + '</b><span>회의 중</span></div>',
      '<div class="stat warn"><b>' + away + '</b><span>자리 비움</span></div>'
    ].join('');
    $('cnt-meeting').textContent = state.meeting.length ? state.meeting.length : '';
    $('cnt-debate').textContent = state.debate.length ? state.debate.length : '';
  }

  function renderChat(elId, list) {
    var el = $(elId);
    if (!el) return;
    if (!list.length) {
      el.innerHTML = '<div class="empty"><span class="big">🗣️</span>아직 남겨진 대화가 없습니다.<br>아래 입력창에 한마디 남겨 보세요.</div>';
      return;
    }
    var html = list.map(function (m) {
      var mine = /라운|대표/.test(m.sender);
      return '<div class="msg' + (mine ? ' mine' : '') + '">' +
        '<div class="avatar" style="--av:' + esc(m.color) + '">' + esc(initials(m.sender)) + '</div>' +
        '<div class="msg-body">' +
          '<div class="who">' + esc(m.sender) +
            (m.role ? '<span class="role">' + esc(m.role) + '</span>' : '') +
          '</div>' +
          '<div class="bubble">' + esc(m.content) + '</div>' +
          (m.created_at ? '<div class="time">' + esc(m.created_at) + '</div>' : '') +
        '</div>' +
      '</div>';
    }).join('');
    el.innerHTML = html;
  }

  var STATUS_LABEL = { working: '작업 중', meeting: '회의 중', idle: '대기', away: '자리 비움', done: '완료' };
  var STATUS_ORDER = { meeting: 0, working: 1, idle: 2, away: 3, done: 4 };

  function renderMembers() {
    var el = $('member-grid');
    if (!state.members.length) {
      el.innerHTML = '<div class="empty"><span class="big">👥</span>대원 상태가 아직 없습니다.</div>';
      return;
    }
    var list = state.members.slice().sort(function (a, b) {
      var d = (STATUS_ORDER[a.status] != null ? STATUS_ORDER[a.status] : 9) - (STATUS_ORDER[b.status] != null ? STATUS_ORDER[b.status] : 9);
      if (d) return d;
      return a.name.localeCompare(b.name, 'ko');
    });
    el.innerHTML = list.map(function (m) {
      var st = STATUS_LABEL[m.status] || m.status;
      return '<div class="mcard" style="--mc:' + esc(m.color) + '">' +
        '<div class="mtop">' +
          '<div class="mavatar">' + esc(initials(m.name)) + '</div>' +
          '<div class="mname"><b>' + esc(m.name) + '</b><small>' + esc([m.division, m.room].filter(Boolean).join(' · ') || '사단') + '</small></div>' +
          '<span class="state ' + esc(m.status) + '">' + esc(st) + '</span>' +
        '</div>' +
        (m.current_task ? '<p class="task">📌 ' + esc(m.current_task) + '</p>' : '') +
        (m.last_message ? '<p class="last">💬 ' + esc(m.last_message) + '</p>' : '') +
        '<div class="mmeta">' +
          (m.role ? '<span>' + esc(m.role) + '</span>' : '') +
          (m.updated_at ? '<span>' + esc(m.updated_at) + '</span>' : '') +
        '</div>' +
      '</div>';
    }).join('');
  }

  /* ── 탭 ── */
  function setTab(tab, opts) {
    opts = opts || {};
    state.tab = tab;
    document.querySelectorAll('.tab').forEach(function (b) {
      var on = b.getAttribute('data-tab') === tab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    document.querySelectorAll('.pane').forEach(function (p) {
      p.hidden = p.getAttribute('data-pane') !== tab;
    });
    document.querySelector('.app').classList.toggle('hide-composer', tab === 'members' || tab === 'hub' || tab === 'metrics');
    var view = $('view');
    view.classList.toggle('no-scroll', tab === 'hub');
    hideJump();
    if (tab === 'meeting' || tab === 'debate') {
      requestAnimationFrame(function () { scrollToBottom(); });
    } else {
      view.scrollTop = 0;   // 대원·허브·성과 탭은 항상 맨 위에서 시작
    }
    if (tab === 'hub') ensureHub();
    if (tab === 'metrics') loadMetrics();
    if (opts.remember !== false) {
      try { history.replaceState(null, '', '#' + tab); } catch (e) {}
    }
  }

  function layout() { /* 예약 */ }

  /* ── 스크롤 ── */
  function scroller() { return $('view'); }
  function nearBottom() {
    var el = scroller();
    return el.scrollHeight - el.scrollTop - el.clientHeight < 120;
  }
  function scrollToBottom(smooth) {
    var el = scroller();
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  }
  /* 글꼴·줄바꿈이 늦게 자리를 잡아도 맨 아래를 놓치지 않게 몇 번 더 맞춘다 */
  function settleScroll() {
    if (state.tab !== 'meeting' && state.tab !== 'debate') return;
    scrollToBottom();
    requestAnimationFrame(function () { scrollToBottom(); });
    setTimeout(function () { scrollToBottom(); }, 250);
    setTimeout(function () { scrollToBottom(); }, 700);
  }

  function showJump(n) {
    var el = $('jumpNew');
    $('jumpCount').textContent = '새 메시지 ' + (n > 0 ? n + '개' : '');
    el.hidden = false;
  }
  function hideJump() { $('jumpNew').hidden = true; }

  /* ── 허브 임베드 ── */
  function ensureHub() {
    var frame = $('hubFrame');
    var sk = $('hubSkeleton');
    var fb = $('hubFallback');
    $('hubOpen').href = HUB + '/';
    $('hubFallbackLink').href = HUB + '/';
    if (state.hubLoaded) return;
    state.hubLoaded = true;

    var settled = false;
    function ok() {
      if (settled) return;
      settled = true;
      sk.hidden = true;
      fb.hidden = true;
      frame.hidden = false;
      $('hubState').textContent = '사단 허브 · 연결됨';
    }
    function fail() {
      if (settled) return;
      settled = true;
      sk.hidden = true;
      frame.hidden = true;
      fb.hidden = false;
      $('hubState').textContent = '사단 허브 · 직접 열기';
    }
    frame.addEventListener('load', ok);
    setTimeout(function () { if (!settled) fail(); }, 9000);
    try {
      frame.src = HUB + '/';
    } catch (e) { fail(); }
  }

  /* ── 빠른 호출 칩 ── */
  var QB_TAGS = ['전대원 ', 'D피클 ', 'Muse ', 'B피클 ', 'B투데이 '];
  var QB_CMD = '현재 막힌 항목과 진행상황 요약해줘';

  function markQuick(tag, cmdOn) {
    var bar = $('quickbar');
    if (!bar) return;
    bar.querySelectorAll('.qchip').forEach(function (b) {
      var on = b.hasAttribute('data-cmd') ? !!cmdOn : (b.getAttribute('data-ins') || '') === tag;
      b.classList.toggle('on', !!on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function leadingTag(v) {
    for (var i = 0; i < QB_TAGS.length; i++) {
      if (v.indexOf(QB_TAGS[i]) === 0) return QB_TAGS[i];
    }
    return '';
  }

  function syncQuick() {
    var input = $('msgInput');
    if (!input) return;
    var v = input.value || '';
    var tag = leadingTag(v);
    v = v.slice(tag.length).replace(/^\s+/, '');
    markQuick(tag, v.indexOf(QB_CMD) === 0);
  }

  /* 입력창 맨 앞에 호출 문구를 넣는다. 앞머리 태그는 하나만 남기고 교체한다. */
  function applyQuick(btn) {
    var input = $('msgInput');
    if (!input) return;
    var cur = input.value || '';
    var tag = leadingTag(cur);
    cur = cur.slice(tag.length).replace(/^\s+/, '');
    if (btn.hasAttribute('data-cmd')) {
      while (cur.indexOf(QB_CMD) === 0) cur = cur.slice(QB_CMD.length).replace(/^\s+/, '');
      cur = QB_CMD + (cur ? ' ' + cur : '');
    } else {
      tag = btn.getAttribute('data-ins') || '';
    }
    input.value = tag + cur;
    try { input.focus({ preventScroll: true }); } catch (e) { input.focus(); }
    try {
      var n = input.value.length;
      input.setSelectionRange(n, n);
    } catch (e) {}
    markQuick(tag, cur.indexOf(QB_CMD) === 0);
  }

  /* ── 전송 ── */
  function sendMessage(ev) {
    ev.preventDefault();
    var input = $('msgInput');
    var content = (input.value || '').trim();
    if (!content) return;
    if (SECRETS.some(function (p) { return p.test(content); })) {
      toast('보안 차단: 비밀번호·토큰·카드번호로 보이는 문구는 보낼 수 없습니다.', true);
      return;
    }
    var ch = state.tab === 'debate' ? 'debate' : 'meeting';
    var btn = $('sendBtn');
    btn.disabled = true;
    var body = {
      sender: '라운2',
      role: '대표',
      color: '#f59e0b',
      content: content,
      created_at: kstNow()
    };
    fetch(RTDB + '/rooms/' + ch + '/messages.json', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      input.value = '';
      hideJump();
      syncQuick();
      toast('회의실에 남겼습니다');
      return loadAll();
    }).catch(function (e) {
      toast('전송 실패: ' + e.message, true);
    }).then(function () {
      btn.disabled = false;
    });
  }

  /* ── 당겨서 새로고침 ── */
  function initPullToRefresh() {
    var el = scroller();
    var ptr = $('ptr');
    var startY = 0, pulling = false, dist = 0;

    el.addEventListener('touchstart', function (e) {
      if (el.scrollTop > 0 || state.tab === 'hub') return;
      startY = e.touches[0].clientY;
      pulling = true;
      dist = 0;
    }, { passive: true });

    el.addEventListener('touchmove', function (e) {
      if (!pulling) return;
      dist = e.touches[0].clientY - startY;
      if (dist > 8 && el.scrollTop <= 0) {
        ptr.classList.add('on');
        ptr.querySelector('span').textContent = dist > 70 ? '↻ 놓으면 새로고침' : '↻ 당겨서 새로고침';
      } else if (dist < 0) {
        ptr.classList.remove('on');
      }
    }, { passive: true });

    el.addEventListener('touchend', function () {
      if (!pulling) return;
      pulling = false;
      ptr.classList.remove('on');
      if (dist > 70) loadAll({ manual: true });
      dist = 0;
    });
  }

  /* ── 설치 ── */
  var deferredPrompt = null;
  function isStandalone() {
    return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true;
  }
  var HINT_KEY = 'pickleOffice.installHintOff';
  function hintOff() {
    try { return localStorage.getItem(HINT_KEY) === '1'; } catch (e) { return false; }
  }
  function showInstall(show) {
    var wasHidden = $('installBanner').hidden;
    $('installBanner').hidden = !show || hintOff();
    $('btnInstall').hidden = !show;
    // 배너가 나타나 화면 높이가 줄면 대화가 가려지므로, 보고 있던 아래쪽을 유지한다
    if (wasHidden && !$('installBanner').hidden) {
      settleScroll();
    }
  }
  function initInstall() {
    if (isStandalone()) { showInstall(false); return; }

    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      deferredPrompt = e;
      showInstall(true);
    });
    window.addEventListener('appinstalled', function () {
      deferredPrompt = null;
      showInstall(false);
      toast('설치 완료 — 바탕화면에서 여세요');
    });
    // 설치 프롬프트가 안 뜨는 환경(이미 설치·정책 차단)에서는 안내 배너만 남긴다
    setTimeout(function () {
      if (!isStandalone() && !deferredPrompt) showInstall(true);
    }, 4000);
  }
  function installFlow() {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      deferredPrompt.userChoice.then(function (r) {
        if (r && r.outcome === 'accepted') toast('설치를 시작합니다…');
        deferredPrompt = null;
      });
      return;
    }
    toast('크롬 오른쪽 위 ⋮ → "앱 설치" 또는 "홈 화면에 추가"를 누르세요', false);
  }

  /* ── 서비스 워커 ── */
  function initSW() {
    if (!('serviceWorker' in navigator)) return;
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('./sw.js').catch(function () { /* 오프라인 캐시는 없어도 동작 */ });
    });
  }

  /* ── 시작 ── */
  function boot() {
    var hash = (location.hash || '').replace('#', '');
    if (['meeting', 'debate', 'members', 'hub', 'metrics'].indexOf(hash) >= 0) state.tab = hash;

    document.querySelectorAll('.tab').forEach(function (b) {
      b.addEventListener('click', function () { setTab(b.getAttribute('data-tab')); });
    });
    $('btnRefresh').addEventListener('click', function () { loadAll({ manual: true }); loadMetrics(true); });
    $('mRefresh').addEventListener('click', function () { loadMetrics(true); });
    $('mOnly').addEventListener('click', function () {
      metricsOnlyReal = !metricsOnlyReal;
      renderMetrics();
    });
    $('btnInstall').addEventListener('click', installFlow);
    $('installGo').addEventListener('click', installFlow);
    $('installClose').addEventListener('click', function () {
      try { localStorage.setItem(HINT_KEY, '1'); } catch (e) {}
      $('installBanner').hidden = true;
    });
    $('composer').addEventListener('submit', sendMessage);
    document.querySelectorAll('#quickbar .qchip').forEach(function (b) {
      // 탭해도 입력창 포커스(키보드)가 닫히지 않게 한다
      b.addEventListener('mousedown', function (e) { e.preventDefault(); });
      b.addEventListener('click', function () { applyQuick(b); });
    });
    $('msgInput').addEventListener('input', syncQuick);
    $('jumpNew').addEventListener('click', function () { hideJump(); scrollToBottom(true); });

    window.addEventListener('online', function () { setConn('live'); loadAll(); });
    window.addEventListener('offline', function () { setConn('live'); });

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) { loadAll(); loadMetrics(); }
    });

    setTab(state.tab, { remember: false });
    initPullToRefresh();
    initInstall();
    initSW();
    loadAll();
    state.timer = setInterval(function () {
      if (!document.hidden) loadAll();
    }, REFRESH_MS);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
