//! The serial ports of the computer, as the port picker lists them (viewer `_scan_ports`,
//! `find_serial_port`).

use serialport::SerialPortType;

/// A serial port and its description.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct PortEntry {
    /// "COM3", "/dev/ttyUSB0", ...
    pub device: String,
    /// "USB-SERIAL CH340", or "" when the system tells nothing useful.
    pub description: String,
}

/// Words in a description that mark the board's USB-UART bridge.
const PREFERRED: [&str; 8] = [
    "USB", "UART", "SERIAL", "CH340", "CP210", "FTDI", "STLINK", "ST-LINK",
];

/// The serial ports, sorted by device name.
pub fn list_ports() -> Vec<PortEntry> {
    let mut ports: Vec<PortEntry> = serialport::available_ports()
        .unwrap_or_default()
        .into_iter()
        .map(|p| {
            let description = match &p.port_type {
                SerialPortType::UsbPort(usb) => usb.product.clone().or(usb.manufacturer.clone()),
                _ => Some(p.port_name.clone()),
            };
            PortEntry {
                description: clean_description(&p.port_name, description.as_deref()),
                device: p.port_name,
            }
        })
        .collect();
    ports.sort_by(|a, b| a.device.cmp(&b.device));
    ports
}

/// The description without "(device)", trimmed; "" when it is "n/a" or the device itself.
pub fn clean_description(device: &str, description: Option<&str>) -> String {
    let desc = description
        .unwrap_or("")
        .replace(&format!("({device})"), "");
    let desc = desc.trim();
    if desc == "n/a" || desc == device {
        String::new()
    } else {
        desc.to_string()
    }
}

/// The port to open when none is named: the first whose description names a USB-UART bridge,
/// else the first port.
pub fn pick_default(ports: &[PortEntry]) -> Option<&PortEntry> {
    ports
        .iter()
        .find(|p| {
            let d = p.description.to_uppercase();
            PREFERRED.iter().any(|k| d.contains(k))
        })
        .or(ports.first())
}
