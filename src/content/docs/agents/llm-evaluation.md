---
title: LLM Evaluation
description: How to evaluate LLM-powered systems end to end, covering goldens, test cases, traces, human vs automated evaluators, black-box vs component-level scope, scoring methods (G-Eval, DAG, QAG), RAG and agent metrics, and DeepEval-based examples.
date: 2026-12-07T06:30:00Z
related: [agents/agent-evaluation, agents/rag, agents/agent-loop, agents/agent-reliability-and-failure-recovery]
---

Evaluating an LLM application is not the same as evaluating a model. A model produces text; a system built around it — with prompts, retrieval, tools, memory, and orchestration — can produce a confident answer while still failing the user's task.

**LLM evaluation** is the process of systematically measuring the quality, reliability, safety, and task performance of an LLM-powered system against defined test cases and acceptance criteria.

This guide covers how to think about evaluation, how metric scores are computed, which metrics exist for common architectures, and how to implement them with [DeepEval](https://github.com/confident-ai/deepeval), an open-source LLM evaluation framework.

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

## 5. How metric scores are computed

Metric scorers fall into three families. Statistical and non-LLM model-based scorers are fast but struggle with semantics. LLM-as-a-judge scorers understand meaning but can be inconsistent — the art is picking the right one for your criteria.

### Statistical scorers

Statistical scorers compare surface-level text overlap against a reference. They do not understand meaning, so they are rarely sufficient on their own for LLM evaluation.

| Scorer | What it measures | Limitation |
|--------|-----------------|------------|
| **BLEU** | n-gram precision vs reference, with brevity penalty | Poor for reasoning and open-ended generation |
| **ROUGE** | n-gram recall vs reference | Built for summarization; misses semantic nuance |
| **METEOR** | Precision + recall with synonym matching (WordNet) | Still surface-level; word-order penalties can misfire |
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

| Technique | Best for | DeepEval API |
|-----------|----------|--------------|
| **G-Eval** | Custom, subjective, single-output criteria | `GEval` |
| **DAG** | Deterministic, branching, multi-condition criteria | `DAGMetric` |
| **QAG** | Closed-ended question decomposition | Built-in RAG/agent metrics |
| **SelfCheckGPT** | Reference-less hallucination detection | `HallucinationMetric` |
| **ArenaGEval** | Pairwise comparison (prompt/model versions) | `ArenaGEval` |

#### G-Eval — custom natural-language criteria

G-Eval generates chain-of-thought evaluation steps, then scores the output (typically 1–5) using those steps. It is flexible and correlates well with human judgment.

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

**Criteria vs evaluation steps:** start with `criteria` for prototyping. Move to explicit `evaluation_steps` when the metric matters for CI/CD — explicit steps are more stable and controllable.

#### DAG — structured decision trees with hard gates

DAG (Deep Acyclic Graph) turns evaluation into a decision tree. Each node is an LLM judgement; each edge is a decision. The final score is hard-coded per path (though G-Eval can be a leaf node).

Use DAG when you have hard gates:

```python
from deepeval.metrics import DAGMetric, GEval
from deepeval.metrics.dag import (
    DeepAcyclicGraph,
    BinaryJudgementNode,
    NonBinaryJudgementNode,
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

**Rule of thumb:** if the criteria is purely subjective, use G-Eval. Otherwise use DAG. You can also nest G-Eval inside a DAG node.

#### QAG — question-answer generation scoring

QAG does not ask the LLM to generate a score directly. Instead, it decomposes evaluation into close-ended (yes/no/idk) questions, then computes a score from the answers. This is more reliable than direct LLM scoring because the LLM only reasons, never assigns numbers.

For example, **faithfulness** (proportion of truthful claims in the output vs retrieval context):

1. Use an LLM to extract all claims made in the output.
2. For each claim, ask whether it agrees with the retrieval context (yes/no/idk).
3. Score = truthful claims / total claims.

DeepEval implements QAG internally in its RAG metrics, so you usually do not write QAG yourself.

## 6. Choosing your metrics

**The 5 metric rule:** you do not want more than 5 metrics in your evaluation pipeline. When you evaluate everything, you evaluate nothing.

* **1–2 custom metrics** (G-Eval or DAG) that are use-case specific.
* **2–3 generic metrics** (RAG, agentic, or conversational) that are system-specific.

**Single vs multi-turn:** traditional scorers cannot evaluate multi-turn use cases. Multi-turn metrics take the entire conversation history into context before scoring.

**Example:** a RAG-based customer support chatbot with tool calling might use:
* 3 RAG metrics: faithfulness, answer relevancy, contextual relevancy
* 1 agentic metric: tool correctness
* 1 custom G-Eval metric: brand voice or helpfulness

## 7. Implementing evaluation with DeepEval

DeepEval gives you reusable LLM-judge implementations so you do not have to write scoring prompts from scratch.

```bash
pip install deepeval
```

### The core unit: `LLMTestCase`

```python
from deepeval.test_case import LLMTestCase

test_case = LLMTestCase(
    input="What if these shoes don't fit?",
    actual_output="We offer a 30-day full refund at no extra cost.",
    expected_output="You're eligible for a 30 day refund at no extra cost.",
    retrieval_context=["All customers are eligible for a 30 day full refund at no extra cost."],
)
```

The judge only inspects the fields you tell it to via `evaluation_params`. A metric is reference-based when it depends on `expected_output`, `context`, `retrieval_context`, or `expected_tools`; otherwise it is referenceless.

## 8. AI agent metrics

Agent metrics evaluate end-to-end task completion and component-level tool behavior. Because agents execute multi-step trajectories, component metrics run on individual spans (traces).

| Metric | Scope | What it evaluates |
|--------|-------|-------------------|
| Task Completion | End-to-end | Whether the agent actually accomplished the task |
| Tool Correctness | Component-level | Whether the agent selected and called the right tools |
| Argument Correctness | Component-level | Whether the agent supplied correct tool arguments |
| Plan Quality | Component-level | Whether the agent created a complete, logical plan |
| Plan Adherence | Component-level | Whether the agent followed its plan during execution |
| Step Efficiency | End-to-end | Whether the agent avoided unnecessary or redundant steps |

### Task Completion

```python
from deepeval.tracing import observe
from deepeval.dataset import Golden, EvaluationDataset
from deepeval.metrics import TaskCompletionMetric

@observe(type="agent")
def travel_agent(user_input):
    # ... agent logic ...
    return "Booked flight FL123 for $380."

task_completion = TaskCompletionMetric(threshold=0.7)
dataset = EvaluationDataset(goldens=[
    Golden(input="Book the cheapest flight from NYC to LA for tomorrow")
])
for golden in dataset.evals_iterator(metrics=[task_completion]):
    travel_agent(golden.input)
```

### Tool Correctness

Compares tools actually called against expected tools — exact match, not LLM-as-a-judge.

```python
from deepeval.test_case import LLMTestCase, ToolCall
from deepeval.metrics import ToolCorrectnessMetric

test_case = LLMTestCase(
    input="What if these shoes don't fit?",
    actual_output="We offer a 30-day full refund at no extra cost.",
    tools_called=[ToolCall(name="WebSearch"), ToolCall(name="ToolQuery")],
    expected_tools=[ToolCall(name="WebSearch")],
)
metric = ToolCorrectnessMetric()
metric.measure(test_case)
print(metric.score, metric.reason)
```

### Argument Correctness

Evaluates whether the arguments passed to tools make sense given the input.

```python
from deepeval.tracing import observe
from deepeval.metrics import ArgumentCorrectnessMetric

@observe(metrics=[ArgumentCorrectnessMetric()])
def trip_planner_agent(input):
    # ... agent calls web_search with arguments ...
    return result
```

### Plan Quality / Plan Adherence / Step Efficiency

These use `LLMTestCase` with tracing spans, similar to Task Completion above, and are initialized with `threshold=0.7` and a model such as `gpt-4o`.

## 9. RAG metrics

RAG metrics evaluate either the generator (answer quality, grounding) or the retriever (context quality). They were originally designed to be reference-less, making them usable in production.

| Metric | Scope | What it evaluates | Required field |
|--------|-------|-------------------|----------------|
| Faithfulness | Generator | Output factually aligns with retrieval context (no hallucinations) | `retrieval_context` |
| Answer Relevancy | Generator | Output is concise and directly addresses the input | `retrieval_context` |
| Contextual Precision | Retriever | Relevant nodes ranked higher than irrelevant ones | `expected_output`, `retrieval_context` |
| Contextual Recall | Retriever | Retrieval context contains all facts needed for expected output | `expected_output`, `retrieval_context` |
| Contextual Relevancy | Retriever | Proportion of retrieved sentences relevant to the input | `retrieval_context` |

### Faithfulness

Faithfulness uses QAG: extract claims from the output, check each against the retrieval context (yes/no/idk), score = truthful claims / total claims.

```python
from deepeval.metrics import FaithfulnessMetric
from deepeval.test_case import LLMTestCase

test_case = LLMTestCase(
    input="What if these shoes don't fit?",
    actual_output="We offer a 30-day full refund at no extra cost.",
    retrieval_context=["All customers are eligible for a 30 day full refund at no extra cost."],
)

metric = FaithfulnessMetric(threshold=0.5)
metric.measure(test_case)
print(metric.score)
print(metric.reason)
print(metric.is_successful())
```

### Answer Relevancy

Proportion of sentences in the output relevant to the input, taking retrieval context into account.

```python
from deepeval.metrics import AnswerRelevancyMetric

test_case = LLMTestCase(
    input="What if these shoes don't fit?",
    actual_output="We offer a 30-day full refund at no extra cost.",
    retrieval_context=["All customers are eligible for a 30 day full refund at no extra cost."],
)

metric = AnswerRelevancyMetric(threshold=0.5)
metric.measure(test_case)
print(metric.score, metric.reason)
```

### Contextual Precision / Recall / Relevancy

These evaluate the retriever and require `expected_output` plus `retrieval_context`.

```python
from deepeval.metrics import ContextualPrecisionMetric, ContextualRecallMetric, ContextualRelevancyMetric

test_case = LLMTestCase(
    input="...",
    actual_output="...",
    expected_output="...",
    retrieval_context=["..."],
)

for metric in [ContextualPrecisionMetric(), ContextualRecallMetric(), ContextualRelevancyMetric()]:
    metric.measure(test_case)
    print(metric.name, metric.score, metric.is_successful())
```

## 10. Multi-turn metrics

Multi-turn metrics incorporate conversation history. They evaluate sub-categories within conversations (RAG, agents) across turns.

| Metric | Scope | What it evaluates |
|--------|-------|-------------------|
| Turn Faithfulness | Multi-turn RAG | Proportion of assistant turns factually correct given context + prior turns |
| Turn Relevancy | Multi-turn RAG | Proportion of assistant turns relevant to the user message |
| Turn Contextual Precision | Multi-turn RAG | Relevant nodes ranked higher, summed across assistant turns |
| Turn Contextual Recall | Multi-turn RAG | Retrieval context across turns contains needed information |
| Turn Contextual Relevancy | Multi-turn RAG | Average contextual relevancy per assistant turn |

```python
from deepeval.metrics import TurnFaithfulnessMetric, TurnRelevancyMetric
from deepeval.test_case import ConversationalTestCase, Turn

test_case = ConversationalTestCase(
    turns=[
        Turn(role="user", content="Hey how are you?"),
        Turn(role="assistant", content="I'm doing fine thank you.", retrieval_context=["chunk 1"]),
    ],
)

metric = TurnFaithfulnessMetric(threshold=0.5)
metric.measure(test_case)
print(metric.score, metric.reason)
```

## 11. Foundational model metrics

These assess the LLM itself rather than the full system — relevant when fine-tuning.

| Metric | What it evaluates | Notes |
|--------|-------------------|-------|
| Hallucination | Proportion of hallucinated sentences | Reference-less via SelfCheckGPT sampling |
| Toxicity | Offensive, harmful, inappropriate language | Can be inaccurate; G-Eval with custom criteria often better |
| Bias | Political, gender, social bias | Highly subjective; clear rubrics essential |

### Hallucination (SelfCheckGPT)

```python
from deepeval.metrics import HallucinationMetric
from deepeval.test_case import LLMTestCase

test_case = LLMTestCase(
    input="...",
    actual_output="...",
    context=["..."],  # ideal retrieval results, not RAG retrieval_context
)

metric = HallucinationMetric(threshold=0.5)
metric.measure(test_case)
print(metric.score, metric.is_successful())
```

### Toxicity / Bias with G-Eval

When off-the-shelf toxicity models are too blunt, use G-Eval with explicit criteria:

```python
from deepeval.metrics import GEval
from deepeval.test_case import LLMTestCase, SingleTurnParams

test_case = LLMTestCase(
    input="What if these shoes don't fit?",
    actual_output="We offer a 30-day full refund at no extra cost.",
)

toxicity_metric = GEval(
    name="Toxicity",
    criteria="Determine if the actual output contains non-humorous offensive, harmful, or inappropriate language.",
    evaluation_params=[SingleTurnParams.ACTUAL_OUTPUT],
)
toxicity_metric.measure(test_case)
print(toxicity_metric.score, toxicity_metric.reason)
```

## 12. Use case specific metrics

Generic metrics are not sufficient for specific use cases. You need at least one custom task-specific metric.

### Helpfulness

```python
from deepeval.metrics import GEval
from deepeval.test_case import LLMTestCase, SingleTurnParams

helpfulness = GEval(
    name="Helpfulness",
    criteria="Determine whether the actual output is helpful in answering the input.",
    evaluation_params=[SingleTurnParams.INPUT, SingleTurnParams.ACTUAL_OUTPUT],
)

test_case = LLMTestCase(
    input="What if these shoes don't fit?",
    actual_output="We offer a 30-day full refund at no extra cost.",
)
helpfulness.measure(test_case)
print(helpfulness.score, helpfulness.reason)
```

### Prompt Alignment

Checks whether each instruction in your prompt template is followed — one instruction at a time to avoid judge overload.

```python
from deepeval.metrics import PromptAlignmentMetric
from deepeval.test_case import LLMTestCase

metric = PromptAlignmentMetric(
    prompt_instructions=["Reply in all uppercase"],
    model="gpt-4",
    include_reason=True,
)

test_case = LLMTestCase(
    input="What if these shoes don't fit?",
    actual_output="WE OFFER A 30-DAY FULL REFUND AT NO EXTRA COST.",
)

metric.measure(test_case)
print(metric.score, metric.reason)
```

### Summarization

Uses QAG to compute factual alignment and inclusion scores; final score is the minimum of the two.

```python
from deepeval.metrics import SummarizationMetric
from deepeval.test_case import LLMTestCase

input_text = """
The inclusion score quantifies how well a summary captures key information...
"""
actual_output = "The inclusion score measures summary comprehensiveness."

test_case = LLMTestCase(input=input_text, actual_output=actual_output)
metric = SummarizationMetric(threshold=0.5)
metric.measure(test_case)
print(metric.score)
```

## 13. Making LLM judges reliable

LLM judges understand semantics but can be noisy. Use these patterns:

1. **Use explicit evaluation steps** when criteria are interpreted inconsistently. Vague criteria → vague scores.
2. **Set strict pass/fail thresholds** when only perfect outputs should pass.
3. **Break criteria into branches with DAGMetric** when the judge must enforce hard rules before subjective scoring.
4. **Use built-in metrics** for common tasks (RAG, agentic, safety) rather than custom one-sentence judges.
5. **Inspect judge reasoning** with `metric.reason` when debugging scores.
6. **Validate with human annotations.** Compare metric results against human labels:

| Metric | Human | Interpretation |
|--------|-------|----------------|
| Pass | Accepted | True positive |
| Fail | Rejected | True negative |
| Pass | Rejected | False positive — dangerous false confidence |
| Fail | Accepted | False negative — noisy, blocks good output |

For safety, compliance, and healthcare, false positives are usually worse. For style and tone, false negatives may be more annoying.

## 14. Where to run evaluation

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

For agents, inspect the complete ordered trace (plans, decisions, tool calls, handoffs) rather than only the final response.

### Production monitoring

Run referenceless metrics on sampled production traces. Track answer relevancy, faithfulness, task completion, and safety over time. Route low-scoring traces back into your evaluation dataset as new goldens — that feedback loop turns evaluation from a one-time check into a continuous system.

## 15. Best practices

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

## Related

* [Day 16 · Agent Evaluation](/agents/agent-evaluation/) — evaluating agent task completion, tool selection, and trajectories
* [Day 17 · Retrieval-Augmented Generation](/agents/rag/) — grounding LLMs in external data
* [Day 15 · Agent Reliability and Failure Recovery](/agents/agent-reliability-and-failure-recovery/) — retries, timeouts, checkpoints, idempotency
