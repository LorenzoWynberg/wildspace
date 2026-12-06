use laravel::prelude::*;
use laravel::time::Timestamp;
use serde::Serialize;

use crate::models::{Plant, PlantSnapshot};

#[derive(Serialize)]
pub struct World {
    pub now: Timestamp,
    pub plants: Vec<PlantSnapshot>,
}

pub async fn show() -> laravel::Result<Json<World>> {
    let plants = Plant::query().with(Plant::guest).order_by(Plant::id).get().await?;

    let now = laravel::now().timestamp();

    Ok(Json(World {
        now,
        plants: plants
            .iter()
            .map(|plant| plant.snapshot(&plant.guest.name, now))
            .collect(),
    }))
}
