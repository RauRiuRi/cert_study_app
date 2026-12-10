# -*- coding: utf-8 -*-
"""배포본 v2.1 파트별 풀기 실동작 검증 + 보고용 스크린샷 (모바일 390x844)
   대상: https://rauriuri.github.io/cert_study_app/
"""
import os
from playwright.sync_api import sync_playwright

BASE = 'https://rauriuri.github.io/cert_study_app/'
OUT = '/workspace/downloads/study'
CHECKS = []
ERR = []


def check(n, ok, d=''):
    CHECKS.append((n, bool(ok), str(d)))
    print(('PASS ' if ok else 'FAIL ') + n + ((' — ' + str(d)) if d else ''))


with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                        is_mobile=True, has_touch=True, locale='ko-KR')
    page = ctx.new_page()
    page.on('console', lambda m: ERR.append('console:' + m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: ERR.append('pageerror:' + str(e)))
    page.goto(BASE, wait_until='networkidle')
    page.wait_for_selector('.cert-card')
    check('배포본 홈 7과목', page.locator('.cert-card').count() == 7, page.locator('.cert-card').count())

    # 앱 버전 2.1 + SW 캐시 v6
    page.wait_for_timeout(1500)
    page.reload(wait_until='networkidle')
    keys = page.evaluate("() => caches.keys()")
    check('배포 SW 캐시 v9', 'cert7-shell-v9' in (keys or []), keys)
    check('SW 제어 활성', page.evaluate("() => !!navigator.serviceWorker.controller"))
    ctrl = page.evaluate("() => navigator.serviceWorker.controller ? navigator.serviceWorker.controller.scriptURL : ''")
    check('SW 스크립트 URL', 'sw.js' in ctrl, ctrl)

    # 변액보험 → 문제 탭
    page.locator('.cert-card').nth(0).click()
    page.wait_for_selector('.tabbar')
    page.evaluate("() => { const k='certstudy.pwa.v1'; const s=JSON.parse(localStorage.getItem(k)||'{}'); s.excluded={}; localStorage.setItem(k, JSON.stringify(s)); }")
    page.locator('[data-act=tab][data-tab=quiz]').click()
    page.wait_for_selector('.partlist')
    page.locator('[data-act=round][data-round=random]').click()
    page.wait_for_timeout(200)
    labels = [page.locator('.part').nth(i).inner_text().replace('\n', ' ') for i in range(page.locator('.part').count())]
    check('배포본 파트 5개', page.locator('.part').count() == 5, labels)
    check('배포본 파트 문항 수', labels == ['제1장 21문항', '제2장 13문항', '제3장 32문항', '제4장 12문항', '직업윤리 2문항'], labels)
    page.wait_for_timeout(300)
    page.screenshot(path=os.path.join(OUT, 'v21_prod_01_part_setup.png'))

    # 제1장 → 파트 문제 풀이
    page.locator('.part').nth(0).click()
    page.wait_for_selector('.opt')
    check('배포본 제1장 세션', page.locator('.ab-title b').inner_text() == '제1장' and '/21' in page.locator('.qnum').inner_text(),
          page.locator('.ab-title b').inner_text() + ' ' + page.locator('.qnum').inner_text())
    check('배포본 파트 라벨', page.locator('.ab-title span').inner_text() == '즉시 채점 · 파트', page.locator('.ab-title span').inner_text())
    page.wait_for_timeout(300)
    page.screenshot(path=os.path.join(OUT, 'v21_prod_02_part_quiz.png'))

    ans = page.evaluate("""() => { const st = JSON.parse(localStorage.getItem('certstudy.pwa.v1')).session;
      const d = window.__DATA__.certs.find(c => c.id === st.certId);
      return d.questions.find(q => q.id === st.ids[st.idx]).ans; }""")
    page.locator('.opt').nth(ans).click()
    page.wait_for_selector('.expwrap')
    page.wait_for_timeout(300)
    page.screenshot(path=os.path.join(OUT, 'v21_prod_03_part_feedback.png'))
    check('배포본 즉시 채점 해설', page.locator('.expwrap').is_visible())

    # 21문항 완주 → 결과
    for i in range(1, 21):
        page.locator('[data-act=next]').click()
        page.wait_for_timeout(50)
        ans = page.evaluate("""() => { const st = JSON.parse(localStorage.getItem('certstudy.pwa.v1')).session;
          const d = window.__DATA__.certs.find(c => c.id === st.certId);
          return d.questions.find(q => q.id === st.ids[st.idx]).ans; }""")
        page.locator('.opt').nth(ans).click()
        page.wait_for_selector('.expwrap')
    page.locator('[data-act=next]').click()
    page.wait_for_selector('.rhero', timeout=10000)
    check('배포본 제1장 결과 21문항', '21 / 21문항' in page.locator('#app').inner_text())
    page.wait_for_timeout(400)
    page.screenshot(path=os.path.join(OUT, 'v21_prod_04_part_result.png'))

    # 설정 화면 v2.1
    page.locator('[data-act=goCert]').first.click()
    page.wait_for_selector('.partlist')
    page.locator('[data-act=home]').first.click()
    page.wait_for_selector('.cert-card')
    page.locator('[data-act=settings]').first.click()
    page.wait_for_selector('[data-act=theme]')
    last = page.locator('.setgroup').last.inner_text()
    check('배포본 설정 v2.1 표기', 'v2.1' in last, last.split('\n')[0])

    errs = [e for e in ERR if 'favicon' not in e]
    check('배포본 콘솔·페이지 에러 0건', len(errs) == 0, errs[:5])
    b.close()

print('\n==== 요약 ====')
bad = [c for c in CHECKS if not c[1]]
print('총 %d건 · 통과 %d · 실패 %d' % (len(CHECKS), len(CHECKS) - len(bad), len(bad)))
for c in bad:
    print(' FAIL', c[0], c[2])
