/* 자격증 7종 학습 PWA — 앱 로직 */
(function () {
  'use strict';

  var DATA = window.__DATA__;
  var CERTS = {}, ORDER = [], QIDX = {};
  DATA.certs.forEach(function (c) {
    CERTS[c.id] = c; ORDER.push(c.id);
    var m = {}; c.questions.forEach(function (q) { m[q.id] = q; });
    QIDX[c.id] = m;
  });

  var CIRC = ['①', '②', '③', '④', '⑤'];
  var ICON_OF = { vb: 'chart', ch: 'monitor', yd: 'box', fund: 'wallet', fx: 'globe', sec: 'trend', fp: 'bank' };
  var KEY = 'certstudy.pwa.v1';
  /* 2026-11 현행 Gemini Flash 계열 (2.5-flash는 404·폐지, 3.5-flash-lite가 공식 대체) */
  var AI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.8-flash', 'gemini-3.6-flash'];
  var AI_MODEL_LABEL = { 'gemini-3.5-flash-lite': '3.5 Lite', 'gemini-3.8-flash': '3.8 Flash', 'gemini-3.6-flash': '3.6 Flash' };
  var MODEL_MIGRATED = false;

  /* ---------------------------------------------------------------- 상태 */
  function defaultSettings() {
    return { theme: 'auto', aiModel: 'gemini-3.5-flash-lite', aiOnWrong: true };
  }
  function blank() {
    return { v: 3, prog: {}, wrong: {}, excluded: {}, history: [], ui: { tab: {}, round: {} }, session: null, settings: defaultSettings(), goal: {}, ai40: {} };
  }
  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return blank();
      var s = JSON.parse(raw);
      if (!s || typeof s !== 'object') return blank();
      var b = blank();
      b.prog = s.prog || {}; b.wrong = s.wrong || {}; b.history = s.history || [];
      b.excluded = (s.excluded && typeof s.excluded === 'object') ? s.excluded : {};
      b.ui = s.ui || { tab: {} }; if (!b.ui.tab) b.ui.tab = {};
      if (!b.ui.round || typeof b.ui.round !== 'object') b.ui.round = {};
      b.session = s.session || null;
      /* 제외된 문항은 이어 풀기 목록에서도 뺀다(제외 뒤에 이어 풀기를 눌러도 다시 나오지 않게) */
      if (b.session && b.session.ids && b.session.ids.length) {
        b.session.ids = b.session.ids.filter(function (id) { return !b.excluded[id]; });
        if (!b.session.ids.length) b.session = null;
        else if (!(b.session.idx < b.session.ids.length)) b.session.idx = b.session.ids.length - 1;
      }
      b.settings = Object.assign(defaultSettings(), s.settings || {});
      /* 옛 모델명이 남아 있으면 현행 기본 모델로 조용히 이전 */
      if (AI_MODELS.indexOf(b.settings.aiModel) < 0) { b.settings.aiModel = AI_MODELS[0]; MODEL_MIGRATED = true; }
      b.goal = s.goal || {};
      b.ai40 = (s.ai40 && typeof s.ai40 === 'object') ? s.ai40 : {};
      return b;
    } catch (e) { return blank(); }
  }
  var STORAGE_OK = (function () {
    try { localStorage.setItem('__probe', '1'); localStorage.removeItem('__probe'); return true; }
    catch (e) { return false; }
  })();
  var S = load();
  if (MODEL_MIGRATED) save();
  /* AI 새 40문항 — 저장한 세트의 문항을 조회 인덱스에 올린다(문제풀이·해설·오답 보기가 같은 경로를 쓴다) */
  function ai40Set(certId) {
    var s = S.ai40 && S.ai40[certId];
    if (!s || !s.questions || !s.questions.length) return null;
    return s;
  }
  function registerAi40() {
    if (!S.ai40) return;
    Object.keys(S.ai40).forEach(function (cid) {
      var set = S.ai40[cid];
      if (!set || !set.questions || !QIDX[cid]) return;
      set.questions.forEach(function (q) {
        if (!q || !q.id) return;
        q.ai = true;
        if (!q.area) q.area = 'AI 출제';
        QIDX[cid][q.id] = q;
      });
    });
  }
  registerAi40();
  var UI = { q: '', round: Object.assign({}, (S.ui && S.ui.round) || {}), wf: {}, mode: 'practice', timer: true };
  var APP_VERSION = '2.3';
  var V = { name: 'home' };
  var RESULT = null;
  var AIQ = null;          /* 현재 화면에 띄운 AI 변형 문항 */
  var tickT = null;

  function save() {
    try {
      if (S.session) S.session.elapsed = elapsedSec(S.session);
      localStorage.setItem(KEY, JSON.stringify(S));
    } catch (e) { /* 저장 불가(사생활 보호 모드 등) */ }
  }
  function now() { return Date.now(); }
  function getProg(id) { if (!S.prog[id]) S.prog[id] = { seen: {} }; if (!S.prog[id].seen) S.prog[id].seen = {}; return S.prog[id]; }
  function getWrong(id) { if (!S.wrong[id]) S.wrong[id] = {}; return S.wrong[id]; }
  function markSeen(cert, qid, ok) {
    var p = getProg(cert), r = p.seen[qid] || { n: 0, c: 0 };
    r.n++; if (ok) r.c++; r.t = now(); p.seen[qid] = r;
  }
  function addWrong(cert, qid) {
    var w = getWrong(cert), e = w[qid] || { n: 0, t: 0 };
    e.n++; e.t = now(); w[qid] = e;
  }
  function dropWrong(cert, qid) { var w = getWrong(cert); if (w[qid]) { delete w[qid]; save(); } }
  function isWrong(cert, qid) { return !!getWrong(cert)[qid]; }

  /* ------------------------------------------------ 🚫 문제 제외/복구
     아는 문제·불필요한 문제를 출제 대상에서 빼 둔다. 기록(진행률·오답)은 지우지 않고
     출제·오답노트·진도 분모에서만 빼며, 문제 탭의 제외 목록에서 언제든 복구한다. */
  function getExcluded() {
    if (!S.excluded || typeof S.excluded !== 'object') S.excluded = {};
    return S.excluded;
  }
  function isExcluded(qid) { return !!getExcluded()[qid]; }
  function excludeQuestion(qid) {
    if (!qid) return false;
    getExcluded()[qid] = now(); save(); return true;
  }
  function restoreQuestion(qid) {
    var ex = getExcluded();
    if (!ex[qid]) return false;
    delete ex[qid]; save(); return true;
  }
  function excludedIds(certId) {
    var ex = getExcluded();
    return CERTS[certId].questions.filter(function (q) { return !!ex[q.id]; }).map(function (q) { return q.id; });
  }
  function restoreAllExcluded(certId) {
    var ex = getExcluded(), n = 0;
    CERTS[certId].questions.forEach(function (q) { if (ex[q.id]) { delete ex[q.id]; n++; } });
    if (n) save();
    return n;
  }
  /* 제외하지 않은 문항 id — 출제·전체 문제 풀기·랜덤의 풀 */
  function activeIds(certId) {
    var ex = getExcluded();
    return CERTS[certId].questions.filter(function (q) { return !ex[q.id]; }).map(function (q) { return q.id; });
  }
  /* 파트(area)별 문항 수 — 데이터에 처음 나온 순서 그대로.
     roundIds를 주면 그 회차에 속한 문항만 센다(회차 선택과 파트별 풀기 연동).
     total은 그 범위의 문항, active는 제외되지 않아 지금 풀 수 있는 문항. */
  function areaParts(certId, roundIds) {
    var ex = getExcluded(), list = [], map = {}, only = null;
    if (roundIds) { only = {}; roundIds.forEach(function (id) { only[id] = 1; }); }
    CERTS[certId].questions.forEach(function (q) {
      if (only && !only[q.id]) return;
      var a = q.area || '기타';
      var p = map[a];
      if (!p) { p = map[a] = { area: a, total: 0, active: 0 }; list.push(p); }
      p.total++;
      if (!ex[q.id]) p.active++;
    });
    return list;
  }

  function stat(id) {
    var c = CERTS[id], seen = getProg(id).seen, ex = getExcluded();
    var total = 0, answered = 0, wrong = 0;
    c.questions.forEach(function (q) {
      if (ex[q.id]) return;
      total++;
      if (seen[q.id]) answered++;
    });
    Object.keys(getWrong(id)).forEach(function (qid) { if (!ex[qid] && QIDX[id][qid]) wrong++; });
    var last = null;
    for (var i = 0; i < S.history.length; i++) { if (S.history[i].cert === id) { last = S.history[i]; break; } }
    return {
      answered: answered, total: total, pct: total ? Math.round(answered / total * 100) : 0,
      last: last, wrong: wrong, excluded: excludedIds(id).length
    };
  }

  /* 자격가점 5.0점: 지게차 0.5 + 7과목 4.5 */
  function goalScore() {
    var p = 0.5;
    ORDER.forEach(function (id) { if (S.goal[id]) p += CERTS[id].points; });
    return Math.round(p * 10) / 10;
  }
  function goalCheckedCount() { return ORDER.filter(function (id) { return !!S.goal[id]; }).length; }

  /* ---------------------------------------------------------------- 유틸 */
  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function fmtDate(ts) {
    var d = new Date(ts);
    return (d.getMonth() + 1) + '.' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function fmtSec(s) {
    s = Math.max(0, Math.round(s));
    var m = Math.floor(s / 60), r = s % 60;
    if (m >= 60) return Math.floor(m / 60) + ':' + pad(m % 60) + ':' + pad(r);
    return m + ':' + pad(r);
  }
  function fmtDur(s) {
    s = Math.round(s); var m = Math.floor(s / 60);
    if (m < 1) return s + '초';
    if (m >= 60) return Math.floor(m / 60) + '시간 ' + (m % 60) + '분';
    return m + '분 ' + (s % 60) + '초';
  }
  function shuffle(a) {
    a = a.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(Math.random() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function today() {
    var d = new Date();
    return d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate());
  }

  var ICONS = {
    'chevron-left': '<path d="M15 18l-6-6 6-6"/>',
    'chevron-right': '<path d="M9 18l6-6-6-6"/>',
    'chevron-down': '<path d="M6 9l6 6 6-6"/>',
    'x': '<path d="M18 6L6 18M6 6l12 12"/>',
    'search': '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.6-3.6"/>',
    'clock': '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    'check': '<path d="M20 6L9 17l-5-5"/>',
    'check-circle': '<circle cx="12" cy="12" r="9"/><path d="M8.4 12.4l2.6 2.6 4.6-5.2"/>',
    'x-circle': '<circle cx="12" cy="12" r="9"/><path d="M9 9l6 6M15 9l-6 6"/>',
    'book': '<path d="M4 19V6a2 2 0 012-2h12v15H6a2 2 0 00-2 2z"/><path d="M4 19a2 2 0 012-2h12"/>',
    'edit': '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z"/>',
    'alert': '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5M12 16h.01"/>',
    'chart': '<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-6"/>',
    'trend': '<path d="M3 17l6-6 4 4 8-8"/><path d="M21 7h-6M21 7v6"/>',
    'monitor': '<rect x="2" y="3.5" width="20" height="13" rx="2"/><path d="M8 20.5h8M12 16.5v4"/>',
    'box': '<path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/>',
    'wallet': '<rect x="3" y="6" width="18" height="14" rx="3"/><path d="M3 10h18"/><path d="M16.5 15h1.5"/>',
    'globe': '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 2.5 15.4 0 18M12 3c-2.5 2.6-2.5 15.4 0 18"/>',
    'bank': '<path d="M3 10l9-6 9 6"/><path d="M5 10v9M19 10v9M9 19v-5h6v5"/><path d="M3 21h18"/>',
    'play': '<path d="M7 4.5l12 7.5-12 7.5z"/>',
    'refresh': '<path d="M3.5 12a8.5 8.5 0 0114.6-5.9L21 9"/><path d="M21 3.5V9h-5.5"/><path d="M20.5 12a8.5 8.5 0 01-14.6 5.9L3 15"/><path d="M3 20.5V15h5.5"/>',
    'trash': '<path d="M4 7h16M9.5 7V4.8h5V7M6.5 7l1 12.5h9L17.5 7"/>',
    'list': '<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>',
    'flag': '<path d="M5 21V4h8.5l-1 3H19l-2 4.5L19 16h-6.5l-1-3H5"/>',
    'sparkle': '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>',
    'settings': '<circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 00.3 1.9l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.9-.3 1.7 1.7 0 00-1 1.6V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.6 1.7 1.7 0 00-1.9.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.9 1.7 1.7 0 00-1.6-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.6-1.1 1.7 1.7 0 00-.3-1.9l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.9.3H9a1.7 1.7 0 001-1.6V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.6 1.7 1.7 0 001.9-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.9V9a1.7 1.7 0 001.6 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z"/>',
    'download': '<path d="M12 3v12"/><path d="M7 11l5 5 5-5"/><path d="M4 20h16"/>',
    'upload': '<path d="M12 16V4"/><path d="M7 9l5-5 5 5"/><path d="M4 20h16"/>',
    'key': '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l2 2M15 8l2 2"/>',
    'moon': '<path d="M20 14.5A8.5 8.5 0 0110 4a8.5 8.5 0 108.9 10.5z"/>',
    'shield': '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
    'info': '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    'trophy': '<path d="M8 4h8v5a4 4 0 01-8 0z"/><path d="M8 5H5v2a3 3 0 003 3M16 5h3v2a3 3 0 01-3 3"/><path d="M12 13v4M9 21h6M10 17h4"/>'
  };
  function icon(name, size, cls) {
    return '<svg class="' + (cls || '') + '" width="' + (size || 20) + '" height="' + (size || 20) +
      '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      (ICONS[name] || '') + '</svg>';
  }
  function ring(pct, size, stroke, color) {
    var r = (size - stroke) / 2, c = 2 * Math.PI * r, mid = size / 2;
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 ' + size + ' ' + size + '">' +
      '<circle cx="' + mid + '" cy="' + mid + '" r="' + r + '" fill="none" stroke="var(--line2)" stroke-width="' + stroke + '"/>' +
      '<circle cx="' + mid + '" cy="' + mid + '" r="' + r + '" fill="none" stroke="' + color + '" stroke-width="' + stroke +
      '" stroke-linecap="round" stroke-dasharray="' + c.toFixed(1) + '" stroke-dashoffset="' + (c * (1 - Math.min(100, Math.max(0, pct)) / 100)).toFixed(1) +
      '" transform="rotate(-90 ' + mid + ' ' + mid + ')"/>' +
      '</svg>';
  }

  function hl(html, q) {
    if (!q || q.length > 40) return html;
    var rx;
    try { rx = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'); } catch (e) { return html; }
    return String(html).split(/(<[^>]*>)/).map(function (part) {
      if (!part || part.charAt(0) === '<') return part;
      return part.replace(rx, function (m) { return '<mark>' + m + '</mark>'; });
    }).join('');
  }

  /* ---------------------------------------------------------------- 홈 */
  function homeHTML() {
    var ta = 0, tp = 0, tw = 0, tx = 0;
    ORDER.forEach(function (id) { var s = stat(id); ta += s.answered; tp += s.total; tw += s.wrong; tx += s.excluded; });
    var pct = tp ? Math.round(ta / tp * 100) : 0;
    var ses = S.session && CERTS[S.session.certId] ? S.session : null;
    var score = goalScore(), done = goalCheckedCount();

    var rows = ORDER.map(function (id) {
      var c = CERTS[id], s = stat(id), on = !!S.goal[id];
      return '<button class="gitem' + (on ? ' on' : '') + '" data-act="goal" data-cert="' + id + '" aria-pressed="' + (on ? 'true' : 'false') + '">' +
        '<span class="chk">' + icon('check', 13) + '</span>' +
        '<span class="gn">' + esc(c.short) + '</span>' +
        '<span class="gprog">' + s.pct + '%</span>' +
        '<span class="gp">' + c.points.toFixed(1) + '점</span>' +
        '</button>';
    }).join('');

    var cards = ORDER.map(function (id) {
      var c = CERTS[id], s = stat(id);
      var lastTxt = s.last ? (s.last.score + '/' + s.last.total + '<small> · ' + Math.round(s.last.score / s.last.total * 100) + '%</small>') : '<small>—</small>';
      return '<button class="cert-card" data-act="cert" data-cert="' + id + '" style="--c1:' + c.accent + ';--c2:' + c.accent2 + '">' +
        '<div class="ctop"><div class="cicon">' + icon(ICON_OF[id] || 'book', 21) + '</div>' +
        '<div class="cname"><b>' + esc(c.name) + '</b><span>' + esc(c.tag) + '</span></div>' +
        '<div class="chev">' + icon('chevron-right', 19) + '</div></div>' +
        '<div class="cstats">' +
        '<div class="st"><i>학습한 문항</i><b>' + s.answered + '<small>/' + s.total + '</small></b></div>' +
        '<div class="st"><i>최근 점수</i><b>' + lastTxt + '</b></div>' +
        '<div class="st"><i>오답노트</i><b>' + s.wrong + '<small>문항</small></b></div>' +
        '</div>' +
        '<div class="pbrow"><div class="pbar"><i style="width:' + s.pct + '%"></i></div><span>' + s.pct + '%</span></div>' +
        (s.excluded ? '<div class="tiny muted" style="font-size:10.5px;text-align:right;margin-top:-4px">제외 ' + s.excluded + '문항은 진도에서 빠져요</div>' : '') +
        '</button>';
    }).join('');

    return '<div class="screen"><div class="scroll">' +
      '<div class="hero"><div class="htext"><div class="kicker">STUDY 7 · 자격가점 5.0</div>' +
      '<h1>자격증 7종<br>요약 · 문제 · 오답노트</h1>' +
      '<p>인터넷 없이도 열려요. 기록은 이 기기에만 저장돼요.</p></div>' +
      '<button class="icon-btn" data-act="settings" aria-label="설정">' + icon('settings', 21) + '</button></div>' +

      '<div class="goal card">' +
      '<div class="ghead"><b>자격가점 목표</b><span class="gscore">' + score.toFixed(1) + ' <small>/ 5.0점</small></span></div>' +
      '<div class="gbar" role="progressbar" aria-valuemin="0" aria-valuemax="5" aria-valuenow="' + score + '"><i style="width:' + (score / 5 * 100) + '%"></i></div>' +
      '<div class="glist">' + rows +
      '<div class="gitem fixed"><span class="chk">' + icon('check', 13) + '</span><span class="gn">지게차운전기능사 (보유)</span><span class="gp">0.5점</span></div>' +
      '</div>' +
      '<div class="gfoot">과목을 눌러 <b>취득 완료</b>를 체크하세요. 7과목 중 ' + done + '과목 완료 · 지게차 0.5점 포함 총 ' + score.toFixed(1) + '점 (목표까지 ' + (5 - score).toFixed(1) + '점)</div>' +
      '</div>' +

      '<div class="overall">' +
      '<div class="ringwrap">' + ring(pct, 62, 7, 'var(--accent)') + '<div class="pctn">' + pct + '%</div></div>' +
      '<div class="otext"><b>전체 진행률 ' + pct + '%</b>' +
      '<span>' + tp + '문항 중 ' + ta + '문항 학습 · 오답 ' + tw + '문항' + (tx ? ' · 제외 ' + tx + '문항' : '') + '</span></div></div>' +
      (ses ? '<div style="padding:0 16px 14px"><button class="resume" data-act="resume">' +
        '<div class="rt"><b>이어서 풀던 문제가 있어요</b><span>' + esc(CERTS[ses.certId].short) + ' · ' + esc(ses.title) + ' · ' +
        Object.keys(ses.answers || {}).length + '/' + ses.ids.length + '문항</span></div>' + icon('chevron-right', 20) + '</button></div>' : '') +
      '<div class="cert-list">' + cards + '</div>' +
      '<div class="homefoot"><div class="note">' + (STORAGE_OK
        ? 'Chrome 메뉴에서 <b>홈 화면에 추가</b>를 누르면 앱처럼 열 수 있어요.<br>학습 기록은 이 브라우저에만 남고 서버로 보내지 않아요.'
        : '<b style="color:var(--no)">이 브라우저에서는 학습 기록을 저장할 수 없어요.</b><br>Chrome에서 열면 진행률·오답노트가 저장돼요.') + '</div>' +
      '<button class="linkbtn" data-act="settings">설정 · 백업 · AI</button></div>' +
      '</div></div>';
  }

  /* ---------------------------------------------------------------- 자격증 화면 */
  function certHTML() {
    var c = CERTS[V.cert], s = stat(c.id), tab = V.tab;
    var body = tab === 'sum' ? sumHTML(c) : tab === 'quiz' ? quizSetupHTML(c) : wrongHTML(c);
    return '<div class="screen" style="--accent:' + c.accent + ';--accent2:' + c.accent2 + ';--accent-a:' + c.accent + '1f">' +
      '<header class="appbar"><button class="icon-btn" data-act="home" aria-label="뒤로">' + icon('chevron-left', 22) + '</button>' +
      '<div class="ab-title"><b>' + esc(c.name) + '</b><span>' + esc(tab === 'sum' ? '핵심요약' : tab === 'quiz' ? '문제 풀기' : '오답노트') + ' · ' + c.points.toFixed(1) + '점</span></div>' +
      '<div class="spacer"></div><div class="badge accent">' + s.pct + '%</div></header>' +
      body + tabbarHTML(c, s) + '</div>';
  }

  function tabbarHTML(c, s) {
    var items = [['sum', '요약', 'book'], ['quiz', '문제', 'edit'], ['wrong', '오답', 'alert']];
    return '<nav class="tabbar">' + items.map(function (it) {
      var on = V.tab === it[0];
      return '<button class="' + (on ? 'on' : '') + '" data-act="tab" data-tab="' + it[0] + '">' + icon(it[2], 21) +
        '<span>' + it[1] + '</span>' +
        (it[0] === 'wrong' && s.wrong ? '<i class="dot">' + (s.wrong > 99 ? '99+' : s.wrong) + '</i>' : '') + '</button>';
    }).join('') + '</nav>';
  }

  /* ---------------- 요약 탭 */
  function sumHTML(c) {
    return '<div class="scroll">' +
      '<div class="searchwrap"><div class="searchbox">' + icon('search', 18) +
      '<input id="sumq" type="text" inputmode="search" enterkeyhint="search" placeholder="요약에서 키워드 검색 (예: 기준가격)" value="' + esc(UI.q) + '" autocomplete="off" aria-label="요약 검색">' +
      '<button class="clr" data-act="clearq" aria-label="지우기" style="display:' + (UI.q ? 'grid' : 'none') + '">' + icon('x', 14) + '</button>' +
      '</div></div>' +
      '<div id="sumBody" class="sumbody">' + sumBodyHTML(c) + '</div></div>';
  }

  function sumBodyHTML(c) {
    var q = (UI.q || '').trim();
    if (q) return searchHTML(c, q);
    return c.summary.map(function (ch, i) {
      return '<div class="acc ch' + (i === 0 ? ' open' : '') + '">' +
        '<button class="acc-h" data-act="acc"><span class="n">' + pad(i + 1) + '</span>' +
        '<span class="t">' + esc(ch.t) + '</span>' + (ch.s.length > 1 ? '<span class="cnt">' + ch.s.length + '절</span>' : '') + icon('chevron-down', 18, 'cv') + '</button>' +
        '<div class="acc-b">' + ch.s.map(function (sec, j) {
          return '<div class="acc sec' + (i === 0 && j === 0 ? ' open' : '') + '">' +
            '<button class="acc-h" data-act="acc"><span class="t">' + esc(sec.t) + '</span>' + icon('chevron-down', 16, 'cv') + '</button>' +
            '<div class="acc-b"><div class="summary">' + sec.h + '</div></div></div>';
        }).join('') + '</div></div>';
    }).join('');
  }

  function searchHTML(c, q) {
    var ql = q.toLowerCase(), hits = [];
    c.summary.forEach(function (ch) {
      ch.s.forEach(function (sec) {
        if (((sec.t || '') + ' ' + (sec.x || '')).toLowerCase().indexOf(ql) >= 0) hits.push({ ch: ch.t, sec: sec });
      });
    });
    if (!hits.length) {
      return '<div class="empty"><div class="eicon">' + icon('search', 26) + '</div><b>검색 결과가 없어요</b>' +
        '<p>다른 단어로 찾아보세요. 띄어쓰기를 빼거나 줄이면 더 잘 찾아요.</p></div>';
    }
    return '<div class="srchinfo">‘' + esc(q) + '’ 검색 결과 ' + hits.length + '개</div>' +
      hits.map(function (h) {
        return '<div class="srchitem"><div class="sh"><span>' + esc(h.ch) + '</span><b>' + hl(esc(h.sec.t), q) + '</b></div>' +
          '<div class="sb summary">' + hl(h.sec.h, q) + '</div></div>';
      }).join('');
  }

  /* ---------------- 문제 탭 (설정) */
  function findRound(c, id) {
    for (var i = 0; i < c.rounds.length; i++) if (c.rounds[i].id === id) return c.rounds[i];
    return c.rounds[0];
  }
  function examMinutes(c, n) {
    var per = c.exam.minutes / c.exam.items;
    return Math.max(3, Math.round(per * n));
  }

  function roundHint(c) {
    /* 회차 구성이 실제로 어떻게 나뉘는지 그대로 안내한다(오해 방지) */
    var examRounds = c.rounds.filter(function (r) { return /^r\d+$/.test(r.id); });
    if (examRounds.length > 1) return '회차끼리 문항이 겹치지 않아요 — 1회차에서 본 문제는 2회차에 나오지 않아요. 고른 회차는 앱을 다시 열어도 유지돼요.';
    if (c.rounds.length > 1) return '‘전체 1회분’은 이 과목 전 문항을, 과목별 회차는 그 과목 문항만 모아 출제해요(전체와 과목 회차는 겹치는 게 정상이에요).';
    return '';
  }

  function quizSetupHTML(c) {
    var rid = UI.round[c.id] || c.rounds[0].id;
    var examRounds = c.rounds.filter(function (r) { return /^r\d+$/.test(r.id); });
    /* 회차 선택과 파트별 풀기 연동 — 고른 회차가 있으면 그 회차 문항만 파트에 보여 준다.
       랜덤 20이거나 회차가 하나뿐인 과목이면 전체 문항 기준으로 보여 준다. */
    var partRound = (rid !== 'random' && examRounds.length > 1) ? findRound(c, rid) : null;
    var parts = areaParts(c.id, partRound ? partRound.ids : null);
    var rnd = findRound(c, rid);
    var act = activeIds(c.id), actTotal = act.length, exN = excludedIds(c.id).length;
    var roundCount = function (r) { return r.ids.filter(function (qid) { return !isExcluded(qid); }).length; };
    var seenSet = (S.prog[c.id] && S.prog[c.id].seen) || {};
    var roundDone = function (r) { return r.ids.filter(function (qid) { return !isExcluded(qid) && seenSet[qid] && seenSet[qid].n; }).length; };
    var roundScore = function (r) {
      for (var i = 0; i < S.history.length; i++) if (S.history[i].cert === c.id && S.history[i].title === r.name) return S.history[i];
      return null;
    };
    var hist = S.history.filter(function (h) { return h.cert === c.id; }).slice(0, 4);
    var ses = S.session && S.session.certId === c.id ? S.session : null;
    var n = rid === 'random' ? Math.min(20, actTotal) : roundCount(rnd);
    var curDone = rid === 'random' ? 0 : roundDone(rnd);
    var allDone = curDone > 0 && curDone >= n;
    var limitTxt = UI.timer ? (UI.mode === 'exam' ? '모의고사 약 ' + examMinutes(c, n) + '분 카운트다운' : '경과 시간 표시') : '타이머 꺼짐';

    return '<div class="scroll"><div class="qsetup">' +
      (ses ? '<button class="resume" data-act="resume"><div class="rt"><b>이어서 풀기</b><span>' + esc(ses.title) + ' · ' +
        Object.keys(ses.answers || {}).length + '/' + ses.ids.length + '문항 진행 중</span></div>' + icon('chevron-right', 20) + '</button>' : '') +

      '<button class="fullcard" data-act="startAll"' + (actTotal ? '' : ' disabled') + '>' +
      '<span class="fi">' + icon('list', 19) + '</span>' +
      '<span class="ft"><b>전체 문제 풀기' + (actTotal ? ' · ' + actTotal + '문항' : '') + '</b>' +
      '<span>' + (actTotal ? '회차·랜덤 제한 없이 이 과목 전 문항을 섞어서 한 번에 풀어요' : '이 과목에 풀 수 있는 문항이 없어요 — 제외를 복구해 주세요') + '</span></span>' +
      icon('chevron-right', 18) + '</button>' +

      '<div class="sect-t">회차 선택</div>' +
      '<div class="chips">' +
      c.rounds.map(function (r) {
        var rc = roundCount(r);
        var done = roundDone(r), pct = rc ? Math.round(done / rc * 100) : 0;
        var tag = !rc ? '제외됨' : (pct >= 100 ? rc + '문항 · 완료' : (done ? rc + '문항 · ' + pct + '%' : rc + '문항'));
        return '<button class="chip' + (r.id === rid ? ' on' : '') + '" data-act="round" data-round="' + r.id + '"' + (rc ? '' : ' disabled') + '>' +
          '<b>' + esc(r.name) + '</b><span>' + tag + '</span></button>';
      }).join('') +
      '<button class="chip' + (rid === 'random' ? ' on' : '') + '" data-act="round" data-round="random"' + (actTotal ? '' : ' disabled') + '><b>랜덤 20</b><span>' + (actTotal > 20 ? '전체에서 추첨' : actTotal + '문항 전체') + '</span></button>' +
      '</div>' +
      (roundHint(c) ? '<div class="seghint">' + roundHint(c) + '</div>' : '') +

      (parts.length > 1 ? '<div class="sect-t">파트별 풀기' + (partRound ? ' · ' + esc(partRound.name) : '') + '</div>' +
        '<div class="seghint">' + (partRound
          ? esc(partRound.name) + ' 문항만 파트별로 모았어요. 위에서 회차를 바꾸면 파트 구성도 같이 바뀌어요.'
          : '파트를 누르면 그 영역 문항만 모아 바로 시작해요. 고른 풀이 모드와 타이머가 그대로 적용돼요.') + '</div>' +
        '<div class="partlist">' + parts.map(function (p) {
          return '<button class="part" data-act="part" data-area="' + esc(p.area) + '" data-round="' + esc(partRound ? partRound.id : '') + '"' + (p.active ? '' : ' disabled') +
            ' title="' + esc(p.active ? p.area + ' ' + p.active + '문항 풀기' : '이 파트는 모든 문항이 제외되어 있어요 — 문제 탭 아래에서 복구할 수 있어요') + '">' +
            '<span class="pn">' + esc(p.area) + '</span>' +
            '<span class="pc"' + (p.active ? '' : ' style="color:var(--muted)"') + '>' +
            (p.active ? p.active + '문항' + (p.active < p.total ? ' <i>/' + p.total + '</i>' : '') : '제외됨') + '</span>' +
            icon('chevron-right', 17) + '</button>';
        }).join('') + '</div>' : '') +

      '<div class="sect-t">풀이 모드</div>' +
      '<div class="seg">' +
      '<button class="' + (UI.mode === 'practice' ? 'on' : '') + '" data-act="mode" data-mode="practice">' + icon('sparkle', 15) + '즉시 채점</button>' +
      '<button class="' + (UI.mode === 'exam' ? 'on' : '') + '" data-act="mode" data-mode="exam">' + icon('flag', 15) + '모의고사</button>' +
      '</div>' +
      '<div class="seghint">' + (UI.mode === 'practice'
        ? '보기를 누르면 바로 정답과 해설이 나오고, 틀린 문항은 자동으로 오답노트에 담겨요. 모르는 문제는 건너뛰거나 제외할 수 있어요.'
        : '다 풀고 나서 한 번에 채점해요. 문항 수에 맞춰 제한시간이 걸려요.') + '</div>' +

      '<button class="ai40btn' + (aiKeyPresent() ? '' : ' needkey') + '" data-act="ai40">' +
      '<span class="ai40i">' + icon('sparkle', 17) + '</span>' +
      '<span class="ai40t"><b>AI 새 40문항</b><span>' + (ai40Set(c.id)
        ? '지난 AI 문제 ' + ai40Set(c.id).questions.length + '문항 · 다시 만들면 새 문제로 바뀌어요'
        : '요약을 읽고 Gemini가 이 과목 새 40문항을 만들어 바로 풀어요') + '</span></span>' +
      icon('chevron-right', 18) + '</button>' +

      '<div class="togglerow"><div class="tt"><b>타이머</b><span>' + limitTxt + '</span></div>' +
      '<button class="sw' + (UI.timer ? ' on' : '') + '" data-act="timer" aria-label="타이머" aria-pressed="' + (UI.timer ? 'true' : 'false') + '"><i></i></button></div>' +

      '<div style="height:2px"></div>' +
      '<button class="btn primary" data-act="start"' + (n ? '' : ' disabled') + '>' + icon('play', 17) + (UI.mode === 'exam' ? (allDone ? '모의고사 다시 풀기' : '모의고사 시작') : (allDone ? '다시 풀기' : '학습 시작')) + '</button>' +
      '<div class="tiny muted" style="text-align:center">' + esc(rid === 'random' ? (actTotal > 20 ? '전체 문항에서 20개를 뽑아요' : actTotal + '문항을 섞어서 풀어요') : rnd.name + ' · ' + n + '문항') +
      (function () { var h = rid === 'random' ? null : roundScore(rnd); return h ? ' · 최근 ' + h.score + '/' + h.total + ' (' + Math.round(h.score / h.total * 100) + '%)' : ''; })() +
      (exN ? ' · 제외 ' + exN + '문항' : '') + '</div>' +

      '<div class="sect-t" style="margin-top:8px">최근 기록</div>' +
      (hist.length ? '<div class="histlist">' + hist.map(function (h) {
        var p = Math.round(h.score / h.total * 100);
        var tone = p >= 80 ? 'var(--ok)' : p >= 60 ? 'var(--accent)' : 'var(--no)';
        return '<div class="hist"><div class="h1"><b>' + esc(h.title) + ' · ' + (h.mode === 'exam' ? '모의고사' : '연습') + '</b>' +
          '<span>' + fmtDate(h.ts) + ' · ' + fmtDur(h.secs) + '</span></div>' +
          '<div class="hs" style="color:' + tone + '">' + h.score + '/' + h.total + '<span style="font-size:11px;color:var(--muted)"> · ' + p + '%</span></div></div>';
      }).join('') + '</div>'
        : '<div class="empty" style="padding:20px 12px"><b>아직 기록이 없어요</b><p>첫 회차를 풀면 점수가 여기에 쌓여요.</p></div>') +

      (exN ? '<div class="sect-t" style="margin-top:8px">제외한 문제</div>' +
        '<details class="exclacc"><summary>🚫 제외된 문제 ' + exN + '개 · 복구<span class="cv">' + icon('chevron-down', 16) + '</span></summary>' +
        '<div class="excllist">' + excludedIds(c.id).map(function (qid) {
          var q = QIDX[c.id][qid]; if (!q) return '';
          var txt = String(q.stem).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
          if (txt.length > 64) txt = txt.slice(0, 63) + '…';
          return '<div class="exclitem"><span class="exq">' + esc(txt) + '<span class="exa">' + esc(q.area) + '</span></span>' +
            '<button class="btn ghost sm" data-act="restore" data-qid="' + qid + '">복구</button></div>';
        }).join('') + '</div>' +
        '<div class="exclfoot"><button class="btn ghost sm" data-act="restoreAll">전체 복구 (' + exN + ')</button></div>' +
        '</details>' : '') +
      '</div></div>';
  }

  /* ---------------- 오답노트 */
  function wrongHTML(c) {
    var w = getWrong(c.id);
    var all = Object.keys(w).filter(function (qid) { return !isExcluded(qid) && QIDX[c.id][qid]; })
      .sort(function (a, b) { return w[b].t - w[a].t; });
    /* 영역(과목)별 필터 — 오답이 여러 영역에 섞였을 때 한 영역만 모아 풀 수 있다 */
    var areas = [], areaOf = {};
    all.forEach(function (qid) {
      var a = QIDX[c.id][qid].area || '기타';
      areaOf[qid] = a;
      if (areas.indexOf(a) < 0) areas.push(a);
    });
    var wf = UI.wf[c.id] || '';
    if (wf && areas.indexOf(wf) < 0) { wf = ''; UI.wf[c.id] = ''; }
    var ids = wf ? all.filter(function (qid) { return areaOf[qid] === wf; }) : all;
    var head = '<div class="whead"><div class="wt"><b>오답 ' + ids.length + '문항' + (wf ? ' · ' + esc(wf) : '') + '</b>' +
      '<span>틀린 문항은 자동으로 모여요. 맞히면 여기서 뺄 수 있고, 문제 탭에서 제외할 수도 있어요.</span></div></div>';
    var chips = '';
    if (areas.length > 1) {
      chips = '<div class="wchips">' +
        '<button class="wchip' + (wf ? '' : ' on') + '" data-act="wfilter" data-area="">전체 ' + all.length + '</button>' +
        areas.map(function (a) {
          var n = all.filter(function (qid) { return areaOf[qid] === a; }).length;
          return '<button class="wchip' + (wf === a ? ' on' : '') + '" data-act="wfilter" data-area="' + esc(a) + '">' + esc(a) + ' ' + n + '</button>';
        }).join('') + '</div>';
    }

    if (!all.length) {
      return '<div class="scroll"><div class="wnote">' + head +
        '<div class="empty"><div class="eicon">' + icon('check-circle', 26) + '</div><b>오답노트가 비었어요</b>' +
        '<p>문제를 틀리면 이곳에 자동으로 담겨요. 복습할 때 여기만 보면 돼요.</p></div></div></div>';
    }

    return '<div class="scroll"><div class="wnote">' + head + chips +
      '<button class="btn soft sm" data-act="retryWrong">' + icon('refresh', 16) + (wf ? esc(wf) + ' 오답 ' : '오답 ') + ids.length + '문항 다시 풀기</button>' +
      ids.map(function (qid) {
        var q = QIDX[c.id][qid], e = w[qid];
        return '<div class="witem">' +
          '<button class="wh" data-act="wopen"><span class="wn">' + (e.n > 1 ? e.n + '번' : '오답') + '</span>' +
          '<span class="wb"><span class="wtxt">' + q.stem + '</span>' +
          '<span class="wmeta">' + esc(q.area) + ' · ' + fmtDate(e.t) + '</span></span>' + icon('chevron-down', 18, 'cv') + '</button>' +
          '<div class="wbody">' +
          q.opts.map(function (o, i) {
            return '<div class="ol' + (i === q.ans ? ' ok' : '') + '"><b>' + CIRC[i] + '</b><span>' + o + '</span></div>';
          }).join('') +
          '<div class="expbox">' + q.exp + '</div>' +
          '<div class="acts"><button class="btn ghost sm" data-act="wdel" data-qid="' + qid + '">' + icon('trash', 15) + '오답노트에서 빼기</button>' +
          '<button class="btn ghost sm" data-act="excludeFromNote" data-qid="' + qid + '">' + icon('x-circle', 15) + '이 문제 제외</button></div>' +
          '</div></div>';
      }).join('') +
      '</div></div>';
  }

  /* ---------------------------------------------------------------- 퀴즈 */
  function elapsedSec(st) {
    if (!st) return 0;
    var s = Math.floor((now() - (st.startedAt || now())) / 1000);
    return s < 0 ? 0 : s;
  }

  function startSession(certId, roundId, mode, timerOn, retryIds, areaRoundId) {
    var c = CERTS[certId], ids, title, limit = 0, ai40 = false, roundNote = '';
    var pool = activeIds(certId);
    if (retryIds) {
      ids = retryIds.filter(function (id) { return !isExcluded(id); });
      title = '오답 다시 풀기'; mode = 'practice';
    } else if (roundId === 'random') {
      ids = shuffle(pool).slice(0, 20); title = '랜덤 20문항';
    } else if (roundId === 'full') {
      ids = shuffle(pool); title = '전체 문제 풀기';
    } else if (roundId === 'ai40') {
      var set = ai40Set(certId);
      if (!set || !set.questions.length) { toast('AI 문제가 없어요 — AI 새 40문항으로 다시 만들어 주세요'); return; }
      ids = set.questions.map(function (q) { return q.id; });
      title = 'AI 새 40문항'; ai40 = true;
    } else if (roundId.indexOf('area:') === 0) {
      /* 파트별 풀기 — 그 영역(area) 문항만, 교재 순서 그대로.
         회차를 고른 상태에서 들어왔으면 그 회차 문항으로 한 번 더 좁힌다. */
      var areaName = roundId.slice(5);
      var only = null;
      if (areaRoundId) {
        var ar = findRound(c, areaRoundId);
        only = {}; ar.ids.forEach(function (id) { only[id] = 1; });
        roundNote = ar.name;
      }
      ids = pool.filter(function (id) {
        if (only && !only[id]) return false;
        return (QIDX[certId][id].area || '기타') === areaName;
      });
      title = areaName;
    } else {
      var r = findRound(c, roundId);
      ids = r.ids.filter(function (id) { return !isExcluded(id); }); title = r.name;
    }
    if (!ids.length) { toast('이 회차에는 풀 문제가 없어요 — 제외를 복구해 주세요'); return; }
    if (mode === 'exam' && timerOn) limit = examMinutes(c, ids.length) * 60;
    S.session = {
      certId: certId, roundId: retryIds ? 'wrong' : roundId, mode: mode, title: title,
      ids: ids, idx: 0, answers: {}, revealed: {}, skipped: [], startedAt: now(), elapsed: 0,
      timerOn: !!timerOn, limit: limit, retry: !!retryIds, ai40: ai40, roundNote: roundNote
    };
    save();
    V = { name: 'quiz' };
    render();
    var sc = document.querySelector('.scroll'); if (sc) sc.scrollTop = 0;
  }

  function quizHTML() {
    var st = S.session, c = CERTS[st.certId];
    var qid = st.ids[st.idx], q = QIDX[c.id][qid];
    var n = st.ids.length, i = st.idx;
    var picked = st.answers[qid], rev = !!st.revealed[qid];
    var practice = st.mode === 'practice';
    var answered = Object.keys(st.answers).length;
    var right = rev && picked === q.ans;

    var opts = q.opts.map(function (o, k) {
      var cls = '';
      if (practice && rev) {
        if (k === q.ans) cls = ' ok locked';
        else if (k === picked) cls = ' no locked';
        else cls = ' dim locked';
      } else if (picked === k) cls = ' sel';
      return '<button class="opt' + cls + '" data-act="opt" data-i="' + k + '">' +
        '<span class="ob">' + CIRC[k] + '</span><span class="ot">' + o + '</span>' +
        (practice && rev && k === q.ans ? '<span class="mark" style="color:var(--ok)">' + icon('check', 18) + '</span>' : '') +
        (practice && rev && k === picked && k !== q.ans ? '<span class="mark" style="color:var(--no)">' + icon('x', 18) + '</span>' : '') +
        '</button>';
    }).join('');

    var exp = '';
    if (practice && rev) {
      exp = '<div class="expwrap"><div class="exphd ' + (right ? 'ok' : 'no') + '">' +
        icon(right ? 'check-circle' : 'x-circle', 16) + '<b>' + (right ? '정답이에요' : '정답은 ' + CIRC[q.ans] + '예요') + '</b></div>' +
        '<div class="expbox">' + q.exp + '</div>' +
        (st.retry && right && isWrong(c.id, qid) ? '<div class="expact"><button class="btn soft sm" data-act="dropwrong" data-qid="' + qid + '">' + icon('trash', 15) + '오답노트에서 빼기</button></div>' : '') +
        (st.retry && !right ? '<div class="done-note">' + icon('alert', 14) + '오답노트에 그대로 남겨둘게요</div>' : '') +
        '<div class="expact"><button class="btn ghost sm" data-act="aigen" data-qid="' + qid + '">' + icon('sparkle', 15) + 'AI로 변형 문제 만들기</button></div>' +
        '</div>';
    }

    var foot;
    if (practice) {
      foot = rev
        ? '<button class="btn primary" data-act="next">' + (i === n - 1 ? '결과 보기' : '다음 문제') + '</button>'
        : '<div class="hint">보기를 고르면 바로 채점돼요</div>';
    } else {
      foot = '<button class="btn ghost" data-act="prev"' + (i === 0 ? ' disabled' : '') + '>이전</button>' +
        '<button class="btn primary" data-act="next">' + (i === n - 1 ? '채점하기' : '다음') + '</button>';
    }

    var timer = st.timerOn ? '<div class="timer" id="timer"></div>' : '<div class="tiny muted">' + (i + 1) + '/' + n + '</div>';
    var modeLabel = (practice ? '즉시 채점' : '모의고사') + (st.roundId === 'full' ? ' · 전체' : '') +
      (st.roundId && String(st.roundId).indexOf('area:') === 0 ? ' · 파트' + (st.roundNote ? ' ' + st.roundNote : '') : '') +
      (st.ai40 ? ' · AI 생성' : '') + (st.retry ? ' · 오답 복습' : '');

    return '<div class="screen" style="--accent:' + c.accent + ';--accent2:' + c.accent2 + ';--accent-a:' + c.accent + '1f">' +
      '<header class="appbar"><button class="icon-btn" data-act="exit" aria-label="나가기">' + icon('x', 21) + '</button>' +
      '<div class="ab-title"><b>' + esc(st.title) + '</b><span>' + modeLabel + '</span></div><div class="spacer"></div>' + timer + '</header>' +
      '<div class="qbar"><i style="width:' + (i / n * 100) + '%"></i></div>' +
      '<div class="scroll"><div class="pad">' +
      '<div class="qmeta"><span class="qnum">' + (i + 1) + '<span>/' + n + '</span></span>' +
      '<span class="badge">' + esc(q.area) + '</span><div class="grow"></div>' +
      (!practice ? '<span class="tiny muted" style="margin-right:2px">응답 ' + answered + '</span>' : '') +
      '<button class="mini" data-act="numgrid">' + icon('list', 13) + ' 번호</button></div>' +
      '<div class="qstem">' + q.stem + '</div>' +
      '<div class="opts">' + opts + '</div>' + exp +
      '<div class="qexclrow">' +
      '<button class="qskip" data-act="skip" type="button" title="정답·오답 기록 없이 다음 문제로">⏭️ 건너뛰기</button>' +
      '<button class="qexcl" data-act="exclude" type="button" title="이 문제를 출제·오답노트에서 뺀다(문제 탭에서 복구)">🚫 이 문제 제외</button>' +
      '</div>' +
      '<div style="height:14px"></div></div></div>' +
      '<footer class="qfoot">' + foot + '</footer></div>';
  }

  function answerOpt(k) {
    var st = S.session; if (!st) return;
    var q = QIDX[st.certId][st.ids[st.idx]], qid = q.id;
    /* 건너뛰었던 문항을 다시 골랐다면 건너뛰기 기록을 지운다 */
    if (st.skipped && st.skipped.indexOf(qid) >= 0) {
      st.skipped = st.skipped.filter(function (x) { return x !== qid; });
    }
    if (st.mode === 'practice') {
      if (st.revealed[qid]) return;
      st.answers[qid] = k; st.revealed[qid] = true;
      var ok = k === q.ans;
      markSeen(st.certId, qid, ok);
      if (!ok) addWrong(st.certId, qid);
      save(); render();
    } else {
      st.answers[qid] = k; save();
      var btns = document.querySelectorAll('.opt');
      for (var i = 0; i < btns.length; i++) btns[i].classList.remove('sel');
      var t = document.querySelector('.opt[data-i="' + k + '"]');
      if (t) t.classList.add('sel');
      var cnt = document.querySelector('.qmeta .muted');
      if (cnt) cnt.textContent = '응답 ' + Object.keys(st.answers).length;
    }
  }

  function nextQ() {
    var st = S.session; if (!st) return;
    if (st.idx < st.ids.length - 1) {
      st.idx++; save(); render();
      var sc = document.querySelector('.scroll'); if (sc) sc.scrollTop = 0;
    } else if (st.mode === 'exam') {
      var blanks = unAnsweredCount(st);
      if (blanks > 0) {
        confirmBox('아직 ' + blanks + '문항이 비어 있어요', '비어 있는 문항은 틀린 것으로 채점돼요. 지금 채점할까요?', '채점하기', finish);
      } else finish();
    } else finish();
  }

  /* 아직 답을 고르지 않은 문항 수 — ⏭️ 건너뛴 문항은 빼고 센다 */
  function unAnsweredCount(st) {
    var skipped = st.skipped || [];
    return st.ids.filter(function (qid) {
      return st.answers[qid] === undefined && skipped.indexOf(qid) < 0;
    }).length;
  }

  /* ⏭️ 건너뛰기 — 정답·오답을 기록하지 않고 다음 문제로 넘어간다.
     진행률·마스터·오답노트·제외 목록 어디에도 남기지 않고, 채점 결과의 푼 문항·정답률에서도 뺀다.
     이미 답을 골라 해설이 뜬 상태에서는 다음 문제 버튼과 똑같이 동작한다. */
  function skipQ() {
    var st = S.session; if (!st) return;
    var qid = st.ids[st.idx];
    var answered = st.mode === 'practice' ? !!st.revealed[qid] : st.answers[qid] !== undefined;
    if (answered) { nextQ(); return; }
    if (!st.skipped) st.skipped = [];
    if (st.skipped.indexOf(qid) < 0) st.skipped.push(qid);
    if (st.idx < st.ids.length - 1) {
      st.idx++; save(); render();
      var sc = document.querySelector('.scroll'); if (sc) sc.scrollTop = 0;
      toast('⏭️ 건너뛰었어요 · 오답노트에 남기지 않아요');
    } else if (st.mode === 'exam') {
      /* 모의고사 마지막 문항 — 빈 문항 확인을 거쳐 채점한다 */
      nextQ();
    } else {
      /* 연습 마지막 문항 — 채점으로 넘긴다(전부 건너뛰었으면 기록 없이 복귀 안내는 finish가 한다) */
      finish();
    }
  }

  /* 🚫 이 문제 제외 — 지금 풀던 회차에서 빼고, 이후 출제·오답노트·진도 분모에서도 뺀다.
     기록은 지우지 않으므로 문제 탭의 제외 목록에서 언제든 복구할 수 있다. */
  function excludeCurrent() {
    var st = S.session; if (!st) return;
    var qid = st.ids[st.idx];
    if (isExcluded(qid)) { toast('이미 제외된 문제예요'); return; }
    excludeQuestion(qid);
    var pos = st.ids.indexOf(qid);
    if (pos >= 0) st.ids.splice(pos, 1);
    if (st.skipped) st.skipped = st.skipped.filter(function (x) { return x !== qid; });
    delete st.answers[qid]; delete st.revealed[qid];
    if (!st.ids.length) {
      S.session = null; save(); stopTick();
      V = { name: 'cert', cert: st.certId, tab: 'quiz' };
      render(); toast('🚫 제외했어요 · 이 회차에 남은 문항이 없어요');
      return;
    }
    if (st.idx >= st.ids.length) {
      if (st.mode === 'practice') { save(); finish(); toast('🚫 제외했어요'); return; }
      st.idx = st.ids.length - 1;
    }
    save(); render();
    toast('🚫 제외했어요 (문제 탭에서 복구 가능)');
  }

  function finish() {
    var st = S.session; if (!st) return;
    var c = CERTS[st.certId], score = 0, areas = {}, wrongIds = [];
    var skipped = st.skipped || [];
    var scored = st.ids.filter(function (qid) { return skipped.indexOf(qid) < 0; });
    if (!scored.length) {
      S.session = null; RESULT = null; save(); stopTick();
      V = { name: 'cert', cert: c.id, tab: 'quiz' }; render();
      toast('모두 건너뛰어 기록을 남기지 않았어요');
      return;
    }
    scored.forEach(function (qid) {
      var q = QIDX[c.id][qid], a = st.answers[qid], ok = (a === q.ans);
      var pa = areas[q.area] || (areas[q.area] = { c: 0, t: 0 });
      pa.t++; if (ok) { pa.c++; score++; } else wrongIds.push(qid);
      markSeen(c.id, qid, ok);
      if (!ok && st.mode === 'exam') addWrong(c.id, qid);
    });
    var rec = {
      cert: c.id, title: st.title, mode: st.mode, score: score, total: scored.length,
      skipped: skipped.length,
      ts: now(), secs: elapsedSec(st), areas: areas, roundId: st.roundId
    };
    S.history.unshift(rec);
    if (S.history.length > 120) S.history.length = 120;
    RESULT = { rec: rec, wrongIds: wrongIds, retry: st.retry };
    S.session = null; save();
    stopTick();
    V = { name: 'result' }; render();
    var sc = document.querySelector('.scroll'); if (sc) sc.scrollTop = 0;
  }

  /* ---------------------------------------------------------------- 결과 */
  function judge(c, rec) {
    var pct = rec.score / rec.total * 100;
    var pass = c.exam.pass || 60;
    var detail, labels = [];
    var groups = null;
    /* 실제 시험 문항 수만큼 풀었을 때만 과목 과락을 판정한다(표본 회차는 전체 정답률로 판정) */
    if (c.exam.subjects && c.exam.subjects.length && rec.total >= c.exam.items) {
      groups = c.exam.subjects.map(function (s) {
        var agg = { name: s.name, min: s.min, c: 0, t: 0 };
        Object.keys(rec.areas).forEach(function (a) {
          var key = s.name.replace(/^[0-9]과목\s*/, '').replace(/\s+/g, '');
          var norm = a.replace(/^[0-9]과목\s*/, '').replace(/\s+/g, '');
          if (a.indexOf(s.name) === 0 || norm.indexOf(key) === 0 || key.indexOf(norm) === 0) {
            agg.c += rec.areas[a].c; agg.t += rec.areas[a].t;
          }
        });
        return agg;
      });
      /* 문항이 3개 미만인 영역은 과락 판정에서 제외(랜덤·부분 회차 보호) */
      var fail = groups.filter(function (g) { return g.t >= 3 && (g.c / g.t * 100) < g.min; });
      labels = groups.filter(function (g) { return g.t > 0; }).map(function (g) {
        return g.name.replace(/^[0-9]과목\s*/, '') + ' ' + Math.round(g.c / g.t * 100) + '%';
      });
      detail = '정답률 ' + Math.round(pct) + '% · 합격선 전체 ' + pass + '% + 과목별 최저 ' +
        Math.min.apply(null, groups.filter(function (g) { return g.t > 0; }).map(function (g) { return g.min; })) + '%';
      if (fail.length) return { tone: 'no', label: '과락 주의', detail: detail + ' · ' + fail[0].name.replace(/^[0-9]과목\s*/, '') + ' 부족' };
      return { tone: pct >= pass ? 'ok' : 'no', label: pct >= pass ? '합격권이에요' : '조금 더 필요해요', detail: detail };
    }
    var keys = Object.keys(rec.areas);
    var scores = keys.map(function (a) { return rec.areas[a].c / rec.areas[a].t * 100; });
    var minArea = scores.length ? Math.min.apply(null, scores) : 100;
    if (c.exam.perSubject && minArea < c.exam.perSubject) {
      return { tone: 'no', label: '과락이 있어요', detail: '정답률 ' + Math.round(pct) + '% · 과목 최저 ' + Math.round(minArea) + '% (과락 ' + c.exam.perSubject + '%)' };
    }
    return {
      tone: pct >= pass ? 'ok' : 'no',
      label: pct >= pass ? '합격권이에요' : '조금 더 필요해요',
      detail: '정답률 ' + Math.round(pct) + '% · 합격선 ' + pass + '%' + (c.exam.passText ? ' · ' + c.exam.passText : '')
    };
  }

  function resultHTML() {
    if (!RESULT) { return homeHTML(); }
    var c = CERTS[RESULT.rec.cert], r = RESULT.rec;
    var pct = Math.round(r.score / r.total * 100);
    var j = judge(c, r);
    var toneColor = j.tone === 'ok' ? 'var(--ok)' : j.tone === 'no' ? 'var(--no)' : 'var(--accent)';

    var bars = Object.keys(r.areas).map(function (a) {
      var x = r.areas[a], p = Math.round(x.c / x.t * 100);
      return '<div class="abrow"><div class="lab"><span>' + esc(a) + '</span><i>' + x.c + '/' + x.t + ' · ' + p + '%</i></div>' +
        '<div class="pbar"><i style="width:' + p + '%"></i></div></div>';
    }).join('');

    return '<div class="screen" style="--accent:' + c.accent + ';--accent2:' + c.accent2 + ';--accent-a:' + c.accent + '1f">' +
      '<header class="appbar"><button class="icon-btn" data-act="goCert" aria-label="닫기">' + icon('chevron-left', 22) + '</button>' +
      '<div class="ab-title"><b>채점 결과</b><span>' + esc(c.short) + ' · ' + esc(r.title) + ' · ' + (r.mode === 'exam' ? '모의고사' : '연습') + '</span></div></header>' +
      '<div class="scroll">' +
      '<div class="rhero"><div class="ringwrap">' + ring(pct, 150, 12, toneColor) +
      '<div class="pct"><b>' + pct + '<small>%</small></b><span>' + r.score + ' / ' + r.total + '문항</span></div></div>' +
      '<div class="rlabel" style="color:' + toneColor + '">' + esc(j.label) + '</div>' +
      '<div class="rsub">' + esc(j.detail) + '<br>이 회차 ' + r.total + '문항 기준 예상치예요 (실제 시험 ' + c.exam.items + '문항)' +
      (r.skipped ? '<br>⏭️ 건너뛴 ' + r.skipped + '문항은 기록·정답률에서 뺐어요.' : '') + '</div></div>' +
      '<div class="rblocks">' +
      '<div class="card rblock"><div class="rbt">영역별 정답률</div>' + bars + '</div>' +
      '<div class="card rblock"><div class="rbt">이번 회차</div><div class="rstat">' +
      '<div class="s"><b>' + r.score + '</b><i>정답</i></div>' +
      '<div class="s"><b>' + (r.total - r.score) + '</b><i>오답</i></div>' +
      '<div class="s"><b>' + fmtDur(r.secs) + '</b><i>걸린 시간</i></div></div>' +
      '<div class="tiny muted">' + (r.mode === 'exam'
        ? (r.total - r.score > 0 ? '틀린 ' + (r.total - r.score) + '문항을 오답노트에 담았어요.' : '전부 맞혔어요. 완벽해요!')
        : (r.total - r.score > 0 ? '틀린 문항은 오답노트에 담겼어요. 복습해 보세요.' : '전부 맞혔어요!')) +
      (r.skipped ? '<br>⏭️ 건너뛴 ' + r.skipped + '문항은 푼 문항·정답률에 넣지 않았어요.' : '') + '</div></div>' +
      '</div>' +
      '<div class="rfoot">' +
      (RESULT.wrongIds.length ? '<button class="btn primary" data-act="retryMissed">' + icon('refresh', 17) + '틀린 ' + RESULT.wrongIds.length + '문항 다시 풀기</button>' : '') +
      '<button class="btn ghost" data-act="goWrong">오답노트 보기</button>' +
      '<button class="btn ghost" data-act="goHome">홈으로</button>' +
      '</div></div></div>';
  }

  /* ---------------------------------------------------------------- 설정 */
  function settingsHTML() {
    var th = S.settings.theme;
    var keyOn = aiKeyPresent();
    return '<div class="screen">' +
      '<header class="appbar"><button class="icon-btn" data-act="home" aria-label="뒤로">' + icon('chevron-left', 22) + '</button>' +
      '<div class="ab-title"><b>설정</b><span>화면 · AI · 백업</span></div></header>' +
      '<div class="scroll"><div class="setwrap">' +

      '<div class="setgroup"><div class="sgt">화면</div>' +
      '<div class="setrow"><div class="sl"><b>테마</b><span>다크모드 포함 화면 색상</span></div></div>' +
      '<div style="padding:0 14px 14px"><div class="seg">' +
      ['auto', 'light', 'dark'].map(function (t) {
        var n = t === 'auto' ? '자동' : t === 'light' ? '라이트' : '다크';
        return '<button class="' + (th === t ? 'on' : '') + '" data-act="theme" data-theme="' + t + '">' + (t === 'dark' ? icon('moon', 14) : '') + n + '</button>';
      }).join('') + '</div></div></div>' +

      '<div class="setgroup"><div class="sgt">Gemini AI 변형 문제</div>' +
      '<div class="setrow"><div class="sl"><b>API 키</b><span>' + (keyOn
        ? '저장된 키 ' + aiMaskKey(AI.key) + ' · 기존 학습앱 키를 그대로 써요'
        : 'Google AI Studio에서 발급한 키를 넣어 주세요. 키는 이 기기에만 저장돼요.') + '</span></div>' +
      '<div class="sr">' + (keyOn ? '연결됨' : '없음') + '</div></div>' +
      '<div class="keyrow"><input id="aiKeyInput" type="password" autocomplete="off" spellcheck="false" placeholder="AIza... (Gemini API 키)" aria-label="Gemini API 키">' +
      '<button class="btn soft" data-act="aiSave">저장</button></div>' +
      (keyOn ? '<div class="keyrow"><button class="btn ghost sm" data-act="aiTest" style="flex:1">연결 테스트</button>' +
        '<button class="btn ghost sm" data-act="aiClear" style="flex:1">키 삭제</button></div>' : '') +
      '<div class="setrow" style="border-top:1px solid var(--line2)"><div class="sl"><b>모델</b><span>기본은 3.5 Flash-Lite · 없으면 자동 전환</span></div></div>' +
      '<div style="padding:0 14px 14px"><div class="seg">' +
      AI_MODELS.map(function (m) {
        return '<button class="' + (aiModel() === m ? 'on' : '') + '" data-act="aiModel" data-model="' + m + '" title="' + m + '">' + (AI_MODEL_LABEL[m] || m.replace('gemini-', '')) + '</button>';
      }).join('') + '</div></div>' +
      '<div class="togglerow" style="border-radius:0;border-left:0;border-right:0;border-bottom:0"><div class="tt"><b>틀린 문제에서 AI 변형 생성</b><span>채점 후 버튼으로 같은 개념의 새 문제를 만들어요</span></div>' +
      '<button class="sw' + (S.settings.aiOnWrong ? ' on' : '') + '" data-act="aiToggle" aria-label="AI 변형 사용" aria-pressed="' + (S.settings.aiOnWrong ? 'true' : '') + '"><i></i></button></div>' +
      '<div class="aistatus" id="aiTestMsg">' + icon('info', 14) + '<span>키를 저장한 뒤 연결 테스트로 확인할 수 있어요.</span></div>' +
      '</div>' +

      '<div class="setgroup"><div class="sgt">학습 기록 백업</div>' +
      '<div class="setrow"><div class="sl"><b>JSON으로 내려받기</b><span>진행률·오답노트·목표 체크를 파일로 저장해요. AI 키는 포함되지 않아요.</span></div>' +
      '<button class="btn soft sm" style="width:auto;padding:0 14px" data-act="backup">' + icon('download', 15) + '저장</button></div>' +
      '<div class="setrow"><div class="sl"><b>백업 파일 복원</b><span>저장해 둔 JSON을 불러와 기록을 되살려요. 현재 기록은 덮어써져요.</span></div>' +
      '<button class="btn ghost sm" style="width:auto;padding:0 14px" data-act="restorePick">' + icon('upload', 15) + '복원</button></div>' +
      '<input id="restoreFile" type="file" accept="application/json,.json" style="display:none" aria-label="백업 파일 선택">' +
      '</div>' +

      '<div class="setgroup"><div class="sgt">앱 정보</div>' +
      '<div class="setrow"><div class="sl"><b>7과목 · ' + ORDER.reduce(function (n, id) { return n + CERTS[id].questions.length; }, 0) + '문항 · v' + APP_VERSION + '</b><span>요약 ' + ORDER.reduce(function (n, id) { return n + CERTS[id].summary.length; }, 0) + '장 · 파트별·전체 풀기 · 제외·건너뛰기 · 오프라인 · PWA</span></div></div>' +
      '<div class="setrow"><div class="sl"><b>학습 기록 초기화</b><span>진행률·오답노트·목표 체크를 모두 지워요. 되돌릴 수 없어요.</span></div>' +
      '<button class="btn ghost sm" style="width:auto;padding:0 14px;color:var(--no)" data-act="reset">초기화</button></div>' +
      '<div class="setrow"><div class="sl"><b>앱으로 설치</b><span>Chrome 메뉴 → 홈 화면에 추가를 누르면 앱처럼 열려요.</span></div></div>' +
      '</div>' +

      '<div class="about">만든 날 ' + esc(DATA.built || '-') + ' · 기록은 이 브라우저(localStorage)에만 저장되고 서버로 전송되지 않아요. AI 문제 생성은 입력한 키로 Google Gemini에 직접 요청하며, 요청 내용은 현재 문항의 개념뿐이에요.</div>' +
      '</div></div></div>';
  }

  /* ---------------------------------------------------------------- 시트/토스트 */
  var suppressUntil = 0, openedAt = 0;
  function closeSheet() {
    var list = document.querySelectorAll('.modal');
    if (!list.length) return;
    MODAL_OPEN = false;
    suppressUntil = Date.now() + 170;
    for (var i = 0; i < list.length; i++) (function (m) {
      m.classList.remove('in');
      m.style.pointerEvents = 'none';
      setTimeout(function () { if (m.parentNode) m.parentNode.removeChild(m); }, 190);
    })(list[i]);
  }
  function openSheet(inner) {
    var old = document.querySelectorAll('.modal');
    for (var i = 0; i < old.length; i++) if (old[i].parentNode) old[i].parentNode.removeChild(old[i]);
    var d = document.createElement('div');
    d.className = 'modal'; d.id = 'sheetRoot';
    d.innerHTML = '<div class="sheet" data-sheet><div class="grab"></div>' + inner + '</div>';
    document.body.appendChild(d);
    MODAL_OPEN = true;
    openedAt = Date.now();
    requestAnimationFrame(function () { d.classList.add('in'); });
    d.addEventListener('click', function (e) {
      /* 시트 내부를 다시 그리면서 클릭 대상이 문서에서 떨어져 나간 경우는 무시한다 */
      if (!e.target || !e.target.isConnected) return;
      if (e.target.closest('[data-close]')) { closeSheet(); return; }
      if (!e.target.closest('[data-sheet]') && Date.now() - openedAt > 250) closeSheet();
    });
    return d;
  }
  function confirmBox(title, msg, okText, onOk) {
    if (document.querySelector('.modal')) return;
    var d = openSheet('<h3>' + esc(title) + '</h3><p>' + esc(msg) + '</p>' +
      '<div class="row"><button class="btn ghost" data-close>취소</button><button class="btn danger" id="cfmOk">' + esc(okText) + '</button></div>');
    d.querySelector('#cfmOk').addEventListener('click', function () { closeSheet(); onOk(); });
  }
  function toast(msg) {
    var t = document.createElement('div');
    t.className = 'toast'; t.textContent = msg;
    document.body.appendChild(t);
    requestAnimationFrame(function () { t.classList.add('in'); });
    setTimeout(function () {
      t.classList.remove('in');
      setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 260);
    }, 2100);
  }

  /* ---------------------------------------------------------------- 타이머 */
  function startTick() {
    stopTick();
    updateTimer();
    tickT = setInterval(function () {
      if (!S.session || V.name !== 'quiz') { stopTick(); return; }
      updateTimer();
    }, 1000);
  }
  function stopTick() { if (tickT) { clearInterval(tickT); tickT = null; } }
  function updateTimer() {
    var el = document.getElementById('timer');
    if (!el || !S.session) return;
    var st = S.session, e = elapsedSec(st);
    if (st.limit) {
      var rem = st.limit - e;
      el.innerHTML = icon('clock', 13) + (rem >= 0 ? fmtSec(rem) : '+' + fmtSec(-rem));
      el.classList.toggle('warn', rem <= 300);
      if (rem < -1 && !st.over) { st.over = true; toast('제한시간이 지났어요. 채점할 수 있어요.'); }
    } else {
      el.innerHTML = icon('clock', 13) + fmtSec(e);
    }
  }

  /* ---------------------------------------------------------------- 테마 */
  function applyTheme() {
    var t = S.settings.theme || 'auto';
    if (t === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', t);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      var dark = t === 'dark' || (t === 'auto' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
      var all = document.querySelectorAll('meta[name="theme-color"]');
      for (var i = 0; i < all.length; i++) all[i].setAttribute('content', dark ? '#0E1116' : '#F3F5F9');
    }
  }

  /* ---------------------------------------------------------------- Gemini AI */
  var AI_KEY_LS = 'nh_risk_quiz_gemini_key_v1';   /* 기존 학습앱과 같은 키 저장소 */
  var AI_ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models/';
  var AI = { key: '', busy: false, lastSwitch: null };
  var AI_TIMEOUT_MS = 45000;

  function loadAiKey() {
    AI.key = '';
    try { AI.key = localStorage.getItem(AI_KEY_LS) || ''; } catch (e) { }
  }
  function saveAiKey(k) {
    AI.key = String(k || '').trim();
    try { localStorage.setItem(AI_KEY_LS, AI.key); return true; } catch (e) { return false; }
  }
  function clearAiKey() {
    AI.key = '';
    try { localStorage.removeItem(AI_KEY_LS); } catch (e) { }
  }
  function aiKeyPresent() { return !!AI.key; }
  function aiModel() {
    var m = S.settings.aiModel;
    if (AI_MODELS.indexOf(m) >= 0) return m;
    S.settings.aiModel = AI_MODELS[0];
    return AI_MODELS[0];
  }
  function aiMaskKey(k) {
    var s = String(k || '');
    return s.length >= 8 ? '••••' + s.slice(-4) : '••••';
  }
  function aiErrorText(status, detail) {
    var d = String(detail || '');
    if (/API key not valid|API_KEY_INVALID|invalid api key/i.test(d)) return 'API 키가 올바르지 않아요. Google AI Studio에서 확인해 주세요';
    if (status === 400) return '요청이 거부됐어요(400). 모델 선택과 키를 확인해 주세요';
    if (status === 401 || status === 403) return '키 권한이 막혔어요(' + status + '). 키를 다시 만들어 주세요';
    if (status === 429) return '무료 한도(쿼터)를 다 썼어요. 잠시 뒤 다시 시도해 주세요';
    if (status === 404) return '모델을 찾을 수 없어요(404). 자동 전환도 실패했어요 — 다른 모델을 골라 주세요';
    if (status >= 500) return 'Gemini 서버가 잠시 불안정해요(' + status + ')';
    return 'Gemini 응답 오류(' + status + ')';
  }
  function aiError(status, detail) {
    var e = new Error(aiErrorText(status, detail));
    e.status = status; e.detail = detail;
    return e;
  }

  /* 모델 1개로 generateContent 1회 호출 */
  function aiRequest(model, body, key) {
    var url = AI_ENDPOINT + encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(key);
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) { } }, AI_TIMEOUT_MS) : null;
    return fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: ctrl ? ctrl.signal : undefined
    }).catch(function (err) {
      if (timer) clearTimeout(timer);
      throw new Error(err && err.name === 'AbortError' ? '응답이 너무 늦어요(시간 초과)' : '네트워크 오류 — 인터넷 연결을 확인해 주세요');
    }).then(function (res) {
      if (timer) clearTimeout(timer);
      return res.json().catch(function () { return null; }).then(function (data) {
        if (!res.ok) {
          var detail = data && data.error ? (data.error.message || data.error.status || '') : '';
          throw aiError(res.status, detail);
        }
        var cand = data && data.candidates && data.candidates[0];
        var parts = cand && cand.content && cand.content.parts;
        var text = parts ? parts.map(function (p) { return p.text || ''; }).join('') : '';
        if (!text) throw new Error('Gemini가 빈 답변을 보냈어요. 다시 시도해 주세요');
        return text;
      });
    });
  }

  /* 이 키로 실제 쓸 수 있는 gemini-*-flash* 모델 목록 (ListModels) */
  function aiListFlashModels(key) {
    var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) { } }, 15000) : null;
    return fetch(AI_ENDPOINT.replace(/\/$/, '') + '?pageSize=200&key=' + encodeURIComponent(key), {
      method: 'GET', signal: ctrl ? ctrl.signal : undefined
    }).then(function (res) {
      if (timer) clearTimeout(timer);
      if (!res.ok) return [];
      return res.json().catch(function () { return null; }).then(function (data) {
        var out = [];
        ((data && data.models) || []).forEach(function (m) {
          var name = String((m && m.name) || '').replace(/^models\//, '');
          if (!/^gemini-/.test(name) || !/flash/.test(name)) return;
          if (/image|embed|tts|live|transcribe|audio|omni|nano/i.test(name)) return;
          var methods = (m && m.supportedGenerationMethods) || [];
          if (methods.length && methods.indexOf('generateContent') < 0) return;
          out.push(name);
        });
        return out;
      });
    }).catch(function () { if (timer) clearTimeout(timer); return []; });
  }

  function aiVersionRank(name) {
    var m = /^gemini-(\d+(?:\.\d+)?)/.exec(String(name || ''));
    return m ? parseFloat(m[1]) : 0;
  }

  /* 우선순위: 앱 목록(AI_MODELS) 순서 → 없으면 버전 높은 순 */
  function aiPickFallback(available, failed) {
    var list = (available || []).filter(function (m) { return m && m !== failed; });
    if (!list.length) return '';
    var known = AI_MODELS.filter(function (m) { return list.indexOf(m) >= 0; });
    if (known.length) return known[0];
    return list.slice().sort(function (a, b) { return aiVersionRank(b) - aiVersionRank(a); })[0];
  }

  /* 404 폴백 성공 시: 선택·저장 설정을 새 모델로 맞춘다 */
  function aiSwitchModel(next, prev) {
    AI.lastSwitch = { from: prev, to: next };
    if (AI_MODELS.indexOf(next) < 0) AI_MODELS.push(next);
    S.settings.aiModel = next;
    save();
    var btns = document.querySelectorAll('[data-act="aiModel"]');
    for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('on', btns[i].getAttribute('data-model') === next);
    toast('모델 자동 전환: ' + prev + ' → ' + next);
  }

  /* 404면 ListModels로 찾은 현행 모델에 1회 자동 재시도 (앞으로 모델이 또 바뀌어도 막히지 않게) */
  function geminiCall(body) {
    var key = String(AI.key || '').trim();
    if (!key) return Promise.reject(new Error('Gemini API 키가 없어요'));
    var used = aiModel();
    AI.lastSwitch = null;
    return aiRequest(used, body, key).catch(function (err) {
      if (!err || err.status !== 404) throw err;
      return aiListFlashModels(key).then(function (list) {
        var next = aiPickFallback(list, used);
        if (!next) throw err;
        return aiRequest(next, body, key).then(function (text) { aiSwitchModel(next, used); return text; });
      });
    });
  }

  function aiPromptFor(seed) {
    return [
      '너는 한국 자격시험 문제 출제자다. 아래 문항과 같은 개념을 묻지만 숫자·상황·표현을 바꾼 새로운 4지선다 문제 1개를 만들어라.',
      '조건: 보기는 정확히 4개, 정답은 1개, 해설은 2~3문장으로 근거를 설명. 사실과 다른 내용을 만들지 말 것.',
      '출력은 아래 JSON만. 코드블록·설명 없이 JSON 객체 하나만 출력해라.',
      '{"stem":"문제 지문","opts":["보기1","보기2","보기3","보기4"],"ans":0,"exp":"해설"}',
      'ans는 정답 보기의 0부터 시작하는 번호다.',
      '',
      '[원문항]',
      '영역: ' + (seed.area || '') + ' / ' + (seed.topic || ''),
      '지문: ' + String(seed.stem || '').replace(/<[^>]+>/g, ''),
      '보기: ' + seed.opts.map(function (o, i) { return (i + 1) + ') ' + String(o).replace(/<[^>]+>/g, ''); }).join(' | '),
      '정답: ' + (seed.ans + 1) + '번',
      '해설: ' + String(seed.exp || '').replace(/<[^>]+>/g, '')
    ].join('\n');
  }

  function aiParse(text) {
    var t = String(text || '').replace(/```json/gi, '').replace(/```/g, '').trim();
    var s = t.indexOf('{'), e = t.lastIndexOf('}');
    if (s < 0 || e <= s) throw new Error('AI 응답을 이해하지 못했어요');
    var obj = JSON.parse(t.slice(s, e + 1));
    var stem = String(obj.stem || obj.question || '').trim();
    var opts = (obj.opts || obj.options || []).map(function (o) { return String(o); });
    var ans = Number(obj.ans != null ? obj.ans : obj.answer);
    var exp = String(obj.exp || obj.explanation || '').trim();
    if (!stem || opts.length !== 4) throw new Error('AI가 보기 4개짜리 문제를 만들지 못했어요');
    if (!(ans >= 0 && ans <= 3)) throw new Error('AI 정답 번호가 올바르지 않아요');
    return { stem: esc(stem), opts: opts.map(esc), ans: ans, exp: esc(exp), ai: true };
  }

  function openAiSheet(qid) {
    var st = S.session; if (!st) return;
    var seed = QIDX[st.certId][qid];
    if (!aiKeyPresent()) {
      var d0 = openSheet('<h3>Gemini 키가 필요해요</h3><p>AI 변형 문제는 내 Gemini API 키로 만들어요. 설정에서 키를 저장하면 기존 학습앱에 넣어 둔 키도 그대로 불러와요.</p>' +
        '<div class="row"><button class="btn ghost" data-close>닫기</button><button class="btn primary" id="goSet">설정 열기</button></div>');
      d0.querySelector('#goSet').addEventListener('click', function () { closeSheet(); V = { name: 'settings' }; render(); });
      return;
    }
    if (!S.settings.aiOnWrong) { toast('설정에서 AI 변형 사용을 켜 주세요'); return; }
    openSheet('<div id="aiBox"><div class="aiq"><div class="aihd">' + icon('sparkle', 14) + 'AI 변형 문제 만드는 중</div>' +
      '<div class="row" style="color:var(--muted);font-size:13px;margin-top:4px"><span class="spin"></span><span>Gemini ' + esc(aiModel()) + '에 요청했어요…</span></div></div></div>');

    var prompt = aiPromptFor(seed);
    geminiCall({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.95, maxOutputTokens: 1400 }
    }).then(function (text) {
      var q = aiParse(text);
      AIQ = { q: q, picked: -1, revealed: false, seedId: qid, cert: st.certId };
      renderAiSheet();
    }).catch(function (err) {
      var box = document.getElementById('aiBox');
      if (!box) return;
      box.innerHTML = '<div class="aiq"><div class="aihd" style="color:var(--no)">' + icon('alert', 14) + '생성하지 못했어요</div>' +
        '<p>' + esc(err.message || '알 수 없는 오류') + '</p>' +
        '<div class="row" style="margin-top:14px"><button class="btn ghost" data-close>닫기</button>' +
        '<button class="btn soft" id="aiRetry">다시 시도</button></div></div>';
      var rb = document.getElementById('aiRetry');
      if (rb) rb.addEventListener('click', function () { closeSheet(); openAiSheet(qid); });
    });
  }

  function renderAiSheet() {
    var box = document.getElementById('aiBox');
    if (!box || !AIQ) return;
    var q = AIQ.q;
    var opts = q.opts.map(function (o, k) {
      var cls = '';
      if (AIQ.revealed) {
        if (k === q.ans) cls = ' ok locked';
        else if (k === AIQ.picked) cls = ' no locked';
        else cls = ' dim locked';
      } else if (AIQ.picked === k) cls = ' sel';
      return '<button class="opt' + cls + '" data-ai="' + k + '"><span class="ob">' + CIRC[k] + '</span><span class="ot">' + o + '</span></button>';
    }).join('');
    box.innerHTML = '<div class="aiq">' +
      '<div class="aihd">' + icon('sparkle', 14) + 'AI 변형 문제 · ' + esc(aiModel()) + '</div>' +
      '<div class="qstem">' + q.stem + '</div>' +
      '<div class="opts" style="gap:8px">' + opts + '</div>' +
      (AIQ.revealed ? '<div class="expwrap"><div class="exphd ' + (AIQ.picked === q.ans ? 'ok' : 'no') + '">' +
        icon(AIQ.picked === q.ans ? 'check-circle' : 'x-circle', 16) +
        '<b>' + (AIQ.picked === q.ans ? '정답이에요' : '정답은 ' + CIRC[q.ans] + '예요') + '</b></div>' +
        '<div class="expbox">' + q.exp + '</div></div>' : '') +
      '<div class="row" style="margin-top:14px">' +
      '<button class="btn ghost" data-close>닫기</button>' +
      (AIQ.revealed ? '<button class="btn ghost" id="aiAgain">한 문제 더</button>' : '') +
      '</div>' +
      '<p class="tiny muted" style="margin-top:10px">AI가 만든 문제예요. 실제 시험 문항과 다를 수 있으니 개념 확인용으로만 써 주세요.</p>' +
      '</div>';
    var again = document.getElementById('aiAgain');
    if (again) again.addEventListener('click', function () { closeSheet(); openAiSheet(AIQ.seedId); });
    var optsEls = box.querySelectorAll('[data-ai]');
    for (var i = 0; i < optsEls.length; i++) {
      optsEls[i].addEventListener('click', function (e) {
        if (AIQ.revealed) return;
        var k = parseInt(e.currentTarget.getAttribute('data-ai'), 10);
        AIQ.picked = k; AIQ.revealed = true;
        renderAiSheet();
      });
    }
  }

  /* ---------------------------------------------------------------- AI 새 40문항 */
  var AI40_TOTAL = 40, AI40_BATCH = 20, AI40_TRY = 3;
  var AI40 = { busy: false, got: [], phase: '', done: 0, err: '', cert: '' };

  /* 요약집 텍스트를 프롬프트에 넣을 만큼만 골라낸다(토큰 절약) */
  function plainText(s) {
    return String(s == null ? '' : s).replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  }
  function ai40Summary(c) {
    var out = '';
    c.summary.forEach(function (ch) {
      var body = ch.s.map(function (sec) { return sec.t + ': ' + plainText(sec.h); }).join(' ');
      out += plainText(ch.t) + ' — ' + body.slice(0, 900) + '\n';
    });
    return out.slice(0, 7000);
  }
  function ai40Sampling(c) {
    /* 영역별 문항 수(비중)와 대표 문항 12개를 뽑아 출제 방향을 맞춘다 */
    var byArea = {}, order = [];
    c.questions.forEach(function (q) {
      var a = q.area || '기타';
      if (!byArea[a]) { byArea[a] = []; order.push(a); }
      byArea[a].push(q);
    });
    var dist = order.map(function (a) { return a + ' ' + byArea[a].length + '문항'; }).join(' / ');
    var picks = [], step = Math.max(1, Math.floor(c.questions.length / 12));
    for (var i = 0; i < c.questions.length && picks.length < 12; i += step) picks.push(c.questions[i]);
    var samples = picks.map(function (q) {
      return '- [' + (q.area || '') + '] ' + plainText(q.stem).slice(0, 90) + ' / 정답: ' + plainText(q.opts[q.ans]).slice(0, 60);
    }).join('\n');
    return { dist: dist, samples: samples };
  }

  function ai40Prompt(c, from, count) {
    var sm = ai40Sampling(c);
    return [
      '너는 생명보험협회 「' + c.name + '」 자격시험(IBT) 출제위원이다.',
      '아래 요약과 기존 문항을 참고해, 기존 문항을 베끼지 않은 **완전히 새로운 40문항 세트** 중 ' + from + '번째부터 ' + (from + count - 1) + '번째까지 ' + count + '문항을 만들어라.',
      '',
      '[시험 정보] ' + plainText(c.tag) + ' / ' + c.exam.items + '문항 ' + c.exam.minutes + '분 / 합격 ' + c.exam.pass + '점',
      '[영역 비중] ' + sm.dist,
      '[기출 스타일 문항 샘플]\n' + sm.samples,
      '',
      '[핵심 요약]',
      ai40Summary(c),
      '',
      '규칙:',
      '1) 문항 유형은 4지선다형과 진위형(O/X)을 8:2 정도로 섞어라.',
      '2) 4지선다는 보기가 정확히 4개, 정답은 1개. 진위형은 opts를 ["O (그렇다)","X (아니다)"]로 하고 ans는 0(O) 또는 1(X).',
      '3) **보기 길이 편향을 없애라** — 4개 보기의 글자 수를 서로 비슷하게 맞추고(편차 5자 이내), 정답 보기가 가장 길지 않게 하라. 오답 보기도 정답과 같은 어조·구체성으로 그럴듯하게 써라.',
      '4) 정답 번호(ans)는 0~3을 고르게 섞어라(각 번호 25% 안팎).',
      '5) 사실관계는 위 요약과 실제 법령·교재 기준에 맞춰 정확하게. 예금자보호한도는 2025.9.1 시행 1억원이며 변액보험은 약관상 최저보증 보험금·특약만 보호된다.',
      '6) 해설(exp)은 정답 근거 2~3문장으로 쓴다.',
      '7) area는 반드시 다음 중 하나로만 쓴다: ' + c.questions.reduce(function (acc, q) { return acc.indexOf(q.area) < 0 ? acc.concat([q.area]) : acc; }, []).join(', '),
      '8) 같은 세트 안에서 발문·보기가 중복되지 않게 하라.',
      '9) 출력은 JSON 객체 하나만: {"items":[{"area":"...","stem":"...","opts":["..","..","..",".."],"ans":0,"exp":"..."}]}',
      '   진위형은 opts에 O/X 두 개만 넣는다.'
    ].join('\n');
  }

  function ai40Body(c, from, count) {
    return {
      systemInstruction: { parts: [{ text: '당신은 한국 자격시험 출제위원입니다. 요청한 문항 수만큼 새 문제를 JSON으로만 출력합니다.' }] },
      contents: [{ role: 'user', parts: [{ text: ai40Prompt(c, from, count) }] }],
      generationConfig: {
        temperature: 0.9,
        topP: 0.95,
        maxOutputTokens: 8192,
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            items: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  area: { type: 'STRING' },
                  stem: { type: 'STRING' },
                  opts: { type: 'ARRAY', items: { type: 'STRING' } },
                  ans: { type: 'INTEGER' },
                  exp: { type: 'STRING' }
                },
                required: ['area', 'stem', 'opts', 'ans', 'exp']
              }
            }
          },
          required: ['items']
        }
      }
    };
  }

  function ai40Parse(text, allowAreas) {
    var t = String(text || '').replace(/```json/gi, '').replace(/```/g, '').trim();
    var s = t.indexOf('{'), e = t.lastIndexOf('}');
    if (s < 0 || e <= s) throw new Error('AI 응답을 읽지 못했어요');
    var obj = JSON.parse(t.slice(s, e + 1));
    var items = obj.items || obj.questions || [];
    if (!Array.isArray(items)) throw new Error('AI가 문항 목록을 만들지 못했어요');
    var out = [];
    items.forEach(function (it) {
      if (!it) return;
      var stem = plainText(it.stem || it.question);
      var opts = (it.opts || it.options || []).map(function (o) { return plainText(o); }).filter(function (o) { return o; });
      var ans = Number(it.ans != null ? it.ans : it.answer);
      var exp = plainText(it.exp || it.explanation);
      var area = plainText(it.area) || 'AI 출제';
      if (allowAreas && allowAreas.length && allowAreas.indexOf(area) < 0) area = allowAreas[0];
      if (!stem || !exp) return;
      if (opts.length === 2 && /^(O|○|맞다|그렇다)/.test(opts[0])) { opts = ['O (그렇다)', 'X (아니다)']; }
      if (opts.length !== 4) return;
      if (!(ans >= 0 && ans < opts.length)) return;
      if (new Set(opts).size !== opts.length) return;
      out.push({ area: area, stem: stem, opts: opts, ans: ans, exp: exp });
    });
    return out;
  }

  function ai40SetHTML() {
    var box = document.getElementById('ai40Box');
    if (!box) return;
    var pct = Math.min(100, Math.round(AI40.done / AI40_TOTAL * 100));
    box.innerHTML = '<div class="aiq">' +
      '<div class="aihd">' + icon('sparkle', 14) + 'AI 새 40문항 · ' + esc(AI40.cert) + '</div>' +
      '<div class="aibar"><i style="width:' + pct + '%"></i></div>' +
      '<div class="aiprog"><b>' + AI40.done + '/' + AI40_TOTAL + '</b><span>' + esc(AI40.phase) + '</span></div>' +
      '<p class="tiny muted">20문항씩 두 번에 나누어 만들어요. 창을 닫아도 생성은 계속되고, 끝나면 바로 풀이가 시작돼요.</p>' +
      '<div class="row" style="margin-top:12px"><button class="btn ghost" data-close>닫기</button></div>' +
      '</div>';
  }

  function openAi40() {
    var cid = V.cert, c = CERTS[cid];
    if (!c) return;
    if (!aiKeyPresent()) {
      var d0 = openSheet('<h3>Gemini 키가 필요해요</h3>' +
        '<p>AI 새 40문항은 내 Gemini API 키로 만들어요. Google AI Studio에서 발급한 무료 키를 한 번만 넣으면 이 기기에 저장되고, 설정에서 언제든 바꾸거나 지울 수 있어요.</p>' +
        '<div class="keyrow"><input id="ai40Key" type="password" autocomplete="off" spellcheck="false" placeholder="AIza... (Gemini API 키)" aria-label="Gemini API 키"></div>' +
        '<div class="row"><button class="btn ghost" data-close>닫기</button><button class="btn primary" id="ai40KeySave">저장하고 40문항 만들기</button></div>');
      var save40 = function () {
        var el = document.getElementById('ai40Key');
        var v = el ? String(el.value || '').trim() : '';
        if (!v) { toast('키를 넣어 주세요'); return; }
        saveAiKey(v);
        toast('키를 저장했어요');
        closeSheet();
        openAi40();
      };
      d0.querySelector('#ai40KeySave').addEventListener('click', save40);
      var inp = document.getElementById('ai40Key');
      if (inp) inp.addEventListener('keydown', function (e) { if (e.key === 'Enter') save40(); });
      return;
    }
    if (AI40.busy) { openSheet('<div id="ai40Box"></div>'); ai40SetHTML(); return; }
    var old = ai40Set(cid);
    var start = function () {
      AI40 = { busy: true, got: [], phase: '요약을 읽고 첫 20문항을 만드는 중', done: 0, err: '', cert: c.name };
      openSheet('<div id="ai40Box"></div>');
      ai40SetHTML();
      runAi40(cid);
    };
    if (old) {
      var d = openSheet('<h3>AI 새 40문항</h3><p>지난번에 만든 AI ' + old.questions.length + '문항이 있어요. 새로 만들면 지난 AI 세트는 지워지고(학습 기록은 유지) 새 40문항으로 시작해요.</p>' +
        '<div class="row"><button class="btn ghost" data-close>닫기</button>' +
        '<button class="btn soft" data-act="ai40resume">지난 AI 문제 풀기</button>' +
        '<button class="btn primary" id="ai40Go">새로 만들기</button></div>');
      d.querySelector('#ai40Go').addEventListener('click', function () { closeSheet(); start(); });
      return;
    }
    start();
  }

  function ai40Batch(c, from, count, tries) {
    return geminiCall(ai40Body(c, from, count)).then(function (text) {
      var areas = c.questions.reduce(function (acc, q) { return acc.indexOf(q.area) < 0 ? acc.concat([q.area]) : acc; }, []);
      var items = ai40Parse(text, areas);
      if (items.length < Math.min(count, 8)) throw new Error('AI가 문항을 충분히 만들지 못했어요(' + items.length + '개)');
      return items.slice(0, count);
    }).catch(function (err) {
      if (tries > 1 && !(err && err.status)) {
        return new Promise(function (res) { setTimeout(res, 900); }).then(function () {
          return ai40Batch(c, from, count, tries - 1);
        });
      }
      if (tries > 1 && err && (err.status === 429 || err.status >= 500)) {
        return new Promise(function (res) { setTimeout(res, 1600); }).then(function () {
          return ai40Batch(c, from, count, tries - 1);
        });
      }
      throw err;
    });
  }

  function awaitablePause(ms) {
    return new Promise(function (res) { setTimeout(res, ms || 550); });
  }

  function runAi40(cid) {
    var c = CERTS[cid];
    AI40.done = 0; AI40.got = [];
    var first = function () {
      AI40.phase = '1~' + AI40_BATCH + '번 문항 만드는 중';
      ai40SetHTML();
      return ai40Batch(c, 1, AI40_BATCH, AI40_TRY).then(function (items) {
        AI40.got = AI40.got.concat(items);
        AI40.done = AI40.got.length;
        AI40.phase = '1차 ' + AI40.done + '문항 완료 · 다음 문항 준비 중';
        ai40SetHTML();
      });
    };
    var second = function () {
      var n = AI40_TOTAL - AI40.got.length;
      AI40.phase = (AI40.got.length + 1) + '~' + AI40_TOTAL + '번 문항 만드는 중';
      ai40SetHTML();
      return ai40Batch(c, AI40.got.length + 1, n, AI40_TRY).then(function (items) {
        AI40.got = AI40.got.concat(items);
        AI40.done = AI40.got.length;
        AI40.phase = AI40_TOTAL + '문항 완성 · 풀이 준비 중';
        ai40SetHTML();
      });
    };
    first().then(second).then(function () {
      if (AI40.got.length < 20) throw new Error('AI 문항이 너무 적어요(' + AI40.got.length + '개)');
      var ts = now();
      var qs = AI40.got.slice(0, AI40_TOTAL).map(function (q, i) {
        return { id: 'ai40-' + cid + '-' + ts + '-' + (i + 1), area: q.area, stem: q.stem, opts: q.opts, ans: q.ans, exp: q.exp, ai: true };
      });
      S.ai40[cid] = { ts: ts, model: aiModel(), questions: qs };
      registerAi40();
      save();
      AI40 = { busy: false, got: [], phase: '', done: qs.length, err: '', cert: c.name };
      /* 완성 문구를 잠깐 보여 준 뒤 풀이로 넘어간다 */
      return awaitablePause(550).then(function () {
        closeSheet();
        toast('AI 새 ' + qs.length + '문항을 만들었어요');
        V = { name: 'cert', cert: cid, tab: 'quiz' };
        startSession(cid, 'ai40', UI.mode === 'exam' ? 'exam' : 'practice', UI.timer);
      });
    }).catch(function (err) {
      AI40.busy = false;
      AI40.err = err && err.message ? err.message : '알 수 없는 오류';
      var box = document.getElementById('ai40Box');
      if (!box) { toast('AI 문항 생성 실패: ' + AI40.err); return; }
      box.innerHTML = '<div class="aiq"><div class="aihd" style="color:var(--no)">' + icon('alert', 14) + '40문항을 만들지 못했어요</div>' +
        '<p>' + esc(AI40.err) + '</p>' +
        '<p class="tiny muted">' + AI40.got.length + '문항까지는 만들어졌어요. 다시 시도해 주세요.</p>' +
        '<div class="row" style="margin-top:12px"><button class="btn ghost" data-close>닫기</button>' +
        '<button class="btn primary" data-act="ai40">다시 시도</button></div></div>';
    });
  }

  function aiTest() {
    var msg = document.getElementById('aiTestMsg');
    if (msg) msg.className = 'aistatus';
    if (msg) msg.innerHTML = '<span class="spin"></span><span>연결 확인 중…</span>';
    geminiCall({
      contents: [{ role: 'user', parts: [{ text: '연결 테스트입니다. "확인"이라고만 답하세요.' }] }],
      generationConfig: { temperature: 0, maxOutputTokens: 32 }
    }).then(function (text) {
      if (!msg) return;
      msg.className = 'aistatus ok';
      msg.innerHTML = icon('check-circle', 14) + '<span>연결됐어요 · ' + esc(aiModel()) +
        (AI.lastSwitch && AI.lastSwitch.to === aiModel() ? ' · ' + esc(AI.lastSwitch.from) + ' 404 → 자동 전환' : '') +
        ' 응답: ' + esc(String(text).slice(0, 40)) + '</span>';
    }).catch(function (err) {
      if (!msg) return;
      msg.className = 'aistatus no';
      msg.innerHTML = icon('alert', 14) + '<span>' + esc(err.message || '연결 실패') + '</span>';
    });
  }

  /* ---------------------------------------------------------------- 백업 */
  function backupData() {
    return {
      app: 'cert-study-pwa', version: 3, exportedAt: new Date().toISOString(),
      prog: S.prog, wrong: S.wrong, excluded: S.excluded, history: S.history, goal: S.goal,
      settings: { theme: S.settings.theme, aiModel: S.settings.aiModel, aiOnWrong: S.settings.aiOnWrong }
    };
  }
  function doBackup() {
    var data = backupData();
    var json = JSON.stringify(data);
    var blob = new Blob([json], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '자격증7종_학습기록_' + today() + '.json';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); if (a.parentNode) a.parentNode.removeChild(a); }, 1200);
    toast('백업 파일을 저장했어요 (AI 키 제외)');
  }
  function restoreFrom(text) {
    var d;
    try { d = JSON.parse(text); } catch (e) { toast('JSON 파일을 읽지 못했어요'); return; }
    if (!d || (d.app !== 'cert-study-pwa' && !d.prog)) { toast('이 앱의 백업 파일이 아니에요'); return; }
    confirmBox('백업을 복원할까요?', '지금 기록을 백업 파일의 내용으로 덮어써요. 되돌릴 수 없어요.', '복원', function () {
      S.prog = d.prog || {};
      S.wrong = d.wrong || {};
      S.excluded = (d.excluded && typeof d.excluded === 'object') ? d.excluded : {};
      S.history = Array.isArray(d.history) ? d.history : [];
      S.goal = d.goal || {};
      if (d.settings) S.settings = Object.assign(defaultSettings(), d.settings);
      if (AI_MODELS.indexOf(S.settings.aiModel) < 0) S.settings.aiModel = AI_MODELS[0];
      S.session = null;
      save(); applyTheme();
      V = { name: 'home' }; RESULT = null; render();
      toast('학습 기록을 복원했어요');
    });
  }

  /* ---------------------------------------------------------------- 뒤로가기(안드로이드 back) 연동 */
  var NAVKEY = null;        /* 지금 히스토리 엔트리에 담긴 화면 키 */
  var NAV_FROZEN = false;   /* popstate로 되돌리는 중에는 엔트리를 새로 쌓지 않는다 */
  var MODAL_OPEN = false;   /* 모달(시트·확인창)이 떠 있는지 — DOM 제거 애니메이션과 무관하게 즉시 반영 */

  function viewSnap() {
    if (V.name === 'cert') return { n: 'cert', c: V.cert, t: V.tab };
    if (V.name === 'result') return { n: 'result', c: RESULT ? RESULT.rec.cert : null };
    return { n: V.name };
  }
  function navKey(v) {
    if (!v || !v.n || v.n === 'home') return 'home';
    if (v.n === 'cert') return 'cert:' + v.c + ':' + v.t;
    if (v.n === 'result') return 'result:' + v.c;
    return v.n;
  }
  function syncHistory() {
    if (NAV_FROZEN) { NAVKEY = navKey(viewSnap()); return; }
    if (!window.history || !history.pushState) return;
    var snap = viewSnap(), k = navKey(snap);
    if (k === NAVKEY) return;
    /* 퀴즈를 떠나는 경우(결과 보기·나가기)는 되돌아갈 퀴즈 화면이 없으니 엔트리를 교체한다 */
    var replace = (NAVKEY === 'quiz') && !!history.replaceState && !!history.state;
    try {
      if (replace) history.replaceState({ certstudy: 1, v: snap }, '');
      else history.pushState({ certstudy: 1, v: snap }, '');
    } catch (e) { return; }
    NAVKEY = k;
  }
  function restoreView(v) {
    if (!v || !v.n || v.n === 'home') { V = { name: 'home' }; RESULT = null; return; }
    if (v.n === 'settings') { V = { name: 'settings' }; return; }
    if (v.n === 'cert' && CERTS[v.c]) {
      V = { name: 'cert', cert: v.c, tab: (v.t === 'quiz' || v.t === 'wrong') ? v.t : 'sum' };
      return;
    }
    if (v.n === 'quiz') {
      if (S.session) { V = { name: 'quiz' }; return; }
      if (CERTS[v.c]) { V = { name: 'cert', cert: v.c, tab: 'quiz' }; return; }
      V = { name: 'home' }; return;
    }
    if (v.n === 'result') {
      if (RESULT) { V = { name: 'result' }; return; }
      V = { name: 'home' }; RESULT = null; return;
    }
    V = { name: 'home' }; RESULT = null;
  }
  window.addEventListener('popstate', function () {
    /* 모달이 떠 있으면 뒤로가기는 모달만 닫는다(화면은 그대로) */
    if (MODAL_OPEN) {
      closeSheet();
      try { if (history.pushState) history.pushState({ certstudy: 1, v: viewSnap() }, ''); } catch (e) { }
      return;
    }
    var st = null;
    try { st = history.state; } catch (e) { }
    var snap = (st && st.certstudy && st.v) ? st.v : { n: 'home' };
    NAVKEY = navKey(snap);
    NAV_FROZEN = true;
    try { restoreView(snap); render(); } finally { NAV_FROZEN = false; }
  });

  /* ---------------------------------------------------------------- 렌더 */
  function viewKey() {
    if (V.name === 'cert') return 'cert:' + V.cert + ':' + V.tab;
    return V.name;
  }
  function render() {
    var app = document.getElementById('app');
    var prev = app.querySelector('.scroll');
    var same = !!prev && prev.getAttribute('data-vk') === viewKey();
    var top = same ? prev.scrollTop : 0;

    if (V.name === 'home') app.innerHTML = homeHTML();
    else if (V.name === 'cert') app.innerHTML = certHTML();
    else if (V.name === 'quiz') app.innerHTML = quizHTML();
    else if (V.name === 'settings') app.innerHTML = settingsHTML();
    else app.innerHTML = resultHTML();

    var sc = app.querySelector('.scroll');
    if (sc) {
      sc.setAttribute('data-vk', viewKey());
      if (same && V.name !== 'quiz') sc.scrollTop = top;
    }
    if (V.name === 'quiz') startTick(); else stopTick();
    if (V.name === 'cert' && V.tab === 'sum') {
      var inp = document.getElementById('sumq');
      if (inp) inp.value = UI.q;
    }
    document.body.setAttribute('data-view', V.name);
    syncHistory();
  }

  /* ---------------------------------------------------------------- 이벤트 */
  document.addEventListener('input', function (e) {
    if (e.target && e.target.id === 'sumq') {
      UI.q = e.target.value;
      var clr = document.querySelector('.searchbox .clr');
      if (clr) clr.style.display = UI.q ? 'grid' : 'none';
      var body = document.getElementById('sumBody');
      if (body && V.name === 'cert' && V.tab === 'sum') body.innerHTML = sumBodyHTML(CERTS[V.cert]);
    }
  });

  document.addEventListener('change', function (e) {
    if (e.target && e.target.id === 'restoreFile') {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var r = new FileReader();
      r.onload = function () { restoreFrom(String(r.result || '')); };
      r.onerror = function () { toast('파일을 읽지 못했어요'); };
      r.readAsText(f);
      e.target.value = '';
    }
  });

  document.addEventListener('click', function (e) {
    if (suppressUntil && Date.now() < suppressUntil && !(e.target.closest && e.target.closest('[data-sheet]'))) {
      suppressUntil = 0;
      e.stopPropagation(); e.preventDefault();
    }
  }, true);

  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-act]');
    if (!t) return;
    var act = t.getAttribute('data-act');
    var cert = V.cert || (S.session && S.session.certId);

    switch (act) {
      case 'cert':
        V = { name: 'cert', cert: t.getAttribute('data-cert'), tab: 'sum' };
        UI.q = '';
        S.ui.tab[t.getAttribute('data-cert')] = 'sum'; save();
        render(); break;

      case 'goal':
        var gid = t.getAttribute('data-cert');
        if (S.goal[gid]) delete S.goal[gid]; else S.goal[gid] = 1;
        save(); render();
        toast(!S.goal[gid]
          ? CERTS[gid].short + ' 체크 해제'
          : (goalScore() >= 5 ? '자격가점 5.0점 달성!' : CERTS[gid].short + ' 취득 완료 · ' + goalScore().toFixed(1) + '점'));
        break;

      case 'home':
        if (V.name === 'cert') S.ui.tab[V.cert] = V.tab;
        save(); V = { name: 'home' }; RESULT = null; render(); break;

      case 'goHome':
        V = { name: 'home' }; RESULT = null; render(); break;

      case 'goCert':
        V = { name: 'cert', cert: RESULT.rec.cert, tab: 'quiz' }; RESULT = null; render(); break;

      case 'settings':
        V = { name: 'settings' }; render(); break;

      case 'tab':
        V.tab = t.getAttribute('data-tab');
        S.ui.tab[V.cert] = V.tab; save();
        UI.q = '';
        render(); break;

      case 'acc': {
        var acc = t.closest('.acc');
        if (!acc) break;
        acc.classList.toggle('open');
        if (acc.classList.contains('ch') && acc.classList.contains('open')) {
          var secs = acc.querySelectorAll(':scope > .acc-b > .acc.sec');
          var anyOpen = false;
          for (var si = 0; si < secs.length; si++) if (secs[si].classList.contains('open')) anyOpen = true;
          if (!anyOpen && secs.length) secs[0].classList.add('open');
        }
        break;
      }

      case 'clearq':
        UI.q = ''; render();
        var inp = document.getElementById('sumq'); if (inp) inp.focus();
        break;

      case 'round':
        UI.round[V.cert] = t.getAttribute('data-round');
        if (!S.ui.round) S.ui.round = {};
        S.ui.round[V.cert] = UI.round[V.cert];   /* 앱을 다시 열어도 고른 회차가 유지되게 저장 */
        save();
        render(); break;

      case 'mode':
        UI.mode = t.getAttribute('data-mode');
        render(); break;

      case 'timer':
        UI.timer = !UI.timer; render(); break;

      case 'start': {
        var rid = UI.round[V.cert] || CERTS[V.cert].rounds[0].id;
        startSession(V.cert, rid, UI.mode, UI.timer);
        break;
      }

      case 'startAll':
        startSession(V.cert, 'full', 'practice', UI.timer);
        break;

      case 'part': {
        var pa = t.getAttribute('data-area') || '';
        if (!pa) break;
        startSession(V.cert, 'area:' + pa, UI.mode, UI.timer, null, t.getAttribute('data-round') || '');
        break;
      }

      case 'ai40':
        openAi40();
        break;

      case 'ai40resume': {
        closeSheet();
        startSession(V.cert, 'ai40', UI.mode, UI.timer);
        break;
      }

      case 'skip':
        skipQ(); break;

      case 'exclude':
        excludeCurrent(); break;

      case 'restore':
        if (restoreQuestion(t.getAttribute('data-qid'))) {
          toast('복구했어요 — 다시 출제·오답노트에 들어요'); render();
        }
        break;

      case 'restoreAll': {
        var rn = restoreAllExcluded(V.cert);
        toast('제외 ' + rn + '문항을 모두 복구했어요'); render();
        break;
      }

      case 'wfilter':
        UI.wf[V.cert] = t.getAttribute('data-area') || '';
        render(); break;

      case 'excludeFromNote':
        excludeQuestion(t.getAttribute('data-qid'));
        toast('🚫 제외했어요 (문제 탭에서 복구 가능)');
        render(); break;

      case 'resume': {
        if (!S.session) { render(); break; }
        var st = S.session;
        st.ids = st.ids.filter(function (id) { return !isExcluded(id) && QIDX[st.certId][id]; });
        if (!st.ids.length) {
          S.session = null; save();
          V = { name: 'cert', cert: st.certId, tab: 'quiz' }; render();
          toast('이어 풀 문항이 없어요 — 제외를 복구해 주세요');
          break;
        }
        if (!(st.idx < st.ids.length)) st.idx = st.ids.length - 1;
        st.startedAt = now() - (st.elapsed || 0) * 1000;
        V = { name: 'quiz' }; save(); render();
        var sc = document.querySelector('.scroll'); if (sc) sc.scrollTop = 0;
        break;
      }

      case 'retryWrong': {
        var wf = UI.wf[V.cert] || '';
        var ids = Object.keys(getWrong(V.cert)).filter(function (qid) {
          if (isExcluded(qid) || !QIDX[V.cert][qid]) return false;
          return !wf || (QIDX[V.cert][qid].area || '기타') === wf;
        });
        if (!ids.length) { toast('다시 풀 오답이 없어요'); break; }
        startSession(V.cert, 'wrong', 'practice', UI.timer, shuffle(ids));
        break;
      }

      case 'wopen': {
        var it = t.closest('.witem');
        if (it) it.classList.toggle('open');
        break;
      }

      case 'wdel':
        dropWrong(V.cert, t.getAttribute('data-qid'));
        toast('오답노트에서 뺐어요');
        render();
        break;

      case 'dropwrong':
        if (!S.session) break;
        dropWrong(S.session.certId, t.getAttribute('data-qid'));
        toast('오답노트에서 뺐어요');
        render();
        break;

      case 'opt':
        answerOpt(parseInt(t.getAttribute('data-i'), 10));
        break;

      case 'next':
        nextQ(); break;

      case 'prev':
        if (S.session && S.session.idx > 0) {
          S.session.idx--; save(); render();
          var s2 = document.querySelector('.scroll'); if (s2) s2.scrollTop = 0;
        }
        break;

      case 'exit':
        confirmBox('학습을 그만할까요?', '지금 나가면 이번 회차에 푼 내용은 사라져요. 채점한 결과만 기록에 남아요.', '나가기', function () {
          if (S.session) { S.session = null; save(); }
          V = { name: 'cert', cert: cert, tab: 'quiz' };
          render();
        });
        break;

      case 'numgrid': showNumGrid(); break;

      case 'jump': {
        var k = parseInt(t.getAttribute('data-i'), 10);
        if (S.session) { S.session.idx = k; save(); closeSheet(); render(); }
        break;
      }

      case 'retryMissed': {
        if (!RESULT || !RESULT.wrongIds.length) break;
        var cId = RESULT.rec.cert, ids2 = RESULT.wrongIds.slice();
        RESULT = null;
        startSession(cId, 'wrong', 'practice', UI.timer, ids2);
        break;
      }

      case 'goWrong': {
        var cc = RESULT.rec.cert; RESULT = null;
        V = { name: 'cert', cert: cc, tab: 'wrong' };
        S.ui.tab[cc] = 'wrong'; save(); render();
        break;
      }

      case 'theme':
        S.settings.theme = t.getAttribute('data-theme');
        save(); applyTheme(); render();
        break;

      case 'aiSave': {
        var el = document.getElementById('aiKeyInput');
        var v = el ? el.value.trim() : '';
        if (!v) { toast('API 키를 입력해 주세요'); break; }
        if (saveAiKey(v)) { toast('키를 저장했어요'); render(); }
        else toast('이 브라우저에서는 키를 저장할 수 없어요');
        break;
      }

      case 'aiClear':
        clearAiKey(); toast('키를 삭제했어요'); render(); break;

      case 'aiTest':
        aiTest(); break;

      case 'aiModel':
        S.settings.aiModel = t.getAttribute('data-model');
        save(); render(); break;

      case 'aiToggle':
        S.settings.aiOnWrong = !S.settings.aiOnWrong;
        save(); render(); break;

      case 'aigen':
        openAiSheet(t.getAttribute('data-qid')); break;

      case 'backup':
        doBackup(); break;

      case 'restorePick': {
        var rf = document.getElementById('restoreFile');
        if (rf) rf.click();
        break;
      }

      case 'reset':
        confirmBox('학습 기록을 초기화할까요?', '진행률·최근 점수·오답노트·목표 체크가 모두 지워져요. 되돌릴 수 없어요.', '초기화', function () {
          try { localStorage.removeItem(KEY); } catch (err) { }
          S = blank(); AIQ = null; V = { name: 'home' }; RESULT = null;
          applyTheme(); render();
          toast('학습 기록을 지웠어요');
        });
        break;
    }
  });

  function showNumGrid() {
    var st = S.session; if (!st) return;
    var total = st.ids.length;
    var cells = st.ids.map(function (qid, i) {
      var skipped = (st.skipped || []).indexOf(qid) >= 0 && st.answers[qid] === undefined;
      var cls = i === st.idx ? 'cur' : (st.answers[qid] !== undefined ? 'done' : (skipped ? 'skipm' : ''));
      if (st.mode === 'practice' && st.revealed[qid] && st.answers[qid] !== QIDX[st.certId][qid].ans) cls = 'wrongm';
      return '<button class="' + cls + '" data-act="jump" data-i="' + i + '">' + (i + 1) + '</button>';
    }).join('');
    openSheet('<h3>문항 번호</h3><p class="tiny muted">' + total + '문항 · 응답 ' + Object.keys(st.answers).length + '개</p>' +
      '<div class="numgrid">' + cells + '</div>' +
      '<div class="legend"><span><i style="background:var(--accent-a)"></i>푼 문항</span>' +
      '<span><i style="background:var(--no-a)"></i>틀린 문항</span>' +
      '<span><i style="background:var(--line)"></i>안 푼 문항</span>' +
      '<span><i style="background:var(--card2);border:1px dashed var(--muted)"></i>건너뛴 문항</span></div>');
  }

  /* ---------------------------------------------------------------- 시작 */
  loadAiKey();
  applyTheme();
  (function initHistory() {
    try { if ('scrollRestoration' in history) history.scrollRestoration = 'manual'; } catch (e) { }
    var st = null;
    try { st = history.state; } catch (e) { }
    if (st && st.certstudy && st.v) {
      NAVKEY = navKey(st.v);
      restoreView(st.v);
    }
    NAVKEY = navKey(viewSnap());   /* 되돌리지 못한 화면은 홈으로 맞춘다 */
  })();
  /* 앱을 다시 열었을 때 퀴즈가 바로 복원되면, 닫혀 있던 시간은 풀이 시간에 넣지 않는다 */
  if (V.name === 'quiz' && S.session) S.session.startedAt = now() - (S.session.elapsed || 0) * 1000;
  if (window.matchMedia) {
    try {
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () {
        if ((S.settings.theme || 'auto') === 'auto') applyTheme();
      });
    } catch (e) { }
  }
  render();

  /* Service Worker */
  if ('serviceWorker' in navigator) {
    /* 새 버전이 제어권을 가져오면 한 번만 다시 열어 최신 앱으로 맞춘다 */
    var hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (!hadController) { hadController = true; return; }
      try { location.reload(); } catch (e) { }
    });
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () { /* 오프라인 등록 실패는 조용히 무시 */ });
    });
  }
})();
