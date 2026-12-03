import type { Env } from "../../config/env.schema";
import { StubSeatMapRecognizer, type SeatMapRecognizer } from "./seat-map-draft.recognizer";
import type { SeatMapDraftsRepository } from "./seat-map-drafts.repository";
import { SeatMapDraftsService } from "./seat-map-drafts.service";

const draft = {
  id: "00000000-0000-4000-8000-0000000000d1",
  eventId: "00000000-0000-4000-8000-0000000000e1",
  organizerId: "00000000-0000-4000-8000-0000000000a1",
  status: "PENDING",
  layout: null,
  confidence: null,
  errorCode: null,
  createdAt: new Date(),
  updatedAt: new Date(),
};
const env = { SEAT_MAP_DRAFT_HOURLY_LIMIT: 2, SEAT_MAP_DRAFT_TIMEOUT_SECONDS: 120 } as Env;

function build(recognizer: SeatMapRecognizer | null, recent = 0) {
  const repo = {
    lockOrganizer: jest.fn().mockResolvedValue([]),
    countSince: jest.fn().mockResolvedValue(recent),
    create: jest.fn().mockResolvedValue(draft),
    complete: jest.fn().mockResolvedValue(true),
    fail: jest.fn().mockResolvedValue(true),
    find: jest.fn().mockResolvedValue(draft),
    expire: jest.fn().mockResolvedValue({ count: 0 }),
  };
  const organizer = { lockEditableEvent: jest.fn().mockResolvedValue({}) };
  const writes = {
    run: jest.fn((_tenant, _key, _op, _payload, write: (tx: object) => Promise<object>) =>
      write({}),
    ),
  };
  const logger = { error: jest.fn() };
  const service = new SeatMapDraftsService(
    repo as unknown as SeatMapDraftsRepository,
    organizer as never,
    writes as never,
    recognizer,
    env,
    logger as never,
  );
  return { service, repo, writes, logger };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));
const create = (service: SeatMapDraftsService) =>
  service.create(draft.organizerId, draft.eventId, "key");

describe("seat map drafts (#116)", () => {
  it("refuses to start when no recognizer is configured", async () => {
    const { service, writes } = build(null);
    await expect(create(service)).rejects.toMatchObject({ code: "SEAT_MAP_DRAFT_UNAVAILABLE" });
    expect(writes.run).not.toHaveBeenCalled();
  });

  it("saves a validated result as READY", async () => {
    const { service, repo } = build(new StubSeatMapRecognizer());
    await expect(create(service)).resolves.toMatchObject({ id: draft.id, status: "PENDING" });
    await settle();
    expect(repo.complete).toHaveBeenCalledWith(
      draft.id,
      expect.objectContaining({ zones: expect.any(Array) }),
      expect.objectContaining({ overall: expect.any(Number) }),
    );
    expect(repo.fail).not.toHaveBeenCalled();
  });

  it.each([
    ["the provider throws", () => Promise.reject(new Error("boom")), "RECOGNITION_FAILED"],
    [
      "the result has the wrong shape",
      () => Promise.resolve({ layout: {} }),
      "INVALID_RECOGNITION_RESULT",
    ],
    [
      "the layout breaks the seat map rules",
      () =>
        Promise.resolve({
          layout: {
            zones: [
              { name: "Z", blocks: [{ name: "B", rows: [{ label: "R", seats: 0, tier: "T" }] }] },
            ],
          },
          confidence: { overall: 0.5, areas: [] },
        }),
      "INVALID_RECOGNITION_RESULT",
    ],
    [
      "the layout names a ticket class instead of a tier",
      () =>
        Promise.resolve({
          layout: {
            zones: [
              {
                name: "Z",
                blocks: [
                  {
                    name: "B",
                    rows: [
                      {
                        label: "R",
                        seats: 2,
                        ticket_class_id: "00000000-0000-4000-8000-000000000001",
                      },
                    ],
                  },
                ],
              },
            ],
          },
          confidence: { overall: 0.5, areas: [] },
        }),
      "INVALID_RECOGNITION_RESULT",
    ],
    [
      "the confidence is out of range",
      () =>
        Promise.resolve({
          layout: {
            zones: [
              { name: "Z", blocks: [{ name: "B", rows: [{ label: "R", seats: 2, tier: "T" }] }] },
            ],
          },
          confidence: { overall: 7, areas: [] },
        }),
      "INVALID_RECOGNITION_RESULT",
    ],
  ])("marks the draft FAILED when %s", async (_name, recognize, code) => {
    const { service, repo, logger } = build({ recognize });
    await create(service);
    await settle();
    expect(repo.fail).toHaveBeenCalledWith(draft.id, code);
    expect(repo.complete).not.toHaveBeenCalled();
    // Lỗi nhà cung cấp luôn được ghi log; kết quả sai hình dạng bị loại trước khi qua luật layout.
    if (code === "RECOGNITION_FAILED") expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it("survives a failure while recording the failure", async () => {
    const { service, repo } = build({ recognize: () => Promise.reject(new Error("boom")) });
    repo.fail.mockRejectedValue(new Error("db down"));
    await expect(create(service)).resolves.toBeDefined();
    await settle();
    expect(repo.fail).toHaveBeenCalled();
  });

  it("answers 429 over the hourly limit without creating a draft", async () => {
    const { service, repo } = build(new StubSeatMapRecognizer(), 2);
    await expect(create(service)).rejects.toMatchObject({
      code: "SEAT_MAP_DRAFT_RATE_LIMITED",
      status: 429,
    });
    expect(repo.create).not.toHaveBeenCalled();
  });

  it("does not run the recognizer again when the write is replayed", async () => {
    const recognize = jest.fn();
    const { service, writes } = build({ recognize });
    writes.run.mockResolvedValue({ id: draft.id, status: "PENDING" } as never);
    await create(service);
    await settle();
    expect(recognize).not.toHaveBeenCalled();
  });

  it("closes a stale PENDING draft as a timeout when it is read", async () => {
    const { service, repo } = build(new StubSeatMapRecognizer());
    repo.expire.mockResolvedValue({ count: 1 });
    repo.find
      .mockResolvedValueOnce(draft)
      .mockResolvedValueOnce({ ...draft, status: "FAILED", errorCode: "RECOGNITION_TIMEOUT" });
    await expect(service.get(draft.organizerId, draft.eventId, draft.id)).resolves.toMatchObject({
      status: "FAILED",
      error_code: "RECOGNITION_TIMEOUT",
    });
    const [, before] = repo.expire.mock.calls[0] as [string, Date];
    expect(Date.now() - before.getTime()).toBeGreaterThanOrEqual(119_000);
  });
});
