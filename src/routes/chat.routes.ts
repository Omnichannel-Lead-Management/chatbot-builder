import { Elysia, t } from "elysia";
import { handleChat } from "../services/runtime";
import type { ChatResponse } from "../types";

/**
 * POST /chat — called by the Routing service for the `service_inquiry` intent.
 * Returns { success, messages, escalated, createLead?, leadScore? }.
 */
export const chatRoutes = new Elysia().post(
  "/chat",
  async ({ body, headers }): Promise<ChatResponse> => {
    const requestId =
      body.request_id ??
      (typeof headers["x-request-id"] === "string" && headers["x-request-id"]
        ? headers["x-request-id"]
        : crypto.randomUUID());
    try {
      return await handleChat(body);
    } catch (err) {
      console.error(
        `[REQ-${requestId}] ${new Date().toISOString()} CHAT_ERROR`,
        err instanceof Error ? err.message : err
      );
      return {
        success: false,
        messages: [{ type: "text", text: "Let me connect you with a team member." }],
        escalated: true,
        error: err instanceof Error ? err.message : String(err)
      };
    }
  },
  {
    body: t.Object({
      message: t.String({ minLength: 1, error: "message must be a non-empty string" }),
      messenger_id: t.String({ minLength: 1, error: "messenger_id is required" }),
      request_id: t.Optional(t.String()),
      platform: t.Optional(t.String()),
      business_id: t.Optional(t.String()),
      language: t.Optional(
        t.Union([
          t.Literal("en"),
          t.Literal("si"),
          t.Literal("ta"),
          t.Literal("english"),
          t.Literal("sinhala"),
          t.Literal("tamil")
        ])
      ),
      language_tag: t.Optional(
        t.Union([t.Literal("english"), t.Literal("sinhala"), t.Literal("tamil")])
      ),
      platform_capabilities: t.Optional(
        t.Object({
          quick_replies: t.Boolean(),
          url_buttons: t.Boolean(),
          lists: t.Boolean(),
          max_quick_replies: t.Union([t.Number(), t.Null()])
        })
      )
    })
  }
);
