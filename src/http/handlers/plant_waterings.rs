use laravel::prelude::*;

use crate::models::{Plant, PlantSnapshot};

pub async fn store(mut plant: Plant) -> laravel::Result<Json<PlantSnapshot>> {
    plant.water().await?;
    plant.load(Plant::guest).await?;

    Ok(Json(plant.snapshot(&plant.guest.name, laravel::now().timestamp())))
}
