import { AuthUser } from "@ticketing/auth-guard";
import { ProblemException } from "@ticketing/common";
import { StatsRepository } from "./stats.repository";
import { StatsService } from "./stats.service";

const EVENT = "11111111-1111-4111-8111-111111111111";
const ORGANIZER = "22222222-2222-4222-8222-222222222222";
const OTHER = "33333333-3333-4333-8333-333333333333";

const user = (roles: string[], organizerId?: string): AuthUser =>
  ({ userId: "44444444-4444-4444-8444-444444444444", roles, organizerId }) as AuthUser;

function service(row: Awaited<ReturnType<StatsRepository["checkInStats"]>>) {
  const repo = { checkInStats: jest.fn().mockResolvedValue(row) };
  return new StatsService(repo as unknown as StatsRepository);
}

const row = { event_id: EVENT, organizer_id: ORGANIZER, checked_in: 3, total: 10 };

describe("StatsService.checkIn", () => {
  it("returns counts without leaking organizer_id to the owner organizer", async () => {
    await expect(service(row).checkIn(user(["ORGANIZER"], ORGANIZER), EVENT)).resolves.toEqual({
      event_id: EVENT,
      checked_in: 3,
      total: 10,
    });
  });

  it("lets ADMIN read any event, even without organizer claim", async () => {
    await expect(service(row).checkIn(user(["ADMIN"]), EVENT)).resolves.toMatchObject({
      checked_in: 3,
    });
  });

  it("rejects another organizer with 403", async () => {
    await expect(service(row).checkIn(user(["ORGANIZER"], OTHER), EVENT)).rejects.toMatchObject({
      status: 403,
    });
  });

  it("rejects an organizer token without organizer claim with 403", async () => {
    await expect(service(row).checkIn(user(["ORGANIZER"]), EVENT)).rejects.toBeInstanceOf(
      ProblemException,
    );
  });

  it("returns 404 EVENT_NOT_FOUND when the event is unknown", async () => {
    await expect(service(null).checkIn(user(["ADMIN"]), EVENT)).rejects.toMatchObject({
      status: 404,
    });
  });
});
