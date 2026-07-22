import { Elysia, t } from "elysia";
import { listFaqs, createFaq, updateFaq, deleteFaq, replaceFaqs } from "../services/faqs";

/**
 * No-code FAQ configuration API. Drives the built-in /admin editor and, in
 * production, the Web Dashboard's FAQ form.
 */
export const faqRoutes = new Elysia({ prefix: "/api" })
  .get("/businesses/:businessId/faqs", ({ params }) => ({
    success: true,
    faqs: listFaqs(params.businessId)
  }))
  .post(
    "/businesses/:businessId/faqs",
    ({ params, body, set }) => {
      const faq = createFaq({
        business_id: params.businessId,
        question: body.question,
        answer: body.answer,
        keywords: body.keywords
      });
      set.status = 201;
      return { success: true, faq };
    },
    {
      body: t.Object({
        question: t.String({ minLength: 1 }),
        answer: t.String({ minLength: 1 }),
        keywords: t.Optional(t.Array(t.String()))
      })
    }
  )
  .put(
    "/businesses/:businessId/faqs",
    ({ params, body }) => ({ success: true, faqs: replaceFaqs(params.businessId, body.items) }),
    {
      body: t.Object({
        items: t.Array(
          t.Object({
            question: t.String(),
            answer: t.String(),
            keywords: t.Optional(t.Array(t.String()))
          })
        )
      })
    }
  )
  .patch(
    "/faqs/:id",
    ({ params, body, set }) => {
      const faq = updateFaq(params.id, body);
      if (!faq) {
        set.status = 404;
        return { success: false, error: "FAQ not found" };
      }
      return { success: true, faq };
    },
    {
      body: t.Object({
        question: t.Optional(t.String()),
        answer: t.Optional(t.String()),
        keywords: t.Optional(t.Array(t.String())),
        enabled: t.Optional(t.Boolean())
      })
    }
  )
  .delete("/faqs/:id", ({ params, set }) => {
    if (!deleteFaq(params.id)) {
      set.status = 404;
      return { success: false, error: "FAQ not found" };
    }
    return { success: true };
  });
