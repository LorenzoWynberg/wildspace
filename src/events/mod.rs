use laravel::broadcast::{self, Broadcast};
use laravel::event::Event;
use laravel::http::StatusCode;

mod bugs;
mod plants;

pub use bugs::BugReleased;
pub use plants::{PlantPlanted, PlantWatered};

#[derive(Event)]
pub struct ExampleEvent {
    pub id: u64,
}

/// Publishes to every tab but the one that sent the request. A failed publish is reported rather
/// than returned, so the write it announces stays committed and clients heal by refetching.
pub async fn broadcast_to_others<E: Broadcast + Clone>(event: E) {
    let result = match broadcast::event(event.clone()).to_others().await {
        // A malformed X-Socket-ID fails before anything is published, as an unreported 400; the
        // rest of the world still needs the event, so send it without leaving anyone out.
        Err(error) if error.status() == StatusCode::BAD_REQUEST => broadcast::event(event).await,
        result => result,
    };

    if let Err(error) = result {
        laravel::report(error);
    }
}
