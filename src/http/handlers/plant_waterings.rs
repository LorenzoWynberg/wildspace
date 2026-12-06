use laravel::prelude::*;

use crate::events::{PlantWatered, broadcast_to_others};
use crate::models::{Bug, Plant, PlantSnapshot};

pub async fn store(mut plant: Plant) -> laravel::Result<Json<PlantSnapshot>> {
    plant.water().await?;
    plant.load(Plant::guest).await?;

    let now = laravel::now().timestamp();
    let bees = Bug::busy_bees(now).await?;
    let snapshot = plant.snapshot(&plant.guest.name, &Bug::released_near(&bees, plant.x, plant.z), now);
    broadcast_to_others(PlantWatered {
        plant: snapshot.clone(),
    })
    .await;

    Ok(Json(snapshot))
}
