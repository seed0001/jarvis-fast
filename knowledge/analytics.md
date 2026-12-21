# Token usage, cost and telemetry
## Where the numbers come from
src/llm.js records usage returned by OpenRouter for completed requests when the provider supplies it. src/local.js records a local inference as a spend event with a local model name and zero API dollars when Ollama returns counters. src/analytics.js aggregates events into hourly buckets and preserves daily files under data/analytics. The analytics tool and desktop Analytics view read those buckets. Raw data/log.jsonl and its rotated predecessor provide the detail that is still retained.

## Reading token usage
Compare prompt tokens, completion tokens, reported cached prompt tokens and cost for the same model, provider and time window. The input to a draft can include tool descriptions, history, recent tool results, recalled memory, live state and the latest request. Tool rounds resend context and add new results. Claim checks and some recall follow-ups also send substantial context. A small spoken answer can follow several large prompts. For actual figures call analytics cost for the requested dates.

## Limits of the measurements
A missing cache field can reflect missing provider telemetry or an older log format. Local Ollama counters and OpenRouter counters describe different workloads. If local models appear in the analytics model breakdown, use the model breakdown or raw events when reporting a paid-only token total. Subscription CLI events track calls and trouble, and generally lack comparable token counts in Jarvis's analytics. Interrupted streams may end before usage arrives. The OpenRouter balance is an account figure, potentially including other apps. Machine power is a separate sensor estimate.
