use laravel::auth::Authenticate;
use laravel::broadcast::{Channels, Member};
use laravel::prelude::*;
use serde_json::json;

use crate::http::guards::GuestTokens;
use crate::models::Guest;

/// Echo authorizes with the guest's bearer token, so the endpoint sits outside the `web` group's
/// session and CSRF, behind the same guard as the API. `routing.channels()` always mounts it in
/// the `web` group, so the channels are routed here instead.
pub fn routes(route: &mut Router) {
    let mut channel = Channels::default();
    channel.presence("world", world);

    route
        .post("/broadcasting/auth", channel)
        .middleware(Authenticate::via::<GuestTokens>());
}

async fn world(Authenticated(guest): Authenticated<Guest>) -> laravel::Result<Option<Member>> {
    Ok(Some(Member::new(
        guest.id.to_string(),
        json!({ "id": guest.id, "name": guest.name, "colour": guest.colour() }),
    )?))
}
