// 장비 쪽 «개요» 문단 — data/devices JSON 의 사실(칸 수·표 종류·함수 코드·주소 범위·쓰기 가능 수·배율·열거값·출처)만 세어 문장으로 만든다.
// 지어낸 값 없음: 모든 숫자는 레지스터 배열과 comm 에서 센 것이다. 한국어·영어만(추가 언어는 원문 표를 그대로 둔다).
import type { Device, DevRegister } from "@shared/devices";

// shared/devices.ts 의 devRegs 와 같은 규칙(런타임 별칭 없이 node 시험이 불러오도록 여기 둠)
const devRegs = (r: Pick<DevRegister, "type" | "len">): number =>
  r.type === "u32" || r.type === "s32" || r.type === "f32" ? 2 : r.type === "f64" ? 4 : r.type === "string" ? Math.max(1, Math.ceil(Math.min(250, Math.max(1, r.len ?? 2)) / 2)) : 1;

type L = "ko" | "en";

const TABLE_ORDER: DevRegister["table"][] = ["holding-registers", "input-registers", "coils", "discrete-inputs"];
const TABLE_NAME: Record<L, Record<DevRegister["table"], string>> = {
  ko: { "holding-registers": "보유 레지스터(HR)", "input-registers": "입력 레지스터(IR)", coils: "코일(CO)", "discrete-inputs": "입력 접점(DI)" },
  en: { "holding-registers": "holding registers (HR)", "input-registers": "input registers (IR)", coils: "coils (CO)", "discrete-inputs": "discrete inputs (DI)" },
};

export interface DeviceFacts {
  total: number;
  byTable: [DevRegister["table"], number][];
  fcs: string[];
  addrMin: number;
  addrMax: number;
  readOnly: number;
  writable: number;
  scaled: number;
  enumerated: number;
  bitFields: number;
  multiWord: number;
  withRef: number;
}

/** 레지스터 배열에서 센 사실 */
export function deviceFacts(dev: Device): DeviceFacts {
  const regs = dev.registers;
  const count = new Map<DevRegister["table"], number>();
  const fcs = new Set<number>();
  for (const r of regs) {
    count.set(r.table, (count.get(r.table) ?? 0) + 1);
    r.fc.forEach((f) => fcs.add(f));
  }
  const addrs = regs.map((r) => r.address);
  return {
    total: regs.length,
    byTable: TABLE_ORDER.filter((t) => count.has(t)).map((t) => [t, count.get(t)!] as [DevRegister["table"], number]),
    fcs: [...fcs].sort((a, b) => a - b).map((f) => f.toString(16).toUpperCase().padStart(2, "0")),
    addrMin: Math.min(...addrs),
    addrMax: Math.max(...addrs),
    readOnly: regs.filter((r) => r.access === "r").length,
    writable: regs.filter((r) => r.access !== "r").length,
    scaled: regs.filter((r) => r.scale != null && r.scale !== 1).length,
    enumerated: regs.filter((r) => r.values?.length).length,
    bitFields: regs.filter((r) => r.bits?.length).length,
    multiWord: regs.filter((r) => devRegs(r) > 1).length,
    withRef: regs.filter((r) => r.ref).length,
  };
}

const n = (x: number) => x.toLocaleString("en-US");
const hex = (x: number) => "0x" + x.toString(16).toUpperCase().padStart(4, "0");

/** 개요 문단들(사실만). 문단마다 한 줄 이상 */
export function deviceOverview(dev: Device, lang: L, kindName: string, name: string): string[] {
  const f = deviceFacts(dev);
  const out: string[] = [];
  const tables = f.byTable.map(([t, c]) => `${TABLE_NAME[lang][t]} ${n(c)}`).join(lang === "ko" ? ", " : ", ");
  const fcList = f.fcs.join(", ");
  const protocols = dev.protocols.map((p) => ({ rtu: "Modbus RTU", ascii: "Modbus ASCII", tcp: "Modbus TCP" })[p]).join(", ");
  const c = dev.comm;
  const manual = dev.sources.map((s) => s.title).join(" · ");
  const checked = dev.sources.map((s) => s.checked).sort().pop();
  const order = c.order;
  const addrMode = { zero: lang === "ko" ? "통신 주소 그대로(0 기준)" : "the wire address as is (0-based)", one: lang === "ko" ? "1 기준 번호" : "1-based numbers", plc: lang === "ko" ? "40001·30001 꼴" : "40001/30001 style" }[c.addressing];

  if (lang === "ko") {
    out.push(
      `${name}(${kindName}) 맵에는 레지스터 ${n(f.total)}개가 실려 있습니다 — ${tables}. 쓰는 통신은 ${protocols}이고, 표에 나오는 함수 코드는 ${fcList}(16진)입니다. 통신 주소는 ${n(f.addrMin)}(${hex(f.addrMin)})부터 ${n(f.addrMax)}(${hex(f.addrMax)})까지 걸쳐 있습니다.`,
    );
    const bits = [
      `읽기 전용 ${n(f.readOnly)}개 · 쓰기 가능 ${n(f.writable)}개`,
      f.scaled ? `배율이 붙은 칸 ${n(f.scaled)}개` : "",
      f.enumerated ? `값마다 뜻이 정해진 칸 ${n(f.enumerated)}개` : "",
      f.bitFields ? `비트별 뜻이 있는 칸 ${n(f.bitFields)}개` : "",
      f.multiWord ? `2워드 이상을 묶어 읽는 칸 ${n(f.multiWord)}개` : "",
    ].filter(Boolean);
    out.push(`표를 읽을 때 알아 둘 구성: ${bits.join(", ")}. 쓰기 가능한 칸을 쓰기 전에는 해당 설정이 장비에 미치는 영향을 매뉴얼로 먼저 확인하세요.`);
    out.push(
      `매뉴얼 주소는 ${addrMode} 표기입니다${order ? `. 두 칸 이상으로 된 값은 ${order} 순서로 읽습니다(통신 기본값 표 기준)` : ""}. 근거는 ${manual}${checked ? `이며 ${checked}에 확인했습니다` : ""}. ${f.withRef ? `레지스터 ${n(f.withRef)}개는 매뉴얼의 쪽 번호가 «설명» 열에 붙어 있어 원문과 바로 대조할 수 있습니다.` : ""}`,
    );
  } else {
    out.push(
      `The ${name} (${kindName}) map lists ${n(f.total)} registers — ${tables}. It uses ${protocols}, and the function codes that appear in the table are ${fcList} (hex). Wire addresses run from ${n(f.addrMin)} (${hex(f.addrMin)}) to ${n(f.addrMax)} (${hex(f.addrMax)}).`,
    );
    const bits = [
      `${n(f.readOnly)} read-only and ${n(f.writable)} writable`,
      f.scaled ? `${n(f.scaled)} with a scale factor` : "",
      f.enumerated ? `${n(f.enumerated)} with named values` : "",
      f.bitFields ? `${n(f.bitFields)} with per-bit meanings` : "",
      f.multiWord ? `${n(f.multiWord)} spanning two or more registers` : "",
    ].filter(Boolean);
    out.push(`How the table breaks down: ${bits.join(", ")}. Before writing a writable register, check in the manual what that setting does on the device.`);
    out.push(
      `The manual numbers registers as ${addrMode}${order ? `. Multi-register values are read in ${order} word order (see the default-communication table)` : ""}. Source: ${manual}${checked ? `, checked ${checked}` : ""}. ${f.withRef ? `${n(f.withRef)} registers carry the manual's page reference in the Details column so you can compare them against the original.` : ""}`,
    );
  }
  return out;
}
