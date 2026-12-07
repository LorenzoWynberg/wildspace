use laravel::auth::RequestGuard;
use laravel::container::singleton;
use laravel::prelude::*;

use crate::models::Guest;

#[singleton]
pub struct GuestTokens;

impl RequestGuard for GuestTokens {
    type User = Guest;

    async fn user(&self, request: &Request) -> laravel::Result<Option<Guest>> {
        let Some(token) = request.bearer_token() else {
            return Ok(None);
        };

        Guest::first_where(Guest::token_hash.eq(Guest::hash_token(token))).await
    }
}
