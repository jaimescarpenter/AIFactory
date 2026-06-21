"use strict";

const NOTION_API_BASE = "https://api.notion.com/v1";
const DEFAULT_NOTION_VERSION = "2026-03-11";
const RICH_TEXT_LIMIT = 1800;

const CRM_SCHEMA = {
  Name: { type: "title" },
  Email: { type: "email" },
  Company: { type: "rich_text" },
  Role: { type: "rich_text" },
  Status: {
    type: "select",
    options: ["New Lead", "Contacted", "Qualified", "Demo Scheduled", "Proposal Sent", "Won", "Lost"],
  },
  Source: {
    type: "select",
    options: ["Website", "Netlify Form", "Manual", "Referral", "LinkedIn"],
  },
  "Main Challenge": {
    type: "select",
    options: ["Versioning", "Localization", "Postproduction", "VFX", "Workflow Automation", "Other"],
  },
  "Monthly Content Volume": {
    type: "select",
    options: ["1-10 videos/month", "10-50 videos/month", "50-100 videos/month", "100+ videos/month", "Not sure"],
  },
  Message: { type: "rich_text" },
  "Submitted At": { type: "date" },
  "Page URL": { type: "url" },
  "Netlify Submission ID": { type: "rich_text" },
  "Raw Payload": { type: "rich_text" },
  "AI Category": {
    type: "select",
    options: [
      "Marketing Agency",
      "Production Company",
      "VFX Studio",
      "Enterprise Marketing Team",
      "Creator",
      "Other",
    ],
  },
  "AI Service Interest": {
    type: "select",
    options: [
      "Content Versioning",
      "Localization",
      "Postproduction",
      "VFX Workflow",
      "Workflow Automation",
      "AI Consulting",
      "Other",
    ],
  },
  "AI Urgency": { type: "select", options: ["Low", "Medium", "High", "Critical"] },
  "AI Lead Score": { type: "number" },
  "AI Summary": { type: "rich_text" },
  "AI Recommended Next Step": {
    type: "select",
    options: ["Schedule Demo", "Send Follow-up Email", "Request More Information", "Qualify Lead", "Low Priority"],
  },
  "AI Detected Language": {
    type: "select",
    options: ["Spanish", "English", "French", "German", "Italian", "Portuguese", "Other"],
  },
  "AI Main Pain Point": {
    type: "select",
    options: [
      "Too many content versions",
      "Slow postproduction",
      "High costs",
      "Localization needs",
      "VFX complexity",
      "Workflow chaos",
      "Lack of capacity",
      "Other",
    ],
  },
  "AI Sentiment": { type: "select", options: ["Interested", "Neutral", "Urgent", "Price Sensitive", "Unclear"] },
  "AI Raw Classification": { type: "rich_text" },
};

async function createLeadInNotion({ env, lead, classification, rawPayload, warnings = [] }) {
  const config = getNotionConfig(env);
  const target = await resolveNotionTarget(config);
  const schema = await ensureCrmSchema({ config, target });
  const properties = buildLeadProperties({ lead, classification, rawPayload, schema });

  const page = await notionRequest(config, "/pages", {
    method: "POST",
    body: {
      parent: target.mode === "data_source" ? { data_source_id: target.id } : { database_id: target.id },
      properties,
    },
  });

  return {
    page,
    target,
    schemaWarnings: [...schema.warnings, ...warnings],
  };
}

function getNotionConfig(env) {
  return {
    token: env.NOTION_TOKEN,
    databaseId: env.NOTION_DATABASE_ID,
    dataSourceId: env.NOTION_DATA_SOURCE_ID,
    notionVersion: env.NOTION_VERSION || DEFAULT_NOTION_VERSION,
  };
}

async function resolveNotionTarget(config) {
  if (config.dataSourceId) {
    await notionRequest(config, `/data_sources/${config.dataSourceId}`, { method: "GET" });
    return { mode: "data_source", id: config.dataSourceId, resolvedFrom: "NOTION_DATA_SOURCE_ID" };
  }

  if (!config.databaseId) {
    throw new Error("Missing NOTION_DATABASE_ID and NOTION_DATA_SOURCE_ID");
  }

  try {
    const database = await notionRequest(config, `/databases/${config.databaseId}`, { method: "GET" });
    const dataSourceId = database.data_sources?.[0]?.id || database.dataSources?.[0]?.id;

    if (dataSourceId) {
      return {
        mode: "data_source",
        id: dataSourceId,
        databaseId: config.databaseId,
        resolvedFrom: "database.data_sources[0].id",
      };
    }

    return { mode: "legacy_database", id: config.databaseId, resolvedFrom: "NOTION_DATABASE_ID" };
  } catch (databaseError) {
    try {
      await notionRequest(config, `/data_sources/${config.databaseId}`, { method: "GET" });
      return {
        mode: "data_source",
        id: config.databaseId,
        resolvedFrom: "NOTION_DATABASE_ID treated as data_source_id",
      };
    } catch (_dataSourceError) {
      throw databaseError;
    }
  }
}

async function ensureCrmSchema({ config, target }) {
  const schema = await retrieveSchema(config, target);
  const existingProperties = schema.properties || {};
  const updateProperties = {};
  const propertyMap = {};
  const warnings = [];
  const titleProperty = findTitleProperty(existingProperties);

  Object.entries(CRM_SCHEMA).forEach(([name, definition]) => {
    const existing = existingProperties[name];

    if (!existing) {
      if (definition.type === "title" && titleProperty) {
        propertyMap[name] = { name: titleProperty.name, type: "title", available: true };
        warnings.push(
          `Property "${name}" is required as title, but existing title property is "${titleProperty.name}". It was reused instead of renamed.`
        );
        return;
      }

      updateProperties[name] = buildPropertyDefinition(definition);
      propertyMap[name] = { name, type: definition.type, available: true, created: true };
      return;
    }

    if (existing.type !== definition.type) {
      propertyMap[name] = { name, type: existing.type, available: false };
      warnings.push(
        `Property "${name}" exists as "${existing.type}" but expected "${definition.type}". It was not modified automatically.`
      );
      return;
    }

    propertyMap[name] = { name, type: definition.type, available: true };

    if (definition.type === "select") {
      const missingOptions = getMissingSelectOptions(existing.select?.options || [], definition.options);
      if (missingOptions.length > 0) {
        updateProperties[name] = {
          select: {
            options: [
              ...(existing.select?.options || []).map((option) => ({
                name: option.name,
                color: option.color || "default",
              })),
              ...missingOptions.map((optionName) => ({ name: optionName, color: "default" })),
            ],
          },
        };
      }
    }
  });

  if (Object.keys(updateProperties).length > 0) {
    await updateSchema(config, target, updateProperties);
  }

  return { propertyMap, warnings };
}

async function retrieveSchema(config, target) {
  if (target.mode === "data_source") {
    return notionRequest(config, `/data_sources/${target.id}`, { method: "GET" });
  }

  return notionRequest(config, `/databases/${target.id}`, { method: "GET" });
}

async function updateSchema(config, target, properties) {
  const path = target.mode === "data_source" ? `/data_sources/${target.id}` : `/databases/${target.id}`;
  return notionRequest(config, path, {
    method: "PATCH",
    body: { properties },
  });
}

function buildLeadProperties({ lead, classification, rawPayload, schema }) {
  const properties = {};
  const propertyMap = schema.propertyMap || {};

  setTitle(properties, propertyMap, "Name", lead.name || lead.company || lead.email || "Website Lead");
  setEmail(properties, propertyMap, "Email", lead.email);
  setRichText(properties, propertyMap, "Company", lead.company);
  setRichText(properties, propertyMap, "Role", lead.role);
  setSelect(properties, propertyMap, "Status", "New Lead");
  setSelect(properties, propertyMap, "Source", "Website");
  setSelect(properties, propertyMap, "Main Challenge", normalizeMainChallenge(lead.main_challenge));
  setSelect(properties, propertyMap, "Monthly Content Volume", normalizeMonthlyVolume(lead.monthly_content_volume));
  setRichText(properties, propertyMap, "Message", lead.message);
  setDate(properties, propertyMap, "Submitted At", lead.submitted_at || new Date().toISOString());
  setUrl(properties, propertyMap, "Page URL", lead.page_url);
  setRichText(properties, propertyMap, "Netlify Submission ID", lead.submission_id);
  setRichText(properties, propertyMap, "Raw Payload", safeJson(rawPayload, RICH_TEXT_LIMIT));

  setSelect(properties, propertyMap, "AI Category", classification.ai_category);
  setSelect(properties, propertyMap, "AI Service Interest", classification.ai_service_interest);
  setSelect(properties, propertyMap, "AI Urgency", classification.ai_urgency);
  setNumber(properties, propertyMap, "AI Lead Score", classification.ai_lead_score);
  setRichText(properties, propertyMap, "AI Summary", classification.ai_summary);
  setSelect(properties, propertyMap, "AI Recommended Next Step", classification.ai_recommended_next_step);
  setSelect(properties, propertyMap, "AI Detected Language", classification.ai_detected_language);
  setSelect(properties, propertyMap, "AI Main Pain Point", classification.ai_main_pain_point);
  setSelect(properties, propertyMap, "AI Sentiment", classification.ai_sentiment);
  setRichText(properties, propertyMap, "AI Raw Classification", safeJson(classification.raw || classification, RICH_TEXT_LIMIT));

  return properties;
}

async function notionRequest(config, path, options = {}) {
  const response = await fetch(`${NOTION_API_BASE}${path}`, {
    method: options.method || "GET",
    headers: {
      Authorization: `Bearer ${config.token}`,
      "Content-Type": "application/json",
      "Notion-Version": config.notionVersion || DEFAULT_NOTION_VERSION,
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  const text = await response.text();
  const payload = text ? JSON.parse(text) : {};

  if (!response.ok) {
    const message = payload.message || payload.error || `Notion API returned HTTP ${response.status}`;
    throw new Error(`${options.method || "GET"} ${path} failed: ${message}`);
  }

  return payload;
}

function buildPropertyDefinition(definition) {
  if (definition.type === "title") return { title: {} };
  if (definition.type === "rich_text") return { rich_text: {} };
  if (definition.type === "email") return { email: {} };
  if (definition.type === "date") return { date: {} };
  if (definition.type === "url") return { url: {} };
  if (definition.type === "number") return { number: { format: "number" } };
  if (definition.type === "select") {
    return {
      select: {
        options: definition.options.map((name) => ({ name, color: "default" })),
      },
    };
  }

  throw new Error(`Unsupported Notion property type: ${definition.type}`);
}

function findTitleProperty(properties) {
  const entry = Object.entries(properties || {}).find(([_name, property]) => property.type === "title");
  return entry ? { name: entry[0], property: entry[1] } : null;
}

function getMissingSelectOptions(existingOptions, requiredOptions) {
  const existingNames = new Set(existingOptions.map((option) => option.name));
  return requiredOptions.filter((optionName) => !existingNames.has(optionName));
}

function getActualPropertyName(propertyMap, desiredName, expectedType) {
  const mapping = propertyMap[desiredName];
  if (!mapping || !mapping.available) return null;
  if (expectedType && mapping.type !== expectedType) return null;
  return mapping.name;
}

function setTitle(properties, propertyMap, desiredName, value) {
  const name = getActualPropertyName(propertyMap, desiredName, "title");
  if (!name) return;
  properties[name] = { title: [{ text: { content: truncate(value || "Website Lead", 2000) } }] };
}

function setEmail(properties, propertyMap, desiredName, value) {
  const name = getActualPropertyName(propertyMap, desiredName, "email");
  if (!name || !value) return;
  properties[name] = { email: value };
}

function setRichText(properties, propertyMap, desiredName, value) {
  const name = getActualPropertyName(propertyMap, desiredName, "rich_text");
  if (!name) return;
  properties[name] = value
    ? { rich_text: [{ text: { content: truncate(value, RICH_TEXT_LIMIT) } }] }
    : { rich_text: [] };
}

function setSelect(properties, propertyMap, desiredName, value) {
  const name = getActualPropertyName(propertyMap, desiredName, "select");
  if (!name || !value) return;
  properties[name] = { select: { name: value } };
}

function setNumber(properties, propertyMap, desiredName, value) {
  const name = getActualPropertyName(propertyMap, desiredName, "number");
  if (!name) return;
  properties[name] = { number: Number.isFinite(Number(value)) ? Number(value) : 0 };
}

function setDate(properties, propertyMap, desiredName, value) {
  const name = getActualPropertyName(propertyMap, desiredName, "date");
  if (!name || !value) return;
  properties[name] = { date: { start: value } };
}

function setUrl(properties, propertyMap, desiredName, value) {
  const name = getActualPropertyName(propertyMap, desiredName, "url");
  if (!name || !value || !looksLikeUrl(value)) return;
  properties[name] = { url: value };
}

function normalizeMainChallenge(value) {
  const normalized = String(value || "").toLowerCase();
  if (normalized.includes("version") || normalized.includes("campaign")) return "Versioning";
  if (normalized.includes("local")) return "Localization";
  if (normalized.includes("post") || normalized.includes("edit")) return "Postproduction";
  if (normalized.includes("vfx")) return "VFX";
  if (normalized.includes("workflow") || normalized.includes("automation")) return "Workflow Automation";
  return "Other";
}

function normalizeMonthlyVolume(value) {
  const normalized = String(value || "").toLowerCase();
  if (!normalized) return "Not sure";
  if (normalized.includes("under") || normalized.includes("1-10")) return "10-50 videos/month";
  if (normalized.includes("25-100") || normalized.includes("50-100")) return "50-100 videos/month";
  if (normalized.includes("100") || normalized.includes("500")) return "100+ videos/month";
  if (normalized.includes("10-50")) return "10-50 videos/month";
  if (normalized.includes("not sure")) return "Not sure";
  return "Not sure";
}

function safeJson(value, maxLength) {
  try {
    return truncate(JSON.stringify(value, null, 2), maxLength);
  } catch (_error) {
    return truncate(String(value || ""), maxLength);
  }
}

function truncate(value, maxLength) {
  const text = String(value || "");
  return text.length > maxLength ? `${text.slice(0, maxLength - 3)}...` : text;
}

function looksLikeUrl(value) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol);
  } catch (_error) {
    return false;
  }
}

module.exports = {
  CRM_SCHEMA,
  createLeadInNotion,
  ensureCrmSchema,
  getNotionConfig,
  resolveNotionTarget,
};
