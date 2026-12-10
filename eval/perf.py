#!/usr/bin/env python3
"""Нагрузочная проверка NFR-04/05/06 на отдельной БД versadoc_perf.
Наполнение выполняется SQL-скриптом: 1000 документов × 10 версий, 20000 фрагментов со случайными векторами.
Запуск: python3 eval/perf.py BASE_URL   (сервер должен работать с БД versadoc_perf; администратор anna@example.org)"""
import urllib.parse, json, sys, time, subprocess, threading, urllib.request, random, statistics, os

base = sys.argv[1].rstrip("/") + "/api/v1"
PW = "VersaDoc-2026"
DOCS, VERS, CHUNKS = 1000, 10, int(os.environ.get("PERF_CHUNKS", "20000"))

def call(method, path, body=None, token=None):
    req = urllib.request.Request(base + path, method=method, data=None if body is None else json.dumps(body).encode(),
                                 headers={"Content-Type": "application/json", **({"Authorization": "Bearer " + token} if token else {})})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read() or b"null")

def psql(sql):
    return subprocess.run(["su", "postgres", "-c", "psql -q -t -A -d versadoc_perf"], input=sql, capture_output=True, text=True, check=True).stdout.strip()

admin = call("POST", "/auth/login", {"email": "anna@example.org", "password": PW})["accessToken"]
ws = call("POST", "/admin/workspaces", {"name": "Нагрузочное пространство"}, admin)["workspaceId"]
uid = call("POST", "/admin/users", {"email": "load@example.org", "fullName": "Нагрузка", "password": PW}, admin)["userId"]
call("PUT", f"/admin/workspaces/{ws}/members/{uid}", {"roles": ["reader", "author"]}, admin)
owner = int(psql("SELECT user_id FROM users WHERE email='anna@example.org'"))

t0 = time.time()
psql(f"""
INSERT INTO documents (workspace_id, type_id, owner_id, title)
SELECT {ws}, 1 + g % 3, {owner}, 'Документ № ' || g || ' (' || (ARRAY['отпуск','командировка','резервное копирование','пароли','оборудование'])[1 + g % 5] || ')' FROM generate_series(1, {DOCS}) g;
INSERT INTO document_versions (document_id, version_major, version_minor, author_id, content_text, content_hash, status, published_at, replaced_at, change_note)
SELECT d.document_id, v, 0, {owner}, t.txt, encode(sha256(convert_to(t.txt, 'UTF8')), 'hex'),
       CASE WHEN v = {VERS} THEN 'PUBLISHED' ELSE 'REPLACED' END,
       now() - make_interval(days => {VERS} + 1 - v), CASE WHEN v = {VERS} THEN NULL ELSE now() - make_interval(days => {VERS} - v) END, 'Версия ' || v
FROM documents d CROSS JOIN generate_series(1, {VERS}) v
CROSS JOIN LATERAL (SELECT '# 1. Раздел' || E'\\n' || repeat('Текст положения документа ' || d.document_id || ' версии ' || v || '. ', 60) AS txt) t
WHERE d.workspace_id = {ws};
CREATE TEMP TABLE rv AS SELECT g AS n, (SELECT array_agg(random()::real) FROM generate_series(1, 1024)) AS a FROM generate_series(1, 200) g;
INSERT INTO chunks (version_id, ordinal, section_title, chunk_text, embedding)
SELECT v.version_id, k, '1. Раздел', 'Фрагмент ' || v.version_id || '-' || k, (SELECT a FROM rv WHERE n = 1 + ((v.version_id * 7 + k) % 200))::vector
FROM document_versions v CROSS JOIN generate_series(1, 2) k
ORDER BY v.version_id LIMIT {CHUNKS};
ANALYZE;
""")
nv = psql("SELECT count(*) FROM document_versions"); nd = psql("SELECT count(*) FROM documents"); nc = psql("SELECT count(*) FROM chunks")
print(f"Наполнение за {time.time()-t0:.0f} с: документов {nd}, версий {nv}, фрагментов {nc}")

tok = call("POST", "/auth/login", {"email": "load@example.org", "password": PW})["accessToken"]
ids = [int(x) for x in psql(f"SELECT document_id FROM documents WHERE workspace_id={ws}").split()]
pairs = [tuple(map(int, l.split("|"))) for l in psql(f"SELECT a.version_id, b.version_id FROM document_versions a JOIN document_versions b ON a.document_id=b.document_id AND b.version_major=a.version_major+1 JOIN documents d ON d.document_id=a.document_id WHERE d.workspace_id={ws} AND a.version_major=3 LIMIT 500").splitlines()]
vids = [int(x) for x in psql(f"SELECT version_id FROM document_versions v JOIN documents d USING(document_id) WHERE d.workspace_id={ws} AND version_major=3 LIMIT 1000").split()]

def timed(fn):
    t = time.perf_counter(); fn(); return time.perf_counter() - t

def pct(xs, p):
    xs = sorted(xs); return xs[min(len(xs) - 1, int(round(p * len(xs) + 0.5)) - 1)]

ops = {
    "список документов (страница 20)": lambda: call("GET", f"/documents?page={random.randint(0, 49)}&size=20", None, tok),
    "список документов с поиском": lambda: call("GET", "/documents?q=" + urllib.parse.quote(random.choice(["отпуск", "пароли", "оборудование", "Документ № 5"])), None, tok),
    "список документов «на дату»": lambda: call("GET", "/documents?asOf=" + time.strftime("%Y-%m-%d", time.gmtime(time.time() - 5 * 86400)), None, tok),
    "карточка документа": lambda: call("GET", f"/documents/{random.choice(ids)}", None, tok),
    "список версий документа": lambda: call("GET", f"/documents/{random.choice(ids)}/versions", None, tok),
    "открытие версии": lambda: call("GET", f"/versions/{random.choice(vids)}", None, tok),
    "сравнение двух версий": lambda: (lambda d: call("GET", f"/versions/{d[0]}/diff/{d[1]}", None, tok))(random.choice(pairs)),
}
res = {}
for name, fn in ops.items():
    xs = [timed(fn) for _ in range(150)]
    res[name] = {"n": len(xs), "p50": round(pct(xs, .5), 3), "p95": round(pct(xs, .95), 3), "max": round(max(xs), 3)}
    print(f"{name:36s} p50 {res[name]['p50']*1000:6.0f} мс  p95 {res[name]['p95']*1000:6.0f} мс  max {res[name]['max']*1000:6.0f} мс")

# одновременная работа 50 пользователей
lat = []; errs = [0]; lock = threading.Lock()
def user():
    for _ in range(20):
        fn = random.choice(list(ops.values()))
        try:
            d = timed(fn)
            with lock: lat.append(d)
        except Exception:
            with lock: errs[0] += 1
t0 = time.time(); th = [threading.Thread(target=user) for _ in range(50)]
[t.start() for t in th]; [t.join() for t in th]
res["50 одновременных пользователей"] = {"n": len(lat), "errors": errs[0], "p50": round(pct(lat, .5), 3), "p95": round(pct(lat, .95), 3), "max": round(max(lat), 3), "seconds": round(time.time() - t0, 1)}
r = res["50 одновременных пользователей"]
print(f"50 одновременных: запросов {r['n']}, ошибок {r['errors']}, p50 {r['p50']*1000:.0f} мс, p95 {r['p95']*1000:.0f} мс, max {r['max']*1000:.0f} мс")

# ассистент: поиск по индексу
qs = ["За сколько дней нужно подать заявление на отпуск?", "Как часто меняется пароль?", "Какой срок хранения резервных копий?", "Когда возвращается оборудование?"]
xs = [timed(lambda: call("POST", "/assistant/questions", {"question": random.choice(qs)}, tok)) for _ in range(100)]
res["ассистент (поиск + имитатор модели)"] = {"n": len(xs), "p50": round(pct(xs, .5), 3), "p90": round(pct(xs, .9), 3), "p95": round(pct(xs, .95), 3), "max": round(max(xs), 3)}
r = res["ассистент (поиск + имитатор модели)"]
print(f"ассистент: p50 {r['p50']*1000:.0f} мс, p90 {r['p90']*1000:.0f} мс, p95 {r['p95']*1000:.0f} мс")
vec = "[" + ",".join(f"{random.random():.4f}" for _ in range(1024)) + "]"
ex = psql("EXPLAIN (ANALYZE, FORMAT TEXT) SELECT c.chunk_id, 1 - (c.embedding <=> '" + vec + "'::vector) FROM chunks c JOIN document_versions v ON v.version_id = c.version_id WHERE v.status = 'PUBLISHED' ORDER BY c.embedding <=> '" + vec + "'::vector LIMIT 5;")
print([l for l in ex.splitlines() if "Execution Time" in l or "Index Scan" in l or "Seq Scan" in l][:4])
res["_data"] = {"documents": int(nd), "versions": int(nv), "chunks": int(nc)}
json.dump(res, open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "perf-results.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
