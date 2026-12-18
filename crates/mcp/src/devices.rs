//! 장비 레지스터 맵(data/devices, CC BY 4.0) — 실행 파일에 들어 있는 JSON 을 찾고 돌려준다. 바깥에서 받지 않는다.

use serde_json::{Value, json};

include!(concat!(env!("OUT_DIR"), "/devices.rs"));

/// 출처 표시(data/devices/README.md «라이선스»)
pub const ATTRIBUTION: &str = "PortDock device register maps (https://github.com/portdock/PortDock/tree/main/data/devices), CC BY 4.0. Unofficial — check the maker's manual before writing to a device.";

pub fn get(id: &str) -> Option<Value> {
    let id = id.trim().trim_start_matches("portdock://devices/").to_ascii_lowercase();
    DEVICE_FILES.iter().find(|(k, _)| *k == id).and_then(|(_, s)| serde_json::from_str(s).ok())
}

/// 목록 한 줄 — id·제조사·모델·종류·통신 방식·제목(영어)
fn summary(id: &str, v: &Value) -> Value {
    json!({
        "id": id,
        "manufacturer": v["manufacturer"]["en"],
        "model": v["model"],
        "kind": v["kind"],
        "protocols": v["protocols"],
        "title": v["title"]["en"],
        "registers": v["registers"].as_array().map_or(0, Vec::len),
    })
}

/// 찾기 — 낱말이 id·제조사(한·영)·모델·형번·종류·제목에 모두 들어 있는 것(대소문자 무시). 빈 글이면 전부
pub fn search(query: &str) -> Vec<Value> {
    let words: Vec<String> = query.split_whitespace().map(str::to_lowercase).collect();
    DEVICE_FILES
        .iter()
        .filter_map(|(id, s)| {
            let v: Value = serde_json::from_str(s).ok()?;
            let hay = format!("{id} {} {} {} {} {} {} {}", v["manufacturer"]["en"], v["manufacturer"]["ko"], v["model"], v["models"], v["kind"], v["title"]["en"], v["title"]["ko"]).to_lowercase();
            words.iter().all(|w| hay.contains(w)).then(|| summary(id, &v))
        })
        .collect()
}

/// 한 장비의 레지스터만 거르기 — 표(table)·낱말(이름 한·영)
pub fn filter_registers(mut v: Value, table: Option<&str>, query: Option<&str>) -> Value {
    let words: Vec<String> = query.unwrap_or("").split_whitespace().map(str::to_lowercase).collect();
    if let Some(regs) = v.get_mut("registers").and_then(Value::as_array_mut) {
        regs.retain(|r| {
            let t_ok = table.is_none_or(|t| r["table"].as_str() == Some(t));
            let hay = format!("{} {} {}", r["name"]["en"], r["name"]["ko"], r["manualAddress"]).to_lowercase();
            t_ok && words.iter().all(|w| hay.contains(w))
        });
    }
    v
}

/// 결과가 상한(max)을 넘으면 레지스터를 앞에서부터 들어가는 만큼만 남기고 «truncated» 로 알린다 — 잘린 JSON 대신 읽을 수 있는 JSON 을 준다.
/// 큰 맵(예: 1,516칸)은 table·register_search 로 줄여 다시 부르면 된다. 여유 4KB 는 redact·덧붙는 글 몫.
pub fn fit(mut v: Value, max: usize) -> Value {
    let budget = max.saturating_sub(4096);
    if v.to_string().len() <= budget {
        return v;
    }
    let Some(regs) = v.get_mut("registers").and_then(Value::as_array_mut).map(std::mem::take) else {
        return v;
    };
    let total = regs.len();
    let (mut lo, mut hi) = (0usize, total);
    while lo < hi {
        let mid = (lo + hi).div_ceil(2);
        v["registers"] = Value::Array(regs[..mid].to_vec());
        if v.to_string().len() <= budget { lo = mid } else { hi = mid - 1 }
    }
    v["registers"] = Value::Array(regs[..lo].to_vec());
    v["truncated"] = json!({ "shown": lo, "total": total, "hint": "Too large for one result — call again with table and/or register_search to narrow it. / 결과가 커서 앞부분만 줬습니다 — table·register_search 로 줄여 다시 부르세요" });
    v
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_maps_embedded_and_parse() {
        // data/devices/<제조사>/<모델>.json 개수(schema.json·README 제외)와 같다
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../data/devices");
        let n = std::fs::read_dir(&root)
            .unwrap()
            .flatten()
            .filter(|e| e.path().is_dir())
            .map(|e| std::fs::read_dir(e.path()).unwrap().flatten().filter(|f| f.path().extension().is_some_and(|x| x == "json")).count())
            .sum::<usize>();
        assert!(n >= 50, "{n}");
        assert_eq!(DEVICE_FILES.len(), n);
        for (id, s) in DEVICE_FILES {
            let v: Value = serde_json::from_str(s).unwrap_or_else(|e| panic!("{id}: {e}"));
            assert_eq!(v["id"].as_str(), Some(*id));
            // 결과 크기 상한을 넘는 큰 맵은 fit 이 상한 안으로 줄인다(잘린 JSON 이 아니라 읽을 수 있는 JSON)
            let f = fit(v.clone(), crate::guard::MAX_RESULT);
            assert!(f.to_string().len() < crate::guard::MAX_RESULT, "{id}");
            assert_eq!(f.get("truncated").is_some(), v.to_string().len() > crate::guard::MAX_RESULT - 4096, "{id}");
        }
    }

    #[test]
    fn fit_keeps_valid_json_and_reports_truncation() {
        let big = get("nexcontrol/nex1200").unwrap();
        let f = fit(big.clone(), crate::guard::MAX_RESULT);
        let shown = f["truncated"]["shown"].as_u64().unwrap() as usize;
        assert!(shown > 0 && shown < big["registers"].as_array().unwrap().len());
        assert_eq!(f["registers"].as_array().unwrap().len(), shown);
        assert_eq!(f["truncated"]["total"], big["registers"].as_array().unwrap().len());
        // 줄여 부르면(표 하나) 잘리지 않아도 된다
        let one = fit(filter_registers(big, Some("coils"), None), crate::guard::MAX_RESULT);
        assert!(one.get("truncated").is_none());
    }

    #[test]
    fn search_and_filter() {
        assert_eq!(search("").len(), DEVICE_FILES.len());
        let hits = search("autonics mt4w");
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0]["id"], "autonics/mt4w");
        assert!(search("오토닉스").len() >= 2);
        assert!(search("no-such-device-xyz").is_empty());
        let v = get("portdock://devices/autonics/mt4w").unwrap();
        let all = v["registers"].as_array().unwrap().len();
        let f = filter_registers(v, Some("holding-registers"), None);
        let regs = f["registers"].as_array().unwrap();
        assert!(!regs.is_empty() && regs.len() <= all);
        assert!(regs.iter().all(|r| r["table"] == "holding-registers"));
        assert!(get("nope/nope").is_none());
    }
}
