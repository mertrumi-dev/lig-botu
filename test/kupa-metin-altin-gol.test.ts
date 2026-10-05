// Kupa altın gol metinleri koddaki kuralla aynı olmalı: yalnızca eşleşmeyi bitiren maçta toplamı eşitleyen skor kabul edilmez;
// 1. maç ve toplamı eşitlemeyen rövanş berabere bitebilir.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { goldenGoalProblem } from "../src/kupa/format.ts";
import { buildWinnerPicker } from "../src/kupa/panel.ts";

describe("kupa altın gol metinleri", () => {
  it("rövanş uyarısı yalnızca toplam eşitken; 'rövanş berabere bitemez' denmez", () => {
    const first = { home: 1, homeScore: 2, awayScore: 1 }; // 1. maç 2-1
    assert.equal(goldenGoalProblem(2, 1, 1, first), null, "rövanş 1-1, toplam 2-3: kabul");
    const text = goldenGoalProblem(2, 1, 0, first)!; // rövanş 1-0, toplam 2-2
    assert.match(text, /toplam eşitken rövanş bitemez/);
    assert.doesNotMatch(text, /rövanş berabere bitemez/);
  });

  it("Turu Geçeni Seç kartı: toplamı eşitleyen sonuç reddedilir, 'maç berabere bitmez' denmez", () => {
    const cup = { id: 1, guildId: "g", seasonId: 1, kind: "ucl" as const, status: "knockout" as const, format: null, leagueId: 5, liveGroupsMessageId: null, liveBracketMessageId: null, championTeamId: null, createdBy: "o", startedAt: null, finishedAt: null };
    const last = { id: 9, cupId: 1, stage: "qf" as const, groupNo: null, round: 5, playRound: 5, tieNo: 1, leg: 2, homeTeamId: 1, awayTeamId: 2, homeScore: 0, awayScore: 0, decidedWinner: null, status: "played" as const, unreported: true };
    const picker = buildWinnerPicker(cup, [{ last, first: 2, second: 1, agg: "toplam 1-1", winner: null }], new Map([[1, "A"], [2, "B"]]));
    const description = picker.embeds[0]!.toJSON().description ?? "";
    assert.match(description, /eşleşmeyi bitiren maç toplam eşitken bitmez/);
    assert.match(description, /toplamı eşitleyen sonucu kabul etmez/);
    assert.doesNotMatch(description, /maç berabere bitmez/);
  });
});
