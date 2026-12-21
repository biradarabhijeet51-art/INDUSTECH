"""
indusconnect/retrieval.py
==========================
Job retrieval pipeline (KG-first + FAISS semantic ranking).

Architecture:
  User Query
      ↓
  Zone Detection (Keyword / Alias)
      ↓
  If Zone detected:
      → Query Neo4j for jobs in that Zone
      → Filter FAISS search space to only those jobs
  Else:
      → Search full FAISS index
      ↓
  Semantic Retrieval (FAISS cosine similarity)
      ↓
  Top-K Job Results
"""

import logging
import numpy as np
from typing import List, Optional, Tuple, Dict
from sqlalchemy.orm import Session
from database import db
from indusconnect.models_ic import AdzunaJob
from indusconnect.embedding import embed_single
from indusconnect.kg_resolver import detect_zone_from_text, get_jobs_in_zone

try:
    import faiss
    _FAISS_AVAILABLE = True
except ImportError:
    _FAISS_AVAILABLE = False


logger = logging.getLogger("[RETRIEVAL]")

# ── Singleton FAISS index ─────────────────────────────────────────────────────
_faiss_index = None
_job_id_mapping = []  # Index maps to AdzunaJob.id


def build_faiss_index():
    """
    Build the FAISS IndexFlatIP from active AdzunaJob embeddings in the DB.
    Called at startup and after ingestion.
    """
    global _faiss_index, _job_id_mapping
    
    if not _FAISS_AVAILABLE:
        logger.error("FAISS not installed. Cannot build index.")
        return

    logger.info("Building FAISS index from active AdzunaJobs...")
    
    # Needs Flask app context to query DB, caller should provide it
    jobs = AdzunaJob.query.filter_by(active=True).all()
    
    valid_jobs = []
    embeddings_list = []
    
    for job in jobs:
        vec = job.get_embedding()
        if vec is not None and vec.shape == (384,):
            valid_jobs.append(job.id)
            embeddings_list.append(vec)
            
    if not valid_jobs:
        logger.warning("No active jobs with embeddings found to build index.")
        _faiss_index = None
        _job_id_mapping = []
        return
        
    embeddings_np = np.vstack(embeddings_list).astype(np.float32)
    dim = embeddings_np.shape[1]
    
    # We use IndexFlatIP since embeddings are L2 normalized (IP == Cosine Similarity)
    index = faiss.IndexFlatIP(dim)
    index.add(embeddings_np)
    
    _faiss_index = index
    _job_id_mapping = valid_jobs
    
    logger.info(f"Built FAISS index with {index.ntotal} vectors of dimension {dim}.")


def search_jobs(
    query_text: str, 
    neo4j_driver=None, 
    top_k: int = 10, 
    threshold: float = 0.25
) -> Tuple[List[Dict], Optional[str]]:
    """
    Execute the KG-first search pipeline with TRUE Pre-Filtering.
    
    Architecture:
       User Query → KG Zone Filter → Pre-filtered Jobs 
       → FAISS Semantic Search → Ranked Results
    """
    if not query_text or _faiss_index is None or not _job_id_mapping:
        return [], None
        
    # 1. Embed query
    query_vec = embed_single(query_text)
    if query_vec is None:
        logger.error("Failed to embed query text.")
        return [], None
        
    # 2. Zone Detection (KG-FIRST)
    detected_zone = detect_zone_from_text(query_text)
    results = []

    # 3. True Pre-Filtering Route
    if detected_zone:
        logger.info(f"Pre-filtering jobs for zone: {detected_zone}")
        # Filter strictly from DB first
        candidate_jobs = AdzunaJob.query.filter_by(active=True, midc_zone=detected_zone).all()
        
        valid_jobs = []
        vecs = []
        for job in candidate_jobs:
            v = job.get_embedding()
            if v is not None:
                valid_jobs.append(job)
                vecs.append(v)
                
        if vecs:
            candidate_matrix = np.vstack(vecs).astype(np.float32)
            # Create a localized FAISS index just for these candidates
            temp_index = faiss.IndexFlatIP(candidate_matrix.shape[1])
            temp_index.add(candidate_matrix)
            
            # Semantic search ONLY on the Chakan (or detected zone) jobs
            k_to_search = min(top_k, len(valid_jobs))
            distances, indices = temp_index.search(query_vec, k_to_search)
            
            for dist, idx in zip(distances[0], indices[0]):
                score = float(dist)
                if score >= threshold:
                    job_dict = valid_jobs[idx].to_dict()
                    job_dict["similarity_score"] = score
                    results.append(job_dict)
                    
    # 4. Global Fallback Route (If no zone detected)
    else:
        k_to_search = min(top_k, len(_job_id_mapping))
        distances, indices = _faiss_index.search(query_vec, k_to_search)
        
        for dist, idx in zip(distances[0], indices[0]):
            score = float(dist)
            if score >= threshold:
                job_id = _job_id_mapping[idx]
                job = AdzunaJob.query.get(job_id)
                if job and job.active:
                    job_dict = job.to_dict()
                    job_dict["similarity_score"] = score
                    results.append(job_dict)

    logger.info(f"Query: '{query_text}' | Zone: {detected_zone} | Returned: {len(results)}")
    return results, detected_zone


