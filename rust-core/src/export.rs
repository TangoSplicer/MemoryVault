//! Protected export — placeholder for the next step.
//!
//! The export format is a ZIP archive containing the vault as JSON, plus a
//! graph image. A protected export is that ZIP encrypted with a passphrase
//! the app never stores; opening it requires the passphrase plus a biometric
//! / device-passcode confirmation. This module currently only describes the
//! manifest that will travel with an export, so the format is agreed before
//! any encryption code lands.

/// What travels with every export, protected or not.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExportManifest {
    /// "memory-vault-export" — checked on restore before anything is read.
    pub format: String,
    /// Format version, starting at 1.
    pub version: u32,
    /// Number of nodes in the exported graph.
    pub node_count: usize,
    /// Number of relationships in the exported graph.
    pub edge_count: usize,
    /// "plain" or "protected". A protected archive must never be opened
    /// without the passphrase and a biometric / passcode gate.
    pub protection: Protection,
}

/// How an export is protected.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Protection {
    Plain,
    Protected,
}

impl ExportManifest {
    pub fn new(node_count: usize, edge_count: usize, protection: Protection) -> Self {
        Self {
            format: "memory-vault-export".to_string(),
            version: 1,
            node_count,
            edge_count,
            protection,
        }
    }

    /// A one-line record for export history: creation time is added by the
    /// caller; this manifest deliberately contains no passphrase and no
    /// sharing destination.
    pub fn history_line(&self) -> String {
        let kind = match self.protection {
            Protection::Plain => "plain",
            Protection::Protected => "protected",
        };
        format!(
            "memory-vault v{} · {} · {} nodes, {} relationships",
            self.version, kind, self.node_count, self.edge_count
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn manifest_history_line_names_protection_and_counts() {
        let m = ExportManifest::new(12, 11, Protection::Protected);
        let line = m.history_line();
        assert!(line.contains("protected"));
        assert!(line.contains("12 nodes"));
    }
}
