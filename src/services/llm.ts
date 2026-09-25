import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { ChatVertexAI } from "@langchain/google-vertexai";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";

/**
 * Shared Gemini chat model for the optional LLM helpers (smart branch routing
 * and FAQ matching).
 *
 * Preferred mode is Vertex AI: on a GCP VM the attached service account's
 * Application Default Credentials authenticate the call, so no API key is
 * needed. Set GOOGLE_CLOUD_PROJECT to enable it.
 *
 * The Gemini Developer API (GEMINI_API_KEY) stays as a fallback for machines
 * without gcloud credentials. With neither configured — or with
 * LLM_ROUTING_ENABLED=false, or under tests — the LLM is skipped entirely and
 * callers degrade to plain keyword matching.
 */

const VERTEX_PROJECT = process.env.GOOGLE_CLOUD_PROJECT;
const VERTEX_LOCATION = process.env.GOOGLE_CLOUD_LOCATION ?? "us-central1";
const MODEL = process.env.GEMINI_MODEL ?? "gemini-2.5-flash";

function useVertex(): boolean {
  const explicit = process.env.GOOGLE_GENAI_USE_VERTEXAI;
  if (explicit !== undefined) return explicit.toLowerCase() === "true";
  return Boolean(VERTEX_PROJECT);
}

export function llmEnabled(): boolean {
  return (
    (useVertex() ? Boolean(VERTEX_PROJECT) : Boolean(process.env.GEMINI_API_KEY)) &&
    process.env.NODE_ENV !== "test" &&
    process.env.LLM_ROUTING_ENABLED !== "false"
  );
}

let model: BaseChatModel | null = null;

export function getChatModel(): BaseChatModel | null {
  if (!llmEnabled()) return null;
  if (!model) {
    model = useVertex()
      ? new ChatVertexAI({
          model: MODEL,
          location: VERTEX_LOCATION,
          authOptions: { projectId: VERTEX_PROJECT },
          temperature: 0,
          maxRetries: 1
        })
      : new ChatGoogleGenerativeAI({
          model: MODEL,
          apiKey: process.env.GEMINI_API_KEY,
          temperature: 0,
          maxRetries: 1
        });

    console.log(
      useVertex()
        ? `[llm] Gemini via Vertex AI project=${VERTEX_PROJECT} location=${VERTEX_LOCATION} model=${MODEL}`
        : `[llm] Gemini via Developer API model=${MODEL}`
    );
  }
  return model;
}
