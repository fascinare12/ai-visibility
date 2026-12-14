# Running your own copy

This tool asks AI answer engines the questions a buyer would ask, then records
whether your brand is named, who is named instead, and which websites are cited.
This guide sets up a private copy that uses your own accounts and your own API
credit. Nothing is shared with the person who gave you the code.

You need a computer with [Node.js 22 or newer](https://nodejs.org) and about 30
minutes. Commands below are typed into a terminal opened in the project folder.

## 1. Install

```
npm install
```

## 2. Add your keys

Copy `.env.example` to a new file named `.env` and paste each key after its `=`.
`.env` stays on your computer and is never uploaded.

| Line in `.env` | Engine | Where to get the key | Rough cost per prompt |
|---|---|---|---|
| `ANTHROPIC_API_KEY` | Claude; also brand research, scoring and analysis | console.anthropic.com | $0.20 |
| `OPENAI_API_KEY` | ChatGPT | platform.openai.com | $0.10 |
| `GEMINI_API_KEY` | Gemini | aistudio.google.com (billing must be on) | $0.25 |
| `PERPLEXITY_API_KEY` | Perplexity | perplexity.ai, account settings, API | under $0.01 |
| `SERPAPI_API_KEY` | Google AI Overviews | serpapi.com | $0.05 |

Add only the engines you want. The Anthropic key is the one the tool cannot do
without, because research, scoring and the written analysis use it. Costs are
estimates from one brand's runs in December 2026; your provider's bill is the
real figure.

## 3. Create the database

With `DATABASE_URL` left empty, data is kept in a folder on your computer
(`.ai-visibility` in your user folder). That is enough to run audits and read
reports from the command line.

```
npm run cli -- migrate
```

To use the website from anywhere, create a free Postgres database at
[neon.tech](https://neon.tech), copy its connection string into `DATABASE_URL`,
and run `migrate` again.

## 4. Add a brand

Start the dashboard on your computer:

```
npm run dev
```

Open http://localhost:3200, choose **+ Add a brand** in the brand menu, and
enter a name and website. The tool researches the brand (about $0.80, one to
three minutes) and proposes competitors, topics, prompts and facts. Review,
edit and approve. Nothing is asked of the engines until you start a run.

If you were given a brand file instead, put it in the `brands` folder and import it:

```
npm run cli -- brand:import brands/<file>.json
```

Brand files stay on your computer: the `brands` folder is ignored by git, apart
from `brands/example.json`, which shows the format.

## 5. Run an audit

Every run shows its cost first and sends nothing until you add `--yes`.

```
npm run cli -- run --brand your-brand --size pulse --engines claude,chatgpt,gemini,perplexity,google-aio
npm run cli -- run --brand your-brand --size pulse --engines claude,chatgpt,gemini,perplexity,google-aio --yes
```

- `pulse` asks the small fixed set you compare over time. `standard` and `full` ask more.
- If some answers fail, `--resume <run id> --yes` retries only those.
- `--resume <run id> --add-engines gemini --yes` adds an engine to an existing run.

Then the two paid reading steps, each previewed the same way:

```
npm run cli -- assess --brand your-brand --yes     # sentiment and claims, about 2 cents an answer
npm run cli -- analyze --brand your-brand --yes    # written analysis and action list, about 40 cents
```

To save reviewing every claim by hand, check them against the brand's own
website. Reading the site is free; the check is previewed like everything else
(about $2 for 350 claims):

```
npm run cli -- factcheck --brand your-brand
npm run cli -- factcheck --brand your-brand --keep-pages --yes
```

## 6. Read the results

The dashboard tabs:

| Tab | What it shows |
|---|---|
| Brand perception | How often you are named and cited, by engine, and your rank among competitors |
| Topics & prompts | Every prompt and what each engine answered |
| Sources | Websites cited when you are named, and when you are left out |
| Accuracy | What the engines claim about you; tick the true ones to build your facts sheet |
| Trends | Change between runs, and which prompts are stable gaps |
| Strategy | The written analysis, with links to its evidence |
| Business | Leads, quotes and orders next to visibility (optional; see below) |
| Actions | The to-do list, with status and a spreadsheet download |
| Settings | Names, competitors, facts, prompts, engines and report plans |

## 7. Put the website online (optional)

1. Push the code to your own private GitHub repository.
2. Import that repository at [vercel.com](https://vercel.com).
3. In the Vercel project, open Settings, then Environment Variables, and add:
   - `DATABASE_URL`: your Neon connection string
   - `DASHBOARD_PASSWORD`: the password you will sign in with
   - `SESSION_SECRET`: any long random text
   - `ANTHROPIC_API_KEY`: needed for Add a brand and Write analysis on the website
4. Redeploy. The site refuses to open until the password and secret are set.

To let someone else read one brand's reports, create a view-only link under
Settings. It opens the report tabs for that brand only, with nothing editable,
and can be turned off at any time.

Audits themselves still run from your computer, so the other engine keys do not
need to go into Vercel.

## 8. Business figures (optional)

The Business tab reads monthly totals next to visibility. Load them by pasting
a CSV on that tab, or from a file:

```
npm run cli -- outcomes:import figures.csv --brand your-brand --source google-ads
```

The file needs a `period` column (like `2026-11`) and a `label` column (a search
term, campaign, lead source or product line), plus any of `topic`, `spend`,
`clicks`, `leads`, `quotes`, `quote_value`, `orders`, `order_value`. Load totals
only, never customer names.


## Keeping costs down

- Check the preview before every `--yes`.
- Use `pulse` for routine tracking and larger sizes only when you need the detail.
- Gemini is the most expensive engine per prompt because it runs many searches per answer.
- Re-scoring after you edit names or competitors is free: it re-reads stored answers.

## Things to know

- Prompt wording is fixed once a brand is approved, so runs stay comparable. To change a prompt, retire it and add a new one under Settings.
- Engines differ from each other and from one asking to the next. Read each engine on its own, and treat a single run as one reading.
- Answers come from each engine's API, which can differ from what its consumer app shows.
