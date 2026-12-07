use laravel::http::Created;
use laravel::model::create;
use laravel::prelude::*;
use laravel::validation::invalid;

use crate::events::{BugReleased, broadcast_to_others};
use crate::models::{Bug, BugSnapshot, BugSpecies, Guest, Plant};

#[laravel::input(fills = Bug)]
#[validate(authenticated)]
pub struct NewBug {
    pub species: BugSpecies,
    #[validate(required)]
    pub x: f64,
    #[validate(required)]
    pub z: f64,
}

pub async fn store(
    Authenticated(guest): Authenticated<Guest>,
    Valid(input): Valid<NewBug>,
) -> laravel::Result<Created<BugSnapshot>> {
    if !Plant::is_in_valley(input.x, input.z) {
        invalid!(x => "Bugs must be let go inside the valley.", z => "Bugs must be let go inside the valley.");
    }

    let bug = create!(Bug { guest: &guest, ..input }).await?;

    let snapshot = bug.snapshot(&guest.name);
    broadcast_to_others(BugReleased { bug: snapshot.clone() }).await;

    Ok(Created(snapshot))
}
