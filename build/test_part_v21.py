# -*- coding: utf-8 -*-
"""cert_study_app v2.1 파트별 풀기 검증 — 로컬 서버 + Playwright 모바일 390x844
   · 과목별 파트(area) 목록·활성 문항 수가 데이터와 일치하는지
   · 파트 탭 → 그 영역 문항만으로 세션 시작(즉시 채점·모의고사/타이머 설정 유지)
   · 결과 화면·최근 기록·이어서 풀기·뒤로가기·전부 제외된 파트 비활성
"""
import functools, http.server, os, socketserver, threading
from playwright.sync_api import sync_playwright

ROOT = '/workspace/downloads/study/cert_pwa'
OUT = os.path.join(ROOT, 'build', 'test_shots')
os.makedirs(OUT, exist_ok=True)
PORT = 8907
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


def area_counts(page, cid):
    return page.evaluate("""(cid) => {
      const d = window.__DATA__.certs.find(c => c.id === cid);
      const m = {}; d.questions.forEach(q => { const a = q.area || '기타'; m[a] = (m[a] || 0) + 1; });
      return m; }""", cid)


def goto_home(page):
    for _ in range(4):
        if page.locator('.cert-card').count():
            return True
        page.wait_for_timeout(150)
        if page.locator('[data-act=home]').count():
            page.locator('[data-act=home]').first.click()
        elif page.locator('[data-act=goHome]').count():
            page.locator('[data-act=goHome]').first.click()
        elif page.locator('[data-act=goCert]').count():
            page.locator('[data-act=goCert]').first.click()
        page.wait_for_timeout(200)
    return page.locator('.cert-card').count() > 0


def open_quiz_tab(page, idx):
    goto_home(page)
    page.locator('.cert-card').nth(idx).click()
    page.wait_for_selector('.tabbar')
    page.locator('[data-act=tab][data-tab=quiz]').click()
    page.wait_for_selector('.partlist')


with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                        is_mobile=True, has_touch=True, locale='ko-KR')
    page = ctx.new_page()
    page.on('console', lambda m: ERRORS.append('console:' + m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: ERRORS.append('pageerror:' + str(e)))
    page.goto('http://127.0.0.1:%d/' % PORT, wait_until='networkidle')
    page.wait_for_selector('.cert-card')

    # ---------- 1) 변액보험: 파트별 풀기 목록 (전체 기준 = 랜덤 20 선택 상태)
    open_quiz_tab(page, 0)
    page.locator('[data-act=round][data-round=random]').click()
    page.wait_for_timeout(200)
    labels = [page.locator('.part').nth(i).inner_text().replace('\n', ' ') for i in range(page.locator('.part').count())]
    print('변액보험 파트:', labels)
    vb = area_counts(page, 'vb')
    check('변액보험 파트 5개(제1~4장·직업윤리)', page.locator('.part').count() == 5, labels)
    expect = [('제1장', vb['제1장']), ('제2장', vb['제2장']), ('제3장', vb['제3장']),
              ('제4장', vb['제4장']), ('직업윤리', vb['직업윤리'])]
    check('파트별 문항 수가 데이터와 일치', all(a in labels[i] and (str(n) + '문항') in labels[i] for i, (a, n) in enumerate(expect)), expect)
    hint = page.locator('.partlist').evaluate("e => e.previousElementSibling.textContent")
    check('파트 안내 문구(모드·타이머 적용)', '풀이 모드와 타이머가 그대로 적용' in hint, hint)
    page.wait_for_timeout(260)
    page.screenshot(path=os.path.join(OUT, 'v21_part_01_setup.png'))

    # ---------- 2) 제1장 탭 → 즉시 채점 파트 세션
    page.locator('.part').nth(0).click()
    page.wait_for_selector('.opt')
    check('제1장 세션 제목', page.locator('.ab-title b').inner_text() == '제1장', page.locator('.ab-title b').inner_text())
    check('제1장 모드 라벨(즉시 채점 · 파트)', page.locator('.ab-title span').inner_text() == '즉시 채점 · 파트', page.locator('.ab-title span').inner_text())
    check('제1장 21문항', '/21' in page.locator('.qnum').inner_text(), page.locator('.qnum').inner_text())
    st = page.evaluate("() => JSON.parse(localStorage.getItem('certstudy.pwa.v1')).session")
    want = page.evaluate("""() => window.__DATA__.certs.find(c=>c.id==='vb').questions.filter(q=>q.area==='제1장').map(q=>q.id)""")
    check('세션 문항이 전부 제1장', set(st['ids']) == set(want) and len(st['ids']) == 21, (len(st['ids']), len(want)))
    check('파트 세션은 교재 순서 유지', st['ids'] == want, st['ids'][:3])
    page.wait_for_timeout(260)
    page.screenshot(path=os.path.join(OUT, 'v21_part_02_quiz.png'))

    ans = page.evaluate("""() => { const st = JSON.parse(localStorage.getItem('certstudy.pwa.v1')).session;
      const d = window.__DATA__.certs.find(c => c.id === st.certId);
      return d.questions.find(q => q.id === st.ids[st.idx]).ans; }""")
    page.locator('.opt').nth(ans).click()
    page.wait_for_selector('.expwrap')
    check('즉시 채점 해설 표시', page.locator('.expwrap').is_visible())
    page.wait_for_timeout(260)
    page.screenshot(path=os.path.join(OUT, 'v21_part_03_feedback.png'))

    # ---------- 3) 21문항 완주 → 결과 화면
    for i in range(1, 21):
        page.locator('[data-act=next]').click()
        page.wait_for_timeout(60)
        ans = page.evaluate("""() => { const st = JSON.parse(localStorage.getItem('certstudy.pwa.v1')).session;
          const d = window.__DATA__.certs.find(c => c.id === st.certId);
          return d.questions.find(q => q.id === st.ids[st.idx]).ans; }""")
        page.locator('.opt').nth(ans).click()
        page.wait_for_selector('.expwrap')
    page.locator('[data-act=next]').click()
    page.wait_for_selector('.rhero', timeout=8000)
    body = page.locator('#app').inner_text()
    check('제1장 결과 화면 21문항', '21 / 21문항' in body and '제1장' in body, body[:120].replace('\n', ' | '))
    page.wait_for_timeout(260)
    page.screenshot(path=os.path.join(OUT, 'v21_part_04_result.png'))

    # ---------- 4) 최근 기록에 파트 이름
    page.locator('[data-act=goCert]').first.click()
    page.wait_for_selector('.partlist')
    hist = page.locator('.hist').first.inner_text().replace('\n', ' ') if page.locator('.hist').count() else ''
    check('최근 기록에 제1장', '제1장' in hist, hist)

    # ---------- 5) 모의고사 모드 + 타이머 → 제2장(13문항, 20분 제한)
    page.locator('[data-act=mode][data-mode=exam]').click()
    page.wait_for_timeout(100)
    page.locator('.part').nth(1).click()
    page.wait_for_selector('.opt')
    check('제2장 모의고사 라벨', page.locator('.ab-title span').inner_text() == '모의고사 · 파트', page.locator('.ab-title span').inner_text())
    check('제2장 13문항', '/13' in page.locator('.qnum').inner_text(), page.locator('.qnum').inner_text())
    st2 = page.evaluate("() => JSON.parse(localStorage.getItem('certstudy.pwa.v1')).session")
    check('제2장 모의고사 제한시간 1200초', st2['limit'] == 1200, st2['limit'])
    check('카운트다운 타이머 표시', page.locator('#timer').count() == 1 and ':' in page.locator('#timer').inner_text(),
          page.locator('#timer').inner_text() if page.locator('#timer').count() else 'none')
    page.wait_for_timeout(260)
    page.screenshot(path=os.path.join(OUT, 'v21_part_05_exam.png'))

    # ---------- 6) 뒤로가기(popstate) → 과목 화면 유지
    page.go_back()
    page.wait_for_timeout(300)
    check('파트 퀴즈에서 뒤로가기 → 과목 문제 탭', page.evaluate("() => document.body.getAttribute('data-view')") == 'cert',
          page.evaluate("() => document.body.getAttribute('data-view')"))

    # ---------- 7) 이어서 풀기 (세션 유지)
    goto_home(page)
    rc = page.locator('.resume').first.inner_text().replace('\n', ' ') if page.locator('.resume').count() else ''
    check('홈 이어서 풀기에 제2장', '제2장' in rc and '변액보험' in rc, rc)
    page.locator('.resume').first.click()
    page.wait_for_selector('.opt')
    check('이어서 풀기 → 제2장 세션', page.locator('.ab-title b').inner_text() == '제2장', page.locator('.ab-title b').inner_text())

    # 나가기로 세션 정리
    page.locator('[data-act=exit]').click()
    page.wait_for_timeout(150)
    page.locator('#cfmOk').click()
    page.wait_for_selector('.partlist')

    # ---------- 8) 직업윤리 2문항 전부 제외 → 파트 비활성
    qids = page.evaluate("""() => window.__DATA__.certs.find(c=>c.id==='vb').questions.filter(q=>q.area==='직업윤리').map(q=>q.id)""")
    page.evaluate("""(ids) => { const k = 'certstudy.pwa.v1'; const s = JSON.parse(localStorage.getItem(k));
      s.excluded = s.excluded || {}; ids.forEach(id => s.excluded[id] = Date.now()); localStorage.setItem(k, JSON.stringify(s)); }""", qids)
    page.reload(wait_until='networkidle')
    open_quiz_tab(page, 0)
    last = page.locator('.part').nth(4)
    check('직업윤리 파트 비활성(제외됨)', last.is_disabled() and '제외됨' in last.inner_text(), last.inner_text().replace('\n', ' '))
    # 일부만 제외: 제1장 1문항 제외 → "20문항 /21" 표기
    one = page.evaluate("""() => window.__DATA__.certs.find(c=>c.id==='vb').questions.filter(q=>q.area==='제1장')[0].id""")
    page.evaluate("""(id) => { const k='certstudy.pwa.v1'; const s=JSON.parse(localStorage.getItem(k)); s.excluded[id]=Date.now(); localStorage.setItem(k, JSON.stringify(s)); }""", one)
    page.reload(wait_until='networkidle')
    open_quiz_tab(page, 0)
    t0 = page.locator('.part').nth(0).inner_text().replace('\n', ' ')
    check('문항 일부만 제외한 파트는 "20문항 /21" 표기', '20문항' in t0 and '/21' in t0, t0)
    page.wait_for_timeout(260)
    page.screenshot(path=os.path.join(OUT, 'v21_part_06_disabled.png'))

    # 전체 복구 후 다시 활성
    page.evaluate("""() => { const k = 'certstudy.pwa.v1'; const s = JSON.parse(localStorage.getItem(k)); s.excluded = {}; localStorage.setItem(k, JSON.stringify(s)); }""")
    page.reload(wait_until='networkidle')
    open_quiz_tab(page, 0)
    check('복구 후 직업윤리 활성', not page.locator('.part').nth(4).is_disabled(), page.locator('.part').nth(4).inner_text().replace('\n', ' '))

    # ---------- 9) 나머지 6과목 파트 목록이 (선택 회차 기준) 데이터와 일치
    names = [('ch', 1, '컴활 2급'), ('yd', 2, '유통관리사'), ('fund', 3, '펀드'), ('fx', 4, '외환'), ('sec', 5, '증권'), ('fp', 6, '은행FP')]
    for cid, idx, label in names:
        open_quiz_tab(page, idx)
        got = [page.locator('.part').nth(i).inner_text().replace('\n', ' ') for i in range(page.locator('.part').count())]
        # 회차가 여럿인 과목은 기본 선택된 1회차 문항 기준으로 파트가 구성된다(v2.3 연동)
        cnt = page.evaluate("""(cid) => {
          const c = window.__DATA__.certs.find(c => c.id === cid);
          const rs = c.rounds.filter(r => /^r\\d+$/.test(r.id));
          const ids = new Set((rs.length ? c.rounds[0] : { ids: c.questions.map(q => q.id) }).ids);
          const m = {}; c.questions.filter(q => ids.has(q.id)).forEach(q => m[q.area] = (m[q.area] || 0) + 1);
          return m; }""", cid)
        good = len(got) == len(cnt) and all(a in got[i] and (str(n) + '문항') in got[i] for i, (a, n) in enumerate(cnt.items()))
        check(label + ' 파트 ' + str(len(cnt)) + '개·문항 수 일치(1회차 기준)', good, got)
        if cid == 'ch':
            page.wait_for_timeout(260)
            page.screenshot(path=os.path.join(OUT, 'v21_part_07_ch.png'))

    # ---------- 10) 컴활 2027 개정 회차 → 파트 연동 → 세션 문항 일치
    open_quiz_tab(page, 1)
    page.locator('[data-act=round][data-round=r3]').click()
    page.wait_for_timeout(200)
    got_r3 = [page.locator('.part').nth(i).inner_text().replace('\n', ' ') for i in range(page.locator('.part').count())]
    check('컴활 3회차(2027 개정) 파트에 AI 기초 표시', any('AI 기초' in g for g in got_r3), got_r3)
    idx_ai = next(i for i, g in enumerate(got_r3) if 'AI 기초' in g)
    page.locator('.part').nth(idx_ai).click()
    page.wait_for_selector('.opt')
    st3 = page.evaluate("() => JSON.parse(localStorage.getItem('certstudy.pwa.v1')).session")
    want3 = page.evaluate("""() => { const c = window.__DATA__.certs.find(c=>c.id==='ch');
      const ids = new Set(c.rounds.find(r => r.id === 'r3').ids);
      return c.questions.filter(q => ids.has(q.id) && q.area === '1과목 컴퓨터 일반 · AI 기초').map(q => q.id); }""")
    check('컴활 3회차 AI 기초 파트 세션 = 3회차 ∩ 영역', len(st3['ids']) == len(want3) and set(st3['ids']) == set(want3), (len(st3['ids']), len(want3)))
    check('컴활 파트 제목 표시', 'AI 기초' in page.locator('.ab-title b').inner_text(), page.locator('.ab-title b').inner_text())
    page.wait_for_timeout(260)
    page.screenshot(path=os.path.join(OUT, 'v21_part_08_ch_quiz.png'))

    # ---------- 11) 다크모드 파트 목록
    page.locator('[data-act=exit]').click()
    page.wait_for_timeout(150)
    page.locator('#cfmOk').click()
    page.wait_for_selector('.partlist')
    page.evaluate("""() => { const k='certstudy.pwa.v1'; const s=JSON.parse(localStorage.getItem(k)); s.settings.theme='dark'; localStorage.setItem(k, JSON.stringify(s)); }""")
    page.reload(wait_until='networkidle')
    open_quiz_tab(page, 0)
    page.wait_for_timeout(260)
    page.screenshot(path=os.path.join(OUT, 'v21_part_09_dark.png'))

    # ---------- 12) 360px 폭 레이아웃
    page.set_viewport_size({'width': 360, 'height': 780})
    page.wait_for_timeout(250)
    page.wait_for_timeout(260)
    page.screenshot(path=os.path.join(OUT, 'v21_part_10_360.png'))
    overflow = page.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth")
    check('360px 가로 넘침 없음', overflow <= 0, overflow)

    errs = [e for e in ERRORS if 'favicon' not in e]
    check('콘솔·페이지 에러 0건', len(errs) == 0, errs[:5])
    b.close()

httpd.shutdown()

print('\n==== 요약 ====')
bad = [c for c in CHECKS if not c[1]]
print('총 %d건 · 통과 %d · 실패 %d' % (len(CHECKS), len(CHECKS) - len(bad), len(bad)))
for c in bad:
    print(' FAIL', c[0], c[2])
