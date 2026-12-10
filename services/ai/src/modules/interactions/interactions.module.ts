import { Module } from "@nestjs/common";
import type { Pool } from "pg";
import { PG_POOL } from "../../app.tokens";
import { DbModule } from "../../db/db-health.service";
import { InteractionsController } from "./interactions.controller";
import { PgInteractionStore } from "./interactions.repository";
import { InteractionsService } from "./interactions.service";

/** POST /v1/interactions (AI-09). */
@Module({
  imports: [DbModule],
  controllers: [InteractionsController],
  providers: [
    {
      provide: PgInteractionStore,
      inject: [PG_POOL],
      useFactory: (pool: Pool) => new PgInteractionStore(pool),
    },
    InteractionsService,
  ],
})
export class InteractionsModule {}
