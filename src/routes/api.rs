use laravel::auth::Authenticate;
use laravel::http::middleware::Throttle;
use laravel::prelude::*;
use serde_json::json;

use crate::http::guards::GuestTokens;
use crate::http::handlers::{bugs, guests, plant_waterings, plants, world};

pub fn routes(route: &mut Router) {
    route.get("/version", async || Json(json!({ "laravel": laravel::VERSION })));

    route.post("/guests", guests::store);

    route.middleware(Authenticate::via::<GuestTokens>()).group(|route| {
        route.get("/world", world::show);
        route.post("/plants", plants::store);
        route.post("/plants/{plant}/water", plant_waterings::store);
        route
            .post("/bugs", bugs::store)
            .middleware(Throttle::per_minute(3).bucket("bug-releases"));
    });

    route.fallback(async || laravel::abort(404));
}
