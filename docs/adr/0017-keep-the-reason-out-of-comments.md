---
status: accepted
---

# Keep the reason out of comments

Ditto's code has no comments. Nothing checks a comment, so it stays when the code under it changes, and an agent that reads it takes it for a rule. By December 2026 the TypeScript held about 3,800 of them, and one line in ten was a comment.

A reason goes where something can hold it:

1. **A name**, when the code looks wrong without it: `inputHashCoversGitignoredBreaths`, `localDockerCannotFence`.
2. **A type**, when a value has rules: a union for what may happen, a schema for what may arrive.
3. **An error message or a test**, when breaking the rule should be noticed.
4. **A lint rule**, when the same correction was given twice. Its message says what to write instead.
5. **An ADR or [the architecture](../architecture.md)**, when it is a decision or spans files. [ADR-0018](0018-write-down-what-is-owed-before-acting.md) holds the rules of the Durable Objects.

`ditto/no-comments` enforces this in every TypeScript, JavaScript and Astro script. A lint or type directive may stay and must give its reason. `scripts/no-comments.test.ts` does the same for stylesheets, Astro markup and the container image, whose reasons are in [its README](../../computer/README.md).

Two kinds of text stay. `.env.example` explains each setting where the owner fills it in, and Markdown may hold notes for its writers.

## Consequences

- A change that needs explaining needs a better name or a test first.
- `git log` and `git blame` still hold the comments removed in December 2026.
