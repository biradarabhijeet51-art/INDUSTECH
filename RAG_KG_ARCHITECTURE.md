# IndusConnect — RAG & Knowledge Graph Architecture

> **Module:** `indusconnect/`  
> **Purpose:** Intelligent job retrieval for Pune MIDC industrial zones using a hybrid KG-first + FAISS semantic search pipeline.

---

## Table of Contents

1. [High-Level Overview](#1-high-level-overview)
2. [System Components](#2-system-components)
3. [Knowledge Graph (Neo4j)](#3-knowledge-graph-neo4j)
4. [RAG Pipeline — MIDC Company Index](#4-rag-pipeline--midc-company-index)
5. [Job Ingestion Pipeline](#5-job-ingestion-pipeline)
6. [Embedding Layer](#6-embedding-layer)
7. [Retrieval Pipeline (KG-First + FAISS)](#7-retrieval-pipeline-kg-first--faiss)
8. [Data Flow Diagrams](#8-data-flow-diagrams)
9. [Key Files Reference](#9-key-files-reference)
10. [Environment Variables](#10-environment-variables)

---

## 1. High-Level Overview

IndusConnect uses a **two-layer hybrid intelligence** system:

| Layer | Technology | Purpose |
|---|---|---|
| **Knowledge Graph (KG)** | Neo4j (Bolt) | Structured company–zone–industry relationships |
| **Vector Index (RAG)** | FAISS `IndexFlatIP` | Semantic similarity search over job/company text |

The key design principle is **KG-first pre-filtering**: instead of doing a full vector search and post-filtering results, the system first uses the KG (or alias matching) to narrow the candidate set to a specific MIDC zone, then runs FAISS semantic search only over that subset. This gives **precision** (zone-correct results) without sacrificing **recall** (semantic relevance).

There are actually **two independent RAG indexes** in the project:

1. **Static MIDC Company RAG** (`midc_index.faiss` + `midc_docs.json`) — built once from the Pune MIDC Excel dataset, used for company discovery queries.
2. **Live Job RAG** (in-memory FAISS, rebuilt daily) — built from Adzuna job listings stored in the SQLite/PostgreSQL DB, used for job search queries.

---

## 2. System Components

```
indusconnect/
├── adzuna.py          ← Adzuna API client + normalization
├── cleaning.py        ← Job description cleaner
├── embedding.py       ← Shared SentenceTransformer embedding model
├── ingestion.py       ← End-to-end ingestion pipeline orchestrator
├── kg_resolver.py     ← Neo4j zone/industry resolution + alias matching
├── models_ic.py       ← SQLAlchemy AdzunaJob model (embedding as blob)
├── retrieval.py       ← KG-first + FAISS search pipeline
└── scheduler.py       ← APScheduler daily ingestion trigger

build_rag_index.py     ← One-shot script: build midc_index.faiss
load_knowledge_graph.py← One-shot script: populate Neo4j from Excel
run_ingestion.py       ← CLI entry point for ingestion pipeline
verify_rag_kg.py       ← Diagnostic / health-check script
```

---

## 3. Knowledge Graph (Neo4j)

### 3.1 Graph Schema

```
(Company)-[:LOCATED_IN]→(MIDCZone)
(Company)-[:BELONGS_TO]→(Industry)
(Industry)-[:CONCENTRATED_IN {count, percentage}]→(MIDCZone)
```

### 3.2 Node Types

| Node | Key Properties |
|---|---|
| `Company` | `name`, `address`, `business_type`, `lat`, `lng`, `rating`, `total_reviews`, `website`, `phone` |
| `MIDCZone` | `name`, `lat`, `lng`, `company_count`, `dominant_industry` |
| `Industry` | `name`, `total_companies` |

### 3.3 Canonical MIDC Zones

```
Chakan | Bhosari | Ranjangaon | Hinjewadi | Pirangut
Talawade | Shirwal | Pimpri | Hadapsar | Sanaswadi
Talegaon | Khed
```

### 3.4 How the KG is Built

Script: `load_knowledge_graph.py`

**Steps:**
1. Connect to Neo4j (`NEO4J_URI`, `NEO4J_PASSWORD`)
2. Clear all existing `Company`, `MIDCZone`, `Industry` nodes
3. Read `Pune_MIDC_Companies_FINAL.xlsx`
4. Create **MIDCZone** nodes (one per unique `midc_area`, with averaged lat/lng)
5. Create **Industry** nodes (one per unique `industry_label`)
6. Create **Company** nodes in batches of 500 with `LOCATED_IN` and `BELONGS_TO` relationships
7. Create `CONCENTRATED_IN` relationships between Industry and MIDCZone (with count + percentage)
8. Create Neo4j indexes on `Company.name`, `MIDCZone.name`, `Industry.name`

```bash
python load_knowledge_graph.py
```

### 3.5 Zone Resolution Logic (`kg_resolver.py`)

When a job is ingested, `resolve_job_zone()` determines its MIDC zone in **priority order**:

```
1. Exact company name match in Neo4j  →  zone + industry
      ↓ (if no match)
2. Fuzzy CONTAINS match in Neo4j      →  zone + industry
      ↓ (if no match)
3. Location text alias matching       →  zone only
      ↓ (if no match)
4. Job description scan (first 500 chars) →  zone only
      ↓ (if no match)
5. Return (None, None) — never fabricate a zone
```

**Cypher queries used:**

```cypher
-- Exact match
MATCH (c:Company)-[:LOCATED_IN]->(z:MIDCZone)
OPTIONAL MATCH (c)-[:BELONGS_TO]->(i:Industry)
WHERE toLower(c.name) = toLower($name)
RETURN z.name AS zone, i.name AS industry LIMIT 1

-- Fuzzy CONTAINS match
MATCH (c:Company)-[:LOCATED_IN]->(z:MIDCZone)
OPTIONAL MATCH (c)-[:BELONGS_TO]->(i:Industry)
WHERE toLower(c.name) CONTAINS toLower($name)
RETURN z.name AS zone, i.name AS industry LIMIT 1
```

### 3.6 Zone Alias Map

The alias map handles common text variants and abbreviations:

```python
"chakan midc"          → "Chakan"
"rajiv gandhi it park" → "Hinjewadi"
"pcmc"                 → "Pimpri"
"talegaon dabhade"     → "Talegaon"
"rajgurunagar"         → "Khed"
# ... (30+ aliases total)
```

Aliases are sorted by length (longest first) to ensure greedy matching — e.g., `"chakan industrial area"` matches before `"chakan"`.

---

## 4. RAG Pipeline — MIDC Company Index

> This is the **static** FAISS index used for answering company-level queries  
> (e.g., "Find automotive companies in Chakan").

### 4.1 Index Construction

Script: `build_rag_index.py`

**Steps:**
1. Read `Pune_MIDC_Companies_FINAL.xlsx`
2. For each company, build a natural-language document string:
   ```
   "XYZ Ltd is a Automotive company of type Manufacturer located in Chakan 
    MIDC area in Pune, Maharashtra. Their address is ... Google rating: 4.2 
    out of 5 based on 312 reviews. Website: ... Phone: ..."
   ```
3. Embed all documents using `all-MiniLM-L6-v2` (batch size 256)
4. L2-normalize embeddings so inner product = cosine similarity
5. Build `faiss.IndexFlatIP` (384 dimensions)
6. Save:
   - `midc_index.faiss` — the FAISS binary index (~8.8 MB)
   - `midc_docs.json` — document metadata for result reconstruction (~4.8 MB)
   - `sector_zone_map.json` — top-3 zones per industry with coordinates

```bash
python build_rag_index.py
```

### 4.2 Index Specs

| Property | Value |
|---|---|
| Model | `sentence-transformers/all-MiniLM-L6-v2` |
| Dimensions | 384 |
| Index type | `IndexFlatIP` (exact search, cosine similarity) |
| Normalization | L2 (so IP ≡ cosine) |
| Index size | ~8.8 MB |
| Document store | `midc_docs.json` |

---

## 5. Job Ingestion Pipeline

> This runs **daily** (via APScheduler) and keeps the live job vector index fresh.

Script: `indusconnect/ingestion.py`

### 5.1 Pipeline Steps

```
Step 1  │ Fetch from Adzuna API
        │   → 12 search terms × up to 5 pages × 50 results = up to 3,000 raw jobs
        │   → Deduplicated by Adzuna job ID
        ↓
Step 2  │ Normalize (adzuna.py: normalize_job)
        │   → Extract title, company, location, salary, category, redirect URL
        │   → Preserve raw JSON for auditing
        ↓
Step 3  │ Clean Descriptions (cleaning.py: clean_job_description)
        │   → Strip HTML tags + unescape entities
        │   → Remove: emails, phone numbers, URLs, apply CTAs, EEO disclaimers
        │   → Normalize whitespace
        ↓
Step 4  │ KG Zone Resolution (kg_resolver.py: resolve_job_zone)
        │   → Assign midc_zone + industry via Neo4j lookup + alias fallback
        ↓
Step 5  │ Build Embedding Text (cleaning.py: build_embedding_text)
        │   → "Title: ...\nCompany: ...\nDescription: ...[500 chars]\n
        │      Industry: ...\nLocation: ... MIDC\nContract: ..."
        ↓
Step 6  │ Batch Embed (embedding.py: embed_texts)
        │   → SentenceTransformer, batch_size=64, L2-normalized
        ↓
Step 7  │ DB Upsert (SQLAlchemy: AdzunaJob)
        │   → Create new / Update existing (by source_job_id)
        │   → Embedding stored as binary blob (float32 bytes)
        ↓
Step 8  │ Stale Job Deactivation
        │   → Jobs not seen in last 48 hours → active=False
        ↓
Step 9  │ Rebuild FAISS Index (retrieval.py: build_faiss_index)
        │   → Load all active jobs with embeddings from DB
        │   → Build fresh IndexFlatIP in memory
```

### 5.2 Search Terms Used (Adzuna)

```python
"manufacturing pune", "production engineer pune", "mechanical engineer pune",
"electrical engineer pune", "quality engineer pune", "cnc operator pune",
"welding pune", "fabrication pune", "chemical engineer pune",
"logistics pune", "industrial pune", "midc pune"
```

### 5.3 Stale Job Policy

- A job is considered **stale** if `last_seen_at < NOW - 48 hours`
- Stale jobs are set `active=False` and excluded from the FAISS index
- They remain in the DB for audit purposes

---

## 6. Embedding Layer

Module: `indusconnect/embedding.py`

### 6.1 Model

| Property | Value |
|---|---|
| Model | `sentence-transformers/all-MiniLM-L6-v2` |
| Dimensions | 384 |
| Singleton | Yes — loaded once, reused for all embed calls |
| Fallback | `DummyModel` returns zero vectors on OOM/load failure |

### 6.2 Key Functions

| Function | Description |
|---|---|
| `get_model()` | Lazy-loads the SentenceTransformer singleton |
| `embed_texts(texts, batch_size=64)` | Embeds a list of strings → L2-normalized float32 ndarray |
| `embed_single(text)` | Embeds one string → shape `(1, 384)` or `None` |
| `cosine_similarity(a, b)` | Dot product of two normalized vectors (= cosine sim) |

### 6.3 Why `IndexFlatIP`?

Embeddings are **L2-normalized** before indexing. This means:

```
cosine_similarity(a, b) = dot(a, b)   [when ||a|| = ||b|| = 1]
```

So FAISS `IndexFlatIP` (Inner Product) directly computes cosine similarity without needing `IndexFlatL2` + post-normalization. This is more efficient and semantically correct.

---

## 7. Retrieval Pipeline (KG-First + FAISS)

Module: `indusconnect/retrieval.py`

### 7.1 FAISS Index (In-Memory Singleton)

```python
_faiss_index    # IndexFlatIP, rebuilt at startup + after each ingestion
_job_id_mapping # List[int] — index position → AdzunaJob.id
```

Built by `build_faiss_index()`:
- Loads all `AdzunaJob` records where `active=True` and embedding is not null
- Validates embedding shape == `(384,)`
- Stacks into a float32 matrix, adds to `IndexFlatIP`

### 7.2 `search_jobs()` — The Main Query Function

```python
search_jobs(query_text, neo4j_driver=None, top_k=10, threshold=0.25)
→ (List[Dict], Optional[str])  # (results, detected_zone)
```

#### Route A — Zone Detected (KG Pre-filter)

```
User Query: "CNC operator in Chakan"
    ↓
detect_zone_from_text("CNC operator in Chakan") → "Chakan"
    ↓
DB Query: AdzunaJob WHERE active=True AND midc_zone="Chakan"
    ↓
Build TEMPORARY IndexFlatIP from only those candidates
    ↓
FAISS search → top_k results with score ≥ threshold
    ↓
Return zone-filtered, semantically ranked results
```

#### Route B — No Zone (Global Search)

```
User Query: "quality engineer"
    ↓
detect_zone_from_text("quality engineer") → None
    ↓
Search global _faiss_index (all active jobs)
    ↓
Look up AdzunaJob by _job_id_mapping[idx]
    ↓
Return globally ranked results (score ≥ threshold)
```

### 7.3 Similarity Threshold

Default threshold: **0.25** (cosine similarity).  
Jobs below this score are excluded from results entirely, preventing irrelevant matches from appearing.

### 7.4 Why True Pre-Filtering (Not Post-Filtering)?

Post-filtering (search globally, then filter by zone) wastes compute and can miss relevant zone-specific results if they don't rank in the global top-K.

**True pre-filtering** builds a local, temporary FAISS index *only* for zone-candidate jobs, ensuring:
- All top-K slots are filled by zone-relevant candidates
- Semantic ranking is applied fairly within the constrained set

---

## 8. Data Flow Diagrams

### 8.1 Ingestion Flow

```
Adzuna API
    │  (12 search terms, paginated, deduplicated)
    ▼
normalize_job()          ← adzuna.py
    │
    ▼
clean_job_description()  ← cleaning.py
    │
    ▼
resolve_job_zone()       ← kg_resolver.py
    │  Neo4j lookup → alias fallback
    ▼
build_embedding_text()   ← cleaning.py
    │
    ▼
embed_texts()            ← embedding.py (all-MiniLM-L6-v2)
    │  batch_size=64, L2-normalized
    ▼
AdzunaJob DB Upsert      ← SQLAlchemy
    │  embedding stored as binary blob
    ▼
build_faiss_index()      ← retrieval.py
    │  in-memory IndexFlatIP rebuilt
    ▼
Ready for Search
```

### 8.2 Search Flow

```
User Query Text
    │
    ▼
embed_single()               ← embedding.py
    │  query vector: (1, 384)
    ▼
detect_zone_from_text()      ← kg_resolver.py
    │
    ├── Zone found ──────────────────────────────────────────────┐
    │                                                             │
    │   AdzunaJob.query(active=True, midc_zone=detected_zone)    │
    │   → temp IndexFlatIP (zone-only candidates)                │
    │   → FAISS search top_k                                      │
    │   → filter by threshold                                     │
    │   → return results + zone_name                             │
    │                                                             │
    └── No Zone ──────────────────────────────────────────────────┘
        │
        _faiss_index.search(query_vec, top_k)
        → look up AdzunaJob by _job_id_mapping
        → filter by threshold + active
        → return results, zone=None
```

### 8.3 Knowledge Graph Build Flow

```
Pune_MIDC_Companies_FINAL.xlsx
    │
    ▼
load_knowledge_graph.py
    │
    ├── MIDCZone nodes (12 zones, with avg lat/lng)
    ├── Industry nodes (N unique industries)
    ├── Company nodes (batches of 500)
    │   ├── -[:LOCATED_IN]→ MIDCZone
    │   └── -[:BELONGS_TO]→ Industry
    └── Industry -[:CONCENTRATED_IN {count, pct}]→ MIDCZone

Neo4j Indexes:
    Company(name), MIDCZone(name), Industry(name)
```

---

## 9. Key Files Reference

| File | Role |
|---|---|
| `indusconnect/adzuna.py` | Adzuna API client, pagination, normalization |
| `indusconnect/cleaning.py` | HTML stripping, boilerplate removal, embedding text builder |
| `indusconnect/embedding.py` | Singleton SentenceTransformer, L2-normalization |
| `indusconnect/ingestion.py` | Full ingestion orchestrator (9-step pipeline) |
| `indusconnect/kg_resolver.py` | Neo4j zone resolution + alias map |
| `indusconnect/models_ic.py` | `AdzunaJob` SQLAlchemy model (embedding as blob) |
| `indusconnect/retrieval.py` | KG-first + FAISS job search pipeline |
| `indusconnect/scheduler.py` | APScheduler daily ingestion trigger |
| `build_rag_index.py` | One-shot script: build static MIDC company FAISS index |
| `load_knowledge_graph.py` | One-shot script: populate Neo4j from Excel |
| `run_ingestion.py` | CLI entry point to run ingestion manually |
| `verify_rag_kg.py` | Health-check / diagnostics |
| `midc_index.faiss` | Static company FAISS index binary (~8.8 MB) |
| `midc_docs.json` | Static company document metadata (~4.8 MB) |
| `sector_zone_map.json` | Industry → top zones mapping |

---

## 10. Environment Variables

| Variable | Default | Description |
|---|---|---|
| `NEO4J_URI` | `bolt://localhost:7687` | Neo4j connection URI |
| `NEO4J_PASSWORD` | — | Neo4j password |
| `ADZUNA_APP_ID` | — | Adzuna API App ID |
| `ADZUNA_APP_KEY` | — | Adzuna API App Key |
| `ADZUNA_COUNTRY` | `in` | Adzuna country code (India) |
| `ADZUNA_RESULTS_PER_PAGE` | `50` | Results per API page |
| `ADZUNA_MAX_PAGES` | `5` | Max pages per search term |
| `EMBEDDING_MODEL` | `sentence-transformers/all-MiniLM-L6-v2` | HuggingFace model name |

---

## Quick Start

```bash
# 1. Build the static MIDC company RAG index (one-time)
python build_rag_index.py

# 2. Load the Knowledge Graph into Neo4j (one-time)
python load_knowledge_graph.py

# 3. Run a manual ingestion cycle
python run_ingestion.py

# 4. Verify the system is healthy
python verify_rag_kg.py

# 5. Start the Flask app (ingestion runs daily via scheduler)
python app.py
```
