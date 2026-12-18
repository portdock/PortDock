// 장비 개요 문단 — 센 값이 JSON 과 같은지
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deviceFacts, deviceOverview } from "./deviceOverview.ts";
import type { Device } from "@shared/devices";

const dev = JSON.parse(readFileSync(new URL("../../../data/devices/autonics/ct.json", import.meta.url), "utf8")) as Device;

test("사실 세기: 표별 합 = 전체, 읽기 전용 + 쓰기 가능 = 전체", () => {
  const f = deviceFacts(dev);
  assert.equal(f.total, dev.registers.length);
  assert.equal(f.byTable.reduce((a, [, c]) => a + c, 0), f.total);
  assert.equal(f.readOnly + f.writable, f.total);
  assert.ok(f.addrMin <= f.addrMax);
});

test("개요: 한·영 모두 세 문단, 전체 개수가 들어 있다", () => {
  for (const lang of ["ko", "en"] as const) {
    const p = deviceOverview(dev, lang, "x", "Autonics CT");
    assert.equal(p.length, 3);
    assert.ok(p[0].includes(String(dev.registers.length)));
    assert.ok(!p.join(" ").includes("undefined") && !p.join(" ").includes("NaN"));
  }
});
