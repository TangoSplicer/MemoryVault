//! MemoryVault core — a small, local-first graph.
//!
//! The model is deliberately tiny:
//! * one centre node (you),
//! * branches such as Home and Work,
//! * people under those branches,
//! * memories, events and reminders linked to a person.
//!
//! No network, no accounts, no FFI bridges. The mobile app talks to this
//! core through a future native module; for now the core is a plain library
//! with a tested in-memory graph.

pub mod export;
pub mod graph;

pub use graph::{Edge, Graph, Node, NodeKind, PersonQuickView};
