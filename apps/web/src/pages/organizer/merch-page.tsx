import { useId, useState, type ReactNode } from "react";
import { ChevronDown, Package, Plus, Trash2 } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field-error";
import { DraftNotice } from "@/components/ui/draft-notice";
import { Image } from "@/components/ui/image";
import { ImageDrop } from "@/components/ui/image-drop";
import { Badge, EmptyState, Panel } from "@/components/ui/panel";
import { skuName, variantName } from "@/lib/booking/merch";
import { formatVnd } from "@/lib/catalog/format";
import { useDraftState, useFormDraft } from "@/lib/draft";
import { organizerErrorMessage } from "@/lib/organizer/errors";
import {
  adjustStock,
  createProductWithVariants,
  createSku,
  isLowStock,
  PRODUCT_IMAGE_TYPES,
  productImageError,
  updateProduct,
  updateSku,
  useCategories,
  useMerchAction,
  useProducts,
  type Product,
  type Sku,
} from "@/lib/organizer/merch";
import { cn } from "@/lib/utils";
import { QueryState } from "../admin/admin-layout";
import { CombosPanel } from "./combos-panel";
import { EventScope } from "./event-scope";
import { useOrganizer } from "./organizer-context";
import { PickupDeskPanel } from "./pickup-desk-panel";
import { groupThousands } from "@/lib/organizer/forms";
import { SelectField, TextAreaField, TextField } from "@/components/ui/form-fields";
import { PagedList } from "@/components/ui/paged-list";
import { FormAlert } from "./wizard/form-parts";

const INT32_MAX = 2147483647;
const IMAGE_ACCEPT = PRODUCT_IMAGE_TYPES.join(",");
const IMAGE_HINT = "JPEG, PNG hoặc WebP, tối đa 5 MB. Ảnh vuông hiển thị đẹp nhất.";

/** Quản lý merch của từng sự kiện và cảnh báo sắp hết hàng (V-503). */
export function OrganizerMerchPage() {
  return (
    <EventScope
      title="Merch và kho"
      empty="Chưa có sự kiện nào. Hãy tạo sự kiện trước rồi thêm merch."
    >
      {(event) => (
        <>
          <PickupDeskPanel key={`pickup-${event.id}`} eventId={event.id} />
          <Products key={event.id} eventId={event.id} />
          <CombosPanel key={`combos-${event.id}`} eventId={event.id} />
        </>
      )}
    </EventScope>
  );
}

function Products({ eventId }: { eventId: string }) {
  const { organizerId } = useOrganizer();
  const [adding, setAdding] = useState(false);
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
              <Alert tone="warning" role="status" title="Sắp hết hàng">
                {low.join(", ")}
              </Alert>
            ) : null}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="m-0 text-[0.9375rem] text-muted-foreground">
                {products.length > 0
                  ? `${products.length} sản phẩm · ${products.filter((p) => p.status === "ACTIVE").length} đang bán`
                  : "Sự kiện này chưa có merch."}
              </p>
              {adding ? null : (
                <Button type="button" onClick={() => setAdding(true)}>
                  <Plus aria-hidden="true" />
                  Sản phẩm mới
                </Button>
              )}
            </div>
            {adding ? (
              <NewProduct eventId={eventId} onDone={() => setAdding(false)} />
            ) : products.length === 0 ? (
              <EmptyState
                action={
                  <Button type="button" variant="outline" onClick={() => setAdding(true)}>
                    <Plus aria-hidden="true" />
                    Tạo sản phẩm đầu tiên
                  </Button>
                }
              >
                Áo, poster, lightstick… bán kèm vé hoặc bán riêng.
              </EmptyState>
            ) : null}
            <PagedList items={products} label="sản phẩm">
              {(visible) => (
                <div className="grid gap-5 xl:grid-cols-2">
                  {visible.map((product) => (
                    <ProductCard key={product.id} product={product} />
                  ))}
                </div>
              )}
            </PagedList>
          </>
        );
      }}
    </QueryState>
  );
}

interface VariantDraft {
  key: string;
  variant: string;
  price: string;
  stock: string;
}

/** Lỗi từng ô của một dòng phân loại. */
type VariantErrors = Partial<Record<"variant" | "price" | "stock", string>>;

const blankVariant = (): VariantDraft => ({
  key: crypto.randomUUID(),
  variant: "",
  price: "",
  stock: "",
});

const wholeNumber = (text: string, max: number) => {
  const n = Number(text);
  return text.trim() !== "" && Number.isInteger(n) && n >= 0 && n <= max ? n : null;
};

/** Form tạo sản phẩm: ảnh kéo-thả, thông tin, các phân loại kèm giá và tồn kho. */
function NewProduct({ eventId, onDone }: { eventId: string; onDone: () => void }) {
  const { organizerId } = useOrganizer();
  const categories = useCategories(organizerId);
  const [image, setImage] = useState<File | null>(null);
  const formDraft = useFormDraft(`product-new:${eventId}`);
  const [variants, setVariants, variantsDraft] = useDraftState<VariantDraft[]>(
    `product-new:${eventId}:variants`,
    () => [blankVariant()],
  );
  const [errors, setErrors] = useState<Record<string, VariantErrors>>({});
  const save = useMerchAction(organizerId, (form: FormData) => {
    const parsed = variants.map((v) => ({
      variant: v.variant.trim(),
      price_vnd: wholeNumber(v.price, Number.MAX_SAFE_INTEGER),
      on_hand: wholeNumber(v.stock, INT32_MAX),
    }));
    return createProductWithVariants(eventId, {
      name: String(form.get("name") ?? "").trim(),
      category_id: String(form.get("category_id") ?? ""),
      description: String(form.get("description") ?? "").trim(),
      low_stock_threshold: wholeNumber(String(form.get("low_stock_threshold")), INT32_MAX) ?? 10,
      image,
      variants: parsed.map((v) => ({ ...v, price_vnd: v.price_vnd ?? 0, on_hand: v.on_hand ?? 0 })),
    });
  });
  const set = (key: string, patch: Partial<VariantDraft>) =>
    setVariants((rows) => rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  const check = (): Record<string, VariantErrors> => {
    const found: Record<string, VariantErrors> = {};
    const names = new Set<string>();
    for (const v of variants) {
      const row: VariantErrors = {};
      const name = v.variant.trim().toLowerCase();
      if (variants.length > 1 && !name) row.variant = "Đặt tên phân loại, ví dụ M, L, Đen.";
      else if (names.has(name)) row.variant = "Trùng tên với phân loại khác.";
      names.add(name);
      if (wholeNumber(v.price, Number.MAX_SAFE_INTEGER) === null)
        row.price = "Nhập giá là số nguyên không âm.";
      if (wholeNumber(v.stock, INT32_MAX) === null) row.stock = "Nhập số nguyên không âm.";
      if (Object.keys(row).length > 0) found[v.key] = row;
    }
    return found;
  };

  return (
    <Panel
      title="Sản phẩm mới"
      aria-label="Sản phẩm mới"
      description="Ảnh, thông tin và giá của từng phân loại. Sản phẩm mở bán ngay sau khi tạo."
      className="animate-[fade-up_260ms_ease-out] motion-reduce:animate-none"
    >
      <QueryState query={categories}>
        {(rows) => (
          <form
            {...formDraft.formProps}
            className="grid gap-6 lg:grid-cols-[minmax(0,16.25rem)_minmax(0,1fr)]"
            onSubmit={(event) => {
              event.preventDefault();
              const found = check();
              setErrors(found);
              if (Object.keys(found).length > 0) return;
              save.mutate(new FormData(event.currentTarget), {
                onSuccess: () => {
                  formDraft.clear();
                  variantsDraft.clear();
                  onDone();
                },
              });
            }}
          >
            <ImageDrop
              label="Ảnh sản phẩm"
              hint={IMAGE_HINT}
              value={image}
              onChange={setImage}
              validate={productImageError}
              accept={IMAGE_ACCEPT}
            />
            <div className="flex min-w-0 flex-col gap-4">
              <DraftNotice
                drafts={[formDraft, variantsDraft]}
                note="Ảnh không lưu được trong nháp, hãy chọn lại."
              />
              <div className="grid gap-4 sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
                <TextField
                  label="Tên sản phẩm"
                  name="name"
                  required
                  pattern=".*\S.*"
                  maxLength={255}
                  placeholder="Ví dụ: Áo thun tour 2026"
                />
                <SelectField label="Nhóm hàng" name="category_id">
                  {rows.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                    </option>
                  ))}
                </SelectField>
              </div>
              <TextAreaField
                label="Mô tả"
                name="description"
                maxLength={5000}
                placeholder="Chất liệu, kích thước, cách nhận hàng tại sự kiện…"
              />
              <VariantTable
                rows={variants}
                errors={errors}
                onChange={set}
                onAdd={() => setVariants((all) => [...all, blankVariant()])}
                onRemove={(key) => setVariants((all) => all.filter((row) => row.key !== key))}
              />
              <TextField
                label="Báo sắp hết khi còn"
                name="low_stock_threshold"
                type="number"
                min={0}
                max={INT32_MAX}
                step={1}
                defaultValue={10}
                className="sm:max-w-[13.75rem]"
              />
              <FormAlert message={save.isError ? organizerErrorMessage(save.error) : null} />
              <div className="flex flex-wrap gap-3">
                <Button type="submit" disabled={save.isPending}>
                  {save.isPending ? "Đang tạo…" : "Tạo sản phẩm"}
                </Button>
                <Button type="button" variant="outline" onClick={onDone}>
                  Hủy
                </Button>
              </div>
            </div>
          </form>
        )}
      </QueryState>
    </Panel>
  );
}

function VariantTable({
  rows,
  errors,
  onChange,
  onAdd,
  onRemove,
}: {
  rows: VariantDraft[];
  errors: Record<string, VariantErrors>;
  onChange: (key: string, patch: Partial<VariantDraft>) => void;
  onAdd: () => void;
  onRemove: (key: string) => void;
}) {
  const cell =
    "h-11 w-full min-w-0 rounded-[0.75rem] border-2 border-foreground/12 bg-field px-3 text-base outline-none transition-colors hover:border-emphasis/60 focus-visible:border-emphasis focus-visible:ring-[3px] focus-visible:ring-ring/40 aria-invalid:border-destructive";
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-2 rounded-[1.125rem] border-2 border-foreground/10 p-3 md:p-4">
      <legend className="px-1 text-sm font-bold">Phân loại và giá</legend>
      <div
        aria-hidden="true"
        className="hidden grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,0.8fr)_2.5rem] gap-2 px-1 text-xs font-semibold tracking-[0.06em] text-muted-foreground uppercase sm:grid"
      >
        <span>Phân loại</span>
        <span>Giá (VND)</span>
        <span>Số lượng</span>
        <span />
      </div>
      {rows.map((row, i) => {
        const n = i + 1;
        const error = errors[row.key] ?? {};
        const errorId = (field: keyof VariantErrors) => `${row.key}-${field}-error`;
        const invalid = (field: keyof VariantErrors) => ({
          "aria-invalid": error[field] ? true : undefined,
          "aria-describedby": error[field] ? errorId(field) : undefined,
        });
        return (
          <div
            key={row.key}
            role="group"
            aria-label={`Phân loại ${n}`}
            className="grid grid-cols-2 gap-2 rounded-[0.875rem] p-1 transition-colors hover:bg-accent/50 sm:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,0.8fr)_2.5rem]"
          >
            <div className="col-span-2 flex min-w-0 flex-col gap-1.5 sm:col-span-1">
              <input
                aria-label={`Phân loại ${n}`}
                placeholder={rows.length > 1 ? "Ví dụ: M, Đen" : "Một loại (để trống)"}
                maxLength={64}
                value={row.variant}
                onChange={(e) => onChange(row.key, { variant: e.target.value })}
                className={cell}
                {...invalid("variant")}
              />
              <FieldError id={errorId("variant")}>{error.variant}</FieldError>
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <input
                aria-label={`Giá phân loại ${n}`}
                inputMode="numeric"
                placeholder="150.000"
                value={groupThousands(row.price)}
                onChange={(e) => onChange(row.key, { price: e.target.value.replace(/\D/g, "") })}
                className={cell}
                {...invalid("price")}
              />
              <FieldError id={errorId("price")}>{error.price}</FieldError>
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <input
                aria-label={`Số lượng phân loại ${n}`}
                type="number"
                min={0}
                step={1}
                inputMode="numeric"
                placeholder="100"
                value={row.stock}
                onChange={(e) => onChange(row.key, { stock: e.target.value.replace(/\D/g, "") })}
                className={cell}
                {...invalid("stock")}
              />
              <FieldError id={errorId("stock")}>{error.stock}</FieldError>
            </div>
            <button
              type="button"
              aria-label={`Xóa phân loại ${n}`}
              disabled={rows.length === 1}
              onClick={() => onRemove(row.key)}
              className="col-span-2 inline-flex h-11 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground disabled:cursor-not-allowed disabled:opacity-40 sm:col-span-1"
            >
              <Trash2 aria-hidden="true" className="size-4" />
            </button>
          </div>
        );
      })}
      <button
        type="button"
        onClick={onAdd}
        className="inline-flex w-fit cursor-pointer items-center gap-1.5 rounded-full px-3 py-2 text-[0.9375rem] font-bold text-link transition-colors hover:bg-accent"
      >
        <Plus aria-hidden="true" className="size-4" />
        Thêm phân loại
      </button>
    </fieldset>
  );
}

function priceRange(skus: Sku[]): string {
  if (skus.length === 0) return "Chưa có giá";
  const prices = skus.map((s) => s.price_vnd);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  return min === max ? formatVnd(min) : `${formatVnd(min)} – ${formatVnd(max)}`;
}

function ProductCard({ product }: { product: Product }) {
  const available = product.skus.reduce((sum, sku) => sum + sku.available, 0);
  const lowCount = product.skus.filter(isLowStock).length;
  return (
    <section
      aria-label={product.name}
      className="lift flex min-w-0 flex-col overflow-hidden rounded-[1.375rem] border border-foreground/12 bg-card text-card-foreground shadow-[0_14px_34px_-28px_rgb(0_0_0/0.55)] hover:border-emphasis/50"
    >
      <div className="flex gap-4 p-5 md:p-6">
        {product.thumbnail_url ? (
          <Image
            src={product.thumbnail_url}
            className="size-24 shrink-0 rounded-[1rem] object-cover md:size-28"
          />
        ) : (
          <div
            aria-hidden="true"
            className="flex size-24 shrink-0 items-center justify-center rounded-[1rem] bg-accent text-accent-foreground md:size-28"
          >
            <Package className="size-9" />
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {product.status === "INACTIVE" ? (
              <Badge tone="muted">Ngừng bán</Badge>
            ) : (
              <Badge tone="positive">Đang bán</Badge>
            )}
            {lowCount > 0 ? <Badge tone="strong">{lowCount} phân loại sắp hết</Badge> : null}
          </div>
          <h2 className="m-0 text-xl leading-tight font-extrabold break-words md:text-2xl">
            {product.name}
            {product.status === "INACTIVE" ? " (ngừng bán)" : ""}
          </h2>
          <p className="m-0 text-[0.9375rem]">
            <b>{priceRange(product.skus)}</b>
            <span className="text-muted-foreground">
              {" · "}còn {available.toLocaleString("vi-VN")} sản phẩm
            </span>
          </p>
        </div>
      </div>
      <div className="flex flex-col gap-3 border-t border-foreground/10 px-5 py-4 md:px-6">
        {product.skus.length === 0 ? (
          <p className="m-0">Thêm ít nhất một phân loại để bán sản phẩm này.</p>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {product.skus.map((sku) => (
              <SkuRow key={sku.id} sku={sku} />
            ))}
          </ul>
        )}
        <div className="flex flex-wrap gap-2">
          <Disclosure label="Thêm phân loại" icon={<Plus aria-hidden="true" className="size-4" />}>
            <ActionForm
              draftScope={`sku-new:${product.id}`}
              submit="Thêm phân loại"
              action={(form) => createSku(product.id, form)}
            >
              <TextField
                label="Phân loại"
                name="variant"
                maxLength={64}
                placeholder="Ví dụ: M, Đen"
              />
              <div className="grid gap-4 sm:grid-cols-2">
                <IntField label="Số lượng trong kho" name="on_hand" />
                <IntField label="Giá (VND)" name="price_vnd" max={Number.MAX_SAFE_INTEGER} />
              </div>
              <IntField label="Báo sắp hết khi còn" name="low_stock_threshold" defaultValue={10} />
            </ActionForm>
          </Disclosure>
          <Disclosure label="Sửa sản phẩm">
            <EditProduct product={product} />
          </Disclosure>
        </div>
      </div>
    </section>
  );
}

function SkuRow({ sku }: { sku: Sku }) {
  const low = isLowStock(sku);
  return (
    <li className="flex flex-col gap-1 rounded-[0.875rem] px-3 py-2.5 transition-colors hover:bg-accent/60">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <span>
          <b>{variantName(sku) || "Một loại"}</b> · {formatVnd(sku.price_vnd)}
        </span>
        <span className="flex items-center gap-2">
          {low ? (
            <Badge tone="strong">{sku.available > 0 ? "Sắp hết hàng" : "Hết hàng"}</Badge>
          ) : null}
          <span>
            Còn <b>{sku.available.toLocaleString("vi-VN")}</b>
            {sku.reserved > 0 ? ` · đang giữ ${sku.reserved.toLocaleString("vi-VN")}` : ""}
          </span>
        </span>
      </div>
      <Disclosure label="Nhập kho, sửa giá" compact>
        <ActionForm
          draftScope={`stock:${sku.id}`}
          submit="Cập nhật kho"
          action={(form) => adjustStock(sku, form)}
        >
          <IntField label="Thêm vào kho" hint="Nhập số âm để bớt." name="delta" min={-INT32_MAX} />
        </ActionForm>
        <ActionForm
          draftScope={`sku:${sku.id}:${sku.version}`}
          submit="Lưu giá và ngưỡng"
          version={sku.version}
          action={(form) => updateSku(sku, form)}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <IntField
              label="Giá (VND)"
              name="price_vnd"
              max={Number.MAX_SAFE_INTEGER}
              defaultValue={sku.price_vnd}
            />
            <IntField
              label="Báo sắp hết khi còn"
              name="low_stock_threshold"
              defaultValue={sku.low_stock_threshold}
            />
          </div>
        </ActionForm>
      </Disclosure>
    </li>
  );
}

function EditProduct({ product }: { product: Product }) {
  const { organizerId } = useOrganizer();
  const categories = useCategories(organizerId);
  const [image, setImage] = useState<File | null>(null);
  return (
    <QueryState query={categories}>
      {(rows) => (
        <ActionForm
          draftScope={`product:${product.id}:${product.version}`}
          submit="Lưu sản phẩm"
          version={product.version}
          wide
          action={(form) => updateProduct(product, form, image)}
          onSaved={() => setImage(null)}
        >
          <div className="grid gap-5 sm:grid-cols-[minmax(0,12.5rem)_minmax(0,1fr)]">
            <ImageDrop
              label="Ảnh sản phẩm"
              hint={IMAGE_HINT}
              value={image}
              currentUrl={product.thumbnail_url}
              onChange={setImage}
              validate={productImageError}
              accept={IMAGE_ACCEPT}
            />
            <div className="flex min-w-0 flex-col gap-4">
              <TextField
                label="Tên sản phẩm"
                name="name"
                required
                pattern=".*\S.*"
                maxLength={255}
                defaultValue={product.name}
              />
              <div className="grid gap-4 sm:grid-cols-2">
                <SelectField
                  label="Nhóm hàng"
                  name="category_id"
                  defaultValue={product.category_id}
                >
                  {rows.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                    </option>
                  ))}
                </SelectField>
                <SelectField label="Trạng thái" name="status" defaultValue={product.status}>
                  <option value="ACTIVE">Đang bán</option>
                  <option value="INACTIVE">Ngừng bán</option>
                </SelectField>
              </div>
              <TextAreaField
                label="Mô tả"
                name="description"
                maxLength={5000}
                defaultValue={product.description}
              />
            </div>
          </div>
        </ActionForm>
      )}
    </QueryState>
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

/** Nút mở/đóng một phần (thay cho <details>): một mũi tên xoay, không thêm dấu "+" thừa. */
function Disclosure({
  label,
  icon,
  compact = false,
  children,
}: {
  label: string;
  icon?: ReactNode;
  compact?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className={cn("min-w-0", open && "basis-full")}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className={cn(
          "inline-flex cursor-pointer items-center gap-1.5 rounded-full font-bold text-link transition-colors outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/60",
          compact
            ? "-ml-2 px-2 py-1 text-sm"
            : "border-2 border-foreground/12 px-4 py-2 text-[0.9375rem] hover:border-emphasis/60",
          open && "bg-accent",
        )}
      >
        {icon}
        {label}
        <ChevronDown aria-hidden="true" className="size-4" />
      </button>
      <div
        id={id}
        hidden={!open}
        className="mt-3 flex animate-[fade-up_200ms_ease-out] flex-col gap-6 rounded-[1.125rem] border border-foreground/10 bg-background/60 p-4 motion-reduce:animate-none"
      >
        {children}
      </div>
    </div>
  );
}

/** `version` đổi (đã lưu, hoặc người khác vừa sửa) thì form nạp lại dữ liệu mới. */
function ActionForm({
  draftScope,
  submit,
  version,
  wide = false,
  action,
  onSaved,
  children,
}: {
  draftScope: string;
  submit: string;
  version?: number;
  wide?: boolean;
  action: (form: FormData) => Promise<unknown>;
  onSaved?: () => void;
  children: ReactNode;
}) {
  const { organizerId } = useOrganizer();
  const save = useMerchAction(organizerId, action);
  const draft = useFormDraft(draftScope);
  return (
    <form
      key={version}
      {...draft.formProps}
      className={cn("flex flex-col gap-4", !wide && "max-w-md")}
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate(new FormData(event.currentTarget), {
          onSuccess: () => {
            draft.discard();
            onSaved?.();
          },
        });
      }}
    >
      <DraftNotice drafts={[draft]} />
      {children}
      <FormAlert message={save.isError ? organizerErrorMessage(save.error) : null} />
      <Button type="submit" size="sm" className="self-start" disabled={save.isPending}>
        {save.isPending ? "Đang lưu…" : submit}
      </Button>
    </form>
  );
}
