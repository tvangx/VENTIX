import { adminUserHandlers } from "./admin-users";
import { aiHandlers } from "./ai";
import { bookingHandlers } from "./booking";
import { eventHandlers } from "./event";
import { financeHandlers } from "./finance";
import { identityHandlers } from "./identity";
import { merchHandlers } from "./merch";
import { notificationHandlers } from "./notification";
import { organizerHandlers } from "./organizer";
import { paymentHandlers } from "./payment";
import { payoutHandlers } from "./payouts";
import { resaleHandlers } from "./resale";
import { ticketHandlers } from "./ticket";

export const handlers = [
  ...identityHandlers,
  ...adminUserHandlers,
  ...eventHandlers,
  ...organizerHandlers,
  ...bookingHandlers,
  ...paymentHandlers,
  ...ticketHandlers,
  ...financeHandlers,
  ...payoutHandlers,
  ...merchHandlers,
  ...notificationHandlers,
  ...resaleHandlers,
  ...aiHandlers,
];
