"use strict";

const FIELD_ALIASES = {
  name: ["name", "full_name", "fullname", "Name", "Full name", "Full Name"],
  email: ["email", "work_email", "Work email", "Work Email", "Email"],
  company: ["company", "organization", "Company", "Organization"],
  role: ["role", "job_title", "title", "Role", "Job title", "Job Title"],
  monthly_content_volume: [
    "monthly_content_volume",
    "volume",
    "Monthly content volume",
    "Monthly Content Volume",
    "Content volume",
  ],
  main_challenge: ["main_challenge", "challenge", "Main challenge", "Main Challenge"],
  message: ["message", "Message", "comments", "Comment", "Tell us about your current production workflow."],
  page_url: ["page_url", "pageUrl", "page URL", "Page URL", "referrer", "referer", "url"],
  submission_id: ["submission_id", "submissionId", "id", "number", "Netlify Submission ID"],
  form_name: ["form-name", "form_name", "formName", "form", "form_name"],
};

function parseNetlifyFormEvent(event) {
  const rawBody = decodeBody(event);
  const contentType = getHeader(event.headers, "content-type");
  const parsedBody = parseBody(rawBody, contentType);
  const payload = unwrapPayload(parsedBody);
  const fieldBag = collectFields(payload, parsedBody);
  const lead = normalizeLead(fieldBag, event);

  return {
    lead,
    rawPayload: {
      headers: safeHeaders(event.headers),
      queryStringParameters: event.queryStringParameters || {},
      body: parsedBody,
      payload,
      fields: fieldBag,
    },
    isEmpty: isEmptySubmission(lead, fieldBag, parsedBody),
  };
}

function decodeBody(event) {
  if (!event || !event.body) return "";
  if (event.isBase64Encoded) return Buffer.from(event.body, "base64").toString("utf8");
  return String(event.body);
}

function parseBody(rawBody, contentType = "") {
  if (!rawBody || !rawBody.trim()) return {};

  const trimmed = rawBody.trim();
  if (contentType.includes("application/json") || looksLikeJson(trimmed)) {
    return parseJsonSafely(trimmed) || {};
  }

  if (contentType.includes("application/x-www-form-urlencoded") || trimmed.includes("=")) {
    return Object.fromEntries(new URLSearchParams(trimmed));
  }

  return { raw: rawBody };
}

function unwrapPayload(parsedBody) {
  if (!parsedBody || typeof parsedBody !== "object") return {};

  if (typeof parsedBody.payload === "string") {
    const payload = parseJsonSafely(parsedBody.payload);
    if (payload) return payload;
  }

  if (parsedBody.payload && typeof parsedBody.payload === "object") return parsedBody.payload;
  return parsedBody;
}

function collectFields(payload, parsedBody) {
  const bag = {};
  mergeFields(bag, parsedBody);
  mergeFields(bag, payload);
  mergeFields(bag, payload.data);
  mergeFields(bag, payload.fields);
  mergeFields(bag, payload.human_fields);
  mergeFields(bag, payload.humanFields);

  return bag;
}

function mergeFields(target, source) {
  if (!source) return;

  if (Array.isArray(source)) {
    source.forEach((item) => {
      if (!item || typeof item !== "object") return;
      const key = item.name || item.key || item.label || item.title;
      const value = item.value ?? item.values ?? item.text;
      if (key) target[String(key)] = stringifyValue(value);
    });
    return;
  }

  if (typeof source === "object") {
    Object.entries(source).forEach(([key, value]) => {
      if (value && typeof value === "object" && !Array.isArray(value)) {
        if ("value" in value) {
          target[key] = stringifyValue(value.value);
          return;
        }
        if ("label" in value && "name" in value) {
          target[value.name] = stringifyValue(value.label);
          return;
        }
      }
      target[key] = stringifyValue(value);
    });
  }
}

function normalizeLead(fields, event) {
  const lead = {};

  Object.keys(FIELD_ALIASES).forEach((targetKey) => {
    lead[targetKey] = pickField(fields, FIELD_ALIASES[targetKey]);
  });

  lead.form_name = lead.form_name || fields["form-name"] || fields.form_name || "demo-request";
  lead.page_url = lead.page_url || getHeader(event.headers, "referer") || getHeader(event.headers, "referrer") || "";
  lead.submitted_at = new Date().toISOString();

  return lead;
}

function pickField(fields, aliases) {
  for (const alias of aliases) {
    if (fields[alias] !== undefined && fields[alias] !== null && String(fields[alias]).trim() !== "") {
      return String(fields[alias]).trim();
    }
  }

  const normalizedAliases = aliases.map(normalizeKey);
  const matchingEntry = Object.entries(fields).find(([key, value]) => {
    return normalizedAliases.includes(normalizeKey(key)) && value !== undefined && value !== null && String(value).trim() !== "";
  });

  return matchingEntry ? String(matchingEntry[1]).trim() : "";
}

function isEmptySubmission(lead, fields, parsedBody) {
  const hasLeadData = ["name", "email", "company", "role", "monthly_content_volume", "main_challenge", "message"].some(
    (key) => lead[key]
  );
  return !hasLeadData && Object.keys(fields || {}).length === 0 && Object.keys(parsedBody || {}).length === 0;
}

function getHeader(headers = {}, name) {
  const match = Object.keys(headers || {}).find((key) => key.toLowerCase() === name.toLowerCase());
  return match ? headers[match] : "";
}

function safeHeaders(headers = {}) {
  const blocked = new Set(["authorization", "cookie", "x-nf-client-connection-ip"]);
  return Object.fromEntries(
    Object.entries(headers || {}).filter(([key]) => !blocked.has(key.toLowerCase()))
  );
}

function parseJsonSafely(value) {
  try {
    return JSON.parse(value);
  } catch (_error) {
    return null;
  }
}

function looksLikeJson(value) {
  return (value.startsWith("{") && value.endsWith("}")) || (value.startsWith("[") && value.endsWith("]"));
}

function normalizeKey(value) {
  return String(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function stringifyValue(value) {
  if (value === undefined || value === null) return "";
  if (Array.isArray(value)) return value.map(stringifyValue).filter(Boolean).join(", ");
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

module.exports = {
  parseNetlifyFormEvent,
};
