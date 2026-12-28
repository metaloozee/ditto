---
status: accepted
---

# Let the operator include a model

Ditto runs in two modes: self-deployed, where the owner runs Ditto on their own Cloudflare account, and hosted, where one operator runs Ditto for other people. In both modes the operator may offer included models at their own cost, beside the model connections owners supply ([ADR-0003](0003-use-owner-supplied-model-access.md)). Self-deployed, the operator is the owner, so an included model is still the owner's own access. Hosted, it lets people start without a key. No setting records the mode: the one that did, and the license and OpenAI approval beside it, only gated the ChatGPT plan and went with it (#188).

Every included request goes through the account's Credentials object. A Bot never holds an operator credential, and there is one place to attribute usage and check a limit, without changing bots or turns.

## Any provider, with spending limits (2026-12-27)

The first version offered one Workers AI model and set no spending limit "while Ditto is early". [Spec #199](https://github.com/metaloozee/ditto/issues/199) changes both. Any provider works since #190, the limit for each account since #191, and the one for the deployment since #207.

- **Provider.** The operator can include a list of models from one provider that speaks OpenAI's chat completions API. Workers AI alone still works. A deployment uses one or the other, and setting both stops the deploy.
- **A refused operator key** is the operator's to fix, so owners read that the model isn't available, never that they should reconnect. Ditto asks the provider once more with a small request, because a provider can also refuse one message: if that one is answered, only the reply fails.
- **A removed model** keeps its name with every pair that used it. A waiting reply stays, says so, and moves only when the owner picks another model. Only Workers AI retires a model by itself (HTTP 410): from another provider, that status more likely means a wrong address or model ID, so the reply fails and the log says why.
- **Limits.** The operator can set a monthly limit in US dollars for each account and one for the deployment. One limit alone isn't enough: many accounts within theirs can still add up to a large bill, and one person can use up everyone's share.
- **Reserve, then settle.** Before a request, Ditto reserves the most it could cost, and afterwards replaces that with the real usage. Counting only afterwards would let requests that run together pass the limit together. No provider tells the token count beforehand for every model, so Ditto takes one token for each byte of the request, the most a tokenizer can make of text, and 1,024 for what the provider adds unseen, such as its instructions for using tools (804 is the most Anthropic documents). It never takes more than the context window. Always reserving the whole window would leave a small limit without room for one short message.
- **Where totals live.** The account's month is in its Credentials object. The deployment's month is in D1, changed by one conditional update, because no single object sees every account.
- **Each account writes its own total there**, never a difference. The deployment's total is their sum. Every write carries a revision, and an older one changes nothing, so a write can be repeated, arrive late or lose its answer without counting twice or giving back what was spent. A shared total that goes up and down would need every request's ID kept in D1 to be as safe. The cost is one read per account active that month for each request.
- **When D1 can't be reached, the request isn't sent.** It waits like in an outage, and Ditto keeps checking. Sending it uncounted would leave the operator's bill without a limit for as long as the fault lasts. Without a deployment limit, included models don't need D1.
- **The deployment's total stays private.** Owners read only that the limit was reached. Whether it was reached never depends on the size of their request: Ditto stops when there is no room for the dearest request any included model allows. Otherwise an owner could try requests of different sizes and work out what is left.
- **Accounts look for room themselves.** Nothing calls them when there is room again, since one object calling every account wouldn't scale. A stopped account looks after at most 15 minutes, when its owner opens Ditto or sends something, and within the first minute of a new month, spread so that they don't all come at once.

## Consequences

- Since bots can read private apps (#149), the gateway keeps no logs, because a log holds request and response bodies. Ditto therefore counts usage itself, and stores no message text with it.
- An answer that was cut off or reported no usage counts at its reserved cost. So does a request that ended in a 408, 424, 499 or 5xx, or got no answer at all, because the model may have worked before it failed or a gateway gave up. Bedrock, for one, sends a 408 when its model timed out and a 424 when it failed midway. Its reply then waits like in an outage, instead of ending after it was counted. Any other status refuses the request and counts nothing. One rule (`mayHaveWorked`) decides both. Near a limit, owners can be stopped a little early, never late. The deployment stops early by up to one request at its dearest.
- An outage therefore counts: each request it interrupts once in full, and then only probes, which are small and allow 256 tokens of answer. While an included model is unavailable, the wait between its probes doubles up to an hour, not five minutes, which makes about 35 on the first day and 24 on each later one. At $0.30 and $1.20 per million input and output tokens, the first day adds about 2 cents, and at $5 and $25 about 43. The cost is that a reply can wait up to an hour after a long outage, unless its owner checks. If probes pass while replies still fail, each waiting reply counts in full at every try, on the same schedule.
- The operator has to give prices for the models they include. A wrong price makes the limit wrong.
- Leaving a limit out means there is none. Without the deployment's, a hosted operator's bill is bounded only by who they let sign in.
- An operator who sets the deployment's limit in the middle of a month counts what an account spent before from the next time that account uses Ditto.
- Reaching a limit stops included models until the next month in UTC, or until the operator raises it. Work never moves to the owner's own key by itself.
