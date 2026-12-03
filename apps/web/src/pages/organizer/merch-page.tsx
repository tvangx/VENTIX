import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { skuName, variantName } from "@/lib/booking/merch";
import { formatVnd } from "@/lib/catalog/format";
import { organizerErrorMessage } from "@/lib/organizer/errors";
import {
  adjustStock,
  createProduct,
  createSku,
  isLowStock,
  updateProduct,
  updateSku,
  useCategories,
  useMerchAction,
  useProducts,
  type Product,
  type Sku,
} from "@/lib/organizer/merch";
import { QueryState } from "../admin/admin-layout";
import { EventScope } from "./event-scope";
import { useOrganizer } from "./organizer-context";
import { FormAlert, SelectField, TextAreaField, TextField } from "./wizard/form-parts";

const INT32_MAX = 2147483647;

/** Quản lý merch của từng sự kiện và cảnh báo sắp hết hàng (V-503). */
export function OrganizerMerchPage() {
  return (
    <EventScope
      title="Merch và kho"
      empty="Chưa có sự kiện nào. Hãy tạo sự kiện trước rồi thêm merch."
    >
      {(event) => <Products eventId={event.id} />}
    </EventScope>
  );
}

function Products({ eventId }: { eventId: string }) {
  const { organizerId } = useOrganizer();
  return (
    <QueryState query={useProducts(organizerId, eventId)}>
      {(products) => {
        const low = products
          .filter((product) => product.status === "ACTIVE")
          .flatMap((product) =>
            product.skus
              .filter(isLowStock)
              .map((sku) => `${skuName(product, sku)} (còn ${sku.available})`),
          );
        return (
          <>
            {low.length > 0 ? (
              <p role="status" className="m-0 bg-[#a7e8c5] px-5 py-4 text-[#1c1c20]">
                <b>Sắp hết hàng:</b> {low.join(", ")}
              </p>
            ) : null}
            {products.length === 0 ? <p className="m-0">Sự kiện này chưa có merch.</p> : null}
            {products.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
            <div className="bg-card px-5 py-3 text-card-foreground md:px-6">
              <Expand label="+ Thêm sản phẩm">
                <ActionForm submit="Thêm sản phẩm" action={(form) => createProduct(eventId, form)}>
                  <ProductFields />
                </ActionForm>
              </Expand>
            </div>
          </>
        );
      }}
    </QueryState>
  );
}

function ProductCard({ product }: { product: Product }) {
  return (
    <section
      aria-label={product.name}
      className="flex flex-col gap-4 bg-card p-5 text-card-foreground md:p-6"
    >
      <div className="flex items-center gap-4">
        {product.thumbnail_url ? (
          <img src={product.thumbnail_url} alt="" className="size-16 shrink-0 object-cover" />
        ) : null}
        <h2 className="m-0 min-w-0 text-2xl font-extrabold break-words">
          {product.name}
          {product.status === "INACTIVE" ? " (ngừng bán)" : ""}
        </h2>
      </div>
      {product.skus.length === 0 ? (
        <p className="m-0">Thêm ít nhất một phân loại để bán sản phẩm này.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0">
          {product.skus.map((sku) => (
            <SkuRow key={sku.id} sku={sku} />
          ))}
        </ul>
      )}
      <Expand label="+ Thêm phân loại">
        <ActionForm submit="Thêm phân loại" action={(form) => createSku(product.id, form)}>
          <TextField label="Phân loại" name="variant" maxLength={64} placeholder="Ví dụ: M, Đen" />
          <IntField label="Số lượng trong kho" name="on_hand" />
          <SkuFields />
        </ActionForm>
      </Expand>
      <Expand label="Sửa sản phẩm">
        <ActionForm
          submit="Lưu sản phẩm"
          version={product.version}
          action={(form) => updateProduct(product, form)}
        >
          <ProductFields product={product} />
        </ActionForm>
      </Expand>
    </section>
  );
}

function SkuRow({ sku }: { sku: Sku }) {
  return (
    <li className="flex flex-col gap-2 border-t-2 border-dashed border-muted py-3">
      <span className="flex flex-wrap justify-between gap-x-4">
        <span>
          <b>{variantName(sku) || "Một loại"}</b> · {formatVnd(sku.price_vnd)}
        </span>
        <span>
          {isLowStock(sku) ? (
            <b className="mr-2 rounded-full bg-[#a7e8c5] px-3 py-1 text-sm text-[#1c1c20]">
              {sku.available > 0 ? "Sắp hết hàng" : "Hết hàng"}
            </b>
          ) : null}
          Còn <b>{sku.available.toLocaleString("vi-VN")}</b>
          {sku.reserved > 0 ? ` · đang giữ ${sku.reserved.toLocaleString("vi-VN")}` : ""}
        </span>
      </span>
      <Expand label="Nhập kho, sửa giá">
        <ActionForm submit="Cập nhật kho" action={(form) => adjustStock(sku, form)}>
          <IntField label="Thêm vào kho" hint="Nhập số âm để bớt." name="delta" min={-INT32_MAX} />
        </ActionForm>
        <ActionForm
          submit="Lưu giá và ngưỡng"
          version={sku.version}
          action={(form) => updateSku(sku, form)}
        >
          <SkuFields sku={sku} />
        </ActionForm>
      </Expand>
    </li>
  );
}

function ProductFields({ product }: { product?: Product }) {
  const { organizerId } = useOrganizer();
  const categories = useCategories(organizerId);
  return (
    <QueryState query={categories}>
      {(rows) => (
        <>
          <TextField
            label="Tên sản phẩm"
            name="name"
            required
            pattern=".*\S.*"
            maxLength={255}
            defaultValue={product?.name}
          />
          <SelectField label="Nhóm hàng" name="category_id" defaultValue={product?.category_id}>
            {rows.map((row) => (
              <option key={row.id} value={row.id}>
                {row.name}
              </option>
            ))}
          </SelectField>
          <TextAreaField
            label="Mô tả"
            name="description"
            maxLength={5000}
            defaultValue={product?.description}
          />
          {product ? (
            <>
              <SelectField label="Trạng thái" name="status" defaultValue={product.status}>
                <option value="ACTIVE">Đang bán</option>
                <option value="INACTIVE">Ngừng bán</option>
              </SelectField>
              <TextField
                label="Ảnh mới"
                hint="JPEG, PNG hoặc WebP, tối đa 5 MB."
                name="image"
                className="[&_input]:py-2.5"
                type="file"
                accept="image/jpeg,image/png,image/webp"
              />
            </>
          ) : null}
        </>
      )}
    </QueryState>
  );
}

function SkuFields({ sku }: { sku?: Sku }) {
  return (
    <>
      <IntField
        label="Giá (VND)"
        name="price_vnd"
        max={Number.MAX_SAFE_INTEGER}
        defaultValue={sku?.price_vnd}
      />
      <IntField
        label="Báo sắp hết khi còn"
        name="low_stock_threshold"
        defaultValue={sku?.low_stock_threshold ?? 10}
      />
    </>
  );
}

function IntField(props: {
  label: string;
  name: string;
  hint?: string;
  min?: number;
  max?: number;
  defaultValue?: number;
}) {
  return <TextField type="number" required min={0} max={INT32_MAX} step={1} {...props} />;
}

function Expand({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details>
      <summary className="w-fit cursor-pointer py-2 font-bold text-link">{label}</summary>
      <div className="flex flex-col gap-6 py-3">{children}</div>
    </details>
  );
}

/** `version` đổi (đã lưu, hoặc người khác vừa sửa) thì form nạp lại dữ liệu mới. */
function ActionForm({
  submit,
  version,
  action,
  children,
}: {
  submit: string;
  version?: number;
  action: (form: FormData) => Promise<unknown>;
  children: ReactNode;
}) {
  const { organizerId } = useOrganizer();
  const save = useMerchAction(organizerId, action);
  return (
    <form
      key={version}
      className="flex max-w-md flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        const form = event.currentTarget;
        save.mutate(new FormData(form), { onSuccess: () => form.reset() });
      }}
    >
      {children}
      <FormAlert message={save.isError ? organizerErrorMessage(save.error) : null} />
      <Button type="submit" size="sm" className="self-start" disabled={save.isPending}>
        {save.isPending ? "Đang lưu…" : submit}
      </Button>
    </form>
  );
}
