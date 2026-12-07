---
title: LLM Evaluation
description: How to evaluate LLM-powered systems end to end, covering goldens, test cases, traces, human vs automated evaluators, black-box vs component-level scope, and DeepEval-based examples for RAG, agents, and more.
date: 2026-12-07T06:30:00Z
related: [agents/agent-evaluation, agents/rag, agents/agent-loop, agents/agent-reliability-and-failure-recovery]
---

Evaluating an LLM application is not the same as evaluating a model. A model produces text; a system built around it — with prompts, retrieval, tools, memory, and orchestration — can produce a confident answer while still failing the user's task.

**LLM evaluation** is the process of systematically measuring the quality, reliability, safety, and task performance of an LLM-powered system against defined test cases and acceptance criteria.

This guide covers how to think about evaluation, then how to implement it with [DeepEval](https://github.com/confident-ai/deepeval), an open-source LLM evaluation framework.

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

**Key principle:** choose the weakest evaluator that can reliably answer your question. If a tool was supposed to create a database record, check the record directly — do not ask an LLM judge whether it "probably" happened.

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

## 5. Seven questions before you evaluate

1. What is the interaction type?
2. What modalities are involved?
3. What external access does it have?
4. What defines success?
5. Who will evaluate it?
6. What scope will be evaluated?
7. Where will evaluation happen? (development, production, or both)

If you can answer these, you have an evaluation brief instead of a generic template.

## 6. Implementing evaluation with DeepEval

DeepEval gives you reusable LLM-judge implementations so you do not have to write scoring prompts from scratch.

### Installation

```bash
pip install deepeval
deepeval login  # optional, for platform tracing
```

### The core unit: `LLMTestCase`

```python
from deepeval.test_case import LLMTestCase, SingleTurnParams

test_case = LLMTestCase(
    input="What if these shoes don't fit?",
    actual_output="We offer a 30-day full refund at no extra cost.",
    expected_output="You're eligible for a 30 day refund at no extra cost.",
    retrieval_context=["All customers are eligible for a 30 day full refund at no extra cost."],
)
```

The judge only inspects the fields you tell it to via `evaluation_params`.

### Technique A: GEval — custom natural-language criteria

Use GEval for custom, subjective dimensions like correctness, helpfulness, tone, or coherence.

```python
from deepeval import evaluate
from deepeval.metrics import GEval
from deepeval.test_case import LLMTestCase, SingleTurnParams

test_case = LLMTestCase(
    input="Summarize our refund policy.",
    actual_output="Customers can return shoes within 30 days for a full refund.",
    expected_output="Customers can return eligible shoes within 30 days for a full refund.",
)

correctness = GEval(
    name="Correctness",
    criteria="Determine whether the actual output is correct based on the expected output.",
    evaluation_steps=[
        "Check whether the actual output contradicts the expected output.",
        "Penalize missing eligibility conditions that change the meaning.",
        "Do not penalize harmless wording differences.",
    ],
    evaluation_params=[
        SingleTurnParams.ACTUAL_OUTPUT,
        SingleTurnParams.EXPECTED_OUTPUT,
    ],
)

evaluate(test_cases=[test_case], metrics=[correctness])
print(correctness.score)   # 0 to 1
print(correctness.reason)  # judge's explanation
```

**Criteria vs evaluation steps:** start with `criteria` for prototyping. Move to explicit `evaluation_steps` when the metric matters for CI/CD or production monitoring — explicit steps are more stable and controllable.

### Technique B: DAGMetric — structured decision trees with hard gates

Use DAG when your evaluation logic branches or has hard requirements.

```python
from deepeval.metrics import DAGMetric, GEval
from deepeval.metrics.dag import (
    DeepAcyclicGraph,
    BinaryJudgementNode,
    VerdictNode,
)
from deepeval.test_case import LLMTestCase, SingleTurnParams

helpfulness = GEval(
    name="Helpfulness",
    criteria="Determine how helpful the actual output is for the input.",
    evaluation_params=[SingleTurnParams.INPUT, SingleTurnParams.ACTUAL_OUTPUT],
)

concise_node = BinaryJudgementNode(
    criteria="Does the actual output contain less than or equal to 4 sentences?",
    children=[
        VerdictNode(verdict=False, score=0),
        VerdictNode(verdict=True, child=helpfulness),
    ],
)

dag = DeepAcyclicGraph(root_nodes=[concise_node])
metric = DAGMetric(name="Concise Helpfulness", dag=dag)

test_case = LLMTestCase(
    input="Explain our refund policy.",
    actual_output="...",
)
metric.measure(test_case)
print(metric.score, metric.reason)
```

Use DAG when you need to gate invalid structure before subjective scoring, enforce deterministic penalties, or inspect the exact decision path.

### Technique C: Built-in QAG-style metrics

DeepEval implements common patterns as built-ins so you do not design every judge prompt:

| Metric | What it checks | Required field |
|--------|---------------|----------------|
| `AnswerRelevancyMetric` | Does the output answer the input? | None (referenceless) |
| `FaithfulnessMetric` | Is the output grounded in retrieved context? | `retrieval_context` |
| `ContextualRelevancyMetric` | Are retrieved chunks relevant to the input? | `retrieval_context` |
| `ContextualRecallMetric` | Did retrieval capture facts needed by the expected answer? | `expected_output`, `retrieval_context` |
| `TaskCompletionMetric` | Did the agent achieve the task? | Trace / agent output |
| `ToolCorrectnessMetric` | Did one decision select the right tools? | `expected_tools` |
| `ArgumentCorrectnessMetric` | Did one decision supply correct tool arguments? | Expected tool arguments |

Example — referenceless answer relevancy:

```python
from deepeval import evaluate
from deepeval.metrics import AnswerRelevancyMetric
from deepeval.test_case import LLMTestCase

test_case = LLMTestCase(
    input="What if these shoes don't fit?",
    actual_output="We offer a 30-day full refund at no extra cost.",
)

metric = AnswerRelevancyMetric(threshold=0.7)
evaluate(test_cases=[test_case], metrics=[metric])
```

Example — reference-based faithfulness:

```python
from deepeval.metrics import FaithfulnessMetric

test_case = LLMTestCase(
    input="What if these shoes don't fit?",
    actual_output="We offer a 30-day full refund at no extra cost.",
    retrieval_context=["All customers are eligible for a 30 day full refund at no extra cost."],
)

metric = FaithfulnessMetric(threshold=0.7)
evaluate(test_cases=[test_case], metrics=[metric])
```

### Technique D: ArenaGEval — pairwise comparison

Use pairwise judging when you want to know which of two outputs is better, not just how good one is in isolation.

```python
from deepeval import compare
from deepeval.metrics import ArenaGEval
from deepeval.test_case import ArenaTestCase, Contestant, LLMTestCase, SingleTurnParams

arena_test_case = ArenaTestCase(
    contestants=[
        Contestant(
            name="prompt-v1",
            test_case=LLMTestCase(
                input="Explain evaluation datasets.",
                actual_output="Evaluation datasets are examples used to test an LLM app.",
            ),
        ),
        Contestant(
            name="prompt-v2",
            test_case=LLMTestCase(
                input="Explain evaluation datasets.",
                actual_output="Evaluation datasets are fixed examples used to compare LLM app versions reliably.",
            ),
        ),
    ]
)

metric = ArenaGEval(
    name="Better Explanation",
    criteria="Choose the contestant that gives the clearer and more complete explanation.",
    evaluation_params=[SingleTurnParams.INPUT, SingleTurnParams.ACTUAL_OUTPUT],
)

compare(test_cases=[arena_test_case], metric=metric)
```

### Reference-based vs referenceless

A metric is reference-based when it needs a labelled answer or source-of-truth field (`expected_output`, `context`, `retrieval_context`, `expected_tools`). It is referenceless when it only needs `input` and/or `actual_output`.

For production monitoring, prefer referenceless metrics — labelled answers are rarely available at runtime.

## 7. Real-world examples

### Example 1: Logistics document extractor (single-turn, deterministic)

Classify: single-turn, images, model-only.

Golden:

| Field | Value |
|-------|-------|
| Input | `s3://eval-datasets/bill-of-lading-042.pdf` |
| Expected output | `{"bill_number":"BOL-042","carrier":"Maersk","total_weight_kg":1240}` |

Evaluation: exact match and schema validation against the extracted record. No LLM judge needed — deterministic checks are cheaper and more reliable here.

### Example 2: Coding assistant with MCP access (multi-turn, agentic)

Classify: multi-turn, text, tools + MCP + repository.

Golden scenario: resolve GitHub issue #184 against commit `a1b2c3d`. Expected outcome: patch fixes the issue, all unit tests pass, unrelated behavior preserved.

Evaluate with:
* **End-to-end**: does the final repository state pass the test suite?
* **Component-level**: `ToolCorrectnessMetric` (right tools called), `ArgumentCorrectnessMetric` (right arguments), `TaskCompletionMetric` (issue resolved)
* **Deterministic**: executable tests and final GitHub state

### Example 3: Enterprise RAG QA (single-turn, retrieval)

Classify: single-turn, text, retrieval only.

Golden:

| Field | Value |
|-------|-------|
| Input | How much annual leave do full-time employees receive? |
| Expected output | Full-time employees receive 20 days of paid annual leave per calendar year, per HR Policy 4.2 |

Evaluate with:
* **End-to-end**: `AnswerRelevancyMetric`, correctness vs expected output
* **Component-level**: `FaithfulnessMetric` (generator), `ContextualPrecisionMetric` / `ContextualRecallMetric` / `ContextualRelevancyMetric` (retriever)

### Example 4: Voice AI chatbot (multi-turn, audio)

Classify: multi-turn, audio + text, telephony + APIs.

Golden scenario: reschedule a cardiology appointment. Persona: elderly patient on speakerphone in a noisy room.

Evaluate with:
* **What was said**: goal accuracy, conversation completeness, escalation correctness (LLM-as-a-judge on transcript)
* **What the agent heard**: transcription accuracy (STT comparison)
* **How it sounded**: voice naturalness, intelligibility, audio glitches (deterministic, from audio)
* **When it happened**: turn-taking naturalness, agent responsiveness (deterministic, from call timeline)

**Trap:** transcript-only evaluation is misleading for voice. A transcript cannot tell you whether the caller could hear the agent or whether the agent heard the caller correctly.

## 8. Making LLM judges reliable

LLM judges understand semantics but can be noisy. Use these patterns:

1. **Use explicit evaluation steps** when criteria are interpreted inconsistently. Vague criteria → vague scores.
2. **Set strict pass/fail thresholds** when only perfect outputs should pass.
3. **Break criteria into branches with DAGMetric** when the judge must enforce hard rules before subjective scoring.
4. **Use built-in metrics** for common tasks (RAG, agentic, safety) rather than custom one-sentence judges.
5. **Inspect judge reasoning** with `verbose_mode` and `metric.reason` when debugging scores.
6. **Validate with human annotations.** Compare metric results against human labels:

| Metric | Human | Interpretation |
|--------|-------|----------------|
| Pass | Accepted | True positive |
| Fail | Rejected | True negative |
| Pass | Rejected | False positive — dangerous false confidence |
| Fail | Accepted | False negative — noisy, blocks good output |

For safety, compliance, and healthcare, false positives are usually worse. For style and tone, false negatives may be more annoying.

If you see too many false positives or negatives, tighten criteria, add explicit steps, adjust the threshold, or split the metric into a DAG.

## 9. Where to run evaluation

### Regression testing in CI/CD

Make evaluation behave like a test assertion:

```python
from deepeval import assert_test
from deepeval.metrics import GEval
from deepeval.test_case import LLMTestCase, SingleTurnParams

def test_refund_answer():
    test_case = LLMTestCase(
        input="What if these shoes don't fit?",
        actual_output="We offer a 30-day full refund at no extra cost.",
        expected_output="You're eligible for a 30 day refund at no extra cost.",
    )
    metric = GEval(
        name="Correctness",
        criteria="Determine whether the actual output is correct based on the expected output.",
        evaluation_params=[
            SingleTurnParams.ACTUAL_OUTPUT,
            SingleTurnParams.EXPECTED_OUTPUT,
        ],
        threshold=0.7,
    )
    assert_test(test_case, [metric])
```

Run with `deepeval test run` or integrate into pytest/CI. Block deployment if task completion falls below threshold.

### Component-level evaluation on traces

Run judges on individual spans — retriever, generator, agent, tool-calling step — so failures are easier to locate.

### Trajectory-based agent evaluation

For agents, inspect the complete ordered trace (plans, decisions, tool calls, handoffs) rather than only the final response. Metrics like `TaskCompletionMetric`, `StepEfficiencyMetric`, and `PlanAdherenceMetric` judge whether the agent completed the task efficiently and followed its plan.

### Production monitoring

Run referenceless metrics on sampled production traces. Track answer relevancy, faithfulness, task completion, and safety over time. Route low-scoring traces back into your evaluation dataset as new goldens — that feedback loop is what turns evaluation from a one-time check into a continuous system.

## 10. Best practices

1. **Define the quality bar before development ends.** Every team should know what metrics, thresholds, and human approvals are required to move from prototype to production.
2. **Never leave humans out.** Humans define quality, discover failure modes, and calibrate automated evaluators. Annotate a representative sample if you cannot annotate everything.
3. **Instrument production from the beginning.** Production traces reveal real failure patterns that offline tests miss.
4. **Standardize metrics.** "Task Completion" and "Faithfulness" should mean the same thing across projects.
5. **Match the metric to the unit.** Goldens define expectations; test cases structure evidence; traces preserve execution. Choose the metric only after confirming its required evidence exists.

## When not to use certain approaches

* **Do not use LLM-as-a-judge for everything.** Deterministic checks are cheaper and more consistent when they can answer the question.
* **Do not evaluate only the final answer.** An agent can return a good-looking answer without completing the task.
* **Do not test only happy paths.** Include missing information, ambiguous requests, invalid inputs, and tool failures.
* **Do not treat benchmark scores as production guarantees.** A benchmark measures its own tasks, not your users' tasks.

## Related

* [Day 16 · Agent Evaluation](/agents/agent-evaluation/) — evaluating agent task completion, tool selection, and trajectories
* [Day 17 · Retrieval-Augmented Generation](/agents/rag/) — grounding LLMs in external data
* [Day 15 · Agent Reliability and Failure Recovery](/agents/agent-reliability-and-failure-recovery/) — retries, timeouts, checkpoints, idempotency
