use laravel::event::Event;

use crate::models::BugSnapshot;

#[derive(Clone, Event)]
#[event(broadcast(presence = "world", immediately))]
pub struct BugReleased {
    pub bug: BugSnapshot,
}
