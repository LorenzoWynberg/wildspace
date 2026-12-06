use laravel::event::Event;

use crate::models::PlantSnapshot;

#[derive(Clone, Event)]
#[event(broadcast(presence = "world", immediately))]
pub struct PlantPlanted {
    pub plant: PlantSnapshot,
}

#[derive(Clone, Event)]
#[event(broadcast(presence = "world", immediately))]
pub struct PlantWatered {
    pub plant: PlantSnapshot,
}
