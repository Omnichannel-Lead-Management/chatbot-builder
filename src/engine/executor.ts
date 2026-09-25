import type {
  AgentMessage,
  BranchNode,
  EngineAction,
  ExecuteInput,
  ExecuteOutput,
  FlowDefinition,
  FlowNode,
  MessageNode,
  ActionNode,
  QuestionNode,
  SessionState
} from "../types";
import { interpolate } from "./interpolate";

const MAX_STEPS = 100; // guards against malformed cyclic flows

function startNodeId(flow: FlowDefinition): string | null {
  return flow.start ?? flow.nodes[0]?.id ?? null;
}

function findNode(flow: FlowDefinition, id: string): FlowNode | undefined {
  return flow.nodes.find((n) => n.id === id);
}

function actionFromNode(node: MessageNode | ActionNode, out: EngineAction[]): void {
  const name = node.action;
  if (!name) return;
  const p = node.action_params ?? {};
  if (name === "update_lead_score") {
    out.push({ type: "update_lead_score", score_increment: p.score_increment ?? 0, tags: p.tags });
  } else if (name === "create_lead") {
    out.push({ type: "create_lead", tags: p.tags, service_interest: p.service_interest });
  } else if (name === "set_tags") {
    out.push({ type: "set_tags", tags: p.tags ?? [] });
  }
}

/** Pick the next node for a branch by case-insensitive keyword match, else default. */
export function matchBranch(node: BranchNode, message: string): string | null {
  const lower = message.toLowerCase();
  let fallback: string | null = null;
  for (const cond of node.conditions) {
    if ("keyword" in cond) {
      if (lower.includes(cond.keyword.toLowerCase())) return cond.next;
    } else if (cond.default) {
      fallback = cond.next;
    }
  }
  return fallback;
}

/**
 * Render a question node exactly as the flow would ask it. Exported so the
 * runtime can re-ask the current question after answering an FAQ mid-flow,
 * without the customer losing their place.
 */
export function renderQuestion(
  node: QuestionNode,
  flow: FlowDefinition,
  state: SessionState,
  supportsQuickReplies: boolean
): AgentMessage {
  const text = interpolate(node.content, flow, state);
  if (node.quick_replies && node.quick_replies.length > 0) {
    if (supportsQuickReplies) {
      return { type: "interactive", text, quick_replies: node.quick_replies };
    }
    const opts = node.quick_replies.map((q) => `• ${q.label}`).join("\n");
    return { type: "text", text: `${text}\n${opts}` };
  }
  return { type: "text", text };
}

/**
 * Walk the flow from `currentNodeId` (or the flow's start), emitting messages
 * and collecting side-effect actions, until it must wait for the next user
 * reply (a `question`), escalates, or reaches an end. Pure — performs no I/O.
 */
export async function executeFlow(input: ExecuteInput): Promise<ExecuteOutput> {
  const { flow, userMessage, capabilities } = input;
  const state: SessionState = {
    variables: { ...(input.state?.variables ?? {}) },
    awaiting: input.state?.awaiting,
    lead: input.state?.lead ? { ...input.state.lead } : undefined
  };

  // If we previously asked a question, record this message as its answer.
  if (state.awaiting) {
    state.variables[state.awaiting] = userMessage;
    delete state.awaiting;
  }

  const messages: AgentMessage[] = [];
  const actions: EngineAction[] = [];
  const supportsQuickReplies = capabilities?.quick_replies === true;

  let currentId: string | null = input.currentNodeId ?? startNodeId(flow);
  let steps = 0;

  while (currentId && steps < MAX_STEPS) {
    steps += 1;
    const node = findNode(flow, currentId);
    if (!node) break;

    switch (node.type) {
      case "message": {
        if (node.content) {
          messages.push({ type: "text", text: interpolate(node.content, flow, state) });
        }
        actionFromNode(node, actions);
        currentId = node.next ?? null;
        break;
      }
      case "action": {
        actionFromNode(node, actions);
        if (node.content) {
          messages.push({ type: "text", text: interpolate(node.content, flow, state) });
        }
        currentId = node.next ?? null;
        break;
      }
      case "question": {
        messages.push(renderQuestion(node, flow, state, supportsQuickReplies));
        state.awaiting = node.store_as ?? node.id;
        // Pause: the next user message resumes at this question's `next`.
        return {
          messages,
          actions,
          escalated: false,
          completed: false,
          nextNodeId: node.next ?? null,
          state
        };
      }
      case "branch": {
        currentId = input.resolveBranch
          ? await input.resolveBranch(node, userMessage, { sector: flow.sector })
          : matchBranch(node, userMessage);
        break;
      }
      case "escalate": {
        if (node.content) {
          messages.push({ type: "text", text: interpolate(node.content, flow, state) });
        }
        return { messages, actions, escalated: true, completed: true, nextNodeId: null, state };
      }
      case "trigger_service": {
        if (node.message) {
          messages.push({ type: "text", text: interpolate(node.message, flow, state) });
        }
        actions.push({ type: "trigger_service", service: node.service });
        currentId = node.next ?? null;
        break;
      }
      default: {
        currentId = null;
      }
    }
  }

  return { messages, actions, escalated: false, completed: true, nextNodeId: null, state };
}
