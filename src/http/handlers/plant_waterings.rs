use laravel::prelude::*;

use crate::events::{PlantWatered, broadcast_to_others};
use crate::models::{Plant, PlantSnapshot};

pub async fn store(mut plant: Plant) -> laravel::Result<Json<PlantSnapshot>> {
    plant.water().await?;
    plant.load(Plant::guest).await?;

    let snapshot = plant.snapshot(&plant.guest.name, laravel::now().timestamp());
    broadcast_to_others(PlantWatered {
        plant: snapshot.clone(),
    })
    .await;

    Ok(Json(snapshot))
}
