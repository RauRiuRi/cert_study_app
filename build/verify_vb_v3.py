# -*- coding: utf-8 -*-
"""변액보험 v2.3 데이터 검증 — 빌드 산출물(data/certs.js)과 기준본(build/vb_v22_baseline.json) 대조.

  python3 build/verify_vb_v3.py
"""
import json, os, re, sys

BASE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(BASE)


def plain(s):
    return re.sub(r'\s+', ' ', re.sub(r'<[^>]+>', ' ', str(s))).strip()


def olen(s):
    return len(plain(s))


def load_built():
    raw = open(os.path.join(ROOT, 'data', 'certs.js'), encoding='utf-8').read()
    return json.loads(raw.split('=', 1)[1].rstrip().rstrip(';'))['certs']


def main():
    certs = load_built()
    vb = [c for c in certs if c['id'] == 'vb'][0]
    qs = vb['questions']
    old = json.load(open(os.path.join(BASE, 'vb_v22_baseline.json'), encoding='utf-8'))['questions']
    fails = []

    def chk(name, ok, detail=''):
        print(('PASS ' if ok else 'FAIL ') + name + ((' — ' + str(detail)) if detail else ''))
        if not ok:
            fails.append(name)

    chk('문항 80', len(qs) == 80, len(qs))
    chk('id vb-1~80', [q['id'] for q in qs] == ['vb-%d' % i for i in range(1, 81)])
    chk('1·2회차 40/40', [sum(1 for q in qs if q['set'] == s) for s in (1, 2)] == [40, 40])
    areas = {}
    for q in qs:
        areas[q['area']] = areas.get(q['area'], 0) + 1
    chk('영역 분포', areas == {'제1장': 21, '제2장': 13, '제3장': 32, '제4장': 12, '직업윤리': 2}, areas)

    olds = {plain(q['stem']) for q in old}
    same = [q['id'] for q in qs if plain(q['stem']) in olds]
    chk('기존 v2.2 발문과 중복 0건', not same, same[:5])
    stems = [plain(q['stem']) for q in qs]
    chk('신규 발문 서로 중복 0건', len(set(stems)) == 80, len(set(stems)))

    # 보기 4개/2개, 정답 범위, 해설 길이
    bad = []
    for q in qs:
        o = q['opts']
        if len(o) not in (2, 4):
            bad.append(q['id'] + ':opts')
        if not (0 <= q['ans'] < len(o)):
            bad.append(q['id'] + ':ans')
        if len(set(o)) != len(o):
            bad.append(q['id'] + ':dupopt')
        if len(plain(q['exp'])) < 25:
            bad.append(q['id'] + ':exp')
        if len(o) == 2 and o != ['O (그렇다)', 'X (아니다)']:
            bad.append(q['id'] + ':ox')
    chk('보기 개수·정답 범위·해설·O/X 형식', not bad, bad[:6])

    ox = sum(1 for q in qs if len(q['opts']) == 2)
    chk('진위형 16 + 4지선다 64', ox == 16, ox)

    longest = shortest = 0
    for q in qs:
        ls = [olen(o) for o in q['opts']]
        mx, mn = max(ls), min(ls)
        if ls[q['ans']] == mx and ls.count(mx) == 1:
            longest += 1
        if ls[q['ans']] == mn and ls.count(mn) == 1:
            shortest += 1
    pct = longest * 100.0 / len(qs)
    chk('가장 긴 보기=정답 25% 이하', pct <= 25.0, '%.1f%% (%d/80)' % (pct, longest))
    chk('가장 짧은 보기=정답 15~30%', 15 <= shortest * 100.0 / len(qs) <= 30,
        '%.1f%% (%d/80)' % (shortest * 100.0 / len(qs), shortest))
    ans = [sum(1 for q in qs if q['ans'] == i) for i in range(4)]
    chk('정답 인덱스 각 20', ans == [20, 20, 20, 20], ans)

    # 보기 길이 편차
    spread = max(max(olen(o) for o in q['opts']) - min(olen(o) for o in q['opts']) for q in qs if len(q['opts']) == 4)
    chk('4지선다 보기 길이 편차 18자 이내', spread <= 18, spread)

    # 회차
    r1 = vb['rounds'][0]['ids']
    r2 = vb['rounds'][1]['ids']
    chk('1·2회차 겹침 0', not (set(r1) & set(r2)), len(set(r1) & set(r2)))

    print('\n실패 %d건' % len(fails))
    return 1 if fails else 0


if __name__ == '__main__':
    sys.exit(main())
