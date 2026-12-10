# -*- coding: utf-8 -*-
"""배포본 v2.3 실동작 확인 — https://rauriuri.github.io/cert_study_app/
   · 변액보험 새 80문항이 실제로 로드·채점되는지
   · 회차 선택 ↔ 파트별 풀기 연동, AI 새 40문항(모킹) 동작
   · 보고용 스크린샷 저장
"""
import json, os, time
from playwright.sync_api import sync_playwright

BASE = 'https://rauriuri.github.io/cert_study_app/'
OUT = '/workspace/downloads/study/cert_pwa/build/test_shots'
os.makedirs(OUT, exist_ok=True)
CHECKS = []
ERRORS = []
CALLS = []


def check(name, ok, detail=''):
    CHECKS.append((name, bool(ok), str(detail)))
    print(('PASS ' if ok else 'FAIL ') + name + ((' — ' + str(detail)) if detail else ''))
    return ok


def ai_items(n):
    return [{'area': '제3장' if n % 3 else '제1장',
             'stem': 'AI 생성 %d번 — 최저보증옵션의 설명으로 옳은 것은?' % n,
             'opts': ['보증 내용을 같은 길이로 맞춘 설명입니다', '두 번째 보기도 비슷한 길이입니다',
                      '세 번째 보기 역시 같은 밀도입니다', '네 번째 보기도 길이를 맞췄습니다'],
             'ans': n % 4, 'exp': 'AI 해설입니다. 정답 근거를 두 문장으로 설명합니다.'} for n in range(20)]


def gemini(route):
    CALLS.append(route.request.url)
    route.fulfill(status=200, content_type='application/json',
                  body=json.dumps({'candidates': [{'content': {'parts': [{'text': json.dumps({'items': ai_items(len(CALLS))}, ensure_ascii=False)}]}}]}, ensure_ascii=False))


with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                        is_mobile=True, has_touch=True, locale='ko-KR')
    page = ctx.new_page()
    page.on('console', lambda m: ERRORS.append('console:' + m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: ERRORS.append('pageerror:' + str(e)))
    page.route('**generativelanguage.googleapis.com/**', gemini)
    page.goto(BASE, wait_until='networkidle')
    page.wait_for_selector('.cert-card')
    check('배포본 홈 7과목', page.locator('.cert-card').count() == 7)

    page.wait_for_timeout(2000)
    page.reload(wait_until='networkidle')
    keys = page.evaluate("() => caches.keys()")
    check('배포 SW 캐시 v9', 'cert7-shell-v9' in (keys or []), keys)
    check('SW 제어 활성', page.evaluate("() => !!navigator.serviceWorker.controller"))

    info = page.evaluate("""() => {
      const c = window.__DATA__.certs.find(c => c.id === 'vb');
      const q = c.questions[0];
      return { n: c.questions.length, first: q.stem, opts: q.opts.length,
               ox: c.questions.filter(x => x.opts.length === 2).length }; }""")
    check('배포본 변액 80문항', info['n'] == 80, info['n'])
    check('새 1번 문항(금리·채권 진위형) 로드', '시장금리가 오르면' in info['first'], info['first'][:40])
    check('진위형 포함 16문항', info['ox'] == 16, info['ox'])

    # 문제 탭
    page.locator('.cert-card').nth(0).click()
    page.wait_for_selector('.tabbar')
    page.locator('[data-act=tab][data-tab=quiz]').click()
    page.wait_for_selector('.partlist')
    titles = page.eval_on_selector_all('.qsetup .sect-t', "els => els.map(e => e.innerText.trim())")
    check('회차 선택이 파트 위', titles.index(next(t for t in titles if t.startswith('회차'))) <
          titles.index(next(t for t in titles if t.startswith('파트별'))), titles)
    page.locator('[data-act=round][data-round=r1]').click()
    page.wait_for_timeout(200)
    l1 = [page.locator('.part').nth(i).inner_text().replace('\n', ' ') for i in range(page.locator('.part').count())]
    check('1회차 파트(10·7·16·6·1)', l1 == ['제1장 10문항', '제2장 7문항', '제3장 16문항', '제4장 6문항', '직업윤리 1문항'], l1)
    page.screenshot(path=os.path.join(OUT, 'v23_prod_01_setup_r1.png'))
    page.locator('[data-act=round][data-round=r2]').click()
    page.wait_for_timeout(200)
    l2 = [page.locator('.part').nth(i).inner_text().replace('\n', ' ') for i in range(page.locator('.part').count())]
    check('2회차 파트(11·6·16·6·1)', l2 == ['제1장 11문항', '제2장 6문항', '제3장 16문항', '제4장 6문항', '직업윤리 1문항'], l2)
    page.screenshot(path=os.path.join(OUT, 'v23_prod_02_setup_r2.png'))

    # 실제 풀이(즉시 채점)
    page.locator('[data-act=round][data-round=r1]').click()
    page.wait_for_timeout(150)
    page.locator('[data-act=start]').click()
    page.wait_for_selector('.opt')
    check('1회차 첫 문항 진위형', page.locator('.opt').count() == 2, page.locator('.opt').count())
    page.locator('.opt').nth(0).click()
    page.wait_for_timeout(250)
    check('즉시 채점·해설 표시', page.locator('.exphd').count() == 1 and page.locator('.expbox').count() == 1,
          page.locator('.expbox').inner_text()[:60] if page.locator('.expbox').count() else '')
    page.screenshot(path=os.path.join(OUT, 'v23_prod_03_quiz_ox.png'))
    page.locator('[data-act=next]').click()
    page.wait_for_timeout(200)
    check('2번 문항 4지선다', page.locator('.opt').count() == 4, page.locator('.opt').count())
    page.locator('.opt').nth(1).click()
    page.wait_for_timeout(200)
    page.screenshot(path=os.path.join(OUT, 'v23_prod_04_quiz_mc.png'))
    page.locator('[data-act=exit]').click(); page.wait_for_timeout(200)
    if page.locator('#cfmOk').count():
        page.locator('#cfmOk').click(); page.wait_for_timeout(250)

    # AI 새 40문항 (배포본)
    page.locator('[data-act=ai40]').click()
    page.wait_for_timeout(300)
    if page.locator('#ai40Key').count():
        page.fill('#ai40Key', 'AIzaSyTESTKEY1234567890')
        page.locator('#ai40KeySave').click()
    page.wait_for_selector('.opt', timeout=25000)
    sess = page.evaluate("() => JSON.parse(localStorage.getItem('certstudy.pwa.v1')).session")
    check('배포본 AI 40문항 세션', len(sess['ids']) == 40, len(sess['ids']))
    check('배포본 AI 제목', page.locator('.ab-title b').inner_text() == 'AI 새 40문항')
    check('배포본 Gemini 2회 호출', len(CALLS) == 2, len(CALLS))
    page.screenshot(path=os.path.join(OUT, 'v23_prod_05_ai40_quiz.png'))
    page.locator('[data-act=exit]').click(); page.wait_for_timeout(200)
    if page.locator('#cfmOk').count():
        page.locator('#cfmOk').click(); page.wait_for_timeout(250)

    errs = [e for e in ERRORS if 'favicon' not in e and 'ERR_INTERNET_DISCONNECTED' not in e]
    check('콘솔·페이지 에러 0건', not errs, errs[:3])
    b.close()

print('\n==== 요약 ====')
bad = [c for c in CHECKS if not c[1]]
print('총 %d건 · 통과 %d · 실패 %d' % (len(CHECKS), len(CHECKS) - len(bad), len(bad)))
for c in bad:
    print(' FAIL', c[0], c[2])
raise SystemExit(1 if bad else 0)
