import { Elysia, t } from "elysia";
import type { FlowDefinition } from "../types";
import {
  listFlows,
  listTemplates,
  getFlow,
  createFlow,
  updateFlow,
  deleteFlow,
  attachTemplate,
  validateFlowDefinition,
  toFlowDto,
  getConfig,
  updateConfig,
  SECTOR_TEMPLATES
} from "../services/flows";

export const flowRoutes = new Elysia({ prefix: "/api" })
  .get("/templates", () => ({
    success: true,
    templates: SECTOR_TEMPLATES.map((t) => ({
      sector: t.sector,
      id: t.flow.id,
      name: t.flow.name,
      trigger_intents: t.flow.trigger_intents ?? []
    })),
    stored: listTemplates().map(toFlowDto)
  }))
  .get(
    "/flows",
    ({ query }) => {
      const flows = listFlows(query.businessId);
      return { success: true, count: flows.length, flows: flows.map(toFlowDto) };
    },
    { query: t.Object({ businessId: t.String({ minLength: 1, error: "businessId query param is required" }) }) }
  )
  .post(
    "/flows",
    ({ body, set }) => {
      const check = validateFlowDefinition(body.flow);
      if (!check.ok) {
        set.status = 400;
        return { success: false, error: check.error };
      }
      const flow = createFlow({
        business_id: body.business_id,
        name: body.name,
        sector: body.sector,
        flow: body.flow as FlowDefinition,
        trigger_intents: body.trigger_intents,
        is_active: body.is_active,
        created_by: body.created_by
      });
      set.status = 201;
      return { success: true, flow: toFlowDto(flow) };
    },
    {
      body: t.Object({
        business_id: t.String({ minLength: 1 }),
        name: t.String({ minLength: 1 }),
        sector: t.String({ minLength: 1 }),
        flow: t.Any(),
        trigger_intents: t.Optional(t.Array(t.String())),
        is_active: t.Optional(t.Boolean()),
        created_by: t.Optional(t.String())
      })
    }
  )
  .get("/flows/:id", ({ params, set }) => {
    const flow = getFlow(params.id);
    if (!flow) {
      set.status = 404;
      return { success: false, error: "Flow not found" };
    }
    return { success: true, flow: toFlowDto(flow) };
  })
  .patch(
    "/flows/:id",
    ({ params, body, set }) => {
      if (body.flow !== undefined) {
        const check = validateFlowDefinition(body.flow);
        if (!check.ok) {
          set.status = 400;
          return { success: false, error: check.error };
        }
      }
      const flow = updateFlow(params.id, {
        name: body.name,
        sector: body.sector,
        flow: body.flow as FlowDefinition | undefined,
        trigger_intents: body.trigger_intents,
        is_active: body.is_active
      });
      if (!flow) {
        set.status = 404;
        return { success: false, error: "Flow not found" };
      }
      return { success: true, flow: toFlowDto(flow) };
    },
    {
      body: t.Object({
        name: t.Optional(t.String()),
        sector: t.Optional(t.String()),
        flow: t.Optional(t.Any()),
        trigger_intents: t.Optional(t.Array(t.String())),
        is_active: t.Optional(t.Boolean())
      })
    }
  )
  .delete("/flows/:id", ({ params, set }) => {
    const ok = deleteFlow(params.id);
    if (!ok) {
      set.status = 404;
      return { success: false, error: "Flow not found" };
    }
    return { success: true };
  })
  .post(
    "/businesses/:businessId/attach-template",
    ({ params, body, set }) => {
      const flow = attachTemplate(params.businessId, body.sector, body.created_by);
      if (!flow) {
        set.status = 400;
        return { success: false, error: `Unknown sector template: ${body.sector}` };
      }
      set.status = 201;
      return { success: true, flow: toFlowDto(flow) };
    },
    { body: t.Object({ sector: t.String({ minLength: 1 }), created_by: t.Optional(t.String()) }) }
  )
  .get("/businesses/:businessId/config", ({ params }) => ({
    success: true,
    config: getConfig(params.businessId)
  }))
  .patch(
    "/businesses/:businessId/config",
    ({ params, body }) => ({ success: true, config: updateConfig(params.businessId, body) }),
    {
      // Every field optional: the dashboard PATCHes the toggle and the message
      // copy from two different controls, independently.
      body: t.Object({
        chatbot_enabled: t.Optional(t.Boolean()),
        welcome_message: t.Optional(t.Nullable(t.String({ maxLength: 1000 }))),
        escalation_message: t.Optional(t.Nullable(t.String({ maxLength: 1000 })))
      })
    }
  );
