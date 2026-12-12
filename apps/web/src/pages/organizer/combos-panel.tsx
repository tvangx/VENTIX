import { useState, type FormEvent } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { DraftNotice } from "@/components/ui/draft-notice";
import { Badge, EmptyState, Panel } from "@/components/ui/panel";
import { skuName } from "@/lib/booking/merch";
import { useDraftState } from "@/lib/draft";
import { organizerErrorMessage } from "@/lib/organizer/errors";
import {
  useCreateCombo,
  useDeleteCombo,
  useOrgCombos,
  useProducts,
  type Product,
} from "@/lib/organizer/merch";
import { useTicketClasses } from "@/lib/organizer/stats";
import { QueryState } from "../admin/admin-layout";
import { useOrganizer } from "./organizer-context";
import { NumberField, TextField } from "./wizard/form-parts";

// Combo vé + merch (V-406): khách mua hạng vé X kèm đủ các món merch trong combo thì được giảm % trên
// phần merch (không giảm giá vé). Tối đa 20 món mỗi combo, mỗi món 1–100 cái.

const MAX_ITEMS = 20;

interface ItemDraft {
  key: string;
  skuId: string;
  quantity: string;
}

const blankItem = (): ItemDraft => ({ key: crypto.randomUUID(), skuId: "", quantity: "1" });

export function CombosPanel({ eventId }: { eventId: string }) {
  const { organizerId } = useOrganizer();
  const combos = useOrgCombos(organizerId, eventId);
  const products = useProducts(organizerId, eventId);
  const classes = useTicketClasses(organizerId, eventId);
  const remove = useDeleteCombo(organizerId, eventId);
  const [adding, setAdding] = useState(false);

  const skuLabel = (skuId: string) => {
    for (const product of products.data ?? []) {
      const sku = product.skus.find((item) => item.id === skuId);
      if (sku) return skuName(product, sku);
    }
    return "Món đã xóa";
  };
  const className = (id: string) =>
    classes.data?.find((c) => c.id === id)?.name ?? "Hạng vé đã xóa";

  return (
    <Panel
      title="Combo vé + merch"
      description="Khách mua hạng vé kèm đủ các món trong combo thì được giảm giá phần merch."
      actions={
        adding ? null : (
          <Button type="button" size="sm" onClick={() => setAdding(true)}>
            <Plus aria-hidden="true" />
            Combo mới
          </Button>
        )
      }
    >
      {adding ? (
        <NewCombo
          eventId={eventId}
          products={products.data ?? []}
          classes={classes.data ?? []}
          onDone={() => setAdding(false)}
        />
      ) : null}
      <QueryState query={combos}>
        {(items) =>
          items.length === 0 ? (
            adding ? null : (
              <EmptyState>Sự kiện này chưa có combo nào.</EmptyState>
            )
          ) : (
            <ul aria-label="Các combo" className="m-0 flex list-none flex-col gap-3 p-0">
              {items.map((combo) => (
                <li
                  key={combo.id}
                  className="flex flex-wrap items-start justify-between gap-3 rounded-[1rem] border border-foreground/12 p-4"
                >
                  <span className="flex min-w-0 flex-col gap-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <b className="text-lg">{combo.name}</b>
                      <Badge tone="strong">−{combo.discount_pct}% merch</Badge>
                    </span>
                    <span className="text-sm text-muted-foreground">
                      Khi mua vé {className(combo.ticket_class_id)}
                    </span>
                    <span className="text-[0.9375rem]">
                      {combo.items
                        .map((item) => `${item.quantity} × ${skuLabel(item.sku_id)}`)
                        .join(" · ")}
                    </span>
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={remove.isPending}
                    aria-label={`Xóa combo ${combo.name}`}
                    onClick={() => remove.mutate(combo.id)}
                  >
                    <Trash2 aria-hidden="true" />
                    Xóa
                  </Button>
                </li>
              ))}
            </ul>
          )
        }
      </QueryState>
      {remove.isError ? <Alert>{organizerErrorMessage(remove.error)}</Alert> : null}
    </Panel>
  );
}

function NewCombo({
  eventId,
  products,
  classes,
  onDone,
}: {
  eventId: string;
  products: Product[];
  classes: { id: string; name: string }[];
  onDone: () => void;
}) {
  const { organizerId } = useOrganizer();
  const create = useCreateCombo(organizerId, eventId);
  const scope = `combo-new:${eventId}`;
  const [name, setName, nameDraft] = useDraftState(`${scope}:name`, "");
  const [classId, setClassId, classDraft] = useDraftState(`${scope}:class`, "");
  const [discount, setDiscount, discountDraft] = useDraftState(`${scope}:discount`, "10");
  const [items, setItems, itemsDraft] = useDraftState<ItemDraft[]>(`${scope}:items`, () => [
    blankItem(),
  ]);
  const drafts = [nameDraft, classDraft, discountDraft, itemsDraft];
  const [errors, setErrors] = useState<Record<string, string>>({});
  const skus = products
    .filter((product) => product.status === "ACTIVE")
    .flatMap((product) =>
      product.skus.map((sku) => ({ id: sku.id, label: skuName(product, sku) })),
    );

  const update = (key: string, change: Partial<ItemDraft>) =>
    setItems((list) => list.map((item) => (item.key === key ? { ...item, ...change } : item)));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Record<string, string> = {};
    if (!name.trim()) found.name = "Đặt tên combo";
    if (!classId) found.classId = "Chọn hạng vé";
    const pct = Number(discount);
    if (!Number.isInteger(pct) || pct < 1 || pct > 100) found.discount = "Giảm từ 1 tới 100%";
    const chosen = items.filter((item) => item.skuId);
    if (chosen.length === 0) found.items = "Chọn ít nhất một món merch";
    if (
      chosen.some(
        (item) =>
          !/^\d+$/.test(item.quantity) || Number(item.quantity) < 1 || Number(item.quantity) > 100,
      )
    ) {
      found.items = "Số lượng mỗi món từ 1 tới 100";
    }
    if (new Set(chosen.map((item) => item.skuId)).size !== chosen.length) {
      found.items = "Mỗi món chỉ chọn một lần";
    }
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    create.mutate(
      {
        event_id: eventId,
        ticket_class_id: classId,
        name: name.trim(),
        discount_pct: pct,
        items: chosen.map((item) => ({ sku_id: item.skuId, quantity: Number(item.quantity) })),
      },
      {
        onSuccess: () => {
          drafts.forEach((draft) => draft.clear());
          onDone();
        },
      },
    );
  };

  if (skus.length === 0 || classes.length === 0) {
    return (
      <Alert tone="info">
        Cần có ít nhất một hạng vé và một sản phẩm merch đang bán thì mới tạo được combo.
      </Alert>
    );
  }

  return (
    <form
      noValidate
      onSubmit={submit}
      aria-label="Combo mới"
      className="flex flex-col gap-4 rounded-[1rem] border-2 border-dashed border-foreground/25 p-4"
    >
      <DraftNotice drafts={drafts} />
      <div className="grid gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1.4fr)_minmax(0,8rem)]">
        <TextField
          label="Tên combo"
          value={name}
          maxLength={255}
          onChange={(e) => setName(e.target.value)}
          error={errors.name}
        />
        <label className="flex flex-col gap-1.5 text-sm font-semibold">
          Khi mua hạng vé
          <select
            value={classId}
            onChange={(e) => setClassId(e.target.value)}
            aria-invalid={errors.classId ? true : undefined}
            className="h-12 rounded-[0.75rem] border-0 border-b-4 border-input bg-field px-3 pt-1 text-base aria-invalid:border-destructive"
          >
            <option value="" disabled>
              Chọn hạng vé
            </option>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          {errors.classId ? (
            <span className="font-bold text-destructive">{errors.classId}</span>
          ) : null}
        </label>
        <NumberField
          label="Giảm (%)"
          required
          max={100}
          value={discount}
          onChange={(e) => setDiscount(e.target.value)}
          error={errors.discount}
        />
      </div>

      <fieldset className="m-0 flex flex-col gap-2 border-0 p-0">
        <legend className="mb-2 text-sm font-semibold">Các món trong combo</legend>
        {items.map((item, i) => (
          <div key={item.key} className="flex flex-wrap items-center gap-2">
            <select
              aria-label={`Món ${i + 1}`}
              value={item.skuId}
              onChange={(e) => update(item.key, { skuId: e.target.value })}
              className="h-11 min-w-0 flex-[1_1_16rem] rounded-[0.75rem] border-0 border-b-4 border-input bg-field px-3 pt-1 text-base"
            >
              <option value="">Chọn món</option>
              {skus.map((sku) => (
                <option key={sku.id} value={sku.id}>
                  {sku.label}
                </option>
              ))}
            </select>
            <input
              aria-label={`Số lượng món ${i + 1}`}
              type="number"
              min={1}
              step={1}
              inputMode="numeric"
              value={item.quantity}
              onChange={(e) => update(item.key, { quantity: e.target.value })}
              className="h-11 w-20 rounded-[0.75rem] border-0 border-b-4 border-input bg-field px-3 pt-1 text-base"
            />
            {items.length > 1 ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                aria-label={`Bỏ món ${i + 1}`}
                onClick={() => setItems((list) => list.filter((x) => x.key !== item.key))}
              >
                <Trash2 aria-hidden="true" />
              </Button>
            ) : null}
          </div>
        ))}
        {items.length < MAX_ITEMS ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="self-start"
            onClick={() => setItems((list) => [...list, blankItem()])}
          >
            <Plus aria-hidden="true" />
            Thêm món
          </Button>
        ) : null}
        {errors.items ? (
          <span className="text-sm font-bold text-destructive">{errors.items}</span>
        ) : null}
      </fieldset>

      {create.isError ? <Alert>{organizerErrorMessage(create.error)}</Alert> : null}
      <div className="flex gap-2">
        <Button type="submit" disabled={create.isPending}>
          {create.isPending ? "Đang lưu…" : "Lưu combo"}
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Hủy
        </Button>
      </div>
    </form>
  );
}
