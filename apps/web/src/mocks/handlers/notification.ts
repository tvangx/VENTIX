import { HttpResponse } from "msw";
import { SERVICE_PREFIX, type NotificationPaths } from "@/lib/api";
import { state } from "../db";
import { authenticate, mockService, noContent } from "./typed";

const api = mockService<NotificationPaths>(SERVICE_PREFIX.notification);

/** Mỗi đơn đã thanh toán là một thông báo. */
export const notificationHandlers = [
  api.get("/v1/notifications", ({ request }) => {
    const auth = authenticate(request);
    if (!auth.ok) return auth.response;
    const items = [...state.orders.values()]
      .filter((order) => order.user_id === auth.grant.userId && order.status === "CONFIRMED")
      .map((order) => ({
        id: order.id,
        title: "Thanh toán thành công",
        body: `Mã đơn: ${order.id}.`,
        link: `/orders/${order.id}`,
        read: state.readNotifications.has(order.id),
        created_at: order.expires_at,
      }));
    return HttpResponse.json({ items });
  }),

  api.post("/v1/notifications/read", ({ request }) => {
    const auth = authenticate(request);
    if (!auth.ok) return auth.response;
    for (const order of state.orders.values()) state.readNotifications.add(order.id);
    return noContent();
  }),

  api.post("/v1/notifications/{id}/read", ({ request, params }) => {
    const auth = authenticate(request);
    if (!auth.ok) return auth.response;
    const order = state.orders.get(params.id);
    if (order?.user_id === auth.grant.userId) state.readNotifications.add(order.id);
    return noContent();
  }),
];
