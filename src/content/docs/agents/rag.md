---
title: Retrieval-Augmented Generation (RAG)
description: Grounding an LLM in external data by retrieving relevant chunks and feeding them into the prompt, covering chunking, embedding, vector search, re-ranking, and source citations.
date: 2026-12-05T06:30:00Z
related: [agents/agent-loop, agents/context-engineering, agents/agent-memory, llms/attention]
---

An LLM knows what it was trained on, and nothing after. It also hallucinates facts, cites sources that don't exist, and can't see your private documents.

**Retrieval-Augmented Generation (RAG)** fixes this by giving the model access to external data at generation time. Instead of relying on memory alone, the system retrieves the most relevant chunks from a knowledge base and feeds them into the prompt as context.

```text
User question
      |
      v
[Embed question] --> [Vector search] --> [Top-k chunks]
                                   |
                                   v
                          [Prompt: question + chunks]
                                   |
                                   v
                              [LLM answer]
                                   |
                                   v
                          [Answer with citations]
```

## Why RAG?

| Problem | RAG helps |
|---------|-----------|
| Knowledge cutoff | Retrieve recent documents |
| Hallucinations | Ground answers in retrieved sources |
| Private data | Query your own files without retraining |
| Attribution | Cite which chunk each claim came from |

RAG is cheaper and faster than fine-tuning when you just need the model to read specific documents.

## The RAG pipeline

RAG is usually split into two phases: **indexing** (offline) and **retrieval + generation** (online).

### 1. Indexing (offline)

You load documents, split them into chunks, embed each chunk, and store the vectors.

```text
Raw documents
      |
      v
[Chunk] --> [Embed] --> [Vector store]
```

**Chunking** matters. Too small and you lose context; too large and you dilute the signal. A common approach is fixed-size chunks with overlap:

```python
def chunk_text(text, size=500, overlap=50):
    chunks = []
    start = 0
    while start < len(text):
        chunks.append(text[start:start + size])
        start += size - overlap
    return chunks
```

**Embedding** turns each chunk into a vector using an embedding model (e.g., `text-embedding-3-small`, `bge-small-en`, `nomic-embed-text`).

**Vector store** stores `(chunk, vector, metadata)` pairs. Popular choices: pgvector, Chroma, Pinecone, Weaviate, Qdrant, Milvus.

### 2. Retrieval + generation (online)

When a user asks a question:

```text
Question
      |
      v
[Embed question]
      |
      v
[Vector search: top-k similar chunks]
      |
      v
[Re-rank (optional)]
      |
      v
[Build prompt: question + chunks]
      |
      v
[LLM generates answer]
      |
      v
[Cite sources]
```

Here's a minimal Python sketch:

```python
def rag_answer(question, embed, vector_store, llm, k=5):
    # 1. Embed the question
    q_vector = embed(question)

    # 2. Retrieve top-k similar chunks
    hits = vector_store.search(q_vector, top_k=k)
    chunks = [h.chunk for h in hits]

    # 3. Build the prompt
    context = "\n\n".join(chunks)
    prompt = f"""Answer the question using only the context below.
If the answer is not in the context, say you don't know.
Always cite the source of each claim.

Context:
{context}

Question:
{question}

Answer:"""

    # 4. Generate
    return llm(prompt)
```

## Common failure modes

| Failure | Why it happens | Fix |
|---------|---------------|-----|
| Wrong chunks retrieved | Poor embedding or sparse keywords | Hybrid search (vector + BM25), re-ranking |
| Too much context | Context window fills up | Smaller chunks, better filtering, summarization |
| Missing information | The answer was never in the docs | Improve data coverage, add fallback to model knowledge |
| No citations | Prompt doesn't ask for them | Require source attribution in the prompt |

## Re-ranking

The first retrieval pass returns approximate top-k. A **cross-encoder** re-ranker scores each (question, chunk) pair more precisely and reorders them. It's slower, so you run it only on the top ~50–100 candidates.

```text
Vector search (100 candidates)
      |
      v
[Cross-encoder re-ranker]
      |
      v
Top-5 chunks -> LLM
```

## Source citations

A good RAG answer tells you where it got each fact. Include metadata (document title, URL, page) with each chunk and ask the LLM to cite:

> The deadline is March 31. [source: employee-handbook.pdf, p. 12]

## When to use RAG vs fine-tuning

- **RAG:** You need the model to read specific, changing, or private documents. Fast to update—just re-index.
- **Fine-tuning:** You want to change the model's behavior, tone, or reasoning style. Slow to update—requires retraining.

They complement each other. Many production systems fine-tune for style and use RAG for facts.

---

## Example: a minimal RAG app

Here's an end-to-end sketch with `sentence-transformers` and an in-memory index:

```python
from sentence_transformers import SentenceTransformer
import numpy as np

model = SentenceTransformer("all-MiniLM-L6-v2")

docs = [
    "The project deadline is March 31.",
    "Remote work is allowed two days per week.",
    "Expense reports are due by the 5th of each month.",
]

# Index
doc_embeddings = model.encode(docs)

def answer(question):
    q_emb = model.encode([question])[0]
    sims = doc_embeddings @ q_emb / (
        np.linalg.norm(doc_embeddings, axis=1) * np.linalg.norm(q_emb)
    )
    top = docs[int(np.argmax(sims))]
    return f"Based on the docs: {top}"

print(answer("When is the deadline?"))
# Based on the docs: The project deadline is March 31.
```

---

**Next:** [Agent Memory](/agents/agent-memory/) — how agents remember what they learned across turns.
