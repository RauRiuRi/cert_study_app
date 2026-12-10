# -*- coding: utf-8 -*-
"""2026-12-10 보완 검증 — ① 1·2회차 문항 비중복 ② 정답 보기 길이 편향 해소

수호님 지적 두 가지를 데이터·앱 실동작 양쪽에서 확인한다.
  · 회차(r1/r2/r3)끼리 문항이 겹치지 않고, 고른 회차가 앱 재시작 후에도 유지되는지
  · 과목별 '가장 긴 보기가 (유일하게) 정답'인 비율이 25~35%로 내려왔는지
로컬 서버(8908) + Playwright 모바일 390x844.
"""
import functools
import http.server
import json
import os
import re
import socketserver
import threading

from playwright.sync_api import sync_playwright

ROOT = '/workspace/downloads/study/cert_pwa'
OUT = '/workspace/downloads/study'
PORT = 8908
CHECKS = []
ERRORS = []


def check(name, ok, detail=''):
    CHECKS.append((name, bool(ok), str(detail)))
    print(('PASS ' if ok else 'FAIL ') + name + ((' — ' + str(detail)) if detail else ''))
    return ok


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def olen(s):
    return len(re.sub(r'\s+', ' ', re.sub(r'<[^>]+>', '', s)).strip())


def run():
    socketserver.TCPServer.allow_reuse_address = True
    httpd = socketserver.ThreadingTCPServer(('127.0.0.1', PORT), functools.partial(Quiet, directory=ROOT))
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    base = 'http://127.0.0.1:%d/' % PORT
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                                      is_mobile=True, has_touch=True, locale='ko-KR')
            page = ctx.new_page()
            page.on('console', lambda m: ERRORS.append('console:' + m.type + ':' + m.text) if m.type == 'error' else None)
            page.on('pageerror', lambda e: ERRORS.append('pageerror:' + str(e)))
            page.on('requestfailed', lambda r: ERRORS.append('requestfailed:' + r.url + ':' + str(r.failure)))
            page.goto(base, wait_until='networkidle')
            page.wait_for_selector('.cert-card')

            # ---------- 1) 데이터: 회차 비중복 · 보기 길이 균형 ----------
            info = page.evaluate("""() => {
              const certs = window.__DATA__.certs;
              const len = s => s.replace(/<[^>]+>/g, '').replace(/\\s+/g, ' ').trim().length;
              return certs.map(c => {
                const byId = {}; c.questions.forEach(q => byId[q.id] = q);
                const examRounds = c.rounds.filter(r => /^r\\d+$/.test(r.id));
                const pairs = [];
                for (let i = 0; i < examRounds.length; i++)
                  for (let j = i + 1; j < examRounds.length; j++) {
                    const a = new Set(examRounds[i].ids), b = examRounds[j].ids;
                    pairs.push({a: examRounds[i].id, b: examRounds[j].id, overlap: b.filter(x => a.has(x)).length});
                  }
                let longest = 0, shortest = 0, dupOpt = 0, badCount = 0;
                c.questions.forEach(q => {
                  const ls = q.opts.map(len), m = Math.max(...ls);
                  if (ls[q.ans] === m && ls.filter(x => x === m).length === 1) longest++;
                  const mn = Math.min(...ls);
                  if (ls[q.ans] === mn && ls.filter(x => x === mn).length === 1) shortest++;
                  if (new Set(q.opts).size !== q.opts.length) dupOpt++;
                  if (q.opts.length < 2 || q.opts.length > 5) badCount++;
                });
                const first = r => (byId[r.ids[0]] || {}).stem || '';
                const stemOverlap = examRounds.length > 1
                  ? examRounds[0].ids.filter(id => examRounds[1].ids.indexOf(id) >= 0).length : 0;
                return {id: c.id, n: c.questions.length, rounds: c.rounds.map(r => [r.id, r.ids.length]),
                        pairs, longest, shortest, dupOpt, badCount,
                        firstStems: examRounds.map(r => first(r).slice(0, 60)),
                        sameStem: stemOverlap,
                        titles: c.rounds.map(r => r.name)};
              });
            }""")
            by_id = {c['id']: c for c in info}
            check('7과목 로드', len(info) == 7, [c['id'] for c in info])

            for cid in ['vb', 'ch']:
                c = by_id[cid]
                ov = sum(x['overlap'] for x in c['pairs'])
                check('%s 1·2회차 문항 겹침 0개' % cid, c['pairs'] and ov == 0, c['pairs'])
                check('%s 회차별 첫 문항이 서로 다름' % cid, len(set(c['firstStems'])) == len(c['firstStems']), c['firstStems'])
            ch = by_id['ch']
            check('컴활 1·2회차·2027개정 3회차 모두 상호 비중복',
                  len(ch['pairs']) == 3 and all(x['overlap'] == 0 for x in ch['pairs']), ch['pairs'])

            print('\n[과목별 보기 길이 균형]')
            ok_all = True
            for cid in ['vb', 'ch', 'yd', 'fund', 'fx', 'sec', 'fp']:
                c = by_id[cid]
                pct = c['longest'] * 100.0 / c['n']
                ok = (15 <= pct <= 32) if cid == 'vb' else (25 <= pct <= 35)
                ok_all = ok_all and ok
                print('  %-5s 문항 %3d · 가장 긴 보기=정답 %2d (%4.1f%%) · 가장 짧은 보기=정답 %2d' % (
                    cid, c['n'], c['longest'], pct, c['shortest']))
                check('%s 가장 긴 보기가 정답인 비율 %s' % (cid, '15~32%' if cid == 'vb' else '25~35%'), ok, '%.1f%%' % pct)
                check('%s 보기 중복·개수 이상 없음' % cid, c['dupOpt'] == 0 and c['badCount'] == 0,
                      {'dup': c['dupOpt'], 'bad': c['badCount']})
            check('전 과목 길이 균형 목표 달성', ok_all)

            # ---------- 2) 앱: 회차 선택·출제·재시작 유지 ----------
            page.click('button[data-act="cert"][data-cert="vb"]')
            page.click('button[data-act="tab"][data-tab="quiz"]')
            page.wait_for_timeout(200)
            chips = page.eval_on_selector_all('button[data-act="round"]',
                                              "els => els.map(e => e.innerText.replace(/\\n/g, ' '))")
            check('회차 칩 = 1회차/2회차/랜덤', any('1회차' in c for c in chips) and any('2회차' in c for c in chips), chips)
            hint = page.inner_text('.qsetup')
            check('회차 안내문(겹치지 않음) 표시', '겹치지 않' in hint, [l for l in hint.split('\n') if '겹치지' in l][:1])

            def session():
                return page.evaluate("""() => {
                  try { const s = JSON.parse(localStorage.getItem('certstudy.pwa.v1') || '{}');
                        return s.session || null; } catch (e) { return null; }
                }""")

            def first_stem():
                return page.inner_text('.scroll').split('\n')

            page.click('button[data-act="round"][data-round="r2"]')
            page.wait_for_timeout(150)
            page.click('button[data-act="start"]')
            page.wait_for_timeout(300)
            s2 = session()
            check('2회차 시작 → 세션 roundId=r2', s2 and s2['roundId'] == 'r2', s2 and s2['roundId'])
            check('2회차는 vb-41부터 출제', s2 and s2['ids'][0] == 'vb-41', s2 and s2['ids'][:3])
            txt2 = page.inner_text('.scroll')
            check('2회차 첫 문항 = 단기금융시장 문제', '단기금융시장' in txt2, txt2.split('\n')[:8])
            page.screenshot(path=os.path.join(OUT, 'cert_fix_01_r2.png'))

            # 앱 재시작(새로고침) 후에도 고른 회차 유지 + 같은 회차로 시작
            page.reload(wait_until='networkidle')
            page.wait_for_timeout(400)
            on_quiz = page.locator('button[data-act="skip"]').count() > 0
            check('새로고침 후 2회차 세션 유지', on_quiz and (session() or {}).get('roundId') == 'r2',
                  (session() or {}).get('roundId'))
            page.go_back()
            page.wait_for_timeout(300)
            if page.locator('button[data-act="tab"][data-tab="quiz"]').count():
                page.click('button[data-act="tab"][data-tab="quiz"]')
                page.wait_for_timeout(200)
            onchip = page.eval_on_selector_all('button[data-act="round"].on',
                                               "els => els.map(e => e.getAttribute('data-round'))")
            check('새로고침 후 회차 칩이 r2로 유지', onchip == ['r2'], onchip)

            # ---------- 3) 1회차 출제 확인(다른 문항) ----------
            page.click('button[data-act="round"][data-round="r1"]')
            page.wait_for_timeout(150)
            page.click('button[data-act="start"]')
            page.wait_for_timeout(300)
            s1 = session()
            check('1회차 시작 → 세션 roundId=r1', s1 and s1['roundId'] == 'r1', s1 and s1['roundId'])
            check('1회차는 vb-1부터 출제', s1 and s1['ids'][0] == 'vb-1', s1 and s1['ids'][:3])
            txt1 = page.inner_text('.scroll')
            check('1회차 첫 문항 = 금리·채권가격 진위형', '시장금리가 오르면' in txt1, txt1.split('\n')[:8])
            check('1·2회차 첫 문항이 실제로 다름', '단기금융시장' not in txt1)
            page.screenshot(path=os.path.join(OUT, 'cert_fix_02_r1.png'))

            # ---------- 4) 완료 표시: 2회차 전 문항을 푼 상태를 심어 확인 ----------
            page.evaluate("""() => {
              const s = JSON.parse(localStorage.getItem('certstudy.pwa.v1'));
              const d = window.__DATA__.certs.find(c => c.id === 'vb');
              const r2 = d.rounds.find(r => r.id === 'r2');
              s.prog.vb = s.prog.vb || {seen: {}}; s.prog.vb.seen = s.prog.vb.seen || {};
              r2.ids.forEach(id => { s.prog.vb.seen[id] = {n: 1, c: 1, t: Date.now()}; });
              s.history = s.history || [];
              s.history.unshift({cert: 'vb', title: '2회차', mode: 'practice', score: 34, total: 40,
                                 ts: Date.now(), secs: 1800, areas: {}});
              s.session = null; s.ui = s.ui || {}; s.ui.round = {vb: 'r2'};
              localStorage.setItem('certstudy.pwa.v1', JSON.stringify(s));
            }""")
            page.reload(wait_until='networkidle')
            page.wait_for_timeout(300)
            if page.locator('button[data-act="cert"][data-cert="vb"]').count():
                page.click('button[data-act="cert"][data-cert="vb"]')
                page.wait_for_timeout(200)
            if page.locator('button[data-act="tab"][data-tab="quiz"]').count():
                page.click('button[data-act="tab"][data-tab="quiz"]')
                page.wait_for_timeout(250)
            chips2 = page.eval_on_selector_all('button[data-act="round"]',
                                               "els => els.map(e => e.innerText.replace(/\\n/g,' '))")
            check('2회차 칩에 완료 표시', any('2회차' in c and '완료' in c for c in chips2), chips2)
            body = page.inner_text('.qsetup')
            check('완료 회차는 시작 버튼이 "다시 풀기"', '다시 풀기' in body, [l for l in body.split('\n') if '풀기' in l][:3])
            check('최근 점수 표시(2회차 34/40)', '34/40' in body, [l for l in body.split('\n') if '34/40' in l][:1])
            page.screenshot(path=os.path.join(OUT, 'cert_fix_03_done.png'))

            check('콘솔·페이지 에러 0건', not ERRORS, ERRORS[:3])
            browser.close()
    finally:
        httpd.shutdown()

    print('\n==== 요약 ====\n총 %d건 · 통과 %d · 실패 %d' % (
        len(CHECKS), sum(1 for c in CHECKS if c[1]), sum(1 for c in CHECKS if not c[1])))
    return 0 if all(c[1] for c in CHECKS) else 1


if __name__ == '__main__':
    raise SystemExit(run())
