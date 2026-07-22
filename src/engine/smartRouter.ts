import { StateGraph, Annotation, START, END } from "@langchain/langgraph";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import type { BranchCondition, BranchNode, BranchResolver } from "../types";

/**
 * LangGraph smart-branch resolver.
 *
 * Enhances the deterministic flow engine WITHOUT changing what the bot says:
 * when the customer's reply doesn't literally contain a branch keyword, an LLM
 * decides which existing branch best matches their intent. Prices and replies
 * still come from the templates — the LLM only picks a path.
 *
 * Implemented as a compiled StateGraph:
 *   keyword ──▶ (matched? END : llm) ──▶ (matched? END : fallback).
 * The LLM is skipped when GEMINI_API_KEY is absent, in tests, or when
 * LLM_ROUTING_ENABLED=false — degrading to plain keyword + default matching.
 */

function keywordMatch(conditions: BranchCondition[], message: string): string | null {
  const lower = message.toLowerCase();
  for (const c of conditions) {
    if ("keyword" in c && lower.includes(c.keyword.toLowerCase())) return c.next;
  }
  return null;
}

function defaultNext(conditions: BranchCondition[]): string | null {
  for (const c of conditions) if ("default" in c && c.default) return c.next;
  return null;
}

function keywordsOf(conditions: BranchCondition[]): string[] {
  return conditions.flatMap((c) => ("keyword" in c ? [c.keyword] : []));
}

function llmEnabled(): boolean {
  return (
    Boolean(process.env.GEMINI_API_KEY) &&
    process.env.NODE_ENV !== "test" &&
    process.env.LLM_ROUTING_ENABLED !== "false"
  );
}

let model: ChatGoogleGenerativeAI | null = null;
function getModel(): ChatGoogleGenerativeAI | null {
  if (!llmEnabled()) return null;
  if (!model) {
    model = new ChatGoogleGenerativeAI({
      model: process.env.GEMINI_MODEL ?? "gemini-2.0-flash",
      apiKey: process.env.GEMINI_API_KEY,
      temperature: 0,
      maxRetries: 1
    });
  }
  return model;
}

async function classifyWithLlm(
  message: string,
  conditions: BranchCondition[],
  sector?: string
): Promise<string | null> {
  const m = getModel();
  const options = keywordsOf(conditions);
  if (!m || options.length === 0) return null;

  const prompt =
    `You route a customer's reply to the correct option in a ${sector ?? "small business"} chatbot.\n` +
    `Customer said: "${message}"\n` +
    `Options: ${options.join(", ")}\n` +
    `Reply with EXACTLY one option word from the list that best matches the customer's intent, ` +
    `or "NONE" if none apply. Output only that single word.`;

  const res = await m.invoke(prompt);
  const text = (typeof res.content === "string" ? res.content : String(res.content))
    .trim()
    .toLowerCase();
  if (!text || text.includes("none")) return null;

  for (const c of conditions) {
    if ("keyword" in c) {
      const kw = c.keyword.toLowerCase();
      if (text === kw || text.includes(kw)) return c.next;
    }
  }
  return null;
}

const RouterState = Annotation.Root({
  message: Annotation<string>(),
  conditions: Annotation<BranchCondition[]>(),
  sector: Annotation<string | undefined>(),
  resolved: Annotation<string | null>(),
  method: Annotation<string>()
});

type RouterStateType = typeof RouterState.State;

function buildGraph() {
  return new StateGraph(RouterState)
    .addNode("keyword", (s: RouterStateType) => {
      const next = keywordMatch(s.conditions, s.message);
      return next ? { resolved: next, method: "keyword" } : {};
    })
    .addNode("llm", async (s: RouterStateType) => {
      try {
        const next = await classifyWithLlm(s.message, s.conditions, s.sector);
        if (next) return { resolved: next, method: "llm" };
      } catch (err) {
        console.warn(
          "[smartRouter] LLM classification failed, using default:",
          err instanceof Error ? err.message : err
        );
      }
      return {};
    })
    .addNode("fallback", (s: RouterStateType) => ({
      resolved: defaultNext(s.conditions),
      method: "fallback"
    }))
    .addEdge(START, "keyword")
    .addConditionalEdges(
      "keyword",
      (s: RouterStateType) => (s.resolved ? "done" : llmEnabled() ? "llm" : "fallback"),
      { done: END, llm: "llm", fallback: "fallback" }
    )
    .addConditionalEdges("llm", (s: RouterStateType) => (s.resolved ? "done" : "fallback"), {
      done: END,
      fallback: "fallback"
    })
    .addEdge("fallback", END)
    .compile();
}

let compiled: ReturnType<typeof buildGraph> | null = null;

export function getSmartBranchResolver(): BranchResolver {
  return async (node: BranchNode, message: string, ctx) => {
    if (!compiled) compiled = buildGraph();
    const result = await compiled.invoke({
      message,
      conditions: node.conditions,
      sector: ctx.sector,
      resolved: null,
      method: "none"
    });
    return result.resolved ?? null;
  };
}
