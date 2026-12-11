import { requestContext } from "@ticketing/common";
import { newMessage } from "@ticketing/event-contracts";
import { fromPrismaTx, OutboxService } from "@ticketing/outbox-inbox";
import type { Prisma } from "../../generated/client";

export interface AuditInput {
  actorId: string;
  action: string;
  resourceType: string;
  resourceId: string;
  before?: unknown;
  after?: unknown;
}

/** Ghi AuditRecorded vào Outbox trong CÙNG transaction với thay đổi nghiệp vụ. Không đưa PII/token vào state. */
export async function recordAudit(tx: Prisma.TransactionClient, input: AuditInput): Promise<void> {
  await new OutboxService().add(
    fromPrismaTx(tx),
    newMessage(
      "AuditRecorded",
      {
        actor_id: input.actorId,
        action: input.action,
        resource_type: input.resourceType,
        resource_id: input.resourceId,
        before_state: input.before,
        after_state: input.after,
      },
      { trace_id: requestContext.get()?.traceId ?? requestContext.get()?.requestId },
    ),
    input.resourceId,
  );
}
