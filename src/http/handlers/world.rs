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

    Ok(Json(World {
        now: laravel::now().timestamp(),
        plants: plants.iter().map(Plant::snapshot).collect(),
    }))
}
