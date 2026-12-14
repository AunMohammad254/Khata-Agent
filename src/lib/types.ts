export type ScriptLanguage = "roman" | "urdu";
export type ThemeMode = "dark" | "light";
export type TransactionType = "credit" | "payment";
export type TransactionSource = "voice" | "text" | "photo";
export type ReminderTone = "polite" | "firm";

export interface ShopProfile {
  name: string;
  ownerName: string;
  language: ScriptLanguage;
  createdAt: string;
}

export interface Customer {
  id: string;
  name: string;
  aliases: string[];
  phone?: string;
  balance: number; // PKR integer; positive = customer owes shop
  lastActivityAt: string;
  lastItem?: string;
  lastTxType?: TransactionType;
  createdAt: string;
}

export interface Transaction {
  id: string;
  customerId: string;
  customerName?: string;
  type: TransactionType;
  amount: number; // PKR positive integer
  item?: string;
  note?: string;
  source: TransactionSource;
  rawInput: string;
  createdAt: string;
  undone: boolean;
}

export interface ExecutedAction {
  tool:
    | "find_customer"
    | "create_customer"
    | "add_credit"
    | "record_payment"
    | "get_balance"
    | "list_dues"
    | "undo_last"
    | "draft_reminder";
  summary: string;
  customerId?: string;
  customerName?: string;
  type?: TransactionType;
  amount?: number;
  item?: string;
  waLink?: string;
  messageUrdu?: string;
  messageRoman?: string;
}

export interface DisambiguationOption {
  customerId: string;
  name: string;
  balance: number;
  lastItem?: string;
  promptReply: string;
}

export interface ExtractedLedgerRow {
  id: string;
  customerName: string;
  type: TransactionType;
  amount: number;
  item?: string;
  note?: string;
}

export interface AiTokenUsage {
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
  modelCalls: number;
}

export interface AgentResponse {
  sessionId: string;
  transcript?: string;
  reply: string;
  replyUrdu?: string;
  replyRoman?: string;
  actions: ExecutedAction[];
  disambiguation?: DisambiguationOption[];
  createCustomerSuggestion?: { name: string; promptReply: string };
  reminder?: {
    customerId: string;
    customerName: string;
    phone?: string;
    messageUrdu: string;
    messageRoman: string;
    waLink: string;
    tone: ReminderTone;
  };
  extractedRows?: ExtractedLedgerRow[];
  updatedCustomers?: Customer[];
  affectedCustomers?: Customer[];
  summaryDelta?: {
    balanceDelta: number;
    todayVasooliDelta: number;
    todayCreditDelta: number;
  };
  usage?: AiTokenUsage;
}

export interface UndoTransactionResponse {
  ok: boolean;
  undone: boolean;
  action?: ExecutedAction;
  customer?: Customer;
  summaryDelta?: {
    balanceDelta: number;
    todayVasooliDelta: number;
    todayCreditDelta: number;
  };
  reply: string;
  replyUrdu: string;
  replyRoman: string;
}

export type AgentStreamStage = "understanding" | "updating_ledger" | "replying";

export type AgentStreamEvent =
  | {
      type: "stage";
      stage: AgentStreamStage;
      label: string;
    }
  | {
      type: "transcript";
      transcript: string;
    }
  | {
      type: "action";
      action: ExecutedAction;
      affectedCustomer?: Customer;
      summaryDelta?: {
        balanceDelta: number;
        todayVasooliDelta: number;
        todayCreditDelta: number;
      };
    }
  | {
      type: "done";
      response: AgentResponse;
    }
  | {
      type: "error";
      error: string;
      code?: string;
      retryAfterSec?: number;
    };

export interface CustomerListResponse {
  shopName: string;
  totalBaqi: number;
  todayVasooli: number;
  todayCredit: number;
  owedCount: number;
  customers: Customer[];
}

export interface CustomerDetailResponse {
  customer: Customer;
  transactions: Transaction[];
}

export type ShopStatus = "active" | "suspended";

export interface AdminDailyMetric {
  date: string;
  agentRequestsTotal: number;
  agentRequestsFailed: number;
  rateLimitedRequests: number;
  voiceRequests: number;
  textRequests: number;
  photoImports: number;
  creditsRecordedCount: number;
  creditsRecordedPKR: number;
  paymentsRecordedCount: number;
  paymentsRecordedPKR: number;
  undoCount: number;
  remindersDraftedCount: number;
  totalLatencyMs: number;
  totalTokens: number;
}

export interface AdminOverviewResponse {
  totalShops: number;
  activeShopsLast7d: number;
  suspendedShops: number;
  totals: {
    agentRequestsTotal: number;
    agentRequestsFailed: number;
    rateLimitedRequests: number;
    successRatePct: number;
    avgLatencyMs: number;
    totalTokens: number;
    voiceRequests: number;
    textRequests: number;
    photoImports: number;
    creditsRecordedPKR: number;
    paymentsRecordedPKR: number;
    undoCount: number;
    remindersDraftedCount: number;
  };
  daily: AdminDailyMetric[];
  projectId: string;
}

export interface AdminShopSummary {
  shopId: string;
  name: string;
  ownerName: string;
  language: ScriptLanguage;
  status: ShopStatus;
  customerCount: number;
  txCount: number;
  lastActiveAt: string;
  createdAt: string;
}

export interface AdminShopsResponse {
  shops: AdminShopSummary[];
  total: number;
}

export interface AdminAuditLog {
  id: string;
  kind: "agent_call" | "photo_import" | "admin_action";
  shopId: string;
  actorUid: string;
  source?: TransactionSource;
  toolsCalled?: string[];
  latencyMs?: number;
  totalTokens?: number;
  modelCalls?: number;
  status: "ok" | "error";
  errorCode?: string;
  action?: string;
  createdAt: string;
}

export interface AdminAuditResponse {
  logs: AdminAuditLog[];
}
