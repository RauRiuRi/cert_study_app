# -*- coding: utf-8 -*-
"""7과목 데이터 병합 → downloads/study/cert_pwa/data/certs.js"""
import json, os, re, sys, importlib.util

BASE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(BASE, '..', 'data')


def load_py(name):
    spec = importlib.util.spec_from_file_location(name, os.path.join(BASE, name + '.py'))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def by_area(cert):
    groups = []
    for q in cert['questions']:
        a = q.get('area', '')
        for g in groups:
            if g[0] == a:
                g[1].append(q['id'])
                break
        else:
            groups.append([a, [q['id']]])
    return groups


def new_cert(mod):
    c = dict(mod.CERT)
    c['summary'] = mod.SUMMARY
    c['questions'] = mod.QUESTIONS
    groups = by_area(c)
    rounds = [{'id': 'all', 'name': '전체 1회분', 'sub': '%d문항' % len(c['questions']),
               'ids': [q['id'] for q in c['questions']]}]
    if len(groups) > 1:
        for i, (a, ids) in enumerate(groups, start=1):
            rounds.append({'id': 'a%d' % i, 'name': a.replace('과목 ', '과목\n'), 'sub': '%d문항' % len(ids), 'ids': ids})
    c['rounds'] = rounds
    return c


certs = []
POINTS = {'vb': 0.5, 'ch': 1.0, 'yd': 1.0, 'fund': 0.5, 'fx': 0.5, 'sec': 0.5, 'fp': 0.5}
ORDER = ['vb', 'ch', 'yd', 'fund', 'fx', 'sec', 'fp']

for cid in ['vb', 'ch', 'yd']:
    c = json.load(open(os.path.join(BASE, cid + '.json'), encoding='utf-8'))
    c['points'] = POINTS[cid]
    if cid == 'ch':
        mod = load_py('data_ch_extra')
        c['summary'] = c['summary'] + mod.SUMMARY
        c['questions'] = c['questions'] + mod.QUESTIONS
        c['rounds'] = c['rounds'] + [{
            'id': 'r3', 'name': '2027 개정', 'sub': '%d문항' % len(mod.QUESTIONS),
            'ids': [q['id'] for q in mod.QUESTIONS]
        }]
        c['tag'] = c['tag'] + ' · 2027 개정 반영'
    certs.append(c)

for name in ['data_fund', 'data_fx', 'data_sec', 'data_fp']:
    certs.append(new_cert(load_py(name)))

# 정렬 및 검증
order = {cid: i for i, cid in enumerate(ORDER)}
certs.sort(key=lambda c: order[c['id']])

# 보기 길이 편향(errata) 적용 — optfix.FIXES (정답 인덱스·발문·해설 불변, 보기 텍스트만 교체)
from optfix import FIXES as OPT_FIXES  # noqa: E402,F401
from checkfix import apply_fixes, stats  # noqa: E402

_nfix = apply_fixes(certs)

seen = set()
for c in certs:
    assert c['id'] and c['name'] and c['summary'] and c['questions']
    # 회차(r1/r2/r3)끼리는 문항이 겹치지 않아야 한다 — "1회차 2회차 내용이 같다" 재발 방지
    exam_rounds = [r for r in c['rounds'] if re.match(r'^r\d+$', r['id'])]
    for i in range(len(exam_rounds)):
        for j in range(i + 1, len(exam_rounds)):
            dup = set(exam_rounds[i]['ids']) & set(exam_rounds[j]['ids'])
            assert not dup, (c['id'], exam_rounds[i]['id'], exam_rounds[j]['id'], sorted(dup)[:5])
    for q in c['questions']:
        assert q['id'] not in seen, q['id']
        seen.add(q['id'])
        assert 0 <= q['ans'] < len(q['opts']), (q['id'], q['ans'])
        assert len(q['opts']) >= 2 and q['exp']
    ids = {q['id'] for q in c['questions']}
    for r in c['rounds']:
        assert set(r['ids']) <= ids, (c['id'], r['id'])

data = {'certs': certs, 'built': '2026-11-29'}
os.makedirs(OUT, exist_ok=True)
with open(os.path.join(OUT, 'certs.js'), 'w', encoding='utf-8') as f:
    f.write('window.__DATA__=')
    json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
    f.write(';\n')

for c in certs:
    print('%-5s %-22s 문항 %3d · 요약 %2d장 · 회차 %d · %.1f점' % (
        c['id'], c['name'], len(c['questions']), len(c['summary']), len(c['rounds']), c['points']))
print('총 문항', sum(len(c['questions']) for c in certs))
print('보기 다듬김(optfix)', _nfix, '문항')
for s in stats(certs):
    print('  %-5s 최장보기=정답 %2d/%3d (%.1f%%) · 최단보기=정답 %2d' % (
        s['id'], s['longest_unique'], s['n'], s['pct_longest'], s['shortest_unique']))
print('파일 크기', os.path.getsize(os.path.join(OUT, 'certs.js')))
