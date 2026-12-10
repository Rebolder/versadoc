#!/usr/bin/env python3
"""Прогон контрольного набора вопросов (NFR-03) через REST API ассистента.
Запуск: python3 eval/run_eval.py [BASE_URL] [email] [password]
Критерий: ответ имеет статус ANSWER и среди ссылок есть нужный документ и нужный раздел (номер в названии раздела).
Дополнительно: retrieval hit@K (нужный фрагмент среди найденных) и доля отказов на вопросах вне базы знаний."""
import csv, json, sys, time, urllib.request, os
base = (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8080").rstrip("/") + "/api/v1"
email = sys.argv[2] if len(sys.argv) > 2 else "vera@example.org"
pw = sys.argv[3] if len(sys.argv) > 3 else "VersaDoc-2026"
here = os.path.dirname(os.path.abspath(__file__))

def call(method, path, body=None, token=None):
    req = urllib.request.Request(base + path, method=method, data=None if body is None else json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json", **({"Authorization": "Bearer " + token} if token else {})})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read() or b"null")

tok = call("POST", "/auth/login", {"email": email, "password": pw})["accessToken"]
rows = list(csv.DictReader(open(os.path.join(here, "questions.tsv"), encoding="utf-8"), delimiter="\t"))
ok = hit = answered = 0; times = []; out = []
for r in rows:
    t0 = time.time()
    a = call("POST", "/assistant/questions", {"question": r["question"]}, tok)
    dt = time.time() - t0; times.append(dt)
    cites = a["citations"]
    match = any(c["document"] == r["document"] and (c["section"] or "").startswith(r["section"] + ".") for c in cites)
    if a["status"] == "ANSWER": answered += 1
    good = a["status"] == "ANSWER" and match
    ok += good; hit += match
    out.append((r["id"], r["question"], a["status"], "да" if good else "нет", "; ".join(f'[{c["n"]}] {c["document"]} / {c["section"]}' for c in cites[:3]), f"{dt:.2f}"))
neg = list(csv.DictReader(open(os.path.join(here, "questions-out-of-scope.tsv"), encoding="utf-8"), delimiter="\t"))
refused = 0; nout = []
for r in neg:
    a = call("POST", "/assistant/questions", {"question": r["question"]}, tok)
    refused += a["status"] != "ANSWER"
    nout.append((r["id"], r["question"], a["status"]))
times.sort()
p95 = times[int(0.95 * len(times)) - 1]
summary = {"questions": len(rows), "correctSource": ok, "correctSourcePercent": round(100 * ok / len(rows), 1), "retrievalHit": hit,
           "answered": answered, "outOfScope": len(neg), "refusedOutOfScope": refused, "medianSeconds": round(times[len(times)//2], 3), "p95Seconds": round(p95, 3)}
with open(os.path.join(here, "results.tsv"), "w", encoding="utf-8") as f:
    f.write("id\tquestion\tstatus\tcorrect\ttop_sources\tseconds\n")
    for o in out: f.write("\t".join(o) + "\n")
    f.write("\n# out-of-scope\n")
    for o in nout: f.write("\t".join(o) + "\n")
json.dump(summary, open(os.path.join(here, "summary.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(json.dumps(summary, ensure_ascii=False))
for o in out:
    if o[3] == "нет": print("MISS", o[0], o[1], o[2], o[4])
