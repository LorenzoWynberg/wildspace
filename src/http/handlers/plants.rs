use laravel::http::Created;
use laravel::model::create;
use laravel::prelude::*;
use laravel::validation::invalid;

use crate::events::{PlantPlanted, broadcast_to_others};
use crate::models::{Bug, Guest, Plant, PlantSnapshot, Species};

#[laravel::input(fills = Plant)]
#[validate(authenticated)]
pub struct NewPlant {
    pub species: Species,
    #[validate(required)]
    pub x: f64,
    #[validate(required)]
    pub z: f64,
}

pub async fn store(
    Authenticated(guest): Authenticated<Guest>,
    Valid(input): Valid<NewPlant>,
) -> laravel::Result<Created<PlantSnapshot>> {
    if !Plant::is_in_valley(input.x, input.z) {
        invalid!(x => "Plants must stay inside the valley.", z => "Plants must stay inside the valley.");
    }
    if Plant::is_crowded(input.x, input.z).await? {
        invalid!(x => "Too close to another plant.", z => "Too close to another plant.");
    }

    let plant = create!(Plant { guest: &guest, ..input }).await?;

    let now = laravel::now().timestamp();
    let bees = Bug::busy_bees(now).await?;
    let snapshot = plant.snapshot(&guest.name, &Bug::released_near(&bees, plant.x, plant.z), now);
    broadcast_to_others(PlantPlanted {
        plant: snapshot.clone(),
    })
    .await;

    Ok(Created(snapshot))
}
