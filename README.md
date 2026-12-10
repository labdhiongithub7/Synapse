# Synapse

A visual workflow automation platform. Build a workflow on a canvas, run it durably, and watch each step execute live.

Live demo: <https://synapse-one-ashy.vercel.app>

## What it does

- **Canvas editor.** Drag trigger and action nodes onto a React Flow canvas, connect them, and configure each one in a side panel.
- **Durable execution.** Every run is an `Execution` row in Postgres, and each node runs as an Inngest step. A failed run retries the step instead of starting the workflow over (3 retries in production, 0 in development).
- **Live status.** Each node publishes `loading` / `success` / `error` to an Inngest realtime channel, so the canvas updates while the run is in progress.
- **Run inspector.** Every node writes a `NodeExecution` row with its input, output, status, timing and error, so a finished run can be opened at `/executions/[id]` and read step by step instead of only as a final output.
- **Credentials at rest.** API keys and SMTP passwords are encrypted with AES-256-GCM before they are stored, and a node can only use a credential that belongs to the run's owner.
- **Webhook security.** Stripe requests are checked against the `Stripe-Signature` header, Google Form requests against a shared secret header, and both endpoints have a per-workflow rate limit.
- **Saved state.** Workflows save their nodes and connections in a transaction; the list is searchable and paginated.

### Node types

| Node | What it does |
| --- | --- |
| Manual trigger | Starts the workflow when you press Run |
| Google Form trigger | Starts when the workflow's webhook URL is called with a form submission |
| Stripe trigger | Starts when the workflow's webhook URL is called with a Stripe event |
| HTTP Request | Calls an endpoint, resolves the URL and JSON body from Handlebars templates, and exposes the response to later nodes |
| AI Text Generation | Calls OpenAI (`gpt-4o-mini`) with a templated prompt and stores the generated text in a variable |
| Discord | Posts a message to a Discord webhook URL |
| Slack | Posts a message to a Slack incoming webhook URL |
| Telegram | Sends a message through a Telegram bot token |
| Gmail | Sends an email over SMTP |
| Wait | Pauses the run for a duration, capped at one hour |

## Stack

| Layer | Choice |
| --- | --- |
| Framework | Next.js 15 (App Router, Turbopack), React 19, TypeScript |
| API | tRPC v11 with TanStack Query |
| Database | PostgreSQL with Prisma |
| Auth | better-auth: email and password, GitHub OAuth, Google OAuth |
| Execution | Inngest: durable steps, retries, realtime status channels |
| AI | Vercel AI SDK with `@ai-sdk/openai` |
| Editor | React Flow (`@xyflow/react`) |
| UI | Tailwind CSS v4, shadcn/ui, Base UI |
| Billing | Polar (sandbox environment) |
| Tooling | Biome for lint and format, Sentry for error reporting (optional), GitHub Actions for CI |

## How a run works

```text
workflow.execute (tRPC)          or          POST /api/webhooks/{stripe|google-form}/[workflowId]
        |                                                  |
        +----------------------+---------------------------+
                               |
                               v
                sendWorkflowExecution() sends the Inngest event
                        "workflows/execute.workflow"
                               |
                               v
                executeWorkflow (src/inngest/functions.ts)
                  1. create the Execution row
                  2. load nodes and connections, topologically sort them
                  3. run each node through the executor registry,
                     passing the accumulating context from node to node,
                     and record a NodeExecution row (input, output, status, error)
                  4. mark the Execution successful with the final context as its output
                               |
                               v
                each executor publishes its node status to a realtime channel,
                and the canvas reflects it while the run is happening
```

Executors live next to their UI in `src/features/executions/components/<node>/executor.ts` and are registered in `src/features/executions/lib/executor-registry.ts`. Trigger executors live in `src/features/triggers/components/`. Adding a node type means adding a value to the `NodeType` enum, a dialog, a node component, and an executor.

## Project structure

```text
src/
  app/
    (auth)/            login and signup
    (dashboard)/       workflows list, workflow editor, executions, credentials
    api/
      trpc/            tRPC HTTP handler
      inngest/         Inngest serve handler
      webhooks/        per-workflow Stripe and Google Form trigger endpoints
  components/          shared UI: node selector, React Flow wrappers, shadcn primitives
  features/            one folder per domain: workflows, executions, credentials,
                       editor, triggers, auth, subscriptions
  inngest/             client, function, realtime channels, topological sort
  lib/                 db, auth, encryption, polar
prisma/                schema and migrations
```

## Getting started

Prerequisites: Node.js 20+, a PostgreSQL database, and the Inngest dev server (`inngest-cli` is a dev dependency).

```bash
npm install
cp .env.example .env        # fill in the values
npx prisma migrate dev      # create the schema
npm run dev:all             # Next.js and the Inngest dev server together
```

`npm run dev` runs only Next.js, and `npm run inngest:dev` runs only the Inngest dev server.

### Environment variables

`.env.example` lists everything. `DATABASE_URL`, `BETTER_AUTH_SECRET`, `ENCRYPTION_KEY` and `NEXT_PUBLIC_APP_URL` are required. OAuth, Polar, Inngest and Sentry variables are optional for local development. `ENCRYPTION_KEY` must be 32 bytes written as 64 hex characters, and it is required: there is no fallback key, so credentials cannot be encrypted or decrypted without it.

The webhook endpoints need a secret each: `STRIPE_WEBHOOK_SECRET` (from the Stripe endpoint you create) and `GOOGLE_FORM_WEBHOOK_SECRET` (any random string, pasted into the Apps Script the trigger dialog generates). Both endpoints reject unsigned requests, so set them before pointing a real webhook at the app.

`OPENAI_BASE_URL` and `OPENAI_MODEL` are optional. They let the AI node call any OpenAI-compatible API, such as Gemini's compatibility endpoint with a free key, instead of `api.openai.com`.

### Upgrading from an earlier version

Credentials saved before this version were encrypted with AES-256-CBC, sometimes with the hardcoded development key. Existing CBC values still decrypt if `ENCRYPTION_KEY` holds the same key they were written with. Values written with the old hardcoded key cannot be decrypted any more: delete those credentials and add them again.

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Next.js dev server with Turbopack |
| `npm run dev:all` | Next.js and the Inngest dev server via mprocs |
| `npm run build` | Production build |
| `npm run start` | Start the production build |
| `npm run lint` | Biome check |
| `npm test` | Encryption, signature and rate-limit unit tests |
| `npm run format` | Biome format and write |
| `npm run inngest:dev` | Inngest dev server |

## Limitations

What is not built yet, so nobody has to discover it the hard way:

- **Webhook secrets are per deployment, not per workflow.** `STRIPE_WEBHOOK_SECRET` and `GOOGLE_FORM_WEBHOOK_SECRET` are read from the environment, so one signing secret covers every workflow. Stripe issues one secret per endpoint, so a second Stripe endpoint means storing a second secret somewhere that does not exist yet.
- **The rate limiter needs the database.** It is a fixed window counter in Postgres (60 requests per minute per workflow). If the counter write fails the request is allowed through, because a run needs the database anyway.
- **Gemini and Anthropic node types exist in the database schema but have no executor.** They are not offered in the editor.
- **Billing uses Polar's sandbox**, so a paid plan cannot be purchased on the deployed demo.
- **Tests cover the crypto and webhook maths only.** `npm test` runs the encryption and signature checks; there are no end-to-end tests, because those need a database and the Inngest dev server.
- **Single-user workflows.** There are no team workspaces or shared credentials.
