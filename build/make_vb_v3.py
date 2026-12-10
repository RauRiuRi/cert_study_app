# -*- coding: utf-8 -*-
"""vb_v3_questions.py → build/vb.json 재생성 (문항만 교체, 요약·회차·시험정보는 기존 유지).

정답 인덱스 회전 배치:
- 4지선다 64문항의 정답 자리를 0·1·2·3에 고르게 배분하고,
- 진위형 16문항의 O/X 정답 수를 같게 맞춰 전체 ans 분포를 각 25%로 만든다.
"""
import json
import os
import random
import sys

BASE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, BASE)
from vb_v3_questions import QUESTIONS, OX  # noqa: E402

VB = os.path.join(BASE, 'vb.json')
SET1, SET2 = 40, 40

mc = [i for i, q in enumerate(QUESTIONS) if q['kind'] == 'mc']
ox = [i for i, q in enumerate(QUESTIONS) if q['kind'] == 'ox']
assert len(QUESTIONS) == 80, len(QUESTIONS)
assert len(mc) == 64 and len(ox) == 16, (len(mc), len(ox))

# 4지선다 정답 자리: 12, 12, 20, 20  → 진위형 8(O)·8(X)와 합쳐 0~3 각 20문항
slots = [0] * 12 + [1] * 12 + [2] * 20 + [3] * 20
random.Random(20261211).shuffle(slots)
target = dict(zip(mc, slots))

new_qs = []
for idx, q in enumerate(QUESTIONS):
    qid = 'vb-%d' % (idx + 1)
    setno = 1 if idx < SET1 else 2
    if q['kind'] == 'ox':
        opts = list(OX)
        ans = 0 if q['ans'] == 0 else 1
        assert q['ans'] in (0, 1)
    else:
        src = list(q['opts'])
        assert len(src) == 4 and len(set(src)) == 4, qid
        ans = target[idx]
        # 원래 정답(q['ans'])이 ans 자리에 오도록 순환 회전
        k = (ans - q['ans']) % 4
        opts = src[-k:] + src[:-k] if k else src
        assert src[q['ans']] == opts[ans]
    new_qs.append({
        'id': qid, 'set': setno, 'area': q['area'], 'stem': q['stem'],
        'opts': opts, 'ans': ans, 'exp': q['exp'],
    })

# 영역 분포 검증 (회차별)
from collections import Counter  # noqa: E402
want1 = {'제1장': 10, '제2장': 7, '제3장': 16, '제4장': 6, '직업윤리': 1}
want2 = {'제1장': 11, '제2장': 6, '제3장': 16, '제4장': 6, '직업윤리': 1}
c1 = Counter(q['area'] for q in new_qs if q['set'] == 1)
c2 = Counter(q['area'] for q in new_qs if q['set'] == 2)
assert dict(c1) == want1, c1
assert dict(c2) == want2, c2
assert Counter(q['ans'] for q in new_qs) == {0: 20, 1: 20, 2: 20, 3: 20}, Counter(q['ans'] for q in new_qs)

old = json.load(open(VB, encoding='utf-8'))
# 기존(v2.2) 발문과의 중복 검사는 보관해 둔 기준본으로 한다(재실행해도 같은 기준).
base = os.path.join(BASE, 'vb_v22_baseline.json')
old_stems = {q['stem'] for q in json.load(open(base, encoding='utf-8'))['questions']}
dup = [q['id'] for q in new_qs if q['stem'] in old_stems]
assert not dup, ('기존 발문과 중복', dup)
assert len({q['stem'] for q in new_qs}) == 80, '신규 발문 중복'

old['questions'] = new_qs
old['tag'] = '생명보험협회 · AI 새 40문항 · v2.3'
with open(VB, 'w', encoding='utf-8') as f:
    json.dump(old, f, ensure_ascii=False, indent=1)
    f.write('\n')
print('vb.json 갱신 완료 — 문항 %d, 1회차 %d / 2회차 %d, ans 분포 %s' % (
    len(new_qs), sum(1 for q in new_qs if q['set'] == 1), sum(1 for q in new_qs if q['set'] == 2),
    dict(sorted(Counter(q['ans'] for q in new_qs).items()))))
