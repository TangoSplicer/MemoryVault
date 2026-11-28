//! The memory graph: nodes and relationships.
//!
//! Node kinds are the only vocabulary the vault needs. A `Person` is someone
//! you want to remember things for; a `Memory` is something that happened
//! with them; an `Event` is dated (a birthday, an anniversary, a visit);
//! a `Reminder` is a thing to remember for that person.

use std::collections::HashMap;

/// What a node is. Kept to five kinds on purpose.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum NodeKind {
    /// The centre node — you.
    Centre,
    /// A branch, e.g. Home or Work.
    Branch,
    /// A person, e.g. a family member.
    Person,
    /// A memory shared with a person.
    Memory,
    /// A dated event for a person.
    Event,
    /// Something to remember for a person.
    Reminder,
}

/// One node in the vault.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Node {
    pub id: String,
    pub kind: NodeKind,
    /// Display title, e.g. a person's name or "Birthday".
    pub title: String,
    /// Free-text detail. For a Reminder this is the thing to remember.
    pub note: String,
    /// ISO date (YYYY-MM-DD) for events; empty otherwise.
    pub date: String,
}

impl Node {
    pub fn new(id: impl Into<String>, kind: NodeKind, title: impl Into<String>) -> Self {
        Self {
            id: id.into(),
            kind,
            title: title.into(),
            note: String::new(),
            date: String::new(),
        }
    }

    pub fn with_note(mut self, note: impl Into<String>) -> Self {
        self.note = note.into();
        self
    }

    pub fn with_date(mut self, date: impl Into<String>) -> Self {
        self.date = date.into();
        self
    }
}

/// A directed relationship: `from` → `to`, e.g. Home → a person, a person → a memory.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Edge {
    pub from: String,
    pub to: String,
    /// Relationship label, e.g. "has", "remembers", "attends".
    pub label: String,
}

/// The whole vault, in memory. Persisted later via the protected export.
#[derive(Debug, Default)]
pub struct Graph {
    nodes: HashMap<String, Node>,
    edges: Vec<Edge>,
    next_id: u64,
}

impl Graph {
    pub fn new() -> Self {
        Self::default()
    }

    /// Add a node and return its id (`n1`, `n2`, …).
    pub fn add_node(&mut self, kind: NodeKind, title: impl Into<String>) -> String {
        self.next_id += 1;
        let id = format!("n{}", self.next_id);
        self.nodes
            .insert(id.clone(), Node::new(id.clone(), kind, title));
        id
    }

    /// Add a node with note/date already set, returning its id.
    pub fn add_full_node(&mut self, node: Node) -> String {
        let id = if node.id.is_empty() {
            self.next_id += 1;
            format!("n{}", self.next_id)
        } else {
            node.id.clone()
        };
        let mut node = node;
        node.id = id.clone();
        self.nodes.insert(id.clone(), node);
        id
    }

    pub fn node(&self, id: &str) -> Option<&Node> {
        self.nodes.get(id)
    }

    pub fn nodes(&self) -> Vec<&Node> {
        self.nodes.values().collect()
    }

    pub fn node_count(&self) -> usize {
        self.nodes.len()
    }

    /// Link two nodes. Both must exist; otherwise the edge is dropped.
    pub fn add_edge(&mut self, from: &str, to: &str, label: impl Into<String>) -> bool {
        if self.nodes.contains_key(from) && self.nodes.contains_key(to) {
            self.edges.push(Edge {
                from: from.to_string(),
                to: to.to_string(),
                label: label.into(),
            });
            true
        } else {
            false
        }
    }

    /// Direct children of a node (nodes it links to).
    pub fn children_of(&self, id: &str) -> Vec<&Node> {
        self.edges
            .iter()
            .filter(|e| e.from == id)
            .filter_map(|e| self.nodes.get(&e.to))
            .collect()
    }

    /// The person quick-view: everything linked to one person, grouped so a
    /// screen can answer "what should I remember for this person?"
    pub fn person_quick_view(&self, person_id: &str) -> Option<PersonQuickView> {
        let person = self.nodes.get(person_id)?;
        if person.kind != NodeKind::Person {
            return None;
        }
        let mut view = PersonQuickView {
            person: person.clone(),
            memories: Vec::new(),
            events: Vec::new(),
            reminders: Vec::new(),
        };
        for child in self.children_of(person_id) {
            match child.kind {
                NodeKind::Memory => view.memories.push(child.clone()),
                NodeKind::Event => view.events.push(child.clone()),
                NodeKind::Reminder => view.reminders.push(child.clone()),
                _ => {}
            }
        }
        view.events.sort_by(|a, b| a.date.cmp(&b.date));
        Some(view)
    }
}

/// Everything worth showing on one person's quick-view screen.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PersonQuickView {
    pub person: Node,
    pub memories: Vec<Node>,
    pub events: Vec<Node>,
    pub reminders: Vec<Node>,
}

impl PersonQuickView {
    /// The single most useful line: how many things to remember, and the
    /// next dated event, if any.
    pub fn summary(&self) -> String {
        let next = self
            .events
            .first()
            .map(|e| e.title.as_str())
            .unwrap_or("no events");
        format!(
            "{} thing(s) to remember for {}; next: {}",
            self.reminders.len(),
            self.person.title,
            next
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn example_vault() -> (Graph, String, String) {
        // Generic test fixture only — the vault itself starts empty and
        // no real names are ever pre-filled anywhere in this project.
        let mut g = Graph::new();
        let me = g.add_node(NodeKind::Centre, "Alex");
        let home = g.add_node(NodeKind::Branch, "Home");
        g.add_edge(&me, &home, "has");
        let sam = g.add_node(NodeKind::Person, "Sam");
        g.add_edge(&home, &sam, "has");
        let birthday = g.add_full_node(
            Node::new("", NodeKind::Event, "Sam's birthday").with_date("2027-03-14"),
        );
        g.add_edge(&sam, &birthday, "has");
        let reminder = g.add_full_node(
            Node::new("", NodeKind::Reminder, "Prefers a phone call")
                .with_note("Sam would rather talk than text."),
        );
        g.add_edge(&sam, &reminder, "remember");
        (g, me, sam)
    }

    #[test]
    fn centre_node_has_home_branch() {
        let (g, me, _) = example_vault();
        let children = g.children_of(&me);
        assert_eq!(children.len(), 1);
        assert_eq!(children[0].title, "Home");
    }

    #[test]
    fn person_quick_view_groups_memories_events_reminders() {
        let (g, _, sam) = example_vault();
        let view = g.person_quick_view(&sam).expect("person exists");
        assert_eq!(view.reminders.len(), 1);
        assert_eq!(view.events.len(), 1);
        assert_eq!(view.events[0].date, "2027-03-14");
        assert!(view.summary().contains("Sam"));
    }

    #[test]
    fn quick_view_rejects_non_person_nodes() {
        let (g, me, _) = example_vault();
        assert!(g.person_quick_view(&me).is_none());
    }

    #[test]
    fn shared_memory_appears_in_each_persons_quick_view() {
        // A memory between family members is one node, linked to each
        // person — the Rust model already supports that, and the mobile
        // store mirrors it (addMemoryForPeople).
        let (mut g, _, sam) = example_vault();
        let alex2 = g.add_node(NodeKind::Person, "Riley");
        let memory =
            g.add_full_node(Node::new("", NodeKind::Memory, "A day out").with_note("Together."));
        g.add_edge(&sam, &memory, "has");
        g.add_edge(&alex2, &memory, "has");
        assert_eq!(g.node_count(), 7);
        let sam_view = g.person_quick_view(&sam).expect("person exists");
        let riley_view = g.person_quick_view(&alex2).expect("person exists");
        assert_eq!(sam_view.memories.len(), 1);
        assert_eq!(riley_view.memories.len(), 1);
        assert_eq!(sam_view.memories[0].id, memory);
        assert_eq!(riley_view.memories[0].id, memory);
    }

    #[test]
    fn edge_to_missing_node_is_dropped() {
        let mut g = Graph::new();
        let me = g.add_node(NodeKind::Centre, "Alex");
        assert!(!g.add_edge(&me, "n999", "has"));
        assert_eq!(g.children_of(&me).len(), 0);
    }
}
