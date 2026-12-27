---
status: accepted
---

# Let the operator include a model

Ditto runs in two modes: self-deployed, where the owner runs Ditto on their own Cloudflare account, and hosted, where one operator runs Ditto for other people. In both modes the operator may offer included models at their own cost, beside the model connections owners supply ([ADR-0003](0003-use-owner-supplied-model-access.md)). Self-deployed, the operator is the owner, so an included model is still the owner's own access. Hosted, it lets people start without a key. No setting records the mode: the one that did, and the license and OpenAI approval beside it, only gated the ChatGPT plan and went with it (#188).

Every included request goes through the account's Credentials object. A Bot never holds an operator credential, and there is one place to attribute usage and check a limit, without changing bots or turns.

## Any provider, with spending limits (2026-12-27)

The first version offered one Workers AI model and set no spending limit "while Ditto is early". [Spec #199](https://github.com/metaloozee/ditto/issues/199) changes both. Any provider works since #190, and the limit for each account since #191. Until #207 merges, there is no limit for the deployment.

- **Provider.** The operator can include a list of models from one provider that speaks OpenAI's chat completions API. Workers AI alone still works. A deployment uses one or the other, and setting both stops the deploy.
- **A refused operator key** is the operator's to fix, so owners read that the model isn't available, never that they should reconnect. Ditto asks the provider once more with a small request, because a provider can also refuse one message: if that one is answered, only the reply fails.
- **A removed model** keeps its name with every pair that used it. A waiting reply stays, says so, and moves only when the owner picks another model. Only Workers AI retires a model by itself (HTTP 410): from another provider, that status more likely means a wrong address or model ID, so the reply fails and the log says why.
- **Limits.** The operator can set a monthly limit in US dollars for each account and one for the deployment. One limit alone isn't enough: many accounts within theirs can still add up to a large bill, and one person can use up everyone's share.
- **Reserve, then settle.** Before a request, Ditto reserves the most it could cost, and afterwards replaces that with the real usage. Counting only afterwards would let requests that run together pass the limit together.
- **Where totals live.** The account's month is in its Credentials object. The deployment's month is in D1, changed by one conditional update, because no single object sees every account.

## Consequences

- Since bots can read private apps (#149), the gateway keeps no logs, because a log holds request and response bodies. Ditto therefore counts usage itself, and stores no message text with it.
- An answer that was cut off or reported no usage counts at its reserved cost. Near the limit, an owner can be stopped a little early, never late.
- The operator has to give prices for the models they include. A wrong price makes the limit wrong.
- Leaving a limit out means there is none. A hosted operator's bill is then bounded only by who they let sign in.
- Reaching a limit stops included models until the next month in UTC, or until the operator raises it. Work never moves to the owner's own key by itself.
