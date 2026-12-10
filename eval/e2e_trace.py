#!/usr/bin/env python3
"""Сквозная функция: сохранение версии → публикация → индексация → ответ ассистента со ссылкой на новую версию.
Печатает реальные временные метки и записи БД. Запуск: python3 eval/e2e_trace.py [BASE_URL] [DB_NAME]"""
import json, sys, time, subprocess, urllib.request
base = (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8080").rstrip("/") + "/api/v1"
db = sys.argv[2] if len(sys.argv) > 2 else "versadoc_dev"
PW = "VersaDoc-2026"

def call(method, path, body=None, token=None):
    req = urllib.request.Request(base + path, method=method, data=None if body is None else json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json", **({"Authorization": "Bearer " + token} if token else {})})
    t = time.perf_counter()
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read() or b"null"), time.perf_counter() - t

def sql(q):
    return subprocess.run(["su", "postgres", "-c", f"psql -At -F ' | ' -d {db}"], input=q, capture_output=True, text=True, check=True).stdout.strip()

boris = call("POST", "/auth/login", {"email": "boris@example.org", "password": PW})[0]["accessToken"]
vera = call("POST", "/auth/login", {"email": "vera@example.org", "password": PW})[0]["accessToken"]
docs = call("GET", "/documents?q=" + urllib.request.quote("закрытия отчётного периода"), None, boris)[0]["items"]
doc = docs[0]["documentId"]
text = open("eval/corpus/05-zakrytie-perioda.md", encoding="utf-8").read().replace("не позднее пятого рабочего дня", "не позднее четвёртого рабочего дня")
steps = []
saved, dt = call("POST", f"/documents/{doc}/versions", {"kind": "MINOR", "text": text, "changeNote": "Срок закрытия месяца сокращён до четвёртого рабочего дня"}, boris)
vid = saved["version"]["versionId"]; steps.append(("1. Сохранение версии (POST /documents/{id}/versions)", dt, f"версия {saved['version']['number']}, статус {saved['version']['status']}, изменённых разделов: {len(saved['changes'])}"))
t0 = time.perf_counter()
pub, dt = call("POST", f"/versions/{vid}/publish", None, boris); steps.append(("2. Публикация (POST /versions/{id}/publish)", dt, f"статус {pub['status']}, замещена версия: {pub.get('replacedVersion', pub.get('replaced', '—'))}"))
done = None
for _ in range(200):
    r = sql(f"SELECT status, attempts FROM index_jobs WHERE version_id = {vid}")
    if r.startswith("DONE"): done = time.perf_counter() - t0; break
    time.sleep(0.05)
steps.append(("3. Индексация (задание index_jobs → DONE)", done, sql(f"SELECT 'фрагментов ' || count(*) FROM chunks WHERE version_id = {vid}")))
ans, dt = call("POST", "/assistant/questions", {"question": "Не позднее какого рабочего дня закрывается месяц?"}, vera)
steps.append(("4. Вопрос ассистенту (POST /assistant/questions)", dt, f"статус {ans['status']}; источник: {ans['citations'][0]['document']}, версия {ans['citations'][0]['version']}, {ans['citations'][0]['section']}"))
print(json.dumps({"answer": ans["text"], "version": saved["version"]["number"]}, ensure_ascii=False))
for s in steps: print(f"{s[0]:55s} {'' if s[1] is None else format(s[1]*1000,'.0f')+' мс':>9s}  {s[2]}")
print("--- index_jobs:"); print(sql(f"SELECT job_id, status, attempts, created_at::time(0), finished_at::time(0) FROM index_jobs WHERE version_id = {vid}") or sql("SELECT * FROM index_jobs LIMIT 0"))
print("--- версии документа:"); print(sql(f"SELECT version_major||'.'||version_minor, status, to_char(published_at,'HH24:MI:SS') FROM document_versions WHERE document_id = {doc} ORDER BY version_id"))
print("--- audit_log (последние):"); print(sql(f"SELECT action, entity_type, entity_id FROM audit_log ORDER BY log_id DESC LIMIT 5"))
print("--- citations:"); print(sql("SELECT c.rank, round(c.score::numeric, 2), ch.section_title, v.version_major||'.'||v.version_minor FROM citations c JOIN chunks ch ON ch.chunk_id=c.chunk_id JOIN document_versions v ON v.version_id=ch.version_id ORDER BY c.message_id DESC LIMIT 1") )
