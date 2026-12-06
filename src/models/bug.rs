use laravel::model::{BelongsTo, model};
use laravel::prelude::*;
use laravel::time::Timestamp;
use serde::{Deserialize, Serialize};

use crate::models::{Guest, Plant};

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, Enum)]
#[serde(rename_all = "snake_case")]
pub enum BugSpecies {
    Butterfly,
    Bee,
    Glow,
}

/// A bug a guest let go. It is never updated: everything it does follows from where and when.
#[model]
pub struct Bug {
    pub id: u64,
    pub guest_id: u64,
    pub species: BugSpecies,
    pub x: f64,
    pub z: f64,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,

    #[belongs_to]
    pub guest: BelongsTo<Guest>,
}

#[derive(Clone, Debug, Serialize)]
pub struct BugSnapshot {
    pub id: u64,
    pub species: BugSpecies,
    pub x: f64,
    pub z: f64,
    pub released_by: String,
    pub released_at: Timestamp,
}

impl Bug {
    pub fn snapshot(&self, released_by: &str) -> BugSnapshot {
        BugSnapshot {
            id: self.id,
            species: self.species,
            x: self.x,
            z: self.z,
            released_by: released_by.to_owned(),
            released_at: self.created_at,
        }
    }

    /// Every bee that could still be speeding up a plant that hasn't finished growing.
    pub async fn busy_bees(now: Timestamp) -> laravel::Result<Vec<Bug>> {
        Bug::query()
            .filter(Bug::species.eq(BugSpecies::Bee) & Bug::created_at.ge(Plant::bees_matter_since(now)))
            .get()
            .await
    }
}
