# IndusTech (IndusConnect) — An Industrial Ecosystem

**IndusTech** is a web-based industrial ecosystem platform focused on Pune's MIDC industrial zones. It connects industrial companies, suppliers, service providers, and skilled workers in a unified digital environment featuring job matching, B2B trade listings, an interactive industry map, and a hybrid **Knowledge Graph (Neo4j) + Vector Search (FAISS)** retrieval pipeline.

---

## Project Objective

IndusTech brings core industrial workflows into a single platform:
- **Industrial Networking & Discovery** — Company directories and profiles across Pune MIDC zones
- **Smart Workforce Recruitment** — Internal job board plus automated Adzuna job ingestion with KG-first semantic search
- **B2B Trade Marketplace** — Buy, sell, and request industrial goods and supplies
- **Geospatial Exploration** — Interactive industry map plotting companies, internal jobs, and live external jobs by MIDC zone

---

## Core Modules

### 1. Worker & Company Portals
- Role-based signup and login (Email/Password and Google OAuth via `Authlib`)
- **Worker profiles**: personal details, KYC document uploads (Aadhaar, PAN, resume, profile photo), work experience, certifications, education, and plain-language semantic profile embeddings
- **Company profiles**: business category, size, city, GST number, founded year, contact person, and profile photo

### 2. Jobs Portal & Applications
- **Companies** can post jobs, manage active listings, delete posts, review applicants, and update application statuses
- **Workers** can browse active postings, view job and company details, submit applications with attached documents, and edit or withdraw applications

### 3. B2B Trade Marketplace
- Powered by `sellitem` and `TradeRequest` SQLAlchemy models
- Supports listing industrial products/items with pricing, quantities, descriptions, categories, and images
- Enables workers and companies to submit trade requests with expected pricing and messages

### 4. Interactive Industry Map & Search API
- Dedicated map view (`/industry-map`) displaying companies, internal job posts, and externally ingested Adzuna jobs
- Semantic filter endpoint (`/api/rag-filter`) with optional Haversine radius filtering
- Chat/search endpoint (`/api/chat`) returning FAISS-matched job listings with detected MIDC zones and similarity scores

### 5. Hybrid KG + RAG Pipeline (`indusconnect/`)
- **Ingestion (`ingestion.py`, `adzuna.py`, `cleaning.py`)**: Fetches Pune industrial jobs from the Adzuna India API, normalizes records, strips HTML/boilerplate, and stores them in the `adzuna_job` table
- **Knowledge Graph Resolution (`kg_resolver.py`)**: Resolves each job's MIDC zone and industry via Neo4j (`(Company)-[:LOCATED_IN]->(MIDCZone)`, `(Company)-[:BELONGS_TO]->(Industry)`), with automatic text-alias fallback when Neo4j is unavailable
- **Embeddings & Retrieval (`embedding.py`, `retrieval.py`)**: Uses a shared `sentence-transformers/all-MiniLM-L6-v2` singleton (384-dim, L2-normalized) and FAISS `IndexFlatIP` for KG-first pre-filtered semantic search
- **Scheduling (`scheduler.py`)**: APScheduler background job triggers Adzuna ingestion every 24 hours inside the Flask app context

---

## Tech Stack

| Layer | Technologies |
|---|---|
| **Backend** | Python, Flask, Flask-SQLAlchemy, Authlib (Google OAuth), APScheduler, python-dotenv |
| **Database** | SQLite (`sqlite:///site.db` via SQLAlchemy ORM) |
| **Knowledge Graph** | Neo4j (optional; alias-based fallback when unavailable) |
| **AI & Vector Search** | `sentence-transformers` (`all-MiniLM-L6-v2`), FAISS (`faiss-cpu`), `google-genai`, NumPy, Pandas |
| **Frontend** | HTML5 (Jinja2 templates), CSS3, JavaScript |
| **External APIs** | Adzuna India Jobs API, Google OAuth 2.0 |

---

## Project Structure

```text
IndusTech---An-Industrial-Ecosystem/
│
├── indusconnect/                                   # KG + RAG job ingestion & retrieval package
│   ├── __init__.py
│   ├── adzuna.py                                   # Adzuna API client & job normalization
│   ├── cleaning.py                                 # HTML/boilerplate cleaning & embedding text builder
│   ├── embedding.py                                # Shared all-MiniLM-L6-v2 embedding singleton
│   ├── ingestion.py                                # 9-step Adzuna ingestion pipeline orchestrator
│   ├── kg_resolver.py                              # Neo4j zone/industry resolver + alias fallback
│   ├── models_ic.py                                # AdzunaJob SQLAlchemy model
│   ├── retrieval.py                                # KG-first + FAISS IndexFlatIP search pipeline
│   ├── scheduler.py                                # Daily APScheduler ingestion trigger
│   └── README.md                                   # Detailed package reference
│
├── routes/
│   └── auth_routes.py                              # Auth Blueprint (login, Google OAuth, password setup, logout)
│
├── static/
│   ├── css/                                        # Page stylesheets (home, map, jobs, trade, auth, profiles)
│   ├── js/                                         # Client-side scripts (profiles, job portal, product view)
│   ├── images/                                     # UI icons and static assets
│   └── uploads/                                    # Uploaded profile photos, KYC docs, resumes & trade item images
│       └── sell_items/
│
├── templates/                                      # Jinja2 HTML templates
│   ├── home.html
│   ├── industrymap.html
│   ├── jobportal.html
│   ├── jobvisit.html
│   ├── job_applications.html
│   ├── company.html
│   ├── companyprofile.html
│   ├── workerprofile.html
│   ├── workerpublic.html
│   ├── login.html
│   ├── signup.html
│   ├── set_password.html
│   └── support.html
│
├── files/                                          # Exploratory data analysis charts (PNGs)
│
├── app.py                                          # Main Flask entry point & API/page routes
├── config.py                                       # Flask & SQLAlchemy config (sqlite:///site.db)
├── database.py                                     # Shared SQLAlchemy db instance
├── models.py                                       # Core ORM models (Worker, Company, JobPost, Application, sellitem, TradeRequest)
│
├── build_rag_index.py                              # Builds static MIDC company FAISS index from Excel dataset
├── load_knowledge_graph.py                         # Loads Pune MIDC companies, zones & industries into Neo4j
├── run_ingestion.py                                # CLI entry point for manual Adzuna job ingestion
├── scraper.py                                      # Legacy job scraper with static seed fallback
├── scheduler_setup.py                              # Legacy 6-hour scraper scheduler helper
├── seed.py                                         # Seeds sample companies, workers, jobs & trade items
├── verify_rag_kg.py                                # End-to-end verification script against running server
├── test_embed.py                                   # Quick test for worker semantic embedding storage
│
├── Pune_MIDC_Companies_FINAL.xlsx                  # Full Pune MIDC company dataset
├── Pune_MIDC_Companies_FINAL_valid_phone.xlsx      # Phone-validated dataset (Excel)
├── Pune_MIDC_Companies_FINAL_valid_phone.csv       # Phone-validated dataset (CSV)
├── midc_index.faiss                                # Prebuilt static FAISS index for MIDC companies
├── midc_docs.json                                  # Metadata docs backing midc_index.faiss
├── sector_zone_map.json                            # Industry-to-MIDC-zone mapping data
├── scraped_jobs_cache.json                         # Cached scraped jobs fallback data
│
├── requirements.txt                                # Core application dependencies
├── requirements_rag.txt                            # Extended RAG/KG dependencies (LangChain, rapidfuzz, tqdm)
├── .env.example                                    # Example environment configuration
├── .gitignore
│
├── IMPLEMENTATION.md                               # Architecture migration notes
├── RAG_KG_ARCHITECTURE.md                          # KG + RAG system design documentation
├── IndusTech_overview.md                           # Plain-English project overview
└── IndusTech_interview_notes.md                    # Technical notes & walkthroughs
```

---

## Key Routes & API Endpoints

### Pages
- `/` — Home page with latest active jobs
- `/industry-map` — Interactive Pune MIDC map
- `/jobportal` — Jobs portal
- `/job/<job_id>` — Job detail page
- `/product_view` — B2B product view
- `/support` — Support page
- `/signup`, `/login`, `/logout` — Authentication pages & session handling
- `/login/google`, `/login/google/callback` — Google OAuth 2.0 flow
- `/set-password`, `/set-company-password` — Post-OAuth password setup
- `/worker-profile`, `/worker/<worker_id>` — Worker dashboard & public profile
- `/company-profile`, `/company/<company_id>` — Company dashboard & public profile
- `/company/job/<job_id>/applications` — Applicant management for a job post

### API Endpoints
- `GET /api/map/jobs` — Internal job postings for the map
- `GET /api/map/companies` — MIDC company listings for the map
- `GET /api/map/external-jobs` — Externally ingested Adzuna jobs
- `GET /api/rag-filter?q=...` — Semantic job filter (supports optional `lat`, `lng`, `radius`)
- `POST /api/chat` — Semantic search / assistant endpoint returning matched jobs and detected zone
- `GET /api/agent-tools` — Static list of available search tools
- `GET /api/scraper/status` — Scraper status endpoint

---

## Environment Variables

Create a `.env` file in the project root (start from `.env.example`):

| Variable | Required | Default | Description |
|---|---|---|---|
| `SECRET_KEY` | Yes | `dev-secret-key` (in `config.py`) | Flask session secret key |
| `FLASK_APP` | No | `app.py` | Flask application entry point |
| `FLASK_ENV` | No | `development` | Flask environment mode |
| `GOOGLE_CLIENT_ID` | For Google OAuth | — | Google OAuth 2.0 Client ID |
| `GOOGLE_CLIENT_SECRET` | For Google OAuth | — | Google OAuth 2.0 Client Secret |
| `NEO4J_URI` | Optional | `bolt://localhost:7687` | Neo4j Bolt connection URI |
| `NEO4J_PASSWORD` | Optional | `password` | Neo4j password (falls back to text alias matching if unavailable) |
| `ADZUNA_APP_ID` | For job ingestion | — | Adzuna India API App ID |
| `ADZUNA_APP_KEY` | For job ingestion | — | Adzuna India API App Key |
| `ADZUNA_COUNTRY` | No | `in` | Adzuna country code |
| `EMBEDDING_MODEL` | No | `sentence-transformers/all-MiniLM-L6-v2` | HuggingFace SentenceTransformer model |

---

## Installation & Setup

1. **Clone the repository**
   ```bash
   git clone https://github.com/biradarabhijeet51-art/INDUSTECH.git
   cd INDUSTECH
   ```

2. **Create and activate a virtual environment**
   ```bash
   python -m venv venv
   # Windows (PowerShell)
   venv\Scripts\Activate.ps1
   # Windows (CMD)
   venv\Scripts\activate
   # macOS / Linux
   source venv/bin/activate
   ```

3. **Install dependencies**
   ```bash
   pip install -r requirements.txt
   ```
   *(Optional)* Install extended RAG/KG dependencies:
   ```bash
   pip install -r requirements_rag.txt
   ```

4. **Configure environment variables**
   ```bash
   cp .env.example .env
   ```
   Update `.env` with your Google OAuth, Adzuna, and (optional) Neo4j credentials.

5. **Initialize data & indexes (optional)**
   ```bash
   # Seed sample companies, workers, jobs, and trade items (resets tables!)
   python seed.py

   # Rebuild static MIDC company FAISS index from Excel dataset
   python build_rag_index.py

   # Load company-zone-industry graph into Neo4j
   python load_knowledge_graph.py

   # Manually run one Adzuna job ingestion cycle
   python run_ingestion.py
   ```

6. **Run the application**
   ```bash
   python app.py
   ```
   Open [http://127.0.0.1:5000](http://127.0.0.1:5000) in your browser.

7. **Verify the RAG + KG endpoints (optional)**
   With `app.py` running in another terminal:
   ```bash
   python verify_rag_kg.py
   ```

---

## Additional Documentation

- [indusconnect/README.md](indusconnect/README.md) — Detailed reference for the KG + RAG ingestion and retrieval package
- [RAG_KG_ARCHITECTURE.md](RAG_KG_ARCHITECTURE.md) — Hybrid Knowledge Graph and FAISS architecture design
- [IMPLEMENTATION.md](IMPLEMENTATION.md) — Notes on the migration to the Adzuna KG-RAG pipeline
- [IndusTech_overview.md](IndusTech_overview.md) — Plain-English project overview

---

## Future Enhancements

- [ ] Password hashing and CSRF protection across all forms
- [ ] In-app messaging and negotiation for B2B trade requests
- [ ] Automated resume parsing and quotation generation
- [ ] Expanded analytics dashboard for MIDC zones and hiring trends
- [ ] Production WSGI & cloud deployment configuration

---

## Author / Contributor

**Abhijeet Biradar**  
*First Year Project — IndusTech Industrial Ecosystem*

GitHub: [https://github.com/biradarabhijeet51-art](https://github.com/biradarabhijeet51-art)

---

## License

Developed for academic and educational purposes.
