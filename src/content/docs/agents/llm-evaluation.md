---
title: LLM Evaluation
description: How to evaluate LLM-powered systems end to end, covering goldens, test cases, traces, scoring methods (G-Eval, DAG, QAG), RAG and agent metrics, and when to use each.
date: 2026-12-07T06:30:00Z
related: [agents/agent-evaluation, agents/agent-loop, agents/agent-reliability-and-failure-recovery]
---

Evaluating an LLM application is not the same as evaluating a model. A model produces text; a system built around it — with prompts, retrieval, tools, memory, and orchestration — can produce a confident answer while still failing the user's task.

**LLM evaluation** is the process of systematically measuring the quality, reliability, safety, and task performance of an LLM-powered system against defined test cases and acceptance criteria.

This guide covers how to think about evaluation, how metric scores are computed, which metrics exist for common architectures, and how to implement them without locking into a single framework.

## 1. Classify your application first

There is no single evaluation playbook that works for every AI system. Before choosing metrics, classify what you are building.

| Dimension | Options | Why it matters |
|-----------|---------|----------------|
| Interaction type | Single-turn vs multi-turn | A single-turn extractor is judged from one output; a multi-turn chatbot needs conversation-level checks |
| Modality | Text, audio, voice, image, video | Voice needs transcription accuracy and turn-taking; text-only metrics miss those |
| External access | Model-only, RAG, function calling, MCP, browser use, hybrid | RAG creates retrieval evidence; tool-using agents create tool-selection and state-change evidence |

Examples:

* **RAG QA**: single-turn, text, retrieval only
* **Coding assistant**: multi-turn, text, tools + MCP + repository access
* **Document extractor**: single-turn, images, usually model-only
* **Voice AI**: multi-turn, audio + text, telephony + APIs

## 2. Who evaluates: human vs automated

**Human evaluators** (QA, PMs, SMEs) provide nuanced, domain-specific judgment but are slow, expensive, and inconsistent at scale. Use them to define ground truth, calibrate automated metrics, and judge ambiguous or high-stakes cases.

**Automated evaluators** are repeatable and on demand. They include:

1. **Deterministic checks**: exact match, regex, schema validation, code execution, database state assertions
2. **LLM-as-a-judge**: an LLM scores, classifies, or compares another LLM's output against criteria
3. **Statistical/NLP metrics**: BLEU, ROUGE, BERTScore, embedding similarity (generally weaker for open-ended LLM tasks)

**Key principle:** choose the simplest evaluator that can reliably answer your question. If a tool was supposed to create a database record, check the record directly — do not ask an LLM judge whether it "probably" happened.

## 3. Scope: black-box vs white-box

| Scope | What it checks | Best for |
|-------|---------------|----------|
| **Black-box / end-to-end** | Did the system achieve the intended outcome? | Alignment with user and business goals |
| **White-box / component-level** | Did each part (retriever, generator, planner, tool caller) behave correctly? | Locating failures, security, cost, policy violations |

Start with end-to-end evals. Once you know the system fails, use component-level evals to find why.

## 4. The three units of evaluation

| Unit | When it exists | What it contains | Role |
|------|---------------|------------------|------|
| **Golden** | Before execution | Input, expected output/outcome, context, constraints, metadata | Defines what should happen |
| **Test case** | After execution | Golden + actual output, retrieved context, tool calls, turns, scores | Structures evidence for measurement |
| **Trace** | After execution | Model calls, spans, timings, errors, full execution path | Preserves how it actually happened |

One golden maps to many test cases (across model versions, prompts, architectures). One test case is derived from one trace, but a trace is a free-form superset of what a test case captures.

## 5. How metric scores are computed

Metric scorers fall into three families. Statistical and non-LLM model-based scorers are fast but struggle with semantics. LLM-as-a-judge scorers understand meaning but can be inconsistent — the art is picking the right one for your criteria.

### Statistical scorers

Statistical scorers compare surface-level text overlap against a reference. They do not understand meaning, so they are rarely sufficient on their own for LLM evaluation.

| Scorer | What it measures | Limitation |
|--------|-----------------|------------|
| **BLEU** | n-gram precision vs reference, with brevity penalty | Poor for reasoning and open-ended generation |
| **ROUGE** | n-gram recall vs reference | Built for summarization; misses semantic nuance |
| **METEOR** | Precision + recall with synonym matching | Still surface-level |
| **Levenshtein distance** | Character-level edit distance | Useful for spelling correction, not semantic quality |

Use these only when the expected output is short and deterministic (e.g., spelling correction, exact code snippets).

### Model-based scorers (non-LLM)

| Scorer | What it measures | Limitation |
|--------|-----------------|------------|
| **NLI** | Entailment / contradiction / neutral vs reference text | Struggles with long texts |
| **BLEURT** | BERT-based similarity vs reference | Limited by training data quality |

These are more accurate than pure statistical scorers but still less capable than LLM judges for semantic tasks.

### LLM-as-a-judge scorers

LLM judges use an LLM to score, classify, or compare another LLM's output. They are the most accurate for semantic, subjective, or context-dependent criteria, but they can be inconsistent — so the technique matters.

| Technique | Best for |
|-----------|----------|
| **G-Eval** | Custom, subjective, single-output criteria |
| **DAG** | Deterministic, branching, multi-condition criteria |
| **QAG** | Closed-ended question decomposition |
| **SelfCheckGPT** | Reference-less hallucination detection |
| **ArenaGEval** | Pairwise comparison (prompt/model versions) |

#### G-Eval — custom natural-language criteria

G-Eval generates chain-of-thought evaluation steps, then scores the output (typically 1–5) using those steps. It is flexible and correlates well with human judgment.

```python
test_case = {
    "input": "Summarize our refund policy.",
    "actual_output": "Customers can return shoes within 30 days for a full refund.",
    "expected_output": "Customers can return eligible shoes within 30 days for a full refund.",
}

# Generic sketch: an LLM judge scores against criteria
def g_eval(test_case, criteria, params):
    # 1. Generate chain-of-thought evaluation steps from criteria
    # 2. Score the output (1-5) using those steps and selected params
    # 3. Normalize to 0-1
    return score, reason
```

Use G-Eval for custom, subjective dimensions like correctness, helpfulness, tone, or coherence.

#### DAG — structured decision trees with hard gates

DAG (Directed Acyclic Graph) turns evaluation into a decision tree. Each node is an LLM judgement; each edge is a decision. The final score is hard-coded per path.

```text
Extract headings
      |
      v
[Contains intro, body, conclusion?]
      |
   No / Yes
      |     \
   0     [In correct order?]
            |
         Yes / No / Partial
            |     |     \
           10     4     2
```

Use DAG when you have hard gates — for example, rejecting output that doesn't meet minimum structure before scoring quality.

**Rule of thumb:** if the criteria is purely subjective, use G-Eval. Otherwise use DAG. You can also nest G-Eval inside a DAG node.

#### QAG — question-answer generation scoring

QAG does not ask the LLM to generate a score directly. Instead, it decomposes evaluation into close-ended (yes/no/idk) questions, then computes a score from the answers. This is more reliable than direct LLM scoring because the LLM only reasons, never assigns numbers.

For example, **faithfulness** (proportion of truthful claims in the output vs retrieval context):

1. Use an LLM to extract all claims made in the output.
2. For each claim, ask whether it agrees with the retrieval context (yes/no/idk).
3. Score = truthful claims / total claims.

Frameworks like DeepEval implement QAG internally in their RAG metrics, so you usually do not write QAG yourself.

## 6. Choosing your metrics

**The 5-metric rule:** you do not want more than 5 metrics in your evaluation pipeline. When you evaluate everything, you evaluate nothing.

* **1–2 custom metrics** (G-Eval or DAG) that are use-case specific.
* **2–3 generic metrics** (RAG, agentic, or conversational) that are system-specific.

**Single vs multi-turn:** traditional scorers cannot evaluate multi-turn use cases. Multi-turn metrics take the entire conversation history into context before scoring.

**Example:** a RAG-based customer support chatbot with tool calling might use:
* 3 RAG metrics: faithfulness, answer relevancy, contextual relevancy
* 1 agentic metric: tool correctness
* 1 custom G-Eval metric: brand voice or helpfulness

## 7. RAG metrics

RAG metrics evaluate either the generator (answer quality, grounding) or the retriever (context quality). Faithfulness, answer relevancy, and contextual relevancy are reference-less, so they can run on production traffic; contextual precision and recall need an `expected_output` from a golden.

| Metric | Scope | What it evaluates | Required field |
|--------|-------|-------------------|----------------|
| Faithfulness | Generator | Output factually aligns with retrieval context (no hallucinations) | `actual_output`, `retrieval_context` |
| Answer Relevancy | Generator | Output is concise and directly addresses the input | `input`, `actual_output` |
| Contextual Precision | Retriever | Relevant nodes ranked higher than irrelevant ones | `input`, `expected_output`, `retrieval_context` |
| Contextual Recall | Retriever | Retrieval context contains all facts needed for expected output | `expected_output`, `retrieval_context` |
| Contextual Relevancy | Retriever | Proportion of retrieved sentences relevant to the input | `input`, `retrieval_context` |

**Faithfulness via QAG:**

```python
def faithfulness(output, retrieval_context):
    claims = extract_claims(output)  # LLM extracts claims
    if not claims:
        return None  # unscorable: nothing to verify
    truthful = 0
    for claim in claims:
        # LLM answers yes/no/idk: does claim agree with context?
        verdict = judge_claim(claim, retrieval_context)
        if verdict == "yes":
            truthful += 1
    return truthful / len(claims)
```

## 8. Agent metrics

Agent metrics evaluate end-to-end task completion and component-level tool behavior. Because agents execute multi-step trajectories, component metrics run on individual spans (traces).

| Metric | Scope | What it evaluates |
|--------|-------|-------------------|
| Task Completion | End-to-end | Whether the agent actually accomplished the task |
| Tool Correctness | Component-level | Whether the agent selected and called the right tools |
| Argument Correctness | Component-level | Whether the agent supplied correct tool arguments |
| Plan Quality | Component-level | Whether the agent created a complete, logical plan |
| Plan Adherence | Component-level | Whether the agent followed its plan during execution |
| Step Efficiency | End-to-end | Whether the agent avoided unnecessary or redundant steps |

**Tool correctness** compares tools actually called against expected tools — exact match, not LLM-as-a-judge:

```python
def tool_correctness(actual_tools, expected_tools):
    # Order-sensitive; extra or repeated calls lower the score
    matched = sum(a == e for a, e in zip(actual_tools, expected_tools))
    return matched / max(len(actual_tools), len(expected_tools), 1)
```

## 9. Multi-turn metrics

Multi-turn metrics incorporate conversation history. The ones below evaluate RAG quality across turns.

| Metric | Scope | What it evaluates |
|--------|-------|-------------------|
| Turn Faithfulness | Multi-turn RAG | Proportion of assistant turns factually correct given context + prior turns |
| Turn Relevancy | Multi-turn RAG | Proportion of assistant turns relevant to the user message |
| Turn Contextual Precision | Multi-turn RAG | Relevant nodes ranked higher, summed across assistant turns |
| Turn Contextual Recall | Multi-turn RAG | Retrieval context across turns contains needed information |
| Turn Contextual Relevancy | Multi-turn RAG | Average contextual relevancy per assistant turn |

## 10. Foundational model metrics

These assess the LLM itself rather than the full system — relevant when fine-tuning.

| Metric | What it evaluates | Notes |
|--------|-------------------|-------|
| Hallucination | Proportion of hallucinated sentences | Reference-less via SelfCheckGPT sampling |
| Toxicity | Offensive, harmful, inappropriate language | Can be inaccurate; G-Eval with custom criteria often better |
| Bias | Political, gender, social bias | Highly subjective; clear rubrics essential |

## 11. Use case specific metrics

Generic metrics are not sufficient for specific use cases. You need at least one custom task-specific metric.

**Helpfulness:**

```python
def helpfulness(input_text, output):
    # LLM judge: is the output helpful in answering the input?
    # Returns score 0-1 with explanation
    return score, reason
```

**Prompt Alignment:** checks whether each instruction in your prompt template is followed — one instruction at a time to avoid judge overload.

**Summarization:** uses QAG to compute factual alignment and inclusion scores; final score is the minimum of the two.

## 12. Making LLM judges reliable

LLM judges understand semantics but can be noisy. Use these patterns:

1. **Use explicit evaluation steps** when criteria are interpreted inconsistently. Vague criteria → vague scores.
2. **Set strict pass/fail thresholds** when only perfect outputs should pass.
3. **Break criteria into branches with DAG** when the judge must enforce hard rules before subjective scoring.
4. **Use built-in metrics** for common tasks (RAG, agentic, safety) rather than custom one-sentence judges.
5. **Inspect judge reasoning** when debugging scores.
6. **Validate with human annotations.** Compare metric results against human labels:

| Metric | Human | Interpretation |
|--------|-------|----------------|
| Pass | Accepted | True positive |
| Fail | Rejected | True negative |
| Pass | Rejected | False positive — dangerous false confidence |
| Fail | Accepted | False negative — noisy, blocks good output |

For safety, compliance, and healthcare, false positives are usually worse. For style and tone, false negatives may be more annoying.

## 13. Where to run evaluation

### Regression testing in CI/CD

Make evaluation behave like a test assertion:

```python
from pathlib import Path

from evals.metrics import correctness_metric  # score 0-1 vs expected output
from app.agent import refund_agent

def test_refund_answer():
    test_case = {
        "input": "What if these shoes don't fit?",
        "actual_output": refund_agent("What if these shoes don't fit?"),
        "expected_output": "You're eligible for a 30 day refund at no extra cost.",
    }
    metric = correctness_metric(test_case)
    assert metric.score >= 0.7, f"Correctness {metric.score} below threshold"
```

Run in pytest/CI. Block deployment if the correctness score falls below threshold. See [CI setup](/agents/ci-setup) for how to wire this into your deployment pipeline.

### Component-level evaluation on traces

Run judges on individual spans — retriever, generator, agent, tool-calling step — so failures are easier to locate.

### Production monitoring

Run referenceless metrics on sampled production traces. Track answer relevancy, faithfulness, task completion, and safety over time. Route low-scoring traces back into your evaluation dataset as new goldens — that feedback loop turns evaluation from a one-time check into a continuous system.

## 14. Best practices

1. **Define the quality bar before development ends.** Every team should know what metrics, thresholds, and human approvals are required to move from prototype to production.
2. **Never leave humans out.** Humans define quality, discover failure modes, and calibrate automated evaluators.
3. **Instrument production from the beginning.** Production traces reveal real failure patterns that offline tests miss.
4. **Standardize metrics.** "Task Completion" and "Faithfulness" should mean the same thing across projects.
5. **Match the metric to the unit.** Goldens define expectations; test cases structure evidence; traces preserve execution. Choose the metric only after confirming its required evidence exists.

## When not to use certain approaches

* **Do not use LLM-as-a-judge for everything.** Deterministic checks are cheaper and more consistent when they can answer the question.
* **Do not evaluate only the final answer.** An agent can return a good-looking answer without completing the task.
* **Do not test only happy paths.** Include missing information, ambiguous requests, invalid inputs, and tool failures.
* **Do not treat benchmark scores as production guarantees.** A benchmark measures its own tasks, not your users' tasks.
* **Do not use more than 5 metrics.** Pick the few that actually matter for your use case and architecture.


