use laravel::prelude::*;
use laravel::time::Timestamp;
use serde::Serialize;

use crate::models::{Bug, BugSnapshot, Plant, PlantSnapshot};

/// The newest plants the valley shows; the client keeps the same number (`MAX_PLANTS` in plants.ts).
const MAX_PLANTS: u64 = 220;
/// The newest released bugs the valley shows (`MAX_RELEASED` in bugs.ts).
const MAX_BUGS: u64 = 60;
/// How long a released bug stays around before it has flown off.
const BUG_MINUTES: i64 = 30;

#[derive(Serialize)]
pub struct World {
    pub now: Timestamp,
    pub plants: Vec<PlantSnapshot>,
    pub bugs: Vec<BugSnapshot>,
}

pub async fn show() -> laravel::Result<Json<World>> {
    let now = laravel::now().timestamp();

    let mut plants = Plant::query()
        .with(Plant::guest)
        .order_by(Plant::id.desc())
        .limit(MAX_PLANTS)
        .get()
        .await?;
    plants.reverse();
    let bees = Bug::busy_bees(now).await?;

    let mut bugs = Bug::query()
        .with(Bug::guest)
        .filter(Bug::created_at.gt(now.minus(BUG_MINUTES.minutes())))
        .order_by(Bug::id.desc())
        .limit(MAX_BUGS)
        .get()
        .await?;
    bugs.reverse();

    Ok(Json(World {
        now,
        plants: plants
            .iter()
            .map(|plant| plant.snapshot(&plant.guest.name, &Bug::released_near(&bees, plant.x, plant.z), now))
            .collect(),
        bugs: bugs.iter().map(|bug| bug.snapshot(&bug.guest.name)).collect(),
    }))
}
