"use strict";

const OPENAI_RESPONSES_URL = "https://api.openai.com/v1/responses";
const OPENAI_CHAT_URL = "https://api.openai.com/v1/chat/completions";

const ENUMS = {
  ai_category: [
    "Marketing Agency",
    "Production Company",
    "VFX Studio",
    "Enterprise Marketing Team",
    "Creator",
    "Other",
  ],
  ai_service_interest: [
    "Content Versioning",
    "Localization",
    "Postproduction",
    "VFX Workflow",
    "Workflow Automation",
    "AI Consulting",
    "Other",
  ],
  ai_urgency: ["Low", "Medium", "High", "Critical"],
  ai_recommended_next_step: [
    "Schedule Demo",
    "Send Follow-up Email",
    "Request More Information",
    "Qualify Lead",
    "Low Priority",
  ],
  ai_detected_language: ["Spanish", "English", "French", "German", "Italian", "Portuguese", "Other"],
  ai_main_pain_point: [
    "Too many content versions",
    "Slow postproduction",
    "High costs",
    "Localization needs",
    "VFX complexity",
    "Workflow chaos",
    "Lack of capacity",
    "Other",
  ],
  ai_sentiment: ["Interested", "Neutral", "Urgent", "Price Sensitive", "Unclear"],
};

const CLASSIFICATION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "ai_category",
    "ai_service_interest",
    "ai_urgency",
    "ai_lead_score",
    "ai_summary",
    "ai_recommended_next_step",
    "ai_detected_language",
    "ai_main_pain_point",
    "ai_sentiment",
  ],
  properties: {
    ai_category: { type: "string", enum: ENUMS.ai_category },
    ai_service_interest: { type: "string", enum: ENUMS.ai_service_interest },
    ai_urgency: { type: "string", enum: ENUMS.ai_urgency },
    ai_lead_score: { type: "integer", minimum: 0, maximum: 100 },
    ai_summary: { type: "string", maxLength: 300 },
    ai_recommended_next_step: { type: "string", enum: ENUMS.ai_recommended_next_step },
    ai_detected_language: { type: "string", enum: ENUMS.ai_detected_language },
    ai_main_pain_point: { type: "string", enum: ENUMS.ai_main_pain_point },
    ai_sentiment: { type: "string", enum: ENUMS.ai_sentiment },
  },
};

function fallbackClassification(reason = "AI classification failed.") {
  return normalizeClassification(
    {
      ai_category: "Other",
      ai_service_interest: "Other",
      ai_urgency: "Low",
      ai_lead_score: 0,
      ai_summary: "AI classification failed.",
      ai_recommended_next_step: "Request More Information",
      ai_detected_language: "Other",
      ai_main_pain_point: "Other",
      ai_sentiment: "Unclear",
    },
    reason
  );
}

async function classifyLeadWithOpenAI({ lead, rawPayload, apiKey, model }) {
  const requestedModel = model || "gpt-5.4-mini";
  const input = buildClassificationPrompt(lead, rawPayload);

  try {
    const responsePayload = await callResponsesApi({ apiKey, model: requestedModel, input });
    return normalizeClassification(parseOpenAIJson(responsePayload), null, responsePayload);
  } catch (responsesError) {
    console.warn("[lead-webhook] OpenAI Responses API failed; trying Chat Completions fallback", {
      message: safeError(responsesError),
    });

    try {
      const chatPayload = await callChatCompletionsApi({ apiKey, model: requestedModel, input });
      return normalizeClassification(parseOpenAIJson(chatPayload), null, chatPayload);
    } catch (chatError) {
      console.warn("[lead-webhook] OpenAI classification failed; using fallback", {
        message: safeError(chatError),
      });
      return fallbackClassification(safeError(chatError));
    }
  }
}

async function callResponsesApi({ apiKey, model, input }) {
  const response = await fetch(OPENAI_RESPONSES_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      input,
      text: {
        format: {
          type: "json_schema",
          name: "lead_classification",
          strict: true,
          schema: CLASSIFICATION_SCHEMA,
        },
      },
    }),
  });

  return readJsonResponse(response, "OpenAI Responses API");
}

async function callChatCompletionsApi({ apiKey, model, input }) {
  const messages = input.map((item) => ({
    role: item.role,
    content: typeof item.content === "string" ? item.content : JSON.stringify(item.content),
  }));

  const response = await fetch(OPENAI_CHAT_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      messages,
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "lead_classification",
          strict: true,
          schema: CLASSIFICATION_SCHEMA,
        },
      },
    }),
  });

  return readJsonResponse(response, "OpenAI Chat Completions API");
}

async function readJsonResponse(response, serviceName) {
  const text = await response.text();
  const payload = text ? JSON.parse(text) : {};

  if (!response.ok) {
    const message = payload.error?.message || `${serviceName} returned HTTP ${response.status}`;
    throw new Error(message);
  }

  return payload;
}

function buildClassificationPrompt(lead, rawPayload) {
  return [
    {
      role: "system",
      content: [
        "You classify inbound B2B leads for AI Post Factory.",
        "Return only structured JSON that matches the schema.",
        "Use the provided enum values exactly.",
        "Keep ai_summary under 300 characters.",
        "Lead score rules:",
        "80-100: clear company, clear need, high volume, high urgency.",
        "60-79: good lead, clear need, medium volume.",
        "40-59: generic interest or uncertain volume.",
        "0-39: low fit, confusing message, or non-commercial inquiry.",
      ].join(" "),
    },
    {
      role: "user",
      content: JSON.stringify(
        {
          lead,
          raw_payload_excerpt: rawPayload,
          classification_rules: {
            category: {
              "Marketing Agency": "Marketing, advertising, social media, performance, creative or content agency.",
              "Production Company": "Audiovisual production company.",
              "VFX Studio": "Mentions VFX, compositing, shots, pipeline, post house or studio.",
              "Enterprise Marketing Team": "Brand or internal company marketing department.",
              Creator: "Individual creator.",
              Other: "Unclear.",
            },
            service_interest: {
              "Content Versioning": "Versions, formats, social formats, reels, shorts, adaptations.",
              Localization: "Translation, subtitles, dubbing or languages.",
              Postproduction: "Editing, color, audio, delivery or general postproduction.",
              "VFX Workflow": "VFX, cleanup, rotoscoping, tracking, shots or compositing.",
              "Workflow Automation": "Processes, automation, coordination, scalability or tools.",
              "AI Consulting": "Strategic AI help.",
              Other: "Unclear.",
            },
          },
        },
        null,
        2
      ),
    },
  ];
}

function parseOpenAIJson(payload) {
  if (!payload) throw new Error("OpenAI returned an empty payload");

  const text = extractOutputText(payload);
  if (!text) throw new Error("OpenAI returned no output text");

  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`OpenAI returned invalid JSON: ${error.message}`);
  }
}

function extractOutputText(payload) {
  if (payload.output_text) return payload.output_text;
  if (payload.choices?.[0]?.message?.content) return payload.choices[0].message.content;

  if (Array.isArray(payload.output)) {
    const parts = [];
    payload.output.forEach((item) => {
      if (Array.isArray(item.content)) {
        item.content.forEach((content) => {
          if (content.type === "output_text" && content.text) parts.push(content.text);
          if (content.type === "text" && content.text) parts.push(content.text);
        });
      }
    });
    return parts.join("");
  }

  return "";
}

function normalizeClassification(value, fallbackReason = null, rawOpenAIResponse = null) {
  const parsed = value && typeof value === "object" ? value : {};
  const score = clampScore(parsed.ai_lead_score);

  const normalized = {
    ai_category: normalizeEnum(parsed.ai_category, ENUMS.ai_category, "Other"),
    ai_service_interest: normalizeEnum(parsed.ai_service_interest, ENUMS.ai_service_interest, "Other"),
    ai_urgency: normalizeEnum(parsed.ai_urgency, ENUMS.ai_urgency, "Low"),
    ai_lead_score: score,
    ai_summary: truncate(String(parsed.ai_summary || "AI classification failed."), 300),
    ai_recommended_next_step: normalizeNextStep(parsed.ai_recommended_next_step, score),
    ai_detected_language: normalizeEnum(parsed.ai_detected_language, ENUMS.ai_detected_language, "Other"),
    ai_main_pain_point: normalizeEnum(parsed.ai_main_pain_point, ENUMS.ai_main_pain_point, "Other"),
    ai_sentiment: normalizeEnum(parsed.ai_sentiment, ENUMS.ai_sentiment, "Unclear"),
  };

  return {
    ...normalized,
    raw: {
      fallback_reason: fallbackReason,
      parsed,
      normalized,
      openai_response: rawOpenAIResponse ? trimOpenAIResponse(rawOpenAIResponse) : null,
    },
  };
}

function normalizeEnum(value, allowed, fallback) {
  if (allowed.includes(value)) return value;
  const match = allowed.find((option) => option.toLowerCase() === String(value || "").toLowerCase());
  return match || fallback;
}

function normalizeNextStep(value, score) {
  const normalized = normalizeEnum(value, ENUMS.ai_recommended_next_step, "");
  if (score >= 70) return "Schedule Demo";
  if (score >= 50) return normalized || "Send Follow-up Email";
  if (score < 40) return "Low Priority";
  return normalized || "Request More Information";
}

function clampScore(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.max(0, Math.min(100, Math.round(number)));
}

function truncate(value, maxLength) {
  if (!value) return "";
  return value.length > maxLength ? `${value.slice(0, maxLength - 3)}...` : value;
}

function trimOpenAIResponse(payload) {
  return {
    id: payload.id,
    model: payload.model,
    created: payload.created,
    output_text: payload.output_text,
    choices: payload.choices,
  };
}

function safeError(error) {
  return error && error.message ? error.message : String(error);
}

module.exports = {
  CLASSIFICATION_SCHEMA,
  ENUMS,
  classifyLeadWithOpenAI,
  fallbackClassification,
  normalizeClassification,
};
