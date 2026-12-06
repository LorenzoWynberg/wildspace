use laravel::auth::Authenticatable;
use laravel::hash::PasswordHash;
use laravel::model::model;
use laravel::time::Timestamp;
use sha2::{Digest, Sha256};

#[model]
pub struct Guest {
    pub id: u64,
    pub name: String,
    #[serde(skip)]
    pub token_hash: String,
    pub created_at: Timestamp,
    pub updated_at: Timestamp,
}

impl Guest {
    pub fn hash_token(token: &str) -> String {
        hex::encode(Sha256::digest(token))
    }
}

impl Authenticatable for Guest {
    type Id = u64;

    fn auth_id(&self) -> u64 {
        self.id
    }

    fn auth_password(&self) -> Option<&PasswordHash> {
        None
    }

    fn remember_token(&self) -> Option<&str> {
        None
    }
}
