// Unit tests for the smog risk scoring. Run: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  districtFactor,
  levelFromScore,
  scoreSmogHour,
} from "../services/smogForecastService.ts";

test("winter smog episode (high PM2.5, calm, inversion) is severe", () => {
  const { score } = scoreSmogHour({ pm25: 80, windMs: 0.4, mixingHeightM: 100, precipitationMm: 0 });
  assert.ok(score >= 90, `score ${score}`);
  assert.equal(levelFromScore(score), "severe");
});

test("windy clean day is low risk", () => {
  const { score } = scoreSmogHour({ pm25: 8, windMs: 5, mixingHeightM: 1500, precipitationMm: 0 });
  assert.ok(score < 10, `score ${score}`);
  assert.equal(levelFromScore(score), "low");
});

test("precipitation lowers the risk (washout)", () => {
  const dry = scoreSmogHour({ pm25: 35, windMs: 1.5, mixingHeightM: 400, precipitationMm: 0 });
  const snow = scoreSmogHour({ pm25: 35, windMs: 1.5, mixingHeightM: 400, precipitationMm: 1 });
  assert.ok(snow.score < dry.score);
  assert.equal(snow.factors.washout, 1);
});

test("missing data gives a neutral, bounded score", () => {
  const { score } = scoreSmogHour({ pm25: null, windMs: null, mixingHeightM: null, precipitationMm: null });
  assert.ok(score > 0 && score < 60, `score ${score}`);
});

test("score is monotonic in PM2.5", () => {
  let prev = -1;
  for (const pm25 of [0, 10, 20, 40, 60, 80, 120]) {
    const { score } = scoreSmogHour({ pm25, windMs: 2, mixingHeightM: 600, precipitationMm: 0 });
    assert.ok(score >= prev);
    prev = score;
  }
});

test("district calibration: Turksib dirtier than Bostandyk, unknown = 1", () => {
  assert.ok(districtFactor("turksib") > 1);
  assert.ok(districtFactor("bostandyk") < 1);
  assert.equal(districtFactor("unknown"), 1);
});
