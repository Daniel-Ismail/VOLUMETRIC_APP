//! The snapshot the interface draws from: one binary buffer per publication.
//!
//! Layout (little-endian): the magic `MSNP`, a `u32` head length, the head as JSON (UTF-8),
//! then every array listed in `head.arrays`, in that order, as a `u8` kind (1 = f32, 2 = u8),
//! a `u32` element count and the raw values. [`empty`] is the reply for "nothing new": the
//! magic, a head length of 0 and the `u64` sequence number.
//!
//! Texts are composed here as the viewer shows them; every colour is the lower-case name of
//! its [`Tone`] (`"ink"`, `"muted"`, `"ok"`, `"warn"`, `"bad"`, `"accent"`), the second item of
//! a pair.

use mining_sentry_core::status::{BeltState, LinkState, Tile, Tone};
use serde::Serialize;
use serde::ser::{SerializeStruct, Serializer};

/// The first four bytes of every snapshot.
pub const MAGIC: &[u8; 4] = b"MSNP";

/// Kind byte of an array of `f32`.
pub const KIND_F32: u8 = 1;
/// Kind byte of an array of `u8`.
pub const KIND_U8: u8 = 2;

/// The lower-case name of a tone.
pub fn tone(t: Tone) -> String {
    match t {
        Tone::Ink => "ink",
        Tone::Muted => "muted",
        Tone::Ok => "ok",
        Tone::Warn => "warn",
        Tone::Bad => "bad",
        Tone::Accent => "accent",
    }
    .to_string()
}

/// A text and its tone, as the head carries it.
pub fn toned((text, t): (String, Tone)) -> (String, String) {
    (text, tone(t))
}

/// One array of the snapshot, as `head.arrays` lists it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ArrayDesc {
    pub name: String,
    /// [`KIND_F32`] or [`KIND_U8`].
    pub kind: u8,
    pub count: u32,
}

/// One array to encode.
#[derive(Debug, Clone, Copy)]
pub enum Array<'a> {
    F32(&'a str, &'a [f32]),
    U8(&'a str, &'a [u8]),
}

impl Array<'_> {
    /// The description `head.arrays` holds for this array.
    pub fn desc(&self) -> ArrayDesc {
        match self {
            Array::F32(name, v) => ArrayDesc {
                name: name.to_string(),
                kind: KIND_F32,
                count: v.len() as u32,
            },
            Array::U8(name, v) => ArrayDesc {
                name: name.to_string(),
                kind: KIND_U8,
                count: v.len() as u32,
            },
        }
    }
}

/// Frame rate, age, card status and figures of one sensor.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct SensorHead {
    pub rate_hz: f64,
    /// Seconds since its last frame; None before the first.
    pub age_s: Option<f64>,
    /// The card's status line ("● 15.0 Hz", "● NO DATA 3s", "○ no data").
    pub health: (String, String),
    /// Volume it sees on its own (mm³) at the last render.
    pub vol_mm3: f64,
    /// Its highest zone (mm) at the last render.
    pub peak_mm: f64,
    /// Its blocked zones.
    pub blocked: u32,
    /// How long its longest-blocked zone has been so (s), 0 without one.
    pub blocked_s: f64,
    /// Its share of the fused surface (%) at the last render.
    pub share_pct: f64,
    /// Left out of the surface and of every figure except its own.
    pub aside: bool,
    /// "left · x −300 mm".
    pub pos_text: String,
}

/// The key-figure strip as the viewer writes it.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct KpiTexts {
    pub peak: String,
    pub mean: String,
    pub occupied: String,
    pub volume: String,
    /// "—" while no belt speed is in force.
    pub flow: String,
    pub profile: String,
}

/// The key figures of the last render.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct KpiHead {
    pub peak_mm: f64,
    pub mean_mm: f64,
    pub occ_pct: f64,
    pub vol_mm3: f64,
    pub flow_mm3s: f64,
    pub xsec_mm2: f64,
    pub profile_mm2: f64,
    pub texts: KpiTexts,
    /// Per sensor combination: name ("S1", "S1+S2", ...), volume (mm³), its text.
    pub volume_row: Vec<(String, f64, String)>,
}

/// The belt speed.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct SpeedHead {
    /// "manual", "board" or "sensors".
    pub mode: String,
    /// The speed the flow is counted with (mm/s).
    pub used_mms: f64,
    /// The typed speed (mm/s).
    pub manual_mms: f64,
    /// The selected source's reading (mm/s, spread mm/s).
    pub live: Option<(f64, f64)>,
    /// The speed measured from the load's movement while that measurement is fresh.
    pub meas_mms: Option<f64>,
    /// The speed unit, "m/min".
    pub label: String,
    /// "x" or "y": the axis the load moves along.
    pub axis: String,
    /// The direction label ("▲ FORWARD", "■ STOPPED", "—").
    pub direction: String,
    pub motion_fresh: bool,
    /// Why nothing is counted while the speed in force is 0.
    pub no_speed_text: String,
}

/// The belt tracking.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct TrackHead {
    /// "none", "ok", "wander" or "wobble".
    pub state: String,
    pub offset_mm: Option<f64>,
    pub pp_mm: Option<f64>,
    pub ref_mm: f64,
    pub max_mm: f64,
    pub wobble_mm: f64,
    /// "centred", "+12 mm right", "BELT WANDER 60 mm left", "no load", ...
    pub text: String,
}

/// The counted total.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct TotalsHead {
    pub total_mm3: f64,
    pub live_s: f64,
    /// When the total was last reset (unix ms of the local wall time).
    pub since_wall_ms: i64,
    /// Volume of the running minute so far (mm³).
    pub minute_vol_mm3: f64,
}

/// The labels of the filter controls.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct FilterLabels {
    pub max_h: String,
    pub spike: String,
    pub confirm: String,
    pub fill: String,
}

/// The outlier filter.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct FilterHead {
    pub on: bool,
    pub max_h_mm: f64,
    pub spike_mm: f64,
    pub confirm: u32,
    /// "hold", "avg" or "zero".
    pub fill: String,
    pub around: u32,
    /// The outlier counter line.
    pub counter: (String, String),
    pub labels: FilterLabels,
}

/// A running tare test.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct TareTestHead {
    /// 0 to 1.
    pub progress: f64,
    /// "2.4 / 5 s", "31 / 75 frames".
    pub text: String,
    /// The `tare_live` array holds the running means.
    pub running_means_in_arrays: bool,
}

/// The tare.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct TareHead {
    pub on: bool,
    /// A tare is set for the resolution in use.
    pub exists: bool,
    pub test: Option<TareTestHead>,
    /// The tare terminal: log lines, the progress bar during a test, else the help lines.
    pub log: Vec<String>,
    /// The TARE tab button.
    pub tab_text: String,
    /// Per sensor: the matrix title and its right-hand text.
    pub per_sensor: Vec<(String, String)>,
}

/// One warning in force: a key that stays the same while the warning lasts (its text may
/// change: "BELT WANDER 61 mm left", then "62 mm left"), the text as its card shows it, and
/// its tone.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Warning {
    /// "no-data:1", "blocked:2", "dirty", "wander", "wobble", "differs", "no-speed", ...
    pub key: String,
    pub text: String,
    /// The lower-case name of its [`Tone`].
    pub tone: String,
    /// When it began (unix ms of the local wall time).
    pub since_ms: i64,
}

impl Warning {
    pub fn new(key: &str, text: String, t: Tone, since_ms: i64) -> Warning {
        Warning {
            key: key.to_string(),
            text,
            tone: tone(t),
            since_ms,
        }
    }
}

/// The warnings in force.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct WarningsHead {
    /// Blocked zones or a dirty window.
    pub blocked: Option<String>,
    /// Belt wander or wobble.
    pub track: Option<String>,
    /// The footer line.
    pub footer: (String, String),
    /// Every warning in force; the interface toasts each new key.
    pub active: Vec<Warning>,
}

/// Something that happened: a tare test, a total reset, a recording, ...
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct EventHead {
    /// Unix ms of the local wall time.
    pub t_ms: i64,
    /// "tare", "total", "source", "recording", "settings", "export" or "sensor".
    pub kind: String,
    pub text: String,
}

/// The colour range of the height views.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
pub struct RangeHead {
    pub lo_mm: f64,
    /// None: the belt height.
    pub hi_mm: Option<f64>,
    pub auto: bool,
}

/// Everything of a snapshot but its arrays.
#[derive(Debug, Clone, Serialize)]
pub struct SnapshotHead {
    pub seq: u64,
    /// Seconds on the app's steady clock.
    pub t: f64,
    /// Unix ms of the local wall time.
    pub wall_ms: i64,
    pub n: u8,
    pub res: u8,
    pub nx: u16,
    pub ny: u16,
    pub h_mm: f64,
    pub spacing_mm: f64,
    /// Half the footprint of one sensor (mm).
    pub half_mm: f64,
    /// The display unit, "mm".
    pub unit: String,
    /// The time base, "min" or "h".
    pub tbase: String,
    #[serde(serialize_with = "link_json")]
    pub link: LinkState,
    pub link_pill: (String, String),
    pub mode_pill: (String, String),
    pub run_pill: (String, String),
    pub paused: bool,
    pub recording: bool,
    pub fresh: bool,
    pub running: bool,
    pub frames_total: u64,
    pub bad_frames: u32,
    pub sensors: Vec<SensorHead>,
    pub kpis: KpiHead,
    #[serde(serialize_with = "belt_json")]
    pub belt: BeltState,
    pub speed: SpeedHead,
    pub track: TrackHead,
    pub totals: TotalsHead,
    pub density_kgm3: Option<f64>,
    pub filter: FilterHead,
    pub tare: TareHead,
    pub warnings: WarningsHead,
    /// The message over the 3D view.
    pub overlay: Option<String>,
    /// The line about the device: the sensors, how they measure, the board.
    pub header_subtitle: String,
    pub subtitle_3d: String,
    /// The RAW DATA terminal.
    pub raw_lines: Vec<String>,
    /// "THERMAL", "CLASSIC", "BLUE" or "AUTO": the setting, not resolved.
    pub palette: String,
    pub range: RangeHead,
    /// Per sensor: frames the AVG view averages.
    pub avg_used: Vec<u32>,
    /// The site's name, empty when not set.
    pub site_name: String,
    /// The last events, the newest first, at most 8.
    pub events_recent: Vec<EventHead>,
    /// Per sensor: set aside.
    pub aside: Vec<bool>,
    /// Frames written by the running recording, 0 without one.
    pub recording_frames: u64,
    pub arrays: Vec<ArrayDesc>,
}

/// An empty tile.
fn blank_tile() -> Tile {
    Tile {
        caption: String::new(),
        value: String::new(),
        unit: String::new(),
        tone: Tone::Ink,
        sub: String::new(),
        sub_tone: Tone::Muted,
    }
}

impl Default for SnapshotHead {
    /// A head with every text empty and every number 0.
    fn default() -> SnapshotHead {
        SnapshotHead {
            seq: 0,
            t: 0.0,
            wall_ms: 0,
            n: 0,
            res: 0,
            nx: 0,
            ny: 0,
            h_mm: 0.0,
            spacing_mm: 0.0,
            half_mm: 0.0,
            unit: String::new(),
            tbase: String::new(),
            link: LinkState {
                text: String::new(),
                ok: false,
                demo: false,
                replay: false,
            },
            link_pill: Default::default(),
            mode_pill: Default::default(),
            run_pill: Default::default(),
            paused: false,
            recording: false,
            fresh: false,
            running: false,
            frames_total: 0,
            bad_frames: 0,
            sensors: Vec::new(),
            kpis: KpiHead::default(),
            belt: BeltState {
                flow: blank_tile(),
                total: blank_tile(),
                direction: blank_tile(),
                speed: blank_tile(),
                centre: blank_tile(),
                differs: false,
                spd_text: String::new(),
                var_text: String::new(),
            },
            speed: SpeedHead::default(),
            track: TrackHead::default(),
            totals: TotalsHead::default(),
            density_kgm3: None,
            filter: FilterHead::default(),
            tare: TareHead::default(),
            warnings: WarningsHead::default(),
            overlay: None,
            header_subtitle: String::new(),
            subtitle_3d: String::new(),
            raw_lines: Vec::new(),
            palette: String::new(),
            range: RangeHead::default(),
            avg_used: Vec::new(),
            site_name: String::new(),
            events_recent: Vec::new(),
            aside: Vec::new(),
            recording_frames: 0,
            arrays: Vec::new(),
        }
    }
}

/// `{text, ok, demo, replay}`.
fn link_json<S: Serializer>(link: &LinkState, s: S) -> Result<S::Ok, S::Error> {
    let mut st = s.serialize_struct("LinkState", 4)?;
    st.serialize_field("text", &link.text)?;
    st.serialize_field("ok", &link.ok)?;
    st.serialize_field("demo", &link.demo)?;
    st.serialize_field("replay", &link.replay)?;
    st.end()
}

/// `{caption, value, unit, tone, sub, sub_tone}`.
struct TileJson<'a>(&'a Tile);

impl Serialize for TileJson<'_> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let t = self.0;
        let mut st = s.serialize_struct("Tile", 6)?;
        st.serialize_field("caption", &t.caption)?;
        st.serialize_field("value", &t.value)?;
        st.serialize_field("unit", &t.unit)?;
        st.serialize_field("tone", &tone(t.tone))?;
        st.serialize_field("sub", &t.sub)?;
        st.serialize_field("sub_tone", &tone(t.sub_tone))?;
        st.end()
    }
}

/// `{flow, total, direction, speed, centre, differs, spd_text, var_text}`, the five tiles as
/// [`TileJson`].
fn belt_json<S: Serializer>(b: &BeltState, s: S) -> Result<S::Ok, S::Error> {
    let mut st = s.serialize_struct("BeltState", 8)?;
    st.serialize_field("flow", &TileJson(&b.flow))?;
    st.serialize_field("total", &TileJson(&b.total))?;
    st.serialize_field("direction", &TileJson(&b.direction))?;
    st.serialize_field("speed", &TileJson(&b.speed))?;
    st.serialize_field("centre", &TileJson(&b.centre))?;
    st.serialize_field("differs", &b.differs)?;
    st.serialize_field("spd_text", &b.spd_text)?;
    st.serialize_field("var_text", &b.var_text)?;
    st.end()
}

/// The snapshot of `head` and `arrays`. `head.arrays` should describe `arrays` (see
/// [`Array::desc`]); the arrays are written in the order given.
pub fn encode(head: &SnapshotHead, arrays: &[Array]) -> Vec<u8> {
    let json = serde_json::to_vec(head).expect("a snapshot head is always valid JSON");
    let body: usize = arrays
        .iter()
        .map(|a| {
            5 + match a {
                Array::F32(_, v) => 4 * v.len(),
                Array::U8(_, v) => v.len(),
            }
        })
        .sum();
    let mut out = Vec::with_capacity(8 + json.len() + body);
    out.extend(MAGIC);
    out.extend((json.len() as u32).to_le_bytes());
    out.extend(&json);
    for a in arrays {
        match a {
            Array::F32(_, v) => {
                out.push(KIND_F32);
                out.extend((v.len() as u32).to_le_bytes());
                for x in v.iter() {
                    out.extend(x.to_le_bytes());
                }
            }
            Array::U8(_, v) => {
                out.push(KIND_U8);
                out.extend((v.len() as u32).to_le_bytes());
                out.extend(v.iter());
            }
        }
    }
    out
}

/// The 16-byte reply "nothing new since `seq`".
pub fn empty(seq: u64) -> Vec<u8> {
    let mut out = Vec::with_capacity(16);
    out.extend(MAGIC);
    out.extend(0u32.to_le_bytes());
    out.extend(seq.to_le_bytes());
    out
}
