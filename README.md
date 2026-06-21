# AI Post Factory Landing Page

Static landing page for AI Post Factory, deployed on Netlify.

# Netlify Form -> OpenAI -> Notion CRM Integration

## What This Integration Does

When someone submits the existing Netlify Form on the landing page:

1. Netlify keeps the normal form submission.
2. A Netlify Form outgoing webhook calls a secure Netlify Function.
3. The Function validates a shared secret in the webhook URL.
4. The Function parses and normalizes the Netlify Forms payload.
5. OpenAI classifies the lead with Structured Outputs.
6. The Function validates or updates the CRM schema in Notion.
7. The Function creates one new Notion lead page with the original form data, AI classification, lead score, next step and raw payload.

The frontend never calls Notion or OpenAI directly.

## Architecture

Netlify Form
-> Netlify Form Notification / Outgoing Webhook
-> `/.netlify/functions/netlify-form-to-notion?secret=TU_SECRETO`
-> OpenAI API
-> Notion API
-> Notion CRM

## Files

- `netlify/functions/netlify-form-to-notion.js`: secure webhook endpoint.
- `lib/parse-netlify-form.js`: robust Netlify payload parser.
- `lib/openai-classifier.js`: OpenAI Structured Outputs classifier and fallback logic.
- `lib/notion.js`: Notion schema validation/update and lead creation.
- `.env.example`: required environment variable names.
- `netlify.toml`: Netlify publish and Functions configuration.

## Required Environment Variables

Set these in Netlify, not in frontend code:

```bash
NOTION_TOKEN=
NOTION_DATABASE_ID=df293a3a-7d32-4447-b0b6-0b6ac63413f0
NOTION_DATA_SOURCE_ID=
NOTION_VERSION=2026-03-11
NETLIFY_TO_NOTION_SECRET=
OPENAI_API_KEY=
OPENAI_MODEL=gpt-5.4-mini
```

Do not commit real tokens.

## Notion Setup

1. Create a Notion integration from Notion settings.
2. Copy the internal integration token into `NOTION_TOKEN` in Netlify environment variables.
3. Open the CRM database in Notion.
4. Share the database with the Notion integration.
5. Use the database ID in `NOTION_DATABASE_ID`.

Given URL:

```text
https://www.notion.so/df293a3a7d324447b0b60b6ac63413f0?v=edb26b191a1f48ec85abbf5ba816e611&source=copy_link
```

Database ID:

```text
df293a3a-7d32-4447-b0b6-0b6ac63413f0
```

The `v=edb26b191a1f48ec85abbf5ba816e611` parameter is the view ID, not the main database ID.

## Notion API 2026 And Data Sources

This project defaults to:

```bash
NOTION_VERSION=2026-03-11
```

Modern Notion databases can contain data sources. The Function works like this:

1. If `NOTION_DATA_SOURCE_ID` is set, it uses `/v1/data_sources/{id}`.
2. If only `NOTION_DATABASE_ID` is set, it retrieves the database and tries to resolve the first `data_sources[0].id`.
3. If the database endpoint behaves like a legacy database, it falls back to legacy `/v1/databases/{id}` operations.
4. If the provided database ID is actually a data source ID, it attempts to detect that and use it as a data source.

If automatic resolution fails, set `NOTION_DATA_SOURCE_ID` explicitly. You can get it by retrieving the database through the Notion API and reading the `data_sources` array, or by checking Notion developer tooling once the database is shared with the integration.

## Notion CRM Properties

The Function creates missing properties and adds missing select options. It never deletes properties, options or data.

If a property already exists with an incompatible type, the Function logs a warning and does not modify it automatically.

### Base CRM Properties

- `Name`: title
- `Email`: email
- `Company`: rich_text
- `Role`: rich_text
- `Status`: select
  - `New Lead`
  - `Contacted`
  - `Qualified`
  - `Demo Scheduled`
  - `Proposal Sent`
  - `Won`
  - `Lost`
- `Source`: select
  - `Website`
  - `Netlify Form`
  - `Manual`
  - `Referral`
  - `LinkedIn`
- `Main Challenge`: select
  - `Versioning`
  - `Localization`
  - `Postproduction`
  - `VFX`
  - `Workflow Automation`
  - `Other`
- `Monthly Content Volume`: select
  - `1-10 videos/month`
  - `10-50 videos/month`
  - `50-100 videos/month`
  - `100+ videos/month`
  - `Not sure`
- `Message`: rich_text
- `Submitted At`: date
- `Page URL`: url
- `Netlify Submission ID`: rich_text
- `Raw Payload`: rich_text

### AI Properties

- `AI Category`: select
  - `Marketing Agency`
  - `Production Company`
  - `VFX Studio`
  - `Enterprise Marketing Team`
  - `Creator`
  - `Other`
- `AI Service Interest`: select
  - `Content Versioning`
  - `Localization`
  - `Postproduction`
  - `VFX Workflow`
  - `Workflow Automation`
  - `AI Consulting`
  - `Other`
- `AI Urgency`: select
  - `Low`
  - `Medium`
  - `High`
  - `Critical`
- `AI Lead Score`: number
- `AI Summary`: rich_text
- `AI Recommended Next Step`: select
  - `Schedule Demo`
  - `Send Follow-up Email`
  - `Request More Information`
  - `Qualify Lead`
  - `Low Priority`
- `AI Detected Language`: select
  - `Spanish`
  - `English`
  - `French`
  - `German`
  - `Italian`
  - `Portuguese`
  - `Other`
- `AI Main Pain Point`: select
  - `Too many content versions`
  - `Slow postproduction`
  - `High costs`
  - `Localization needs`
  - `VFX complexity`
  - `Workflow chaos`
  - `Lack of capacity`
  - `Other`
- `AI Sentiment`: select
  - `Interested`
  - `Neutral`
  - `Urgent`
  - `Price Sensitive`
  - `Unclear`
- `AI Raw Classification`: rich_text

## Form Fields

Detected Netlify Form:

```text
name="demo-request"
```

Detected visible fields:

- `name`
- `company`
- `email`
- `role`
- `volume`
- `challenge`
- `message`

The parser maps:

- `volume` -> `monthly_content_volume`
- `challenge` -> `main_challenge`

## OpenAI Classification

The Function uses the OpenAI Responses API with a strict JSON Schema when supported by the configured model.

Expected output:

```json
{
  "ai_category": "Marketing Agency",
  "ai_service_interest": "Content Versioning",
  "ai_urgency": "High",
  "ai_lead_score": 82,
  "ai_summary": "Short lead summary under 300 characters.",
  "ai_recommended_next_step": "Schedule Demo",
  "ai_detected_language": "English",
  "ai_main_pain_point": "Too many content versions",
  "ai_sentiment": "Interested"
}
```

If the Responses API fails, the Function tries Chat Completions with JSON Schema. If OpenAI still fails, the lead is saved in Notion with fallback AI values:

- `AI Category`: `Other`
- `AI Urgency`: `Low`
- `AI Lead Score`: `0`
- `AI Sentiment`: `Unclear`
- `AI Recommended Next Step`: `Request More Information`
- `AI Summary`: `AI classification failed.`

## Configure Netlify Environment Variables

In Netlify:

1. Open the site.
2. Go to `Site configuration`.
3. Go to `Environment variables`.
4. Add the variables listed in `.env.example`.
5. Redeploy the site.

## Configure Netlify Form Notification Webhook

In Netlify:

1. Go to `Site configuration`.
2. Go to `Forms`.
3. Go to `Form notifications`.
4. Click `Add notification`.
5. Choose `Outgoing webhook`.
6. Use this URL:

```text
https://resilient-clafoutis-03ef23.netlify.app/.netlify/functions/netlify-form-to-notion?secret=TU_SECRETO
```

`TU_SECRETO` must match `NETLIFY_TO_NOTION_SECRET`.

## Test The Function

After deploy and environment setup:

```bash
curl -X POST "https://resilient-clafoutis-03ef23.netlify.app/.netlify/functions/netlify-form-to-notion?secret=TU_SECRETO" \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Test Lead",
    "email": "test@example.com",
    "company": "Test Agency",
    "role": "Head of Production",
    "main_challenge": "Versioning",
    "monthly_content_volume": "10-50 videos/month",
    "message": "We need to adapt campaign videos into multiple social formats and languages.",
    "page_url": "https://resilient-clafoutis-03ef23.netlify.app/"
  }'
```

Expected response:

```json
{
  "success": true,
  "message": "Lead created in Notion with AI classification"
}
```

## Logs

Check logs in Netlify:

1. Go to the site dashboard.
2. Open `Functions`.
3. Select `netlify-form-to-notion`.
4. Review invocation logs.

Logs include form name, whether email/message existed, schema warnings and Notion page ID. Logs do not print tokens or webhook secrets.

## Common Errors

### 401 Unauthorized

The `secret` query parameter does not match `NETLIFY_TO_NOTION_SECRET`.

### 405 Method Not Allowed

The Function was called with a method other than `POST`.

### 500 Missing NOTION_TOKEN

Set `NOTION_TOKEN` in Netlify environment variables.

### 500 Missing NOTION_DATABASE_ID and NOTION_DATA_SOURCE_ID

Set at least one of these variables.

### 500 Missing OPENAI_API_KEY

Set `OPENAI_API_KEY` in Netlify environment variables.

### Notion schema warning

A property already exists with a different type. The Function will not delete or mutate that property automatically.

### Form submissions do not call the Function

Netlify Forms submissions are separate from Function webhooks. Configure the outgoing webhook in Form notifications.

### Function not found

Deploy through Git or Netlify CLI with `netlify.toml`. A simple static drag-and-drop deploy may not bundle Netlify Functions.

## Deployment Notes

This project now includes Netlify Functions. Deploying only static files is not enough for the webhook integration. Use a Git-connected Netlify deploy or Netlify CLI so Netlify can bundle `netlify/functions`.
