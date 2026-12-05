import { MerchStorePage } from "@/pages/merch/merch-store-page";
import { Navigate, type RouteObject } from "react-router-dom";
import { RootLayout } from "@/components/layout/root-layout";
import { GuestOnly, RequireAuth } from "@/components/layout/route-guards";
import { AccountPage } from "@/pages/account";
import { AuthCallbackPage } from "@/pages/auth/auth-callback";
import { AuthPage } from "@/pages/auth/auth-page";
import { EventDetailPage } from "@/pages/event/event-detail-page";
import { ExplorePage } from "@/pages/explore/explore-page";
import { HomePage } from "@/pages/home";
import { NotificationsPage } from "@/pages/notifications";
import { NotFoundPage } from "@/pages/not-found";
import { CartPage } from "@/pages/booking/cart-page";
import { OrderPage } from "@/pages/booking/order-page";
import { ResalePage } from "@/pages/resale-page";
import { RouteError, RoutePending } from "@/pages/route-error";
import { TicketsPage } from "@/pages/booking/tickets-page";
import { WaitingRoomPage } from "@/pages/booking/waiting-room-page";

/** Trang con lỗi thì chỉ thay phần nội dung, menu của khung bên ngoài vẫn dùng được. */
const guarded = (children: RouteObject[]): RouteObject[] => [
  { errorElement: <RouteError />, hydrateFallbackElement: <RoutePending />, children },
];

// Tách khỏi router.tsx để test dùng createMemoryRouter với cùng cây route.
// Khu ban tổ chức (V-203) có layout riêng ("hậu trường"), tải lười: chỉ organizer mới cần.
export const routes: RouteObject[] = guarded([
  {
    element: <RootLayout />,
    children: guarded([
      { index: true, element: <HomePage /> },
      { path: "explore", element: <ExplorePage /> },
      { path: "events/:id", element: <EventDetailPage /> },
      // Trang ghế tải lười để Konva không vào bundle chính.
      {
        path: "events/:id/seats",
        lazy: async () => ({
          Component: (await import("@/pages/seats/seat-selection-page")).SeatSelectionPage,
        }),
      },
      { path: "resale", element: <ResalePage /> },
      { path: "merch", element: <MerchStorePage /> },
      {
        element: <RequireAuth />,
        children: [
          { path: "events/:id/queue", element: <WaitingRoomPage /> },
          { path: "events/:id/buy", element: <CartPage /> },
          { path: "orders/:orderId", element: <OrderPage /> },
          { path: "payments/return", element: <OrderPage /> },
          { path: "tickets", element: <TicketsPage /> },
          { path: "notifications", element: <NotificationsPage /> },
          { path: "account", element: <AccountPage /> },
        ],
      },
      { path: "*", element: <NotFoundPage /> },
    ]),
  },
  {
    element: <GuestOnly />,
    children: [
      { path: "login", element: <AuthPage mode="login" /> },
      { path: "register", element: <AuthPage mode="register" /> },
    ],
  },
  { path: "auth/callback", element: <AuthCallbackPage /> },
  {
    element: <RequireAuth />,
    children: [
      {
        path: "organizer",
        lazy: async () => ({
          Component: (await import("@/pages/organizer/organizer-layout")).OrganizerLayout,
        }),
        children: guarded([
          { index: true, element: <Navigate to="events" replace /> },
          {
            path: "events",
            lazy: async () => ({
              Component: (await import("@/pages/organizer/events-page")).OrganizerEventsPage,
            }),
          },
          {
            path: "dashboard",
            lazy: async () => ({
              Component: (await import("@/pages/organizer/dashboard-page")).OrganizerDashboardPage,
            }),
          },
          {
            path: "merch",
            lazy: async () => ({
              Component: (await import("@/pages/organizer/merch-page")).OrganizerMerchPage,
            }),
          },
          // Wizard tải lười riêng vì có Konva (xem trước sơ đồ ghế).
          { path: "events/new", lazy: wizard },
          { path: "events/:id", lazy: wizard },
        ]),
      },
      {
        path: "admin",
        lazy: async () => ({
          Component: (await import("@/pages/admin/admin-layout")).AdminLayout,
        }),
        children: guarded([
          { index: true, element: <Navigate to="events" replace /> },
          {
            path: "events",
            lazy: async () => ({
              Component: (await import("@/pages/admin/events-page")).AdminEventsPage,
            }),
          },
          {
            path: "organizers",
            lazy: async () => ({
              Component: (await import("@/pages/admin/organizers-page")).AdminOrganizersPage,
            }),
          },
          {
            path: "refunds",
            lazy: async () => ({
              Component: (await import("@/pages/admin/refunds-page")).AdminRefundsPage,
            }),
          },
          {
            path: "audit",
            lazy: async () => ({
              Component: (await import("@/pages/admin/audit-page")).AdminAuditPage,
            }),
          },
          {
            path: "dlq",
            lazy: async () => ({
              Component: (await import("@/pages/admin/dlq-page")).AdminDlqPage,
            }),
          },
        ]),
      },
    ],
  },
]);

async function wizard() {
  return {
    Component: (await import("@/pages/organizer/wizard/wizard-page")).OrganizerWizardPage,
  };
}
