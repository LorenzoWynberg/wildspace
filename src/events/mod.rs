use laravel::broadcast::{self, Broadcast};
use laravel::event::Event;

mod plants;

pub use plants::{PlantPlanted, PlantWatered};

#[derive(Event)]
pub struct ExampleEvent {
    pub id: u64,
}

/// Publishes to every tab but the one that sent the request. A failed publish is reported rather
/// than returned, so the write it announces stays committed and clients heal by refetching.
pub async fn broadcast_to_others<E: Broadcast>(event: E) {
    if let Err(error) = broadcast::event(event).to_others().await {
        laravel::report(error);
    }
}
