# Ask: a question about the books, answered by Claude (proof of concept)

## 1. Does Claude Max include API usage this app may use?

Yes. Both pages were read on 2026-12-30.

The subscription and the API are separate products with separate bills.
[Why is Claude API usage billed separately from my paid Claude plan?](https://support.claude.com/en/articles/9876003) says:

> "A paid Claude subscription enhances your chat experience, and the Claude API is billed separately."

> "Claude Max, Ultra, and Team plans include monthly credits for the Claude API."

[Monthly API credits for Max, Ultra, and Team plans](https://support.claude.com/en/articles/17154008-monthly-api-credits-for-max-ultra-and-team-plans) gives the details:

- **How much:** the table "Monthly credits by plan" lists Max at 100 USD a month and Ultra at 200 USD. Pro gets none: "Free, Pro, and Enterprise plans aren't eligible."
- **What for:** "Use them to build Claude into your own apps and agents with the Claude API."
- **How to claim:** "To claim your credit, you link a Claude Console organization to your plan."
- **How to use:** "Everyone with an API key in the linked organization draws from the same balance." (under "How the credits work"; the page says it again under "For Team Owners and Primary Owners": "Everyone with an API key in the linked organization can use the balance.")
- **No rollover:** "Doesn't roll over. Unused credits expire at the end of each billing cycle."
- **When it is used up:** "If the organization has no other credits, API requests stop until your next monthly credits arrive." And: "Usage is never charged to your Claude plan."

Conclusion: a Max plan carries a monthly API credit, and this app may use it.
The credit is reached with an API key of the Console organization that is linked to the plan.
There is no way to use the Max sign-in itself from an app.
So "use Max" and "the user brings their own key" are the same thing in the app: the user pastes a key.
Without a Max plan the same key works, paid from the organization's own credit.

## 2. What was built

A page called Ask, reached from More. It takes an Anthropic API key and one question, and shows one answer.

- **The page** is `v2/app/routes/ask.tsx`; its data code is `v2/app/data/ask.ts`.
- **The key** is kept in the browser's `localStorage` (`ekakeibo.anthropic-key`). "Remove" deletes it.
- **What is sent:** the browser gathers the books as JSON: accounts with balances, categories, this month's budgets, budgets and cash flow for this month and the three before it, and the latest transactions as the list gives them (its first page), each with its date, account, description, category, amount and note. This is not a summary: the transactions go out line by line, and they include those of accounts that other people share with the person. The browser posts the question and that JSON to the app's own server, `POST /api/ask`, with the key in the `X-Anthropic-Key` header.
- **Who may ask:** where the server has a database, `POST /api/ask` is one of the routes behind sign-in. Without a valid session it answers 401 `signed_out`. Each person may ask 20 times a minute, then it answers 429 `too_many_requests`; the general limit of the API counts as well. Where the server runs without a database (the sample preview, `pnpm dev:no-db`) no session can exist and no real books exist, so the route answers everybody there.
- **The server** (`v2/server/ask.ts`) forwards them to Anthropic's Messages API with the key. It does not store, log or send back the key, and it has no key of its own. The model is `claude-opus-5-6`, with at most 1000 tokens for the answer. No streaming, no history: each question stands alone.
- **To Anthropic go** the question and that JSON of the books. Nothing else.
- **Errors** from Anthropic, such as a wrong key, are shown on the page in Anthropic's words.

### Try it on a phone

1. Start the preview with made-up books. In `v2/`, either `pnpm phone` (Tailscale; see `v2/README.md`, "On a phone"), or the preview command in `docs/changes/JV-519.md` (`node scripts/preview.ts`).
2. Open the printed address on the phone. With the preview command, sign in with the preview code.
3. Tap More, then Ask.
4. Get a key at <https://console.anthropic.com> (Settings, API keys). With a Max plan, use the Console organization that is linked to the plan, so that the monthly credit pays.
5. Paste the key, type a question such as "What did I spend most on last month?", and tap Send.

On a computer, `pnpm dev:no-db` shows the same page with the sample data held in the browser.

## 3. What a full version would still need

- **All the data.** The model sees recent figures and the latest transactions only. A full version gives it tools that query the books, so it can answer about any period.
- **Streaming and conversation.** Show the answer as it comes, and keep earlier questions so a follow-up works.
- **A better place for the key.** `localStorage` can be read by any script on the page. Options are a key kept encrypted on the server per person, or one key of the household.
- **Cost limits.** There is a limit of 20 questions a minute per person. Still missing: a cap per person and per day, and a view of what was spent.
- **Consent.** Real books go to Anthropic. The page says what is sent; the person is not yet asked to agree before the first question.
- **Shared books.** Today the transactions of accounts that others share with the person are sent too. Decide whether they may be.
- **Formatting of answers.** The answer is shown as plain text; Markdown from the model is not rendered.
