// 예제 요청 프레임 — CRC 알려진 값·장비 데이터와의 일치
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { crc16, deviceFrames } from "./deviceFrames.ts";
import type { Device } from "@shared/devices";

const load = (id: string) => JSON.parse(readFileSync(new URL(`../../../data/devices/${id}.json`, import.meta.url), "utf8")) as Device;

test("CRC16: 01 03 00 00 00 02 → C4 0B (널리 쓰는 예), 11 03 00 6B 00 03 → 76 87 (Modbus 규격 예)", () => {
  assert.equal(crc16([0x01, 0x03, 0x00, 0x00, 0x00, 0x02]), 0x0bc4);
  assert.equal(crc16([0x11, 0x03, 0x00, 0x6b, 0x00, 0x03]), 0x8776);
});

test("모든 장비: 프레임의 주소·국번이 데이터와 같고 CRC 를 다시 계산하면 일치", () => {
  for (const id of ["autonics/ct", "nexcontrol/nex1200", "accuenergy/acuvim-l"]) {
    const dev = load(id);
    const fr = deviceFrames(dev);
    assert.ok(fr.length >= 1, id);
    for (const f of fr) {
      assert.ok(f.rtu, id);
      const b = f.rtu!.split(" ").map((x) => parseInt(x, 16));
      assert.equal(b[0], dev.comm.unit ?? 1);
      assert.equal(b[1], f.fc);
      assert.equal((b[2] << 8) | b[3], f.reg.address);
      assert.equal((b[4] << 8) | b[5], f.qty);
      assert.equal(crc16(b.slice(0, 6)), b[6] | (b[7] << 8));
    }
  }
});
