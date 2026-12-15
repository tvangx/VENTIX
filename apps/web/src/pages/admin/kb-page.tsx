import { useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { BookOpen, Plus, RefreshCw, Search, Upload } from "lucide-react";
import { Alert, type AlertTone } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { SwitchField, TextAreaField, TextField } from "@/components/ui/form-fields";
import { PagedList } from "@/components/ui/paged-list";
import { Badge, EmptyState, InfoGrid, Panel } from "@/components/ui/panel";
import {
  KB_CONTENT_MAX,
  KB_SOURCE_PATTERN,
  KB_SOURCE_URL_MAX,
  KB_TITLE_MAX,
  KB_UUID_PATTERN,
  embeddingErrorLabel,
  estimateKbChunkCount,
  kbErrorMessage,
  slugifyKbSource,
  useArchiveKbDocument,
  useKbDocument,
  useKbDocuments,
  useReindexKb,
  useSaveKbDocument,
  type KbDocumentBody,
  type KbDocumentDetail,
  type KbDocumentSummary,
  type KbIndexResult,
  type KbPutResponse,
} from "@/lib/admin-kb";
import { formatDateTime } from "@/lib/catalog/format";
import { newUuid } from "@/lib/uuid";
import { AdminPage } from "./admin-layout";

// Quản trị kho tri thức AI (/admin/kb): danh sách tài liệu, thêm mới / chỉnh sửa / tải tệp Markdown,
// lưu trữ (ARCHIVED) có xác nhận và lập lại chỉ mục vector (một tài liệu hoặc toàn bộ).

type StatusFilter = "ACTIVE" | "ARCHIVED" | "";
type TrustFilter = "trusted" | "untrusted" | "";
type EditorMode = { kind: "create"; id: string } | { kind: "edit"; id: string };

interface NoticeState {
  tone: AlertTone;
  text: string;
}

interface FormValues {
  title: string;
  source: string;
  sourceUrl: string;
  eventId: string;
  trusted: boolean;
  content: string;
}

interface FormErrors {
  title?: string;
  source?: string;
  sourceUrl?: string;
  eventId?: string;
  content?: string;
}

const EMPTY_FORM: FormValues = {
  title: "",
  source: "",
  sourceUrl: "",
  eventId: "",
  trusted: true,
  content: "",
};

function formFromDetail(doc: KbDocumentDetail): FormValues {
  return {
    title: doc.title,
    source: doc.source,
    sourceUrl: doc.source_url ?? "",
    eventId: doc.event_id ?? "",
    trusted: doc.trusted,
    content: doc.content,
  };
}

function validateForm(values: FormValues): FormErrors {
  const errors: FormErrors = {};
  const title = values.title.trim();
  const source = values.source.trim();
  const sourceUrl = values.sourceUrl.trim();
  const eventId = values.eventId.trim();
  const content = values.content.trim();

  if (!title) errors.title = "Nhập tiêu đề tài liệu";
  else if (title.length > KB_TITLE_MAX) {
    errors.title = `Tiêu đề tối đa ${KB_TITLE_MAX} ký tự`;
  }

  if (!source) errors.source = "Nhập mã nguồn (ví dụ: policy-vip, faq)";
  else if (!KB_SOURCE_PATTERN.test(source)) {
    errors.source = "Chỉ dùng chữ thường a–z, số 0–9 và dấu gạch ngang (2–64 ký tự)";
  }

  if (sourceUrl.length > KB_SOURCE_URL_MAX) {
    errors.sourceUrl = `Đường dẫn tối đa ${KB_SOURCE_URL_MAX} ký tự`;
  }

  if (eventId && !KB_UUID_PATTERN.test(eventId)) {
    errors.eventId = "Mã sự kiện phải có dạng UUID (36 ký tự) hoặc để trống";
  }

  if (!content) errors.content = "Nhập nội dung Markdown của tài liệu";
  else if (content.length > KB_CONTENT_MAX) {
    errors.content = `Nội dung tối đa ${KB_CONTENT_MAX.toLocaleString("vi-VN")} ký tự`;
  }

  return errors;
}

function saveNotice(res: KbPutResponse): NoticeState {
  const title = res.document.title;
  if (!res.changed) {
    return {
      tone: "info",
      text: `Tài liệu “${title}” không thay đổi nội dung nên không cần lập lại chỉ mục.`,
    };
  }
  const verb = res.created ? "Đã thêm" : "Đã cập nhật";
  const index = res.index;
  if (index?.embedding_error) {
    return {
      tone: "warning",
      text:
        `${verb} tài liệu “${title}” (${index.chunks} đoạn), nhưng tạo vector chưa thành công ` +
        `(${embeddingErrorLabel(index.embedding_error)}). Tài liệu vẫn tìm được theo từ khóa; ` +
        "bạn có thể bấm Lập lại chỉ mục sau.",
    };
  }
  const chunks = index ? `${index.embedded_chunks}/${index.chunks} đoạn có vector` : "đã lưu";
  return {
    tone: "success",
    text: `${verb} tài liệu “${title}” (v${res.document.version} · ${chunks}).`,
  };
}

function reindexNotice(res: KbIndexResult, title?: string): NoticeState {
  const scope = title ? `tài liệu “${title}”` : `${res.documents} tài liệu đang hoạt động`;
  if (res.embedding_error) {
    return {
      tone: "warning",
      text:
        `Đã cắt lại ${res.chunks} đoạn cho ${scope} (${res.embedded_chunks} đoạn có vector), ` +
        `nhưng tạo vector gặp lỗi (${embeddingErrorLabel(res.embedding_error)}).`,
    };
  }
  return {
    tone: "success",
    text: `Đã lập lại chỉ mục ${scope}: ${res.embedded_chunks}/${res.chunks} đoạn có vector.`,
  };
}

export function AdminKbPage() {
  const docsQuery = useKbDocuments();
  const reindex = useReindexKb();
  const archive = useArchiveKbDocument();

  const [queryText, setQueryText] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ACTIVE");
  const [trustFilter, setTrustFilter] = useState<TrustFilter>("");
  const [editor, setEditor] = useState<EditorMode | null>(null);
  const [notice, setNotice] = useState<NoticeState | null>(null);
  const [reindexingTarget, setReindexingTarget] = useState<"all" | string | null>(null);
  const editorRef = useRef<HTMLDivElement>(null);

  const docs = useMemo(() => docsQuery.data ?? [], [docsQuery.data]);
  const stats = useMemo(() => {
    let active = 0;
    let archived = 0;
    let ragReady = 0;
    let totalChunks = 0;
    let embeddedChunks = 0;
    for (const doc of docs) {
      if (doc.status === "ACTIVE") {
        active += 1;
        if (doc.trusted) ragReady += 1;
        totalChunks += doc.chunk_count;
        embeddedChunks += doc.embedded_chunk_count;
      } else {
        archived += 1;
      }
    }
    return { total: docs.length, active, archived, ragReady, totalChunks, embeddedChunks };
  }, [docs]);

  const filtered = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    return docs.filter((doc) => {
      if (statusFilter && doc.status !== statusFilter) return false;
      if (trustFilter === "trusted" && !doc.trusted) return false;
      if (trustFilter === "untrusted" && doc.trusted) return false;
      if (q) {
        const hay = `${doc.title} ${doc.source} ${doc.source_url ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [docs, queryText, statusFilter, trustFilter]);

  const openCreate = () => {
    setNotice(null);
    setEditor({ kind: "create", id: newUuid() });
    editorRef.current?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
  };

  const openEdit = (id: string) => {
    setNotice(null);
    setEditor({ kind: "edit", id });
    editorRef.current?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
  };

  const runReindex = (doc?: KbDocumentSummary) => {
    setNotice(null);
    setReindexingTarget(doc ? doc.id : "all");
    reindex.mutate(doc?.id, {
      onSuccess: (res) => setNotice(reindexNotice(res, doc?.title)),
      onError: (err) => setNotice({ tone: "error", text: kbErrorMessage(err) }),
      onSettled: () => setReindexingTarget(null),
    });
  };

  const runArchive = (doc: KbDocumentSummary, done: () => void) => {
    setNotice(null);
    archive.mutate(doc.id, {
      onSuccess: () => {
        if (editor?.kind === "edit" && editor.id === doc.id) setEditor(null);
        setNotice({
          tone: "success",
          text: `Đã lưu trữ tài liệu “${doc.title}” và xóa các đoạn đã lập chỉ mục.`,
        });
      },
      onError: (err) => setNotice({ tone: "error", text: kbErrorMessage(err) }),
      onSettled: done,
    });
  };

  const filterKey = `${queryText}|${statusFilter}|${trustFilter}`;

  return (
    <AdminPage title="Kho" emphasis="tri thức">
      {docsQuery.data ? (
        <InfoGrid
          columns={4}
          items={[
            ["Tổng tài liệu", `${stats.total} (${stats.active} hoạt động)`],
            ["Dùng cho trợ lý RAG", `${stats.ragReady} tài liệu đáng tin`],
            ["Tổng số đoạn (chunks)", stats.totalChunks.toLocaleString("vi-VN")],
            [
              "Đoạn đã có vector",
              `${stats.embeddedChunks.toLocaleString("vi-VN")} / ${stats.totalChunks.toLocaleString("vi-VN")}`,
            ],
          ]}
        />
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" onClick={openCreate}>
            <Plus aria-hidden="true" />
            Thêm tài liệu
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={reindex.isPending || stats.active === 0}
            onClick={() => runReindex()}
          >
            <RefreshCw
              aria-hidden="true"
              className={reindexingTarget === "all" ? "animate-spin" : undefined}
            />
            {reindexingTarget === "all" ? "Đang lập lại chỉ mục…" : "Lập lại chỉ mục tất cả"}
          </Button>
        </div>
        <p className="m-0 text-sm text-muted-foreground">
          Chỉ tài liệu <b>Đang hoạt động</b> và bật <b>Nguồn đáng tin cậy</b> mới được trợ lý AI
          truy xuất.
        </p>
      </div>

      {notice ? <Alert tone={notice.tone}>{notice.text}</Alert> : null}

      <div ref={editorRef}>
        {editor ? (
          <KbEditorPanel
            key={`${editor.kind}:${editor.id}`}
            mode={editor}
            onClose={() => setEditor(null)}
            onSaved={(res) => {
              setEditor(null);
              setNotice(saveNotice(res));
              if (res.document.status === "ACTIVE" && statusFilter === "ARCHIVED") {
                setStatusFilter("ACTIVE");
              }
            }}
          />
        ) : null}
      </div>

      <div
        role="group"
        aria-label="Bộ lọc kho tri thức"
        className="flex flex-col gap-3 lg:flex-row lg:items-end"
      >
        <label className="relative block w-full lg:max-w-md">
          <span className="sr-only">Tìm theo tiêu đề hoặc mã nguồn</span>
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground"
          />
          <input
            type="search"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="Tìm theo tiêu đề hoặc mã nguồn…"
            className="h-11 w-full rounded-full border-2 border-foreground/15 bg-card pr-4 pl-10 text-base outline-none transition-colors hover:border-emphasis focus-visible:border-emphasis focus-visible:ring-4 focus-visible:ring-ring/40"
          />
        </label>
        <FilterSelect
          label="Trạng thái"
          value={statusFilter}
          onChange={(v) => setStatusFilter(v as StatusFilter)}
          options={[
            ["ACTIVE", `Đang hoạt động (${stats.active})`],
            ["ARCHIVED", `Đã lưu trữ (${stats.archived})`],
            ["", `Mọi trạng thái (${stats.total})`],
          ]}
        />
        <FilterSelect
          label="Độ tin cậy"
          value={trustFilter}
          onChange={(v) => setTrustFilter(v as TrustFilter)}
          options={[
            ["", "Mọi mức tin cậy"],
            ["trusted", "Đáng tin cậy (RAG)"],
            ["untrusted", "Chưa duyệt"],
          ]}
        />
      </div>

      {docsQuery.isError ? (
        <Alert
          action={
            <Button
              type="button"
              variant="paper"
              size="sm"
              onClick={() => void docsQuery.refetch()}
            >
              Thử lại
            </Button>
          }
        >
          {kbErrorMessage(docsQuery.error)}
        </Alert>
      ) : docsQuery.isPending ? (
        <p role="status" className="m-0">
          Đang tải…
        </p>
      ) : filtered.length === 0 ? (
        <EmptyState
          action={
            stats.total === 0 ? (
              <Button type="button" onClick={openCreate}>
                <Plus aria-hidden="true" />
                Thêm tài liệu đầu tiên
              </Button>
            ) : undefined
          }
        >
          {stats.total === 0
            ? "Kho tri thức chưa có tài liệu nào."
            : "Không có tài liệu nào khớp bộ lọc."}
        </EmptyState>
      ) : (
        <PagedList items={filtered} label="tài liệu kho tri thức" resetKey={filterKey}>
          {(visible) => (
            <ul
              aria-label="Tài liệu kho tri thức"
              className="m-0 flex list-none flex-col gap-3 p-0"
            >
              {visible.map((doc) => (
                <KbDocumentCard
                  key={doc.id}
                  doc={doc}
                  reindexing={reindexingTarget === doc.id}
                  reindexBusy={reindex.isPending}
                  archiveBusy={archive.isPending}
                  onEdit={() => openEdit(doc.id)}
                  onReindex={() => runReindex(doc)}
                  onArchive={(done) => runArchive(doc, done)}
                />
              ))}
            </ul>
          )}
        </PagedList>
      )}
    </AdminPage>
  );
}

function KbEditorPanel({
  mode,
  onClose,
  onSaved,
}: {
  mode: EditorMode;
  onClose: () => void;
  onSaved: (res: KbPutResponse) => void;
}) {
  const isEdit = mode.kind === "edit";
  const detailQuery = useKbDocument(isEdit ? mode.id : null);

  return (
    <Panel
      title={isEdit ? "Chỉnh sửa tài liệu kho tri thức" : "Thêm tài liệu kho tri thức"}
      description={
        isEdit
          ? `Mã tài liệu: ${mode.id}${detailQuery.data?.status === "ARCHIVED" ? " · Lưu lại sẽ khôi phục về Đang hoạt động" : ""}`
          : "Hệ thống tự cắt đoạn theo tiêu đề ## và tạo vector tìm kiếm ngay sau khi lưu."
      }
      actions={
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          Đóng
        </Button>
      }
    >
      {isEdit && detailQuery.isPending ? (
        <p role="status" className="m-0">
          Đang tải nội dung tài liệu…
        </p>
      ) : isEdit && detailQuery.isError ? (
        <Alert
          action={
            <Button
              type="button"
              variant="paper"
              size="sm"
              onClick={() => void detailQuery.refetch()}
            >
              Thử lại
            </Button>
          }
        >
          {kbErrorMessage(detailQuery.error)}
        </Alert>
      ) : (
        <KbEditorForm
          key={isEdit ? `${mode.id}:${detailQuery.data?.version ?? 0}` : mode.id}
          id={mode.id}
          isEdit={isEdit}
          isArchived={detailQuery.data?.status === "ARCHIVED"}
          initialValues={isEdit && detailQuery.data ? formFromDetail(detailQuery.data) : EMPTY_FORM}
          onClose={onClose}
          onSaved={onSaved}
        />
      )}
    </Panel>
  );
}

function KbEditorForm({
  id,
  isEdit,
  isArchived,
  initialValues,
  onClose,
  onSaved,
}: {
  id: string;
  isEdit: boolean;
  isArchived: boolean;
  initialValues: FormValues;
  onClose: () => void;
  onSaved: (res: KbPutResponse) => void;
}) {
  const save = useSaveKbDocument();
  const [values, setValues] = useState<FormValues>(initialValues);
  const [errors, setErrors] = useState<FormErrors>({});
  const [fileError, setFileError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const setField = <K extends keyof FormValues>(key: K, value: FormValues[K]) => {
    setValues((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => (key in prev ? { ...prev, [key]: undefined } : prev));
  };

  const handleFilePick = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setFileError(null);
    try {
      const text = await file.text();
      if (text.length > KB_CONTENT_MAX) {
        setFileError(
          `Tệp quá dài (${text.length.toLocaleString("vi-VN")} ký tự; tối đa ${KB_CONTENT_MAX.toLocaleString("vi-VN")}).`,
        );
        return;
      }
      const baseName = file.name.replace(/\.(md|markdown|txt)$/i, "");
      const headingMatch = text.match(/^#\s+(.+)$/m);
      const suggestedTitle = headingMatch?.[1]?.trim() || baseName;
      const suggestedSource = slugifyKbSource(baseName);
      setValues((prev) => ({
        ...prev,
        content: text,
        title: prev.title.trim() ? prev.title : suggestedTitle.slice(0, KB_TITLE_MAX),
        source: prev.source.trim() ? prev.source : suggestedSource,
      }));
      setErrors((prev) => ({ ...prev, content: undefined }));
    } catch {
      setFileError("Không đọc được tệp đã chọn. Hãy chọn tệp văn bản UTF-8 (.md hoặc .txt).");
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors = validateForm(values);
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }
    const body: KbDocumentBody = {
      title: values.title.trim(),
      source: values.source.trim(),
      source_url: values.sourceUrl.trim() || null,
      event_id: values.eventId.trim() || null,
      trusted: values.trusted,
      content: values.content.trim(),
    };
    save.mutate({ id, body }, { onSuccess: onSaved });
  };

  const estimatedChunks = estimateKbChunkCount(values.content);

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
      {save.isError ? <Alert>{kbErrorMessage(save.error)}</Alert> : null}
      {fileError ? <Alert tone="warning">{fileError}</Alert> : null}

      <div className="grid gap-4 md:grid-cols-2">
        <TextField
          label="Tiêu đề tài liệu"
          required
          maxLength={KB_TITLE_MAX}
          placeholder="Ví dụ: Chính sách hoàn tiền vé VIP"
          value={values.title}
          onChange={(e) => setField("title", e.target.value)}
          error={errors.title}
        />
        <div className="flex flex-col gap-1.5">
          <div className="flex items-end gap-2">
            <TextField
              className="flex-1"
              label="Mã nguồn (source)"
              required
              maxLength={64}
              placeholder="policy-hoan-tien-vip"
              hint="Chữ thường, số, dấu gạch ngang (2–64 ký tự)."
              value={values.source}
              onChange={(e) => setField("source", e.target.value)}
              error={errors.source}
            />
            {!isEdit && values.title.trim() ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="mb-7 shrink-0"
                onClick={() => {
                  const slug = slugifyKbSource(values.title);
                  if (slug) setField("source", slug);
                }}
              >
                Tạo mã
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <TextField
          label="Đường dẫn nguồn (tùy chọn)"
          maxLength={KB_SOURCE_URL_MAX}
          placeholder="/about#faq"
          hint="Đường dẫn đính kèm khi trợ lý trích dẫn nguồn."
          value={values.sourceUrl}
          onChange={(e) => setField("sourceUrl", e.target.value)}
          error={errors.sourceUrl}
        />
        <TextField
          label="Mã sự kiện gắn kèm (tùy chọn)"
          placeholder="Để trống nếu là tài liệu chung"
          hint="UUID sự kiện nếu tài liệu chỉ áp dụng cho một sự kiện."
          value={values.eventId}
          onChange={(e) => setField("eventId", e.target.value)}
          error={errors.eventId}
        />
      </div>

      <SwitchField
        label="Nguồn đáng tin cậy (dùng cho trợ lý RAG)"
        hint="Bật để trợ lý AI truy xuất tài liệu này khi trả lời người dùng; tắt nếu chỉ lưu nháp nội bộ."
        checked={values.trusted}
        onChange={(checked) => setField("trusted", checked)}
      />

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm text-muted-foreground">
            {values.content.trim().length.toLocaleString("vi-VN")} /{" "}
            {KB_CONTENT_MAX.toLocaleString("vi-VN")} ký tự · ước tính <b>{estimatedChunks} đoạn</b>
          </span>
          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".md,.markdown,.txt,text/markdown,text/plain"
              onChange={(e) => void handleFilePick(e)}
              className="hidden"
              aria-label="Tải tệp Markdown lên"
            />
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload aria-hidden="true" />
              Nạp từ tệp .md / .txt
            </Button>
          </div>
        </div>
        <TextAreaField
          label="Nội dung Markdown"
          required
          rows={10}
          maxLength={KB_CONTENT_MAX}
          placeholder={
            "## Điều kiện áp dụng\nMô tả chi tiết quy định...\n\n## Thời gian xử lý\n..."
          }
          hint="Mỗi tiêu đề bắt đầu bằng ## sẽ tách thành một đoạn riêng; đoạn dài hơn 1.200 ký tự sẽ được tách tiếp theo đoạn văn."
          value={values.content}
          onChange={(e) => setField("content", e.target.value)}
          error={errors.content}
        />
      </div>

      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose} disabled={save.isPending}>
          Hủy
        </Button>
        <Button type="submit" disabled={save.isPending}>
          {save.isPending
            ? "Đang lưu và lập chỉ mục…"
            : isEdit
              ? isArchived
                ? "Khôi phục và lưu"
                : "Lưu thay đổi"
              : "Lưu tài liệu"}
        </Button>
      </div>
    </form>
  );
}

function KbDocumentCard({
  doc,
  reindexing,
  reindexBusy,
  archiveBusy,
  onEdit,
  onReindex,
  onArchive,
}: {
  doc: KbDocumentSummary;
  reindexing: boolean;
  reindexBusy: boolean;
  archiveBusy: boolean;
  onEdit: () => void;
  onReindex: () => void;
  onArchive: (done: () => void) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [confirmingArchive, setConfirmingArchive] = useState(false);

  const isActive = doc.status === "ACTIVE";
  const fullyEmbedded = doc.chunk_count > 0 && doc.embedded_chunk_count === doc.chunk_count;

  return (
    <Panel
      as="li"
      interactive
      title={doc.title}
      description={
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="font-mono text-xs">{doc.source}</span>
          <span>·</span>
          <span>v{doc.version}</span>
          <span>·</span>
          <span>Cập nhật {formatDateTime(doc.updated_at)}</span>
          {doc.source_url ? (
            <>
              <span>·</span>
              <span className="font-mono text-xs">{doc.source_url}</span>
            </>
          ) : null}
        </span>
      }
      actions={
        <>
          <Badge tone={isActive ? "positive" : "muted"}>
            {isActive ? "Đang hoạt động" : "Đã lưu trữ"}
          </Badge>
          <Badge tone={doc.trusted ? "strong" : "neutral"}>
            {doc.trusted ? "Đáng tin cậy" : "Chưa duyệt"}
          </Badge>
          {isActive ? (
            <Badge tone={fullyEmbedded ? "positive" : "neutral"}>
              {doc.chunk_count === 0
                ? "0 đoạn"
                : `${doc.embedded_chunk_count}/${doc.chunk_count} vector`}
            </Badge>
          ) : null}
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-expanded={expanded}
            onClick={() => setExpanded((prev) => !prev)}
          >
            <BookOpen aria-hidden="true" />
            {expanded ? "Ẩn nội dung" : "Xem nội dung"}
          </Button>

          {confirmingArchive ? (
            <div className="flex w-full flex-wrap items-center gap-2">
              <Alert tone="warning" className="flex-1">
                Lưu trữ sẽ ẩn tài liệu khỏi trợ lý AI và xóa toàn bộ đoạn đã lập chỉ mục. Bạn vẫn có
                thể khôi phục sau bằng cách chỉnh sửa và lưu lại.
              </Alert>
              <Button
                type="button"
                size="sm"
                variant="destructive"
                disabled={archiveBusy}
                onClick={() => onArchive(() => setConfirmingArchive(false))}
              >
                Xác nhận lưu trữ
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={archiveBusy}
                onClick={() => setConfirmingArchive(false)}
              >
                Không
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" variant="outline" onClick={onEdit}>
                {isActive ? "Chỉnh sửa" : "Khôi phục & sửa"}
              </Button>
              {isActive ? (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={reindexBusy}
                    onClick={onReindex}
                  >
                    <RefreshCw
                      aria-hidden="true"
                      className={reindexing ? "animate-spin" : undefined}
                    />
                    {reindexing ? "Đang lập chỉ mục…" : "Lập lại chỉ mục"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={archiveBusy}
                    onClick={() => setConfirmingArchive(true)}
                  >
                    Lưu trữ
                  </Button>
                </>
              ) : null}
            </div>
          )}
        </div>

        {expanded ? <KbContentPreview id={doc.id} /> : null}
      </div>
    </Panel>
  );
}

function KbContentPreview({ id }: { id: string }) {
  const detail = useKbDocument(id);
  if (detail.isPending) {
    return (
      <p role="status" className="m-0 text-sm text-muted-foreground">
        Đang tải nội dung…
      </p>
    );
  }
  if (detail.isError) {
    return (
      <Alert
        action={
          <Button type="button" variant="paper" size="sm" onClick={() => void detail.refetch()}>
            Thử lại
          </Button>
        }
      >
        {kbErrorMessage(detail.error)}
      </Alert>
    );
  }
  return (
    <div className="flex flex-col gap-2 rounded-[0.875rem] border border-foreground/12 bg-field p-4">
      <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
        <span className="font-mono">ID: {detail.data.id}</span>
        {detail.data.event_id ? (
          <span className="font-mono">Sự kiện: {detail.data.event_id}</span>
        ) : null}
      </div>
      <pre className="m-0 max-h-80 overflow-auto font-mono text-sm leading-relaxed whitespace-pre-wrap break-words text-foreground">
        {detail.data.content}
      </pre>
    </div>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: readonly (readonly [string, string])[];
}) {
  return (
    <label className="flex flex-col gap-1.5 text-sm font-semibold">
      {label}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-11 w-full rounded-full border-2 border-foreground/15 bg-card px-4 text-base font-semibold outline-none hover:border-emphasis focus-visible:border-emphasis focus-visible:ring-4 focus-visible:ring-ring/40 lg:w-auto lg:min-w-[12.5rem]"
      >
        {options.map(([key, text]) => (
          <option key={key} value={key}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}
