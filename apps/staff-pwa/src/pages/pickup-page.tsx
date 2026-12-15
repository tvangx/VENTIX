import { lazy, Suspense, useState } from "react";
import { PickupDesk, type PickupDeskApi } from "@/components/merch/pickup-desk";
import { Button } from "@/components/ui/button";
import { ApiError, handOverPickup, lookupPickup } from "../lib/api";
import { useBackButton } from "../lib/native";
import { Screen, Title } from "./layout";
import { SignInForm } from "./sign-in-page";

const DemoPickups =
  import.meta.env.VITE_API_MOCKING === "true" ? lazy(() => import("../mocks/demo-pickups")) : null;

/** Phát merch luôn cần mạng: mỗi đơn chỉ phát một lần nên phải hỏi máy chủ. */
export function PickupPage({ onBack }: { onBack: () => void }) {
  useBackButton(onBack);
  const [signedOut, setSignedOut] = useState(false);
  const api: PickupDeskApi = {
    lookup: lookupPickup,
    handOver: handOverPickup,
    errorCode: (error) => {
      if (!(error instanceof ApiError)) return undefined;
      return error.status === 401 ? "UNAUTHORIZED" : (error.code ?? `HTTP_${error.status}`);
    },
  };
  const watch =
    <A extends unknown[], T>(run: (...args: A) => Promise<T>) =>
    async (...args: A) => {
      try {
        return await run(...args);
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) setSignedOut(true);
        throw error;
      }
    };
  return (
    <Screen>
      <Title accent="merch">Phát</Title>
      {signedOut ? (
        <>
          <p className="m-0">Phiên đăng nhập đã hết. Đăng nhập lại để phát tiếp.</p>
          <SignInForm onSignIn={() => setSignedOut(false)} />
        </>
      ) : (
        <PickupDesk
          autoCamera
          api={{ ...api, lookup: watch(api.lookup), handOver: watch(api.handOver) }}
          renderSamples={
            DemoPickups
              ? (props) => (
                  <Suspense>
                    <DemoPickups {...props} />
                  </Suspense>
                )
              : undefined
          }
        />
      )}
      <Button type="button" variant="outline" onClick={onBack}>
        Đổi chức năng
      </Button>
    </Screen>
  );
}
