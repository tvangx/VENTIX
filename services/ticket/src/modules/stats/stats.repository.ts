import { Injectable } from "@nestjs/common";
import { TicketRepository } from "../tickets/ticket.repository";
import { CheckInStatsView } from "./stats.dto";

export interface EventCheckInStats extends CheckInStatsView {
  organizer_id: string;
}

@Injectable()
export class StatsRepository {
  constructor(private readonly tickets: TicketRepository) {}

  /**
   * Một câu SELECT duy nhất (một snapshot) để checked_in <= total luôn đúng khi soát vé song song.
   * Trả null khi ticket_events chưa có event (lifecycle chưa tới hoặc event không tồn tại).
   */
  async checkInStats(eventId: string): Promise<EventCheckInStats | null> {
    const result = await this.tickets.pool.query<EventCheckInStats>(
      `SELECT e.id AS event_id, e.organizer_id,
              (count(t.id) FILTER (WHERE t.status = 'CHECKED_IN'))::int AS checked_in,
              (count(t.id) FILTER (WHERE t.status NOT IN ('REVOKED','REFUNDED')))::int AS total
         FROM ticket_events e
         LEFT JOIN tickets t ON t.event_id = e.id
        WHERE e.id = $1::uuid
        GROUP BY e.id, e.organizer_id`,
      [eventId],
    );
    return result.rows[0] ?? null;
  }
}
