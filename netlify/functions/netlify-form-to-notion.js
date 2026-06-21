"use strict";

const crypto = require("crypto");
const { parseNetlifyFormEvent } = require("../../lib/parse-netlify-form");
const { classifyLeadWithOpenAI } = require("../../lib/openai-classifier");
const { createLeadInNotion } = require("../../lib/notion");

exports.handler = async function handler(event) {
  if (event.httpMethod !== "POST") {
    return jsonResponse(405, { error: "Method Not Allowed" });
  }

  const authResult = validateWebhookSecret(event, process.env.NETLIFY_TO_NOTION_SECRET);
  if (!authResult.ok) return jsonResponse(authResult.status, { error: authResult.error });

  const envError = validateEnvironment(process.env);
  if (envError) return jsonResponse(500, { error: envError });

  let parsed;
  try {
    parsed = parseNetlifyFormEvent(event);
  } catch (error) {
    console.warn("[lead-webhook] Payload parsing failed", { message: safeError(error) });
    return jsonResponse(400, { error: "Invalid payload" });
  }

  if (parsed.isEmpty) {
    console.warn("[lead-webhook] Empty payload received");
    return jsonResponse(400, { error: "Payload empty" });
  }

  console.info("[lead-webhook] Received lead submission", {
    formName: parsed.lead.form_name,
    hasEmail: Boolean(parsed.lead.email),
    hasMessage: Boolean(parsed.lead.message),
  });

  let classification;
  try {
    classification = await classifyLeadWithOpenAI({
      lead: parsed.lead,
      rawPayload: parsed.rawPayload,
      apiKey: process.env.OPENAI_API_KEY,
      model: process.env.OPENAI_MODEL || "gpt-5.4-mini",
    });
  } catch (error) {
    console.warn("[lead-webhook] Unexpected OpenAI classification error", { message: safeError(error) });
    return jsonResponse(500, { error: "OpenAI classification error" });
  }

  try {
    const notionResult = await createLeadInNotion({
      env: process.env,
      lead: parsed.lead,
      classification,
      rawPayload: parsed.rawPayload,
    });

    if (notionResult.schemaWarnings.length > 0) {
      console.warn("[lead-webhook] Notion schema warnings", { warnings: notionResult.schemaWarnings });
    }

    console.info("[lead-webhook] Lead created in Notion", {
      pageId: notionResult.page.id,
      targetMode: notionResult.target.mode,
      targetResolvedFrom: notionResult.target.resolvedFrom,
    });

    return jsonResponse(200, {
      success: true,
      message: "Lead created in Notion with AI classification",
    });
  } catch (error) {
    console.error("[lead-webhook] Notion lead creation failed", { message: safeError(error) });
    return jsonResponse(500, { error: "Error creating lead in Notion" });
  }
};

function validateWebhookSecret(event, expectedSecret) {
  if (!expectedSecret) {
    console.error("[lead-webhook] Missing NETLIFY_TO_NOTION_SECRET");
    return { ok: false, status: 500, error: "Missing webhook secret configuration" };
  }

  const providedSecret = event.queryStringParameters?.secret || getSecretFromRawUrl(event.rawUrl);
  if (!providedSecret || !safeEqual(providedSecret, expectedSecret)) {
    console.warn("[lead-webhook] Unauthorized webhook attempt");
    return { ok: false, status: 401, error: "Unauthorized" };
  }

  return { ok: true };
}

function validateEnvironment(env) {
  if (!env.NOTION_TOKEN) return "Missing NOTION_TOKEN";
  if (!env.NOTION_DATABASE_ID && !env.NOTION_DATA_SOURCE_ID) {
    return "Missing NOTION_DATABASE_ID and NOTION_DATA_SOURCE_ID";
  }
  if (!env.OPENAI_API_KEY) return "Missing OPENAI_API_KEY";
  return null;
}

function getSecretFromRawUrl(rawUrl) {
  if (!rawUrl) return "";
  try {
    return new URL(rawUrl).searchParams.get("secret") || "";
  } catch (_error) {
    return "";
  }
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function jsonResponse(statusCode, body) {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
    body: JSON.stringify(body),
  };
}

function safeError(error) {
  return error && error.message ? error.message : String(error);
}
