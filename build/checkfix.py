# -*- coding: utf-8 -*-
"""보기 길이(errata) 적용 + 통계 검증 도구.

`optfix.py`의 FIXES를 certs 데이터에 적용하고, 정답 인덱스·발문·해설이 그대로인지 확인한 뒤
과목별 '가장 긴 보기가 유일하게 정답인 비율' 등을 계산한다.

  python3 build/checkfix.py [cert_id ...]      # 수정 전/후 통계 비교
"""
import json
import os
import re
import sys

BASE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, BASE)
from optfix import FIXES  # noqa: E402


def plain(s):
    return re.sub(r'<[^>]+>', '', s)


def olen(s):
    return len(re.sub(r'\s+', ' ', plain(s)).strip())


def apply_fixes(certs):
    """FIXES 적용. 반환: 적용 문항 수. 검증 실패 시 AssertionError."""
    applied = 0
    for c in certs:
        for q in c['questions']:
            new = FIXES.get(q['id'])
            if not new:
                continue
            assert len(new) == len(q['opts']), (q['id'], '보기 개수 불일치')
            assert len(set(new)) == len(new), (q['id'], '보기 중복')
            assert 0 <= q['ans'] < len(new), (q['id'], q['ans'])
            assert q['exp'] and q['stem'], q['id']
            q['opts'] = list(new)
            applied += 1
    unknown = set(FIXES) - {q['id'] for c in certs for q in c['questions']}
    assert not unknown, ('존재하지 않는 문항 id', unknown)
    return applied


def stats(certs):
    out = []
    for c in certs:
        qs = c['questions']
        long_u = long_t = short_u = mid = 0
        for q in qs:
            ls = [olen(o) for o in q['opts']]
            m = max(ls)
            if ls[q['ans']] == m:
                if ls.count(m) == 1:
                    long_u += 1
                else:
                    long_t += 1
            elif ls[q['ans']] == min(ls) and ls.count(min(ls)) == 1:
                short_u += 1
            else:
                mid += 1
        n = len(qs)
        out.append({
            'id': c['id'], 'n': n,
            'longest_unique': long_u, 'pct_longest': round(long_u * 100.0 / n, 1),
            'longest_tie': long_t, 'shortest_unique': short_u, 'middle': mid,
        })
    return out


def load_built():
    p = os.path.join(BASE, '..', 'data', 'certs.js')
    raw = open(p, encoding='utf-8').read()
    return json.loads(raw.split('=', 1)[1].rstrip().rstrip(';'))['certs']


if __name__ == '__main__':
    certs = load_built()          # 수정 전(현재 배포본)
    before = stats(certs)
    n = apply_fixes(certs)
    after = stats(certs)
    b = {x['id']: x for x in before}
    print('적용 문항 %d개\n' % n)
    print('%-6s %5s %18s %18s' % ('과목', '문항', '전: 최장정답', '후: 최장정답'))
    for x in after:
        y = b[x['id']]
        print('%-6s %5d %10d (%5.1f%%) %10d (%5.1f%%)' % (
            x['id'], x['n'], y['longest_unique'], y['pct_longest'],
            x['longest_unique'], x['pct_longest']))
    print('\n후 상세:')
    for x in after:
        print('  %-5s 문항 %3d · 최장유일 %2d(%4.1f%%) · 최장동률 %2d · 최단유일 %2d · 중간 %2d' % (
            x['id'], x['n'], x['longest_unique'], x['pct_longest'], x['longest_tie'],
            x['shortest_unique'], x['middle']))
    # 수정한 문항의 남은 판정
    print('\n[수정 문항 판정]')
    for c in certs:
        for q in c['questions']:
            if q['id'] not in FIXES:
                continue
            ls = [olen(o) for o in q['opts']]
            m = max(ls)
            tag = 'STILL-LONGEST' if (ls[q['ans']] == m and ls.count(m) == 1) else (
                'tie' if ls[q['ans']] == m else ('shortest' if ls[q['ans']] == min(ls) else 'mid'))
            print('  %-7s ans=%-2d lens=%-22s %s' % (q['id'], ls[q['ans']], str(ls), tag))
