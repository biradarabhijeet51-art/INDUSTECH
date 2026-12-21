# `indusconnect` — Package Reference

> Smart Job Matching for Pune MIDC Industrial Workers.  
> Hybrid **Knowledge Graph (Neo4j) + Vector Search (FAISS)** pipeline.

---

## Package Structure

```
indusconnect/
├── __init__.py       — Package marker
├── adzuna.py         — Adzuna API client + job normalization
├── cleaning.py       — Description cleaner + embedding text builder
├── embedding.py      — Shared SentenceTransformer model singleton
├── ingestion.py      — End-to-end ingestion pipeline orchestrator
├── kg_resolver.py    — Neo4j zone/industry resolver + alias map
├── models_ic.py      — AdzunaJob SQLAlchemy model
├── retrieval.py      — KG-first + FAISS job search pipeline
└── scheduler.py      — APScheduler 24-hour ingestion trigger
```

---

## Module Reference

---

### `adzuna.py` — Adzuna API Client

Fetches live job listings from the [Adzuna India Jobs API](https://developer.adzuna.com/) and normalises them into a canonical dict format.

#### Class: `AdzunaClient`

```python
from indusconnect.adzuna import AdzunaClient

client = AdzunaClient()
```

| Constructor Arg | Default | Description |
|---|---|---|
| `app_id` | `$ADZUNA_APP_ID` | Adzuna application ID |
| `app_key` | `$ADZUNA_APP_KEY` | Adzuna application key |
| `country` | `in` | Country code |
| `results_per_page` | `50` | Page size |
| `max_pages` | `5` | Max pages per term |
| `timeout` | `15` | HTTP timeout (seconds) |
| `max_retries` | `3` | Retries with exponential backoff |

**Key methods:**

| Method | Returns | Description |
|---|---|---|
| `iter_jobs(what, where="Pune")` | `Iterator[dict]` | Yields raw Adzuna dicts, paginated |
| `fetch_all_terms(search_terms, where)` | `List[dict]` | Fetches 12 MIDC search terms, deduplicates by job ID |

**Default search terms:**
```python
"manufacturing pune", "production engineer pune", "mechanical engineer pune",
"electrical engineer pune", "quality engineer pune", "cnc operator pune",
"welding pune", "fabrication pune", "chemical engineer pune",
"logistics pune", "industrial pune", "midc pune"
```

#### Function: `normalize_job(raw: dict) → dict`

Converts a raw Adzuna API result into a canonical job dict. All fields handled defensively — no field is assumed to exist.

**Output fields:**
```
source, source_job_id, title, description, company_name,
location_display, location_area, latitude, longitude,
category_label, category_tag, contract_type, contract_time,
salary_min, salary_max, salary_is_predicted,
created_at, redirect_url, raw_source_data,
midc_zone (→ None, filled by kg_resolver),
industry   (→ None, filled by kg_resolver)
```

---

### `cleaning.py` — Description Cleaner

Removes noise from raw job descriptions and builds the text string used for semantic embedding.

#### `clean_job_description(description: str) → str`

Three-step cleaning pipeline:

1. **Strip HTML** — removes tags, unescapes entities (`&amp;` → `&`)
2. **Remove boilerplate** — emails, phone numbers, URLs, apply CTAs, EEO disclaimers, walk-in notices, Naukri/Indeed footer artefacts
3. **Normalize whitespace** — collapse spaces/newlines, strip edges

**Preserves:** skills, experience requirements, responsibilities, location mentions, company context.

#### `build_embedding_text(job: dict) → str`

Constructs the text string that gets embedded for a job. Uses only semantically meaningful fields:

```
Title: Senior CNC Operator
Company: Bharat Forge Ltd
Description: Responsible for operating CNC lathe machines... [first 500 chars]
Industry: Automotive
Location: Chakan MIDC
Contract: full_time
```

Does **not** embed: salary, source IDs, redirect URLs, timestamps.

---

### `embedding.py` — Embedding Model

Singleton wrapper around `sentence-transformers/all-MiniLM-L6-v2`. The **same model instance** is used for jobs, worker profiles, and search queries — ensuring all vectors live in the same embedding space.

#### Model Specs

| Property | Value |
|---|---|
| Model | `all-MiniLM-L6-v2` |
| Dimensions | 384 |
| Normalization | L2 (inner product = cosine similarity) |
| Singleton | Yes — loaded once per process |
| OOM Fallback | `DummyModel` (zero vectors) — pipeline continues |

#### Public API

```python
from indusconnect.embedding import embed_texts, embed_single, cosine_similarity

# Batch embedding
vecs = embed_texts(["CNC operator", "welding inspector"])  # → (2, 384) float32

# Single query embedding
vec = embed_single("quality engineer in Chakan")  # → (1, 384) or None

# Cosine similarity (both vectors must be L2-normalized)
score = cosine_similarity(vec_a, vec_b)  # → float in [-1, 1]
```

> **Why `IndexFlatIP`?**  
> Embeddings are L2-normalized before storage, so `dot(a, b) == cosine_sim(a, b)`.  
> FAISS `IndexFlatIP` computes this directly — no post-normalization needed.

---

### `kg_resolver.py` — Knowledge Graph Zone Resolver

Resolves a job's **MIDC zone** and **industry** using Neo4j, with graceful text-alias fallbacks when Neo4j is unavailable or returns no match.

#### Graph Schema Used

```cypher
(Company)-[:LOCATED_IN]->(MIDCZone)
(Company)-[:BELONGS_TO]->(Industry)
```

#### `resolve_job_zone(neo4j_driver, company_name, location_display, location_area, description) → (zone, industry)`

Resolution priority:

```
1. Exact company name match in Neo4j     →  zone + industry
2. Fuzzy CONTAINS match in Neo4j         →  zone + industry
3. Location text alias matching           →  zone only
4. Job description scan (first 500 chars) →  zone only
5. (None, None) — never fabricate
```

#### `detect_zone_from_text(text: str) → Optional[str]`

Scans any text string for known zone aliases (30+ entries, matched longest-first):

```python
detect_zone_from_text("job in chakan midc")   # → "Chakan"
detect_zone_from_text("rajiv gandhi it park") # → "Hinjewadi"
detect_zone_from_text("pcmc area")            # → "Pimpri"
detect_zone_from_text("rajgurunagar")         # → "Khed"
```

#### `get_jobs_in_zone(neo4j_driver, zone_name) → list[str]`

Validates a zone name against Neo4j and returns its canonical name. Used during retrieval to confirm a zone exists before pre-filtering.

#### Canonical MIDC Zones

```
Chakan | Bhosari | Ranjangaon | Hinjewadi | Pirangut
Talawade | Shirwal | Pimpri | Hadapsar | Sanaswadi
Talegaon | Khed
```

---

### `models_ic.py` — Database Model

SQLAlchemy model for Adzuna job listings. **Additive** — does not modify any existing `models.py` tables.

#### `AdzunaJob` — Table: `adzuna_job`

| Column | Type | Notes |
|---|---|---|
| `id` | Integer PK | Auto-increment |
| `source` | String(32) | Always `"adzuna"` |
| `source_job_id` | String(64) | Adzuna job ID, unique, indexed |
| `title` | String(255) | Job title |
| `description` | Text | Cleaned description |
| `company_name` | String(200) | |
| `location_display` | String(200) | Raw Adzuna location string |
| `location_area` | String(200) | Adzuna area array joined |
| `latitude` / `longitude` | Float | GPS coordinates |
| `midc_zone` | String(80) | KG-assigned zone, indexed |
| `industry` | String(120) | KG-assigned industry |
| `category_label` / `category_tag` | String | Adzuna job category |
| `contract_type` / `contract_time` | String | e.g. `permanent`, `full_time` |
| `salary_min` / `salary_max` | Float | Annual salary range |
| `salary_is_predicted` | Boolean | Adzuna salary prediction flag |
| `created_at` | DateTime | Original Adzuna posting date |
| `ingested_at` | DateTime | When we first stored this job |
| `last_seen_at` | DateTime | Last time Adzuna returned this job |
| `active` | Boolean | `False` if not seen in 48h |
| `redirect_url` | String(1024) | Adzuna application URL |
| `embedding` | LargeBinary | float32 ndarray, 384-dim, as raw bytes |
| `raw_data` | Text | Full Adzuna JSON (audit trail) |

**Key methods:**

```python
job.set_embedding(vec)   # Store numpy float32 array as bytes
job.get_embedding()      # Load back as numpy array, shape (384,)
job.set_raw(data: dict)  # Store raw Adzuna JSON
job.to_dict()            # Serialise to JSON-safe dict for API responses
```

---

### `ingestion.py` — Pipeline Orchestrator

Runs the complete 9-step ingestion cycle. Must be called within a **Flask application context**.

```python
from indusconnect.ingestion import run_ingestion_pipeline

with app.app_context():
    stats = run_ingestion_pipeline(neo4j_driver=driver)
```

#### Pipeline Steps

| Step | Action | Module |
|---|---|---|
| 1 | Fetch all search terms from Adzuna, deduplicate | `adzuna.py` |
| 2 | Normalize raw API dicts | `adzuna.py` |
| 3 | Clean job descriptions | `cleaning.py` |
| 4 | Resolve MIDC zone + industry via KG | `kg_resolver.py` |
| 5 | Build embedding text per job | `cleaning.py` |
| 6 | Batch embed all jobs | `embedding.py` |
| 7 | Upsert to DB (create new / update existing by `source_job_id`) | `models_ic.py` |
| 8 | Deactivate stale jobs (`last_seen_at < NOW - 48h`) | `models_ic.py` |
| 9 | Rebuild in-memory FAISS index | `retrieval.py` |

#### Return Value (`stats` dict)

```python
{
    "jobs_received":          int,
    "jobs_normalized":        int,
    "jobs_cleaned":           int,
    "jobs_zone_tagged":       int,
    "jobs_without_zone":      int,
    "new_jobs":               int,
    "updated_jobs":           int,
    "stale_jobs_deactivated": int,
    "embeddings_generated":   int,
    "vector_index_size":      int,   # active jobs in DB after run
    "status":                 "success" | "error",
    "error":                  str | None,
    "duration_seconds":       float,
}
```

---

### `retrieval.py` — Search Pipeline

Implements the **KG-first + FAISS** job search. Maintains a singleton in-memory FAISS index rebuilt after every ingestion.

#### `build_faiss_index()`

Loads all `AdzunaJob` records where `active=True` and `embedding IS NOT NULL`, validates shape `(384,)`, stacks into a float32 matrix, and builds a fresh `IndexFlatIP`.

> Call this within a Flask app context. Called automatically at app startup and after each ingestion.

#### `search_jobs(query_text, neo4j_driver=None, top_k=10, threshold=0.25)`

```python
results, detected_zone = search_jobs("CNC operator Chakan", top_k=10)
```

**Returns:** `(List[Dict], Optional[str])` — list of `AdzunaJob.to_dict()` results + the detected zone name (or `None`).

**Two routes:**

| Condition | Route | FAISS Index Used |
|---|---|---|
| Zone detected in query | **Pre-filter** | Temporary index built only from zone's jobs |
| No zone detected | **Global search** | Singleton `_faiss_index` (all active jobs) |

**Threshold:** Results with cosine similarity < `0.25` are excluded.

#### Global Index State

```python
_faiss_index    # faiss.IndexFlatIP singleton
_job_id_mapping # List[int] — FAISS row index → AdzunaJob.id
```

---

### `scheduler.py` — Daily Scheduler

APScheduler background job that runs ingestion every 24 hours.

```python
from indusconnect.scheduler import start_scheduler

# Call once at app startup (in app.py)
start_scheduler(app, neo4j_driver)
```

- Uses `BackgroundScheduler` (non-blocking)
- Guarded by `_scheduler_started` flag — safe to call multiple times
- Job ID: `indusconnect_daily_ingestion`
- Trigger: `interval`, `hours=24`

---

## How Modules Connect

```
scheduler.py
    └── calls every 24h ──► ingestion.py
                                ├── adzuna.py        (fetch + normalize)
                                ├── cleaning.py      (clean + embed text)
                                ├── kg_resolver.py   (zone tagging)
                                ├── embedding.py     (batch embed)
                                ├── models_ic.py     (DB upsert)
                                └── retrieval.py     (rebuild FAISS)

app.py (search route)
    └── calls ──────────────► retrieval.py
                                ├── embedding.py     (embed query)
                                ├── kg_resolver.py   (detect zone)
                                └── models_ic.py     (fetch results)
```

---

## Running Manually

```bash
# Trigger one ingestion cycle from the CLI
python run_ingestion.py

# Verify RAG index + KG health
python verify_rag_kg.py
```

---

## Environment Variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `ADZUNA_APP_ID` | ✅ | — | Adzuna API App ID |
| `ADZUNA_APP_KEY` | ✅ | — | Adzuna API App Key |
| `NEO4J_URI` | ⚠️ | `bolt://localhost:7687` | Neo4j URI (optional — alias fallback used if absent) |
| `NEO4J_PASSWORD` | ⚠️ | — | Neo4j password |
| `ADZUNA_COUNTRY` | ❌ | `in` | API country code |
| `ADZUNA_RESULTS_PER_PAGE` | ❌ | `50` | Results per page |
| `ADZUNA_MAX_PAGES` | ❌ | `5` | Max pages per search term |
| `EMBEDDING_MODEL` | ❌ | `sentence-transformers/all-MiniLM-L6-v2` | HuggingFace model |

> ⚠️ Neo4j is **optional** — if unavailable, zone resolution falls back to text alias matching and the pipeline continues normally.
