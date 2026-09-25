/**
 * Types for the Chatbot Builder flow engine.
 * The `/chat` request/response shapes mirror the platform contract so the
 * Routing service can call us unchanged.
 */

export type LanguageCode = "en" | "si" | "ta";
export type DetectedLanguageTag = "english" | "sinhala" | "tamil";

export interface PlatformCapabilities {
  quick_replies: boolean;
  url_buttons: boolean;
  lists: boolean;
  max_quick_replies: number | null;
}

export type AgentMessage =
  | { type: "text"; text: string }
  | {
      type: "interactive";
      text: string;
      quick_replies?: Array<{ label: string; value?: string }>;
    };

export interface ChatRequest {
  message: string;
  messenger_id: string;
  request_id?: string;
  platform?: string;
  business_id?: string;
  language?: LanguageCode | DetectedLanguageTag;
  language_tag?: DetectedLanguageTag;
  platform_capabilities?: PlatformCapabilities;
}

export interface ChatResponse {
  success: boolean;
  messages: AgentMessage[];
  escalated: boolean;
  createLead?: boolean;
  leadScore?: number;
  error?: string;
}

// ---- Flow model ----------------------------------------------------------
export type FlowActionName = "update_lead_score" | "create_lead" | "set_tags";

export interface ActionParams {
  score_increment?: number;
  tags?: string[];
  service_interest?: string;
}

export interface QuickReply {
  label: string;
  value?: string;
}

interface BaseNode {
  id: string;
}

export interface MessageNode extends BaseNode {
  type: "message";
  content: string;
  next?: string;
  action?: FlowActionName;
  action_params?: ActionParams;
}

export interface QuestionNode extends BaseNode {
  type: "question";
  content: string;
  wait_for_response?: boolean;
  next?: string;
  store_as?: string;
  quick_replies?: QuickReply[];
}

export type BranchCondition = { keyword: string; next: string } | { default: true; next: string };

export interface BranchNode extends BaseNode {
  type: "branch";
  conditions: BranchCondition[];
}

export interface ActionNode extends BaseNode {
  type: "action";
  action: FlowActionName;
  action_params?: ActionParams;
  content?: string;
  next?: string;
}

export interface EscalateNode extends BaseNode {
  type: "escalate";
  content?: string;
}

export interface TriggerServiceNode extends BaseNode {
  type: "trigger_service";
  service: string;
  message?: string;
  next?: string;
}

export type FlowNode =
  | MessageNode
  | QuestionNode
  | BranchNode
  | ActionNode
  | EscalateNode
  | TriggerServiceNode;

export interface FlowDefinition {
  id?: string;
  name?: string;
  sector?: string;
  trigger_intents?: string[];
  start?: string;
  nodes: FlowNode[];
  variables?: Record<string, string>;
}

// ---- Engine execution ----------------------------------------------------
export interface SessionState {
  variables: Record<string, string>;
  awaiting?: string; // variable name the next user message should fill
  lead?: { id?: string; score?: number };
  /**
   * Set while a booking is being made. `collected` accumulates what the
   * customer has said about the date/time so far, because the Appointment
   * service parses each message on its own — sending "tuesday" alone after
   * "9.30am" would otherwise lose the time.
   */
  booking?: { collected: string };
}

export type EngineAction =
  | { type: "update_lead_score"; score_increment: number; tags?: string[] }
  | { type: "create_lead"; tags?: string[]; service_interest?: string }
  | { type: "set_tags"; tags: string[] }
  | { type: "trigger_service"; service: string };

/**
 * Resolves which node a branch should go to. Defaults to keyword matching; the
 * LangGraph smart resolver plugs in here to add LLM-assisted routing.
 */
export type BranchResolver = (
  node: BranchNode,
  message: string,
  ctx: { sector?: string }
) => Promise<string | null>;

export interface ExecuteInput {
  flow: FlowDefinition;
  currentNodeId: string | null;
  state: SessionState;
  userMessage: string;
  capabilities?: PlatformCapabilities;
  resolveBranch?: BranchResolver;
}

export interface ExecuteOutput {
  messages: AgentMessage[];
  actions: EngineAction[];
  escalated: boolean;
  completed: boolean;
  nextNodeId: string | null;
  state: SessionState;
}
