use laravel::model::{BelongsTo, model, update};
use laravel::prelude::*;
use laravel::time::Timestamp;
use serde::{Deserialize, Serialize};

use crate::models::{Bug, Guest};

const VALLEY_RADIUS: f64 = 24.0;
const MIN_SPACING: f64 = 0.8;
const WATERING_SECONDS: f64 = 10.0 * 60.0;
/// A bee makes the plants within reach grow half again as fast, for this long after it is let go.
const BEE_SECONDS: i64 = 10 * 60;
const BEE_REACH: f64 = 4.0;
const BEE_SPEEDUP: f64 = 0.5;

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize, Enum)]
#[serde(rename_all = "snake_case")]
pub enum Species {
    Flower,
    Tree,
}

impl Species {
    const ALL: [Self; 2] = [Self::Flower, Self::Tree];

    /// Seconds each stage lasts before the next; the last stage, one past these, lasts forever.
    pub fn stage_seconds(self) -> &'static [i64] {
        match self {
            Self::Flower => &[2 * 60, 5 * 60],
            Self::Tree => &[5 * 60, 30 * 60, 2 * 60 * 60],
        }
    }

    fn growing_seconds(self) -> i64 {
        self.stage_seconds().iter().sum()
    }
}

#[model]
pub struct Plant {
    pub id: u64,
    pub guest_id: u64,
    pub species: Species,
    pub x: f64,
    pub z: f64,
    pub watered_at: Option<Timestamp>,
    #[default]
    pub growth_bonus_ms: i64,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,

    #[belongs_to]
    pub guest: BelongsTo<Guest>,
}

#[derive(Clone, Debug, Serialize)]
pub struct PlantSnapshot {
    pub id: u64,
    pub species: Species,
    pub x: f64,
    pub z: f64,
    pub stage: usize,
    pub stage_progress: f64,
    pub planted_by: String,
    pub updated_at: Timestamp,
}

struct Growth {
    stage: usize,
    progress: f64,
}

impl Plant {
    pub fn is_in_valley(x: f64, z: f64) -> bool {
        x.hypot(z) <= VALLEY_RADIUS
    }

    /// The earliest a bee can have been let go and still be speeding up a plant that is growing now.
    pub fn bees_matter_since(now: Timestamp) -> Timestamp {
        let longest = Species::ALL
            .into_iter()
            .map(Species::growing_seconds)
            .max()
            .unwrap_or(0);

        now.minus((longest + BEE_SECONDS).seconds())
    }

    pub async fn is_crowded(x: f64, z: f64) -> laravel::Result<bool> {
        let neighbours = Plant::query()
            .filter(Plant::x.between(x - MIN_SPACING, x + MIN_SPACING))
            .filter(Plant::z.between(z - MIN_SPACING, z + MIN_SPACING))
            .get()
            .await?;

        Ok(neighbours
            .iter()
            .any(|plant| (plant.x - x).hypot(plant.z - z) < MIN_SPACING))
    }

    pub async fn water(&mut self) -> laravel::Result<()> {
        let now = laravel::now().timestamp();
        let growth_bonus_ms = self.growth_bonus_ms + (self.watering_bonus_at(now) * 1000.0).round() as i64;

        update!(self {
            watered_at: now,
            growth_bonus_ms
        })
        .await
    }

    fn growth_at(&self, bees: &[Timestamp], now: Timestamp) -> Growth {
        let elapsed = seconds_between(self.created_at, now);
        let effective =
            elapsed + self.growth_bonus_ms as f64 / 1000.0 + self.watering_bonus_at(now) + self.bee_bonus_at(bees, now);

        growth(self.species, effective)
    }

    /// The plant as of `now`, sped up by any of `bees` within reach. The bees are passed in rather
    /// than queried, so one load serves a whole snapshot of plants.
    pub fn snapshot(&self, planted_by: &str, bees: &[Bug], now: Timestamp) -> PlantSnapshot {
        let growth = self.growth_at(&self.bees_released_near(bees), now);

        PlantSnapshot {
            id: self.id,
            species: self.species,
            x: self.x,
            z: self.z,
            stage: growth.stage,
            stage_progress: growth.progress,
            planted_by: planted_by.to_owned(),
            updated_at: self.updated_at,
        }
    }

    /// Extra growth the latest watering has given so far: its window runs at double speed.
    fn watering_bonus_at(&self, now: Timestamp) -> f64 {
        self.watered_at
            .map_or(0.0, |watered_at| seconds_between(watered_at, now).min(WATERING_SECONDS))
    }

    fn bees_released_near(&self, bees: &[Bug]) -> Vec<Timestamp> {
        bees.iter()
            .filter(|bee| (bee.x - self.x).hypot(bee.z - self.z) <= BEE_REACH)
            .map(|bee| bee.created_at)
            .collect()
    }

    /// Bees don't stack with each other: a plant is buzzing or it isn't, so overlapping windows
    /// count once. They do stack with watering.
    fn bee_bonus_at(&self, bees: &[Timestamp], now: Timestamp) -> f64 {
        let elapsed = seconds_between(self.created_at, now);
        let mut windows: Vec<(f64, f64)> = bees
            .iter()
            .map(|&released| {
                let start = released.duration_since(self.created_at).as_secs_f64();
                (start.max(0.0), (start + BEE_SECONDS as f64).min(elapsed))
            })
            .collect();
        windows.sort_by(|a, b| a.0.total_cmp(&b.0));

        let mut buzzing = 0.0;
        let mut covered_until = 0.0_f64;
        for (start, end) in windows {
            let start = start.max(covered_until);
            if end > start {
                buzzing += end - start;
                covered_until = end;
            }
        }

        buzzing * BEE_SPEEDUP
    }
}

fn growth(species: Species, effective_seconds: f64) -> Growth {
    let mut remaining = effective_seconds.max(0.0);

    for (stage, &seconds) in species.stage_seconds().iter().enumerate() {
        let seconds = seconds as f64;
        if remaining < seconds {
            return Growth {
                stage,
                progress: remaining / seconds,
            };
        }
        remaining -= seconds;
    }

    Growth {
        stage: species.stage_seconds().len(),
        progress: 1.0,
    }
}

fn seconds_between(from: Timestamp, to: Timestamp) -> f64 {
    to.duration_since(from).as_secs_f64().max(0.0)
}
