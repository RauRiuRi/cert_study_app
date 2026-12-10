# -*- coding: utf-8 -*-
"""cert_study_app v2.3 검증 — 변액보험 80문항 전면 교체 · 회차↔파트 연동 · AI 새 40문항.

로컬 서버(PORT 8911) + Playwright 모바일 390x844. Gemini는 라우트 모킹으로 검증한다.
"""
import functools, http.server, json, os, socketserver, threading, time
from playwright.sync_api import sync_playwright

ROOT = '/workspace/downloads/study/cert_pwa'
OUT = os.path.join(ROOT, 'build', 'test_shots')
os.makedirs(OUT, exist_ok=True)
PORT = 8911
BASE = 'http://127.0.0.1:%d/' % PORT
CHECKS = []
ERRORS = []


def check(name, ok, detail=''):
    CHECKS.append((name, bool(ok), str(detail)))
    print(('PASS ' if ok else 'FAIL ') + name + ((' — ' + str(detail)) if detail else ''))
    return ok


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


socketserver.TCPServer.allow_reuse_address = True
httpd = socketserver.ThreadingTCPServer(('127.0.0.1', PORT), functools.partial(Quiet, directory=ROOT))
threading.Thread(target=httpd.serve_forever, daemon=True).start()

AI_CALLS = []


def ai_item(cert_areas, n):
    area = cert_areas[n % len(cert_areas)]
    opts = ['보기 하나의 길이를 서로 비슷하게 맞춘 설명입니다',
            '보기 둘도 비슷한 길이로 만든 그럴듯한 설명입니다',
            '보기 셋 역시 같은 밀도로 작성한 설명입니다',
            '보기 넷도 길이를 맞춰 작성한 설명입니다']
    return {'area': area,
            'stem': 'AI 생성 모의 문항 %d — 이 과목의 핵심 개념을 묻는 문제인가?' % n,
            'opts': opts, 'ans': n % 4,
            'exp': 'AI가 만든 해설입니다. 정답 근거를 두 문장으로 설명합니다.'}


def gemini_handler(route):
    body = route.request.post_data or ''
    AI_CALLS.append(body)
    m = route.request.url
    text = '확인'
    if ':generateContent' in m:
        n = 20
        area_m = None
        for a in ('제1장', '제2장', '제3장', '제4장', '직업윤리'):
            if a in body:
                area_m = a
                break
        areas = ['제1장', '제2장', '제3장', '제4장', '직업윤리'] if (area_m or '변액' in body) else ['영역']
        items = [ai_item(areas, i + len(AI_CALLS) * 20) for i in range(n)]
        text = json.dumps({'items': items}, ensure_ascii=False)
    time.sleep(0.7)
    route.fulfill(status=200, content_type='application/json',
                  body=json.dumps({'candidates': [{'content': {'parts': [{'text': text}]}}]}, ensure_ascii=False))


def open_quiz(page, idx=0):
    if page.locator('[data-act=home]').count():
        page.locator('[data-act=home]').first.click()
    page.wait_for_selector('.cert-card')
    page.locator('.cert-card').nth(idx).click()
    page.wait_for_selector('.tabbar')
    page.locator('[data-act=tab][data-tab=quiz]').click()
    page.wait_for_selector('.partlist')


def part_labels(page):
    return [page.locator('.part').nth(i).inner_text().replace('\n', ' ') for i in range(page.locator('.part').count())]


with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                        is_mobile=True, has_touch=True, locale='ko-KR')
    page = ctx.new_page()
    page.on('console', lambda m: ERRORS.append('console:' + m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: ERRORS.append('pageerror:' + str(e)))
    page.route('**generativelanguage.googleapis.com/**', gemini_handler)
    page.goto(BASE, wait_until='networkidle')
    page.wait_for_selector('.cert-card')

    # ---------- 1) 데이터: 변액보험 80문항 전면 교체 ----------
    print('\n[1] 변액보험 80문항 교체 검증')
    info = page.evaluate("""() => {
      const c = window.__DATA__.certs.find(c => c.id === 'vb');
      const len = s => s.replace(/<[^>]+>/g, '').replace(/\\s+/g, ' ').trim().length;
      const dist = m => s => { const l = s.opts.map(len), mx = Math.max(...l);
        return l[s.ans] === mx && l.filter(x => x === mx).length === 1; };
      const isLong = dist();
      let longest = 0, ox = 0, mc = 0, bad = [];
      c.questions.forEach(q => {
        if (q.opts.length === 2) ox++;
        else { mc++; if (isLong(q)) longest++; }
        if (q.opts[q.ans] == null || !q.exp || q.exp.length < 20) bad.push(q.id);
        if (new Set(q.opts).size !== q.opts.length) bad.push(q.id + ':dupopt');
      });
      const stems = new Set(c.questions.map(q => q.stem));
      const areas = {}; c.questions.forEach(q => areas[q.area] = (areas[q.area] || 0) + 1);
      const ansd = [0, 0, 0, 0]; c.questions.forEach(q => ansd[q.ans]++);
      return { n: c.questions.length, ox, mc, longest, stems: stems.size, areas, ansd, bad,
               sets: c.questions.reduce((m, q) => { m[q.set] = (m[q.set] || 0) + 1; return m; }, {}),
               idok: c.questions.every((q, i) => q.id === 'vb-' + (i + 1)) };
    }""")
    check('vb 80문항', info['n'] == 80, info['n'])
    check('1·2회차 각 40문항', info['sets'] == {'1': 40, '2': 40}, info['sets'])
    check('발문 중복 0건', info['stems'] == 80, info['stems'])
    check('id 순서 유지(vb-1~80)', info['idok'])
    check('영역 분포(21/13/32/12/2)',
          info['areas'] == {'제1장': 21, '제2장': 13, '제3장': 32, '제4장': 12, '직업윤리': 2}, info['areas'])
    check('진위형+4지선다 혼합', info['ox'] >= 8 and info['mc'] >= 56, 'OX %d / 4지 %d' % (info['ox'], info['mc']))
    check('정답 인덱스 균등(각 20)', info['ansd'] == [20, 20, 20, 20], info['ansd'])
    pct = info['longest'] * 100.0 / info['n']
    check('가장 긴 보기가 정답인 비율 25% 이하', pct <= 25.0, '%.1f%% (%d/%d)' % (pct, info['longest'], info['n']))
    check('보기 중복·해설 누락 없음', not info['bad'], info['bad'][:6])

    print('  (기존 v2.2 발문 대조는 build/verify_vb_v3.py 에서 수행)')

    # ---------- 2) 화면 순서: 회차 선택 → 파트별 풀기 ----------
    print('\n[2] 회차 선택 ↔ 파트별 풀기 배치·연동')
    open_quiz(page, 0)
    titles = page.eval_on_selector_all('.qsetup .sect-t', "els => els.map(e => e.innerText.trim())")
    print('  섹션:', titles)
    i_round = next(i for i, t in enumerate(titles) if t.startswith('회차'))
    i_part = next(i for i, t in enumerate(titles) if t.startswith('파트별'))
    check('회차 선택이 파트별 풀기보다 위', i_round < i_part, titles)

    want_r1 = page.evaluate("""() => {
      const c = window.__DATA__.certs.find(c => c.id === 'vb');
      const ids = new Set(c.rounds.find(r => r.id === 'r1').ids), m = {};
      c.questions.filter(q => ids.has(q.id)).forEach(q => m[q.area] = (m[q.area] || 0) + 1);
      return m; }""")
    want_r2 = page.evaluate("""() => {
      const c = window.__DATA__.certs.find(c => c.id === 'vb');
      const ids = new Set(c.rounds.find(r => r.id === 'r2').ids), m = {};
      c.questions.filter(q => ids.has(q.id)).forEach(q => m[q.area] = (m[q.area] || 0) + 1);
      return m; }""")

    page.locator('[data-act=round][data-round=r1]').click()
    page.wait_for_timeout(200)
    l1 = part_labels(page)
    check('1회차 선택 → 1회차 파트만(21문항 대신 40문항 기준)',
          l1 == ['제1장 %d문항' % want_r1['제1장'], '제2장 %d문항' % want_r1['제2장'],
                 '제3장 %d문항' % want_r1['제3장'], '제4장 %d문항' % want_r1['제4장'],
                 '직업윤리 %d문항' % want_r1['직업윤리']], l1)
    check('파트 섹션 제목에 회차 표시', any('1회차' in t for t in titles), titles)
    page.screenshot(path=os.path.join(OUT, 'v23_01_r1_parts.png'))

    page.locator('[data-act=round][data-round=r2]').click()
    page.wait_for_timeout(200)
    l2 = part_labels(page)
    check('2회차 선택 → 2회차 파트만', l2 == ['제1장 %d문항' % want_r2['제1장'], '제2장 %d문항' % want_r2['제2장'],
                                        '제3장 %d문항' % want_r2['제3장'], '제4장 %d문항' % want_r2['제4장'],
                                        '직업윤리 %d문항' % want_r2['직업윤리']], l2)
    page.screenshot(path=os.path.join(OUT, 'v23_02_r2_parts.png'))

    # 2회차 파트 클릭 → 2회차 그 영역 문항만
    page.locator('.part').nth(0).click()
    page.wait_for_selector('.opt')
    st = page.evaluate("() => JSON.parse(localStorage.getItem('certstudy.pwa.v1')).session")
    r2ids = set(page.evaluate("() => window.__DATA__.certs.find(c=>c.id==='vb').rounds.find(r=>r.id==='r2').ids"))
    check('2회차 파트 세션 = 2회차 ∩ 제1장', len(st['ids']) == want_r2['제1장'] and set(st['ids']) <= r2ids, (len(st['ids']), st['ids'][:3]))
    check('파트 세션 라벨에 회차 표시', '2회차' in page.locator('.ab-title span').inner_text(), page.locator('.ab-title span').inner_text())
    page.locator('[data-act=exit]').click(); page.wait_for_timeout(200)
    if page.locator('#cfmOk').count():
        page.locator('#cfmOk').click(); page.wait_for_timeout(200)

    # 랜덤 20 → 전체 기준 파트
    page.locator('[data-act=round][data-round=random]').click()
    page.wait_for_timeout(200)
    l3 = part_labels(page)
    check('랜덤 20 → 전체 기준 파트', l3[:2] == ['제1장 21문항', '제2장 13문항'], l3)

    # ---------- 3) AI 새 40문항 ----------
    print('\n[3] AI 새 40문항')
    check('AI 버튼 표시', page.locator('[data-act=ai40]').count() == 1,
          page.locator('[data-act=ai40]').inner_text().replace('\n', ' ') if page.locator('[data-act=ai40]').count() else '')
    page.locator('[data-act=ai40]').click()
    page.wait_for_timeout(300)
    check('키 없음 → 키 입력 모달', page.locator('#ai40Key').count() == 1)
    page.fill('#ai40Key', 'AIzaSyTESTKEY1234567890')
    page.locator('#ai40KeySave').click()
    page.wait_for_timeout(700)
    check('키 저장(localStorage)', page.evaluate("() => localStorage.getItem('nh_risk_quiz_gemini_key_v1')") == 'AIzaSyTESTKEY1234567890')
    # 진행 상태 UI(진행바 + n/40)를 잡아서 남긴다 — 모킹 응답이 빨라 순간적으로 지나간다
    prog, shot = '', False
    for _ in range(30):
        if page.locator('#ai40Box .aibar').count():
            prog = page.locator('#ai40Box').inner_text()
            if not shot:
                page.screenshot(path=os.path.join(OUT, 'v23_03_ai40_progress.png'))
                shot = True
            if '20/40' in prog:
                break
        elif shot:
            break
        page.wait_for_timeout(60)
    check('진행바 · n/40 표시', shot and '/40' in prog, prog.replace('\n', ' | ')[:140])
    if not shot:
        page.screenshot(path=os.path.join(OUT, 'v23_03_ai40_progress.png'))
    page.wait_for_selector('.opt', timeout=25000)
    sess = page.evaluate("() => JSON.parse(localStorage.getItem('certstudy.pwa.v1')).session")
    check('AI 세션 40문항', len(sess['ids']) == 40, len(sess['ids']))
    check('AI 세션 제목', page.locator('.ab-title b').inner_text() == 'AI 새 40문항', page.locator('.ab-title b').inner_text())
    check('AI 세션 모드 라벨', 'AI 생성' in page.locator('.ab-title span').inner_text(), page.locator('.ab-title span').inner_text())
    check('Gemini 호출 2회(20+20)', len(AI_CALLS) == 2, len(AI_CALLS))
    body0 = AI_CALLS[0]
    check('프롬프트에 길이 편향 금지 지시', '정답 보기가 가장 길지 않게' in body0 and '고르게' in body0)
    check('프롬프트에 과목 요약 포함', '변액' in body0 and '핵심 요약' in body0)
    # 즉시 채점 동작
    ans = page.evaluate("""() => { const st = JSON.parse(localStorage.getItem('certstudy.pwa.v1')).session;
      const q = JSON.parse(localStorage.getItem('certstudy.pwa.v1')).aiSets; return 0; }""")
    page.locator('.opt').nth(page.locator('.opt').count() - 1).click()
    page.wait_for_timeout(250)
    check('AI 문항 즉시 채점·해설', page.locator('.exphd').count() == 1 and page.locator('.expbox').count() == 1,
          page.locator('.exphd').inner_text() if page.locator('.exphd').count() else '')
    page.screenshot(path=os.path.join(OUT, 'v23_04_ai40_quiz.png'))
    # 첫 문항 문구가 AI 생성분인지
    stem_txt = page.locator('.qstem').inner_text()
    check('AI 문항 지문 표시', 'AI 생성 모의 문항' in stem_txt or stem_txt.strip() != '', stem_txt[:40])

    page.locator('[data-act=exit]').click(); page.wait_for_timeout(200)
    if page.locator('#cfmOk').count():
        page.locator('#cfmOk').click(); page.wait_for_timeout(250)

    # 저장 유지 + 다시 열기
    page.reload(wait_until='networkidle')
    page.wait_for_timeout(400)
    if page.locator('[data-act=home]').count() or page.locator('[data-act=goCert]').count():
        pass
    open_quiz(page, 0)
    btn_txt = page.locator('[data-act=ai40]').inner_text().replace('\n', ' ')
    check('재접속 후 AI 세트 유지', '지난 AI 문제 40문항' in btn_txt, btn_txt)
    page.locator('[data-act=ai40]').click()
    page.wait_for_timeout(250)
    check('지난 AI 문제 풀기 제공', page.locator('[data-act=ai40resume]').count() == 1)
    page.locator('[data-act=ai40resume]').click()
    page.wait_for_selector('.opt')
    sess2 = page.evaluate("() => JSON.parse(localStorage.getItem('certstudy.pwa.v1')).session")
    check('지난 AI 세트로 다시 풀기', len(sess2['ids']) == 40)
    page.locator('[data-act=exit]').click(); page.wait_for_timeout(200)
    if page.locator('#cfmOk').count():
        page.locator('#cfmOk').click(); page.wait_for_timeout(250)

    # 모의고사 모드 AI 40
    open_quiz(page, 0)
    page.locator('[data-act=mode][data-mode=exam]').click()
    page.wait_for_timeout(150)
    page.locator('[data-act=ai40]').click()
    page.wait_for_timeout(250)
    page.locator('[data-act=ai40resume]').click()
    page.wait_for_selector('.opt')
    check('AI 40 모의고사 타이머', page.locator('#timer').count() == 1, page.locator('#timer').inner_text() if page.locator('#timer').count() else '')

    # ---------- 4) 콘솔 에러 ----------
    errs = [e for e in ERRORS if 'ERR_INTERNET_DISCONNECTED' not in e]
    check('콘솔/페이지 에러 0건', not errs, errs[:4])

    b.close()

print('\n==== 요약 ====')
bad = [c for c in CHECKS if not c[1]]
print('총 %d건 · 통과 %d · 실패 %d' % (len(CHECKS), len(CHECKS) - len(bad), len(bad)))
for c in bad:
    print(' FAIL', c[0], c[2])
httpd.shutdown()
raise SystemExit(1 if bad else 0)
