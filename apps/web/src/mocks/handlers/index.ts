import { bookingHandlers } from "./booking";
import { eventHandlers } from "./event";
import { financeHandlers } from "./finance";
import { identityHandlers } from "./identity";
import { merchHandlers } from "./merch";
import { notificationHandlers } from "./notification";
import { organizerHandlers } from "./organizer";
import { paymentHandlers } from "./payment";
import { ticketHandlers } from "./ticket";

// Chỉ service đã có OpenAPI thật. Resale thêm khi có OpenAPI.
export const handlers = [
  ...identityHandlers,
  ...eventHandlers,
  ...organizerHandlers,
  ...bookingHandlers,
  ...paymentHandlers,
  ...ticketHandlers,
  ...financeHandlers,
  ...merchHandlers,
  ...notificationHandlers,
];
