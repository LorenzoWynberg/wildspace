use laravel::http::Created;
use laravel::model::create;
use laravel::prelude::*;
use laravel::str;
use serde::Serialize;

use crate::models::Guest;

#[laravel::input(fills = Guest)]
#[validate(anyone)]
pub struct NewGuest {
    #[validate(required, max_length(24))]
    pub name: String,
}

#[derive(Serialize)]
pub struct Registration {
    pub guest: Guest,
    pub colour: &'static str,
    pub token: String,
}

pub async fn store(Valid(input): Valid<NewGuest>) -> laravel::Result<Created<Registration>> {
    let token = str::random(40);
    let guest = create!(Guest {
        token_hash: Guest::hash_token(&token),
        ..input
    })
    .await?;

    Ok(Created(Registration {
        colour: guest.colour(),
        guest,
        token,
    }))
}
