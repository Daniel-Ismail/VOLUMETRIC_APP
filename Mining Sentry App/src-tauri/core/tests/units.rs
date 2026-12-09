mod common;

use mining_sentry_core::units::{
    SpeedArg, TimeBase, Unit, flow_text, fmt_compact, fmt_plain, fmt_sig, length_text,
    mass_rate_text, mass_text, parse_speed_arg, speed_text, volume_text,
};
use serde_json::Value;

use common::{load, num};

fn time_base(name: &str) -> TimeBase {
    match name {
        "min" => TimeBase::Min,
        "h" => TimeBase::Hour,
        other => panic!("unknown time base {other:?}"),
    }
}

fn check_speed_arg(name: &str, text: &str, expected: &Value) {
    let got = parse_speed_arg(text);
    match expected {
        Value::String(s) if s == "error" => {
            assert!(got.is_err(), "{name}: expected an error, got {got:?}")
        }
        Value::String(s) if s == "board" => assert_eq!(got, Ok(SpeedArg::Board), "{name}"),
        Value::String(s) if s == "sensors" => assert_eq!(got, Ok(SpeedArg::Sensors), "{name}"),
        v => assert_eq!(got, Ok(SpeedArg::Manual(num(v))), "{name}"),
    }
}

fn check_display(name: &str, input: &Value, expected: &Value) {
    let unit = Unit::parse(input["unit"].as_str().unwrap()).expect("unit");
    let tb = time_base(input["tbase"].as_str().unwrap());
    assert_eq!(unit.name(), input["unit"].as_str().unwrap(), "{name}");
    assert_eq!(tb.name(), input["tbase"].as_str().unwrap(), "{name}");
    let speed = num(&input["speed_mms"]);
    let flow = num(&input["flow_mm3s"]);
    let volume = num(&input["volume_mm3"]);
    let length = num(&input["length_mm"]);
    let density = num(&input["density_kgm3"]);
    let want = |key: &str| expected[key].as_str().unwrap().to_string();
    assert_eq!(
        speed_text(speed, unit, tb),
        want("speed_text"),
        "{name}: speed_text"
    );
    assert_eq!(flow_text(flow, unit, tb), want("uflow"), "{name}: uflow");
    assert_eq!(
        mass_rate_text(flow, density, unit, tb),
        want("umass_rate"),
        "{name}: umass_rate"
    );
    assert_eq!(
        mass_text(volume, density, unit),
        want("umass"),
        "{name}: umass"
    );
    assert_eq!(
        length_text(length, unit, None),
        want("ulen"),
        "{name}: ulen"
    );
    assert_eq!(volume_text(volume, unit), want("uvol"), "{name}: uvol");
}

fn check_unit_specs() {
    // (name, f, dec, area, vol, dens, mass) as the viewer's table gives them
    type Row = (
        &'static str,
        f64,
        u8,
        (&'static str, f64, u8),
        (&'static str, f64, u8),
        (&'static str, f64),
        (&'static str, f64),
    );
    let metric_dens = ("t/m³", 1000.0);
    let metric_mass = ("t", 1000.0);
    let imperial_dens = ("lb/ft³", 16.01846337);
    let imperial_mass = ("ton", 907.18474);
    let rows: [Row; 5] = [
        (
            "mm",
            1.0,
            0,
            ("cm²", 1e2, 0),
            ("L", 1e6, 2),
            metric_dens,
            metric_mass,
        ),
        (
            "cm",
            10.0,
            1,
            ("cm²", 1e2, 0),
            ("L", 1e6, 2),
            metric_dens,
            metric_mass,
        ),
        (
            "m",
            1000.0,
            3,
            ("m²", 1e6, 4),
            ("m³", 1e9, 4),
            metric_dens,
            metric_mass,
        ),
        (
            "in",
            25.4,
            2,
            ("in²", 645.16, 1),
            ("in³", 16387.064, 0),
            imperial_dens,
            imperial_mass,
        ),
        (
            "ft",
            304.8,
            3,
            ("ft²", 92903.04, 3),
            ("ft³", 28316846.592, 3),
            imperial_dens,
            imperial_mass,
        ),
    ];
    assert_eq!(
        Unit::ORDER,
        [Unit::Mm, Unit::Cm, Unit::M, Unit::In, Unit::Ft]
    );
    for (unit, (name, f, dec, area, vol, dens, mass)) in Unit::ORDER.into_iter().zip(rows) {
        assert_eq!(unit.name(), name);
        assert_eq!(Unit::parse(name), Some(unit));
        let s = unit.spec();
        assert_eq!(s.f, f, "{name}: f");
        assert_eq!(s.dec, dec, "{name}: dec");
        assert_eq!(s.area, area, "{name}: area");
        assert_eq!(s.vol, vol, "{name}: vol");
        assert_eq!(s.dens, dens, "{name}: dens");
        assert_eq!(s.mass, mass, "{name}: mass");
    }
    assert_eq!(Unit::parse("yd"), None);
    assert_eq!(TimeBase::Min.seconds(), 60.0);
    assert_eq!(TimeBase::Hour.seconds(), 3600.0);
}

#[test]
fn units_match_the_viewer() {
    check_unit_specs();
    let vectors = load("units");
    let cases = vectors["cases"].as_array().expect("cases");
    assert_eq!(cases.len(), 80);
    for case in cases {
        let name = case["name"].as_str().unwrap();
        let input = &case["input"];
        let expected = &case["expected"];
        match input["fn"].as_str().unwrap() {
            f @ ("fmt_sig" | "fmt_plain" | "fmt_compact") => {
                let x = num(&input["x"]);
                let sig = input["sig"].as_u64().unwrap() as usize;
                let got = match f {
                    "fmt_sig" => fmt_sig(x, sig),
                    "fmt_plain" => fmt_plain(x, sig),
                    _ => fmt_compact(x, sig),
                };
                assert_eq!(got, expected.as_str().unwrap(), "{name}");
            }
            "parse_speed_arg" => check_speed_arg(name, input["text"].as_str().unwrap(), expected),
            "display" => check_display(name, input, expected),
            other => panic!("{name}: unknown function {other}"),
        }
    }
}
