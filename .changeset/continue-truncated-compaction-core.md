---
'@moonshot-ai/agent-core-v2': patch
---

When the context window squeezes the summary output budget, treat a length-finished compaction response containing only reasoning as recoverable and retry it with less early history.
