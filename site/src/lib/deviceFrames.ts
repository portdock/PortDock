// 장비 쪽 «예제 요청 프레임» — data/devices JSON 의 주소·함수 코드·국번·길이로 읽기 요청을 만들고 CRC16(Modbus)을 계산한다.
// 응답은 장비마다 값이 달라 지어내지 않고 «구조»(국번·함수·바이트 수·데이터 칸·CRC)만 보여 준다. 쓰기 요청은 만들지 않는다(안전).
import type { Device, DevRegister } from "@shared/devices";

// shared/devices.ts 의 devRegs 와 같은 규칙(node 시험이 별칭 없이 불러오도록 여기 둠)
const words = (r: Pick<DevRegister, "type" | "len">): number =>
  r.type === "u32" || r.type === "s32" || r.type === "f32" ? 2 : r.type === "f64" ? 4 : r.type === "string" ? Math.max(1, Math.ceil(Math.min(250, Math.max(1, r.len ?? 2)) / 2)) : 1;

/** Modbus RTU CRC16 (다항식 0xA001, 초깃값 0xFFFF) — 값은 [하위 바이트, 상위 바이트] 순으로 프레임 끝에 붙는다 */
export function crc16(bytes: number[]): number {
  let crc = 0xffff;
  for (const b of bytes) {
    crc ^= b;
    for (let i = 0; i < 8; i++) crc = crc & 1 ? (crc >> 1) ^ 0xa001 : crc >> 1;
  }
  return crc & 0xffff;
}

const hx = (b: number[]) => b.map((x) => x.toString(16).toUpperCase().padStart(2, "0")).join(" ");
const u16 = (n: number) => [(n >> 8) & 0xff, n & 0xff];
const rtu = (pdu: number[]) => {
  const c = crc16(pdu);
  return [...pdu, c & 0xff, c >> 8];
};
const mbap = (unit: number, pdu: number[]) => [0x00, 0x01, 0x00, 0x00, ...u16(pdu.length + 1), unit, ...pdu.slice(1)];

export interface FrameExample {
  kind: "first" | "block" | "bit";
  fc: number;
  /** 대상 첫 칸 */
  reg: DevRegister;
  /** 읽는 칸(레지스터 워드 또는 비트) 수 */
  qty: number;
  /** 이 요청에 포함된 레지스터 수(블록일 때 여러 개) */
  regs: DevRegister[];
  rtu?: string;
  tcp?: string;
  /** 응답 바이트 수(데이터 부분) */
  respBytes: number;
}

const readable = (r: DevRegister) => r.access !== "w";

/** 예제 만들기 — 읽기 전용 요청 최대 3개(첫 값·연속 블록·비트). 만들 수 없으면 빈 배열 */
export function deviceFrames(dev: Device): FrameExample[] {
  const unit = dev.comm.unit ?? 1;
  const wantRtu = dev.protocols.includes("rtu");
  const wantTcp = dev.protocols.includes("tcp");
  if (!wantRtu && !wantTcp) return [];
  const out: FrameExample[] = [];
  const build = (kind: FrameExample["kind"], fc: number, reg: DevRegister, qty: number, regs: DevRegister[], respBytes: number): FrameExample => {
    const pdu = [unit, fc, ...u16(reg.address), ...u16(qty)];
    return { kind, fc, reg, qty, regs, respBytes, rtu: wantRtu ? hx(rtu(pdu)) : undefined, tcp: wantTcp ? hx(mbap(unit, pdu)) : undefined };
  };
  const wordRegs = dev.registers.filter((r) => readable(r) && ((r.table === "holding-registers" && r.fc.includes(3)) || (r.table === "input-registers" && r.fc.includes(4))));
  const first = wordRegs[0];
  if (first) {
    const fc = first.table === "holding-registers" ? 3 : 4;
    const q = words(first);
    if (q >= 1 && q <= 125) out.push(build("first", fc, first, q, [first], q * 2));
    // 같은 표에서 이어지는 칸을 최대 10워드(장비의 한 번 최대 읽기 수 안)까지
    const limit = Math.min(10, dev.comm.maxRegisters ?? 10);
    const run: DevRegister[] = [];
    let next = first.address;
    let total = 0;
    for (const r of wordRegs.filter((x) => x.table === first.table)) {
      if (r.address !== next) continue;
      const w = words(r);
      if (total + w > limit) break;
      run.push(r);
      total += w;
      next = r.address + w;
    }
    if (run.length >= 2) out.push(build("block", fc, first, total, run, total * 2));
  }
  const bit = dev.registers.find((r) => readable(r) && ((r.table === "coils" && r.fc.includes(1)) || (r.table === "discrete-inputs" && r.fc.includes(2))));
  if (bit) out.push(build("bit", bit.table === "coils" ? 1 : 2, bit, 1, [bit], 1));
  return out;
}

/** 응답 프레임 구조(RTU) — 값 자리는 «데이터 N바이트» 로 둔다 */
export function respLayout(f: FrameExample, unit: number, lang: "ko" | "en"): string {
  const d = lang === "ko" ? `데이터 ${f.respBytes}바이트` : `${f.respBytes} data ${f.respBytes === 1 ? "byte" : "bytes"}`;
  return `${hx([unit, f.fc, f.respBytes])} [${d}] CRC`;
}
