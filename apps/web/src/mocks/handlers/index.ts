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
import { phoneHandlers } from "./phone";
import { payoutHandlers } from "./payouts";
import { resaleHandlers } from "./resale";
import { resalePayoutHandlers } from "./resale-payouts";
import { ticketHandlers } from "./ticket";

export const handlers = [
  ...identityHandlers,
  ...phoneHandlers,
  ...adminUserHandlers,
  ...eventHandlers,
  ...organizerHandlers,
  ...bookingHandlers,
  ...paymentHandlers,
  ...ticketHandlers,
  ...financeHandlers,
  ...payoutHandlers,
  ...resalePayoutHandlers,
  ...merchHandlers,
  ...notificationHandlers,
  ...resaleHandlers,
  ...aiHandlers,
];
