import { ProblemException } from "@ticketing/common";
import type { KbIndexer, KbIndexResult } from "./kb-indexer";
import type { KbSourceDocument } from "./kb-sources";
import type { KbDocumentInput, KbDocumentRow, KbRepository } from "./kb.repository";

export interface KbPutResult {
  document: KbDocumentRow;
  created: boolean;
  /** false khi nội dung giống hệt bản đang lưu: không tăng version, không index lại. */
  changed: boolean;
  index: KbIndexResult | null;
}

export interface KbSeedResult {
  documents: number;
  changed: number;
  index: KbIndexResult | null;
}

function notFound(): ProblemException {
  return new ProblemException("KB_DOCUMENT_NOT_FOUND", 404, "Knowledge base document not found");
}

/** Nghiệp vụ quản trị kho tri thức (CRUD + reindex); truy cập DB nằm ở KbRepository. */
export class KbService {
  constructor(
    private readonly repo: KbRepository,
    private readonly indexer: KbIndexer,
  ) {}

  async list(
    cursor: string | null,
    limit: number,
  ): Promise<{ items: KbDocumentRow[]; next_cursor: string | null }> {
    // Lấy dư một hàng để biết còn trang sau hay không.
    const rows = await this.repo.listDocuments(cursor, limit + 1);
    const items = rows.slice(0, limit);
    return {
      items,
      next_cursor: rows.length > limit ? (items[items.length - 1]?.id ?? null) : null,
    };
  }

  async get(id: string): Promise<KbDocumentRow> {
    const doc = await this.repo.getDocument(id);
    if (!doc) throw notFound();
    return doc;
  }

  /** PUT tạo-hoặc-thay theo id do client cấp: gọi lại cùng nội dung là no-op (idempotent). */
  async put(input: KbDocumentInput): Promise<KbPutResult> {
    const { changed, created } = await this.repo.upsertDocument(input);
    const document = await this.get(input.id);
    const index = changed ? await this.indexer.index([document]) : null;
    return { document: changed ? await this.get(input.id) : document, created, changed, index };
  }

  async archive(id: string): Promise<void> {
    if (!(await this.repo.archiveDocument(id))) throw notFound();
  }

  /** Chunk + embed lại tài liệu còn hiệu lực (một tài liệu hoặc tất cả), ví dụ sau khi Embedder hồi phục. */
  async reindex(documentId?: string): Promise<KbIndexResult> {
    const docs = await this.repo.activeDocuments(documentId);
    if (documentId && docs.length === 0) throw notFound();
    return this.indexer.index(docs);
  }

  /** Nạp tài liệu nội bộ (`kb:seed`): upsert từng tài liệu, rồi index chung một lượt để gom lô embedding. */
  async seed(sources: KbSourceDocument[]): Promise<KbSeedResult> {
    const changedIds: string[] = [];
    for (const source of sources) {
      const { changed } = await this.repo.upsertDocument({
        id: source.id,
        eventId: null,
        title: source.title,
        source: source.source,
        sourceUrl: source.sourceUrl,
        content: source.content,
        // Tài liệu nội bộ của nhóm (chính sách từ ADR, FAQ) là nguồn đáng tin (ADR-0026 quyết định 7).
        trusted: true,
      });
      if (changed) changedIds.push(source.id);
    }
    const changedDocs = (await this.repo.activeDocuments()).filter((d) =>
      changedIds.includes(d.id),
    );
    const index = changedDocs.length > 0 ? await this.indexer.index(changedDocs) : null;
    return { documents: sources.length, changed: changedIds.length, index };
  }
}
