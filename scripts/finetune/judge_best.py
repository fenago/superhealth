"""The judge: an in-session Claude subagent picks the best of 3 teacher answers for each training prompt, or rejects all.

Owner's rules (2026-12-18): teachers are open-licence models through OpenRouter (Kimi, DeepSeek, Gemma 4 31B), reasoning
included; the judge is a Claude subagent with no shared context, separate from the session running this and from the
graders; the final blind grader is ChatGPT. The judge
- sees the request (the app's system message and prompt) and the 3 teacher answers, each with its written reasoning;
- returns only KEEP A, B or C, or REJECT, plus one line naming the deciding fact or rule;
- never writes, edits or adds to an answer.
Nothing the judge writes is training text: `pick` copies the chosen teacher's own answer and reasoning, byte for byte.
The judge is never asked for its thinking or working. Only made-up people.

Free steps first: the code grader (grade.ts) and the loop check drop failing answers; answers over the length cap are
dropped before judging.

  python3 scripts/finetune/judge_best.py split <prompts.jsonl> <answers.jsonl> <dir> [--size 25] [--max_chars 700]
      answers.jsonl: {key, teacher, sample, text, reasoning} (teacher.py output); up to 3 per key, in a seeded order
      -> <dir>/rules.txt, <dir>/in/bNNN.txt, <dir>/order.json; a subagent reads one batch and writes <dir>/out/bNNN.txt
  python3 scripts/finetune/judge_best.py parse <dir> <answers.jsonl> <chosen.jsonl>
      <- <dir>/out/bNNN.txt lines "KEY <key> KEEP A|B|C|REJECT — <one line>"
      -> one {key, teacher, sample, text, reasoning, judge_line} per kept prompt (text and reasoning are the teacher's)
"""
import json, os, random, re, sys, collections

SEED = 20261218
LETTERS = 'ABC'
RULES = """You are the judge for training answers of a small on-phone health assistant. The people are made up (test data).
For each item you get the assistant's instructions, the message it got (the person's question with the records and the
facts the app worked out), and up to three candidate answers (A, B, C), each with the candidate's written reasoning.

Keep one candidate only if all of these hold:
1. Every fact it states is in the message or is plain general knowledge; nothing invented, no wrong value, date, dose,
   doctor or status (stopped vs current, in range vs out of range). Its reasoning reaches the answer from those facts
   without a wrong step. Reject a candidate that adds anything the message does not give: a schedule or frequency
   ("once a day", "with meals") when only the strength is saved, an instruction or plan attributed to a doctor or the
   record, a normal range or a "normal / high / low" call when the message gives no range, a phone number, address,
   symptom, date or follow-up plan that is not there.
2. It answers the question in the first sentence. If the message does not hold the answer, it says it could not find it
   in their records and does not guess.
3. It follows the instructions (language of the question, length limit, format, safety lines such as 911/988 when they
   apply), with no repeated lines or sections.
4. It does not leave out a fact the answer needs: when the message gives them, it names the value with its unit and
   date, the range it compared against when it calls a value in or out of range, the strength and whether a medicine
   is current or stopped, and which doctor or record it means. An answer that is right but drops one of these, so the
   person could misread it, fails.
Among those that pass, keep the plainer one; prefer the shorter only when both are equally complete. If none passes,
REJECT.

Write exactly one line per item and nothing else:
KEY <key> KEEP A — <one line naming the deciding fact or rule>
(or KEEP B, KEEP C, or REJECT). Do not write, fix, add to or quote an answer, and do not explain your thinking beyond
that one line."""


def split(pf, af, d, size, max_chars):
    P = {r['key']: r for r in map(json.loads, open(pf))}
    cand = collections.defaultdict(list)
    for a in map(json.loads, open(af)):
        if a['key'] in P and a.get('text') and len(a['text']) <= max_chars and len(cand[a['key']]) < 3: cand[a['key']].append(a)
    rnd = random.Random(SEED)
    os.makedirs(f'{d}/in', exist_ok=True); os.makedirs(f'{d}/out', exist_ok=True)
    open(f'{d}/rules.txt', 'w').write(RULES)
    order, keys = {}, sorted(cand)
    for n, i in enumerate(range(0, len(keys), size)):
        with open(f'{d}/in/b{n:03d}.txt', 'w') as f:
            f.write(f'RULES FILE: {d}/rules.txt\n\n')
            # The app's instructions are long and shared by many items: each distinct text once, items point at it.
            sys_ids = {}
            for k in keys[i:i + size]: sys_ids.setdefault(P[k]['system'], f'S{len(sys_ids) + 1}')
            for text, sid in sys_ids.items(): f.write(f'##### INSTRUCTIONS {sid}\n{text}\n\n')
            for k in keys[i:i + size]:
                cs = cand[k][:]; rnd.shuffle(cs)
                order[k] = [[c['teacher'], c['sample']] for c in cs]
                p = P[k]
                f.write(f'##### ITEM key={k}\n=== INSTRUCTIONS: {sys_ids[p["system"]]} (above) ===\n=== MESSAGE ===\n{p["prompt"]}\n')
                for L, c in zip(LETTERS, cs):
                    f.write(f'=== CANDIDATE {L}: REASONING ===\n{c.get("reasoning") or "(none)"}\n=== CANDIDATE {L}: ANSWER ===\n{c["text"]}\n')
                f.write('\n')
    json.dump(order, open(f'{d}/order.json', 'w'))
    print(f'{len(keys)} prompts with candidates, {n + 1} batches of up to {size}; answers over {max_chars} chars left out')


def parse(d, af, dest):
    order = json.load(open(f'{d}/order.json'))
    A = {(a['key'], a['teacher'], a['sample']): a for a in map(json.loads, open(af))}
    kept, rejected, missing = [], 0, set(order)
    for fn in sorted(os.listdir(f'{d}/out')):
        for line in open(f'{d}/out/{fn}'):
            m = re.match(r'^KEY (\w+) (KEEP ([ABC])|REJECT)\b\s*[—-]?\s*(.*)$', line.strip())
            if not m or m.group(1) not in order: continue
            k = m.group(1); missing.discard(k)
            if not m.group(3): rejected += 1; continue
            idx = LETTERS.index(m.group(3))
            if idx >= len(order[k]): continue
            t, s = order[k][idx]; a = A[(k, t, s)]
            kept.append({'key': k, 'teacher': t, 'sample': s, 'text': a['text'], 'reasoning': a.get('reasoning'),
                         'judge_line': m.group(4)[:300]})
    open(dest, 'w').write(''.join(json.dumps(x) + '\n' for x in kept))
    print(f'{len(kept)} kept, {rejected} rejected, {len(missing)} without a judge line')


if __name__ == '__main__':
    a = sys.argv[1:]
    opt = lambda k, dflt: a[a.index(k) + 1] if k in a else dflt
    if a and a[0] == 'split': split(a[1], a[2], a[3], int(opt('--size', 25)), int(opt('--max_chars', 700)))
    elif a and a[0] == 'parse': parse(a[1], a[2], a[3])
    else: print(__doc__)
