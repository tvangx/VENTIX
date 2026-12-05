import { Injectable } from "@nestjs/common";
import { AuthUser, assertSameOrganizer } from "@ticketing/auth-guard";
import { ProblemException } from "@ticketing/common";
import { CheckInStatsView } from "./stats.dto";
import { StatsRepository } from "./stats.repository";

@Injectable()
export class StatsService {
  constructor(private readonly repo: StatsRepository) {}

  async checkIn(user: AuthUser, eventId: string): Promise<CheckInStatsView> {
    const stats = await this.repo.checkInStats(eventId);
    if (!stats) throw new ProblemException("EVENT_NOT_FOUND", 404, "Event is unavailable");
    // Organizer chỉ xem event của tenant mình (organizer_id lấy từ ticket_events, không gọi DB service khác).
    if (!user.roles.includes("ADMIN")) assertSameOrganizer(user, stats.organizer_id);
    return { event_id: stats.event_id, checked_in: stats.checked_in, total: stats.total };
  }
}
