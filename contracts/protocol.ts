// Design contract only. No network transport, authentication implementation or SDK dependency.
export type Protocol = "mcp" | "rest" | "a2a" | "alp" | "mock";
export type Mode = "pull" | "push" | "manual";
export type TaskStatus = "queued" | "leased" | "running" | "awaiting_approval" |
  "review" | "succeeded" | "failed" | "cancelled";
export type Permission = "task:read" | "task:create" | "task:assign" |
  "task:claim" | "task:complete" | "task:cancel" | "message:read" |
  "message:send" | "artifact:read" | "artifact:write" | "review:submit";
export interface Principal {
  readonly kind: "agent" | "human" | "service";
  readonly id: string;
  readonly connectionId: string;
  readonly ownerId: string;
  readonly scopes: readonly Permission[];
}
// Constructed only by trusted auth middleware, never by parsing request body.
export interface VerifiedContext {
  readonly principal: Principal;
  readonly correlationId: string;
}
export interface Task {
  id: string; projectId: string; assigneeId: string; title: string;
  status: TaskStatus; version: number; attempt: number; delegationDepth: number;
}
export interface Message {
  id: string; projectId: string; from: string; to: string; body: string; taskId?: string;
}
export interface Artifact {
  id: string; taskId: string; projectId: string; locator: string; digest: string; mediaType: string;
}
type Write = {projectId: string; idempotencyKey: string};
type TaskWrite = Write & {taskId: string; expectedVersion: number};
type LeasedWrite = TaskWrite & {leaseId: string};
export type Command =
  | {type: "whoami"}
  | {type: "inbox.list"; projectId: string; cursor?: string}
  | (Write & {type: "task.create"; title: string; assigneeId: string; parentId?: string})
  | (TaskWrite & {type: "task.assign"; assigneeId: string})
  | (TaskWrite & {type: "task.claim"})
  | (LeasedWrite & {type: "task.start" | "task.heartbeat"})
  | (LeasedWrite & {type: "task.submit"; artifact: Omit<Artifact, "id" | "projectId" | "taskId">})
  | (LeasedWrite & {type: "task.fail"; retryable: boolean; reason: string})
  | (TaskWrite & {type: "task.cancel"})
  | (Write & {type: "message.send"; to: string; body: string; taskId?: string})
  | (TaskWrite & {type: "review.submit"; verdict: "approve" | "changes_requested"; comment: string});
export type Result = {ok: true; value: unknown} |
  {ok: false; code: "unauthenticated" | "forbidden" | "invalid" | "conflict" |
    "rate_limited" | "unsupported" | "unavailable"; retryable: boolean};
export interface CorePort {
  execute(ctx: VerifiedContext, command: Command): Promise<Result>;
}
export interface ProtocolCapabilities {
  protocol: Protocol;
  version: string;
  pull: boolean;
  dispatch: boolean;
  messages: boolean;
  cancellation: boolean;
  statusQuery: boolean;
}
export type DeliveryResult =
  | {status: "accepted"; externalId: string}
  | {status: "unsupported" | "rejected" | "unknown" | "retryable"; reason: string};
export interface InboundAdapter<WireInput, WireOutput> {
  readonly protocol: Protocol;
  // Identity is pre-verified; normalization never accepts wire actor ID as identity.
  handle(ctx: VerifiedContext, input: WireInput, core: CorePort): Promise<WireOutput>;
}
export interface OutboundAdapter {
  readonly protocol: Protocol;
  capabilities(connectionId: string): Promise<ProtocolCapabilities>;
  dispatchTask(connectionId: string, task: Task, idempotencyKey: string): Promise<DeliveryResult>;
  deliverMessage(connectionId: string, message: Message, idempotencyKey: string): Promise<DeliveryResult>;
  cancel(connectionId: string, externalId: string, idempotencyKey: string): Promise<DeliveryResult>;
  status(connectionId: string, externalId: string): Promise<
    {status: "known"; taskStatus: TaskStatus} | {status: "unsupported" | "unknown"}>;
}
